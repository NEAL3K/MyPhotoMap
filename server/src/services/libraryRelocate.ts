import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import { getDB } from '../db'
import { PATHS } from '../config'
import { escapeKey, normalizeKey } from '../utils/keys'
import { folderCompareKey, isWindowsPath, normalizeFolderPath } from '../utils/folderPath'
import { isAncestorPath } from '../utils/scanRoot'
import { screenPreviewKey } from './screenPreview'
import { moveLibrarySettings } from './librarySettings'
import { dirName } from './libraries'
import { invalidateLibraryStorage } from './libraryStorage'
import { recomputeEditDetection } from './editDetection'
import { recomputeSequenceGroups } from './sequenceGroups'
import { hasActiveTask } from './tasks'

/**
 * 重新指定图库位置：文件夹搬了家（换盘符、换目录）后，把整个图库的根目录改到新位置。
 *
 * 照片 id 不变，所以相册里的手动记录、封面、移动记录都不用动；改的是照片自己的路径字段（storageKey、scanRoot、
 * originalUrl）和以路径命名的缓存文件（缩略图、迷你缩略图、HEIC 转换图、高像素预览）。
 *
 * 缓存文件的做法：按新路径重命名，并同步改库里的 key 和 URL。理由是全应用都按「文件名 = 由路径转义而来」
 * 判断缓存在不在（扫描判未变化、补生成、占用统计、移除图库、高像素预览按 key 核对），重命名后这条约定保持成立，
 * 其他地方不用改；改完再扫描，照片判为「未变化」，不会重新生成。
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
  /** 随之重命名的缓存文件数 */
  renamedFiles: number
}

type PhotoPaths = {
  id: string
  storageKey: string | null
  thumbnailKey: string | null
  thumbnailUrl: string | null
  miniThumbnailKey: string | null
  miniThumbnailUrl: string | null
  previewKey: string | null
  previewUrl: string | null
  originalUrl: string | null
  mimeType: string | null
}

const withSlash = (p: string) => (p.endsWith('/') ? p : p + '/')

// 规范化新位置：绝对路径、正斜杠、去掉非根目录的尾斜杠
function normalizeRoot(p: string): string {
  const n = normalizeKey(path.resolve(p))
  return /^[a-zA-Z]:\/$/.test(n) || n === '/' ? n : n.replace(/\/+$/, '')
}

const sameKey = (a: string, b: string) => (isWindowsPath(a) || isWindowsPath(b) ? a.toLowerCase() === b.toLowerCase() : a === b)

// storageKey 在旧根下的相对路径；不在旧根下返回 null
function relativeTo(root: string, storageKey: string): string | null {
  const prefix = withSlash(root)
  const head = storageKey.slice(0, prefix.length)
  if (!sameKey(head, prefix)) return null
  return storageKey.slice(prefix.length)
}

function newKeyOf(oldRoot: string, newRoot: string, storageKey: string | null): string | null {
  if (!storageKey) return null
  const rel = relativeTo(normalizeKey(oldRoot), normalizeKey(storageKey))
  return rel === null ? null : withSlash(newRoot) + rel
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c)

type Prepared = { oldRoot: string; newRoot: string; rows: { id: string; storageKey: string | null }[]; found: number }

// 校验并核对：新位置是否可用、按相对路径在新位置能找到多少张（只查文件在不在，不读内容）
async function prepare(oldRootIn: string, newRootIn: string): Promise<Prepared> {
  if (typeof oldRootIn !== 'string' || !oldRootIn || typeof newRootIn !== 'string' || !path.isAbsolute(newRootIn)) {
    throw new RelocateError('invalid', '路径格式错误')
  }
  const db = getDB()
  const oldRoot = oldRootIn
  const newRoot = normalizeRoot(newRootIn)

  const rows = db.prepare('SELECT id, storageKey FROM photos WHERE scanRoot = ?').all(oldRoot) as Prepared['rows']
  if (rows.length === 0) throw new RelocateError('no-library', '图库不存在')

  if (sameKey(normalizeKey(oldRoot), newRoot)) {
    throw new RelocateError('same', '这就是现在的位置，请选别的文件夹')
  }

  try {
    if (!(await fsp.stat(newRoot)).isDirectory()) throw new Error('not a directory')
  } catch {
    throw new RelocateError('not-dir', '找不到新位置的文件夹')
  }

  // 新位置不能和别的图库重叠：别的图库的根在新位置之内或之外，或别的照片的路径已经落在新位置里
  const others = db.prepare('SELECT DISTINCT scanRoot AS root FROM photos WHERE scanRoot IS NOT NULL AND scanRoot <> ?').all(oldRoot) as { root: string }[]
  for (const o of others) {
    if (isAncestorPath(o.root, newRoot) || isAncestorPath(newRoot, o.root)) {
      throw new RelocateError('overlap', `和图库「${dirName(o.root)}」重叠，请选别的文件夹`, { libraryName: dirName(o.root) })
    }
  }
  const clash = db
    .prepare("SELECT scanRoot AS root FROM photos WHERE scanRoot IS NOT ? AND storageKey LIKE ? ESCAPE '\\' LIMIT 1")
    .get(oldRoot, likeEscape(withSlash(newRoot)) + '%') as { root: string | null } | undefined
  if (clash) {
    const name = clash.root === null ? '未归属' : dirName(clash.root)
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
    found += hits.filter(Boolean).length
  }
  return { oldRoot, newRoot, rows, found }
}

