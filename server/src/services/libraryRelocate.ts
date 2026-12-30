import { promises as fsp } from 'node:fs'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { getOpenDB } from '../db'
import { withAlbumFilterRewrites, rewriteAlbumFilter } from './albumMoves'
import { normalizeKey } from '../utils/keys'
import { folderCompareKey, normalizeFolderPath, resolveCanonicalPath, samePath, folderDisplayName } from '../utils/folderPath'
import { isAncestorPath } from '../utils/scanRoot'
import { changeAiRoot } from './ai/schema'
import { resolveExistingLibraryRoot } from './libraryRoot'
import { moveLibrarySettings } from './librarySettings'
import { moveLibraryCovers } from './libraryCovers'
import { getPeopleFolders, setPeopleFolders } from './faceTask'
import { moveScanErrors } from './scanErrors'
import { invalidateLibraryStorage } from './libraryStorage'
import { recomputeEditDetection } from './editDetection'
import { recomputeSequenceGroups } from './sequenceGroups'
import { moveTrashPaths } from './deletedPhotos'
import { movePickPaths } from './picks'
import { hasActiveTask } from './tasks'
import { isResettingDatabase } from './reset'

/**
 * 重新指定图库位置：文件夹搬了家（换盘符、换目录）后，把整个图库的根目录改到新位置。
 *
 * 照片 id 不变，所以相册里的手动记录、封面、移动记录都不用动；缓存文件（缩略图、迷你缩略图、HEIC 转换图、
 * 高像素预览）也按照片 id 命名，无需重命名。这里只改照片的路径字段（storageKey、同名 RAW 的 rawKey、scanRoot、非 HEIC 的 originalUrl）、
 * 垃圾桶、还原记录和选片登记里的路径、图库设置和相册筛选里的文件夹条件。
 */

export type RelocateErrorCode = 'invalid' | 'no-library' | 'not-dir' | 'same' | 'overlap' | 'empty' | 'busy'

export class RelocateError extends Error {
  constructor(public code: RelocateErrorCode, message: string, public detail?: { libraryName?: string }) {
    super(message)
  }
}

export type RelocateCheck = {
  oldRoot: string
  newRoot: string
  /** 这个图库的照片总数 */
  total: number
  /** 按原来的相对路径，在新位置找到的张数 */
  found: number
}

export type RelocateResult = RelocateCheck & {
  /** 改了路径的照片数 */
  relocated: number
}

type PhotoPaths = {
  id: string
  storageKey: string | null
  originalUrl: string | null
  rawKey: string | null
}

const withSlash = (p: string) => (p.endsWith('/') ? p : p + '/')

// storageKey 在旧根下的相对路径；不在旧根下返回 null
function relativeTo(root: string, storageKey: string): string | null {
  const prefix = withSlash(root)
  const head = storageKey.slice(0, prefix.length)
  if (!samePath(head, prefix)) return null
  return storageKey.slice(prefix.length)
}

function newKeyOf(oldRoot: string, newRoot: string, storageKey: string | null): string | null {
  if (!storageKey) return null
  const rel = relativeTo(normalizeKey(oldRoot), normalizeKey(storageKey))
  return rel === null ? null : withSlash(newRoot) + rel
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c)

type Prepared = RelocateCheck & { db: Database.Database }

// 重置后即使图库根路径相同，也不能把原库的核对结果用在新连接上。
function requireRelocateDB(expected?: Database.Database) {
  const db = getOpenDB()
  if (!db || isResettingDatabase() || (expected && db !== expected)) {
    throw new RelocateError('busy', '数据库已更换或正在重置，请重新选择图库')
  }
  return db
}

// 校验并核对：新位置是否可用、按相对路径在新位置能找到多少张（只查文件在不在，不读内容）
async function prepare(oldRootIn: string, newRootIn: string): Promise<Prepared> {
  if (typeof oldRootIn !== 'string' || !oldRootIn || typeof newRootIn !== 'string' || !path.isAbsolute(newRootIn)) {
    throw new RelocateError('invalid', '路径格式错误')
  }
  const db = requireRelocateDB()
  const oldRoot = resolveExistingLibraryRoot(oldRootIn)
  const newRoot = resolveCanonicalPath(newRootIn)

  const rows = db.prepare('SELECT storageKey FROM photos WHERE scanRoot = ?').all(oldRoot) as { storageKey: string | null }[]
  if (rows.length === 0) throw new RelocateError('no-library', '图库不存在')

  if (samePath(oldRoot, newRoot)) {
    throw new RelocateError('same', '这就是现在的位置，请选别的文件夹')
  }

  const dir = await fsp.stat(newRoot).catch(() => null)
  requireRelocateDB(db)
  if (!dir?.isDirectory()) {
    throw new RelocateError('not-dir', '找不到新位置的文件夹')
  }

  // 新位置不能和别的图库重叠：别的图库的根在新位置之内或之外，或别的照片的路径已经落在新位置里
  const others = db.prepare('SELECT DISTINCT scanRoot AS root FROM photos WHERE scanRoot IS NOT NULL AND scanRoot <> ?').all(oldRoot) as { root: string }[]
  for (const o of others) {
    if (isAncestorPath(o.root, newRoot) || isAncestorPath(newRoot, o.root)) {
      throw new RelocateError('overlap', `和图库「${folderDisplayName(o.root)}」重叠，请选别的文件夹`, { libraryName: folderDisplayName(o.root) })
    }
  }
  const clash = db
    .prepare("SELECT scanRoot AS root FROM photos WHERE scanRoot IS NOT ? AND storageKey LIKE ? ESCAPE '\\' LIMIT 1")
    .get(oldRoot, likeEscape(withSlash(newRoot)) + '%') as { root: string | null } | undefined
  if (clash) {
    const name = clash.root === null ? '未归属' : folderDisplayName(clash.root)
    throw new RelocateError('overlap', `和图库「${name}」重叠，请选别的文件夹`, { libraryName: name })
  }

  // 逐张查文件在不在（分批并发，避免一次开太多句柄）
  let found = 0
  const CHUNK = 64
  for (let i = 0; i < rows.length; i += CHUNK) {
    const hits = await Promise.all(
      rows.slice(i, i + CHUNK).map(async (r) => {
        const key = newKeyOf(oldRoot, newRoot, r.storageKey)
        if (!key) return false
        try {
          return (await fsp.stat(path.normalize(key))).isFile()
        } catch {
          return false
        }
      }),
    )
    requireRelocateDB(db)
    found += hits.filter(Boolean).length
  }
  return { db, oldRoot, newRoot, total: rows.length, found }
}

/** 核对：不改任何数据，返回新位置里找到几张 / 共几张 */
export async function checkRelocate(oldRoot: string, newRoot: string): Promise<RelocateCheck> {
  const { db, ...check } = await prepare(oldRoot, newRoot)
  requireRelocateDB(db)
  return check
}

// ---- 相册筛选里的文件夹条件 ----

function remapFolderList(list: unknown, oldRoot: string, newRoot: string): { next: string[]; changed: boolean } | null {
  if (!Array.isArray(list)) return null
  const oldN = normalizeFolderPath(oldRoot)
  const newN = normalizeFolderPath(newRoot)
  const oldCmp = folderCompareKey(oldN)
  let changed = false
  const next = list.map((x) => {
    if (typeof x !== 'string') return x
    const n = normalizeFolderPath(x)
    const cmp = folderCompareKey(n)
    if (cmp === oldCmp || cmp.startsWith(withSlash(oldCmp))) {
      changed = true
      return cmp === oldCmp ? newN : withSlash(newN) + n.slice(withSlash(oldN).length)
    }
    return x
  })
  return { next, changed }
}