/** 核对：不改任何数据，返回新位置里找到几张 / 共几张 */
export async function checkRelocate(oldRoot: string, newRoot: string): Promise<RelocateCheck> {
  const p = await prepare(oldRoot, newRoot)
  return { oldRoot: p.oldRoot, newRoot: p.newRoot, total: p.rows.length, found: p.found }
}

// ---- 缓存文件重命名 ----

type Rename = { from: string; to: string }

// 执行重命名；返回撤销函数。目标名恰好是另一张照片的旧名时（新旧根互相嵌套）先改到临时名，避免互相覆盖
function runRenames(items: Rename[]): { count: number; undo: () => void } {
  const byFrom = new Map<string, Rename>()
  for (const it of items) {
    if (it.from === it.to || byFrom.has(it.from)) continue
    if (!fs.existsSync(it.from)) continue
    byFrom.set(it.from, it)
  }
  const todo = [...byFrom.values()]
  const lower = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const froms = new Set(todo.map((t) => lower(t.from)))
  const chained = todo.some((t) => froms.has(lower(t.to)))

  const done: Rename[] = []
  const undo = () => {
    for (const d of done.reverse()) {
      try {
        fs.renameSync(d.to, d.from)
      } catch (e) {
        console.error('[Relocate] 撤销重命名失败:', d.to, e)
      }
    }
  }
  try {
    if (chained) {
      const tmp = todo.map((t, i) => ({ from: t.from, to: `${t.from}.relocating-${i}` }))
      for (const t of tmp) {
        fs.renameSync(t.from, t.to)
        done.push(t)
      }
      for (let i = 0; i < todo.length; i++) {
        fs.renameSync(tmp[i].to, todo[i].to)
        done.push({ from: tmp[i].to, to: todo[i].to })
      }
    } else {
      for (const t of todo) {
        fs.renameSync(t.from, t.to)
        done.push(t)
      }
    }
  } catch (e) {
    undo()
    throw e
  }
  return { count: todo.length, undo }
}

// 保留 URL 里的 ?v=内容版本，只换文件名部分
const withQueryOf = (oldUrl: string | null, base: string) => {
  const i = oldUrl ? oldUrl.indexOf('?') : -1
  return i >= 0 ? base + oldUrl!.slice(i) : base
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
      return n === oldN ? newN : withSlash(newN) + n.slice(withSlash(oldN).length)
    }
    return x
  })
  return { next, changed }
}

// 相册和被忽略的建议里按文件夹路径写的条件（filter.folders）：旧根之内的路径换到新根，否则这类相册会变空
function remapFilterFolders(oldRoot: string, newRoot: string) {
  const db = getDB()
  for (const table of ['albums', 'dismissed_suggestions'] as const) {
    const rows = db.prepare(`SELECT id, filter FROM ${table} WHERE filter IS NOT NULL`).all() as { id: number; filter: string }[]
    const upd = db.prepare(`UPDATE ${table} SET filter = ? WHERE id = ?`)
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
        upd.run(JSON.stringify(f), r.id)
      }
    }
  }
}

/**
 * 应用：一个事务内把图库所有照片的路径改到新位置，照片 id 不变；缓存文件随之重命名，任何一步出错整体撤销。
 * 新位置里一张都没找到时拒绝；有后台任务在跑时拒绝（和移除图库的互斥规则一致，另外缩略图 / 预览等任务也不能同时跑）。
 */
export async function applyRelocate(oldRootIn: string, newRootIn: string): Promise<RelocateResult> {
  if (hasActiveTask()) throw new RelocateError('busy', '有扫描等任务在进行，结束后才能重新指定位置')
  const p = await prepare(oldRootIn, newRootIn)
  if (p.found === 0) throw new RelocateError('empty', '这个文件夹里没有这个图库的照片')
  // 核对期间可能有任务开始了；下面的写入是同步的，中途不会有任务插进来
  if (hasActiveTask()) throw new RelocateError('busy', '有扫描等任务在进行，结束后才能重新指定位置')

  const { oldRoot, newRoot } = p
  const db = getDB()
  let renamedFiles = 0

  const run = db.transaction(() => {
    const rows = db
      .prepare('SELECT id, storageKey, thumbnailKey, thumbnailUrl, miniThumbnailKey, miniThumbnailUrl, previewKey, previewUrl, originalUrl, mimeType FROM photos WHERE scanRoot = ?')
      .all(oldRoot) as PhotoPaths[]

    const upd = db.prepare(`UPDATE photos SET
      storageKey = @storageKey, scanRoot = @scanRoot, originalUrl = @originalUrl,
      thumbnailKey = @thumbnailKey, thumbnailUrl = @thumbnailUrl,
      miniThumbnailKey = @miniThumbnailKey, miniThumbnailUrl = @miniThumbnailUrl,
      previewKey = @previewKey, previewUrl = @previewUrl
      WHERE id = @id`)

    const renames: Rename[] = []
    for (const r of rows) {
      const oldKey = r.storageKey ? normalizeKey(r.storageKey) : null
      const newKey = newKeyOf(oldRoot, newRoot, r.storageKey)
      // 路径不在旧根之下的异常记录：路径保持原样，只跟着图库换根
      if (!oldKey || !newKey) {
        db.prepare('UPDATE photos SET scanRoot = ? WHERE id = ?').run(newRoot, r.id)
        continue
      }

      const newThumb = escapeKey(newKey) + '.webp'
      const oldThumb = r.thumbnailKey ? normalizeKey(r.thumbnailKey).replace(/^thumbs\//, '') : null
      if (oldThumb) renames.push({ from: path.join(PATHS.THUMBS_BASE_PATH, oldThumb), to: path.join(PATHS.THUMBS_BASE_PATH, newThumb) })

      const oldMini = r.miniThumbnailKey ? normalizeKey(r.miniThumbnailKey) : null
      if (oldMini) renames.push({ from: path.join(PATHS.MINI_THUMBS_BASE_PATH, oldMini), to: path.join(PATHS.MINI_THUMBS_BASE_PATH, newThumb) })

      let newPreviewKey: string | null = null
      if (r.previewKey) {
        newPreviewKey = screenPreviewKey(newKey)
        renames.push({ from: path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, r.previewKey), to: path.join(PATHS.SCREEN_PREVIEWS_BASE_PATH, newPreviewKey) })
      }

      // HEIC 转出的 JPEG：文件名由路径转义而来，originalUrl 也指向它
      const oldHeic = escapeKey(oldKey) + '.jpg'
      const newHeic = escapeKey(newKey) + '.jpg'
      const heicBacked = !!r.originalUrl && r.originalUrl.startsWith('/preview/')
      if (heicBacked || r.mimeType === 'image/heic') {
        renames.push({ from: path.join(PATHS.PREVIEWS_BASE_PATH, oldHeic), to: path.join(PATHS.PREVIEWS_BASE_PATH, newHeic) })
      }

      upd.run({
        id: r.id,
        storageKey: newKey,
        scanRoot: newRoot,
        originalUrl: heicBacked ? `/preview/${encodeURIComponent(newHeic)}` : r.originalUrl ? `/local-image/${encodeURIComponent(newKey)}` : r.originalUrl,
        thumbnailKey: oldThumb ? newThumb : r.thumbnailKey,
        thumbnailUrl: r.thumbnailUrl ? withQueryOf(r.thumbnailUrl, `/thumb/${newThumb}`) : r.thumbnailUrl,
        miniThumbnailKey: oldMini ? newThumb : r.miniThumbnailKey,
        miniThumbnailUrl: r.miniThumbnailUrl ? withQueryOf(r.miniThumbnailUrl, `/mini-thumb/${newThumb}`) : r.miniThumbnailUrl,
        previewKey: newPreviewKey ?? r.previewKey,
        previewUrl: r.previewUrl && newPreviewKey ? withQueryOf(r.previewUrl, `/screen/${encodeURIComponent(newPreviewKey)}`) : r.previewUrl,
      })
    }

    moveLibrarySettings(oldRoot, newRoot)
    remapFilterFolders(oldRoot, newRoot)

    // 文件重命名放在事务里最后一步：它出错抛异常时，上面的数据库改动随事务一起回滚（文件已改的部分由 runRenames 自己撤销）
    renamedFiles = runRenames(renames).count
    return rows.length
  })
  const relocated = run()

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

  return { oldRoot, newRoot, total: p.rows.length, found: p.found, relocated, renamedFiles }
}