// 相册和被忽略的建议里按文件夹路径写的条件（filter.folders）：旧根之内的路径换到新根，否则这类相册会变空
function remapFilterFolders(db: Database.Database, oldRoot: string, newRoot: string) {
  for (const table of ['albums', 'dismissed_suggestions'] as const) {
    const rows = db.prepare(`SELECT id, filter FROM ${table} WHERE filter IS NOT NULL`).all() as { id: number; filter: string }[]
    const upd = db.prepare('UPDATE dismissed_suggestions SET filter = ? WHERE id = ?')
    for (const r of rows) {
      let f: any
      try {
        f = JSON.parse(r.filter)
      } catch {
        continue
      }
      const m = f && typeof f === 'object' ? remapFolderList(f.folders, oldRoot, newRoot) : null
      if (m?.changed) {
        f.folders = m.next
        if (table === 'albums') rewriteAlbumFilter(r.id, JSON.stringify(f), false)
        else upd.run(JSON.stringify(f), r.id)
      }
    }
  }
}

/**
 * 应用：一个事务内把图库所有照片的路径改到新位置，照片 id 与缓存文件名均不变。
 * 新位置里一张都没找到时拒绝；有后台任务在跑时拒绝（和移除图库的互斥规则一致，另外缩略图 / 预览等任务也不能同时跑）。
 */
export async function applyRelocate(oldRootIn: string, newRootIn: string): Promise<RelocateResult> {
  if (hasActiveTask()) throw new RelocateError('busy', '有扫描等任务在进行，结束后才能重新指定位置')
  const p = await prepare(oldRootIn, newRootIn)
  requireRelocateDB(p.db)
  if (p.found === 0) throw new RelocateError('empty', '这个文件夹里没有这个图库的照片')
  // 核对期间可能有任务开始了；下面的写入是同步的，中途不会有任务插进来
  if (hasActiveTask()) throw new RelocateError('busy', '有扫描等任务在进行，结束后才能重新指定位置')

  const { db, oldRoot, newRoot } = p

  const relocated = withAlbumFilterRewrites(() => {
    const rows = db
      .prepare('SELECT id, storageKey, originalUrl, rawKey FROM photos WHERE scanRoot = ?')
      .all(oldRoot) as PhotoPaths[]

    const upd = db.prepare(`UPDATE photos SET
      storageKey = @storageKey, scanRoot = @scanRoot, originalUrl = @originalUrl, rawKey = @rawKey
      WHERE id = @id`)

    for (const r of rows) {
      const oldKey = r.storageKey ? normalizeKey(r.storageKey) : null
      const newKey = newKeyOf(oldRoot, newRoot, r.storageKey)
      // 路径不在旧根之下的异常记录：路径保持原样，只跟着图库换根
      if (!oldKey || !newKey) {
        db.prepare('UPDATE photos SET scanRoot = ? WHERE id = ?').run(newRoot, r.id)
        continue
      }

      const heicBacked = !!r.originalUrl && r.originalUrl.startsWith('/preview/')

      upd.run({
        id: r.id,
        storageKey: newKey,
        rawKey: newKeyOf(oldRoot, newRoot, r.rawKey),
        scanRoot: newRoot,
        originalUrl: heicBacked ? r.originalUrl : r.originalUrl ? `/local-image/${encodeURIComponent(newKey)}` : r.originalUrl,
      })
    }

    // 整张已删除的照片没有 photos 行，也按原来的相对路径找回。
    moveTrashPaths((_id, file) => newKeyOf(oldRoot, newRoot, file))
    movePickPaths((file) => newKeyOf(oldRoot, newRoot, file))
    moveLibrarySettings(oldRoot, newRoot)
    moveLibraryCovers(oldRoot, newRoot)
    changeAiRoot(db, oldRoot, newRoot)
    moveScanErrors(oldRoot, newRoot)
    remapFilterFolders(db, oldRoot, newRoot)
    const people = remapFolderList(getPeopleFolders(), oldRoot, newRoot)
    if (people?.changed) setPeopleFolders(people.next)
    return rows.length
  })

  // 文件夹名称不同会影响「修图文件夹」判定，路径改了之后重算；占用统计也要重算
  try {
    recomputeEditDetection()
  } catch (e) {
    console.error('[Relocate] 重算修图判定失败:', e)
  }
  try {
    recomputeSequenceGroups()
  } catch (e) {
    console.error('[Relocate] 重算连拍分组失败:', e)
  }
  invalidateLibraryStorage()

  return { oldRoot, newRoot, total: p.total, found: p.found, relocated }
}
