/**
 * 软件里的垃圾桶。放进来只记一条，文件不动；「全部删除」时才把文件放进 Windows 回收站（recycleBin.ts）。
 * 一张照片要删除哪些文件、一共要删多少，只在这里算（filesOf、trashState），界面的数字和真正删除用的是同一份。
 */
import crypto from 'node:crypto'
import sharp from 'sharp'
import { getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { isRawPath, rawKindOf } from '../utils/rawFile'
import { recomputeEditDetection } from './editDetection'
import { recomputeSequenceGroups } from './sequenceGroups'
import { assignPlaceGroups, resolvePhotos } from './places'
import { keepDeletedFile, keepDeletedPhoto, stampOf } from './deletedPhotos'
import { invalidateLibraryStorage } from './libraryStorage'
import { openRecycler, type Recycler, type RecycleFailure } from './recycleBin'
import { removePhotoRecord, switchToRaw } from './scan'
import { enqueueTask, hasActiveTask, type TaskInfo } from './tasks'
import { releaseTileSource, tileKey } from './tiles'
import { broadcastEvent } from './websocket'

/** 同名 JPG 和 RAW 都有时，删除哪个 */
export type TrashFiles = 'both' | 'jpg' | 'raw'
const isTrashFiles = (v: unknown): v is TrashFiles => v === 'both' || v === 'jpg' || v === 'raw'

const DEFAULT_KEY = 'trashFiles'
export const getDefaultFiles = (): TrashFiles => {
  const v = getSetting(DEFAULT_KEY)
  return isTrashFiles(v) ? v : 'both'
}

const FAILURE_TEXT: Record<RecycleFailure, string> = {
  'no-bin': '所在位置不支持 Windows 回收站',
  missing: '找不到文件',
  'in-use': '文件正在被其他软件使用',
  denied: '没有删除权限',
  failed: '放入 Windows 回收站失败',
}

type Row = { id: string; storageKey: string; rawKey: string | null; files: string | null; error: string | null }
const SELECT = 'SELECT p.id, p.storageKey, p.rawKey, t.files, t.error FROM trash t JOIN photos p ON p.id = t.photoId'

/** 这张照片要删除的文件（路径），同名的先 JPG 后 RAW */
function filesOf(row: Row, fallback: TrashFiles): string[] {
  if (!row.rawKey) return [row.storageKey]
  const choice = isTrashFiles(row.files) ? row.files : fallback
  return choice === 'jpg' ? [row.storageKey] : choice === 'raw' ? [row.rawKey] : [row.storageKey, row.rawKey]
}

export type TrashItem = {
  id: string
  /** 同名 JPG 和 RAW 都有时，要删除哪个；只有一个文件的照片为 null */
  files: TrashFiles | null
  /** 上次没有删成的原因 */
  error: string | null
}
export type TrashState = {
  items: TrashItem[]
  defaultFiles: TrashFiles
  /** 「全部删除」会放进回收站的文件数 */
  counts: { jpg: number; raw: number; other: number }
  /** 这份清单的编号：删除时带回来，与当时的清单不一致就不删 */
  rev: string
}

type Plan = { id: string; files: string[] }[]
const revOf = (plan: Plan) => crypto.createHash('sha1').update(JSON.stringify(plan)).digest('hex')

function readTrash(): { rows: Row[]; plan: Plan; defaultFiles: TrashFiles } {
  const defaultFiles = getDefaultFiles()
  const rows = getDB().prepare(`${SELECT} ORDER BY t.addedAt, t.rowid`).all() as Row[]
  return { rows, defaultFiles, plan: rows.map((r) => ({ id: r.id, files: filesOf(r, defaultFiles) })) }
}

export function trashState(): TrashState {
  const { rows, plan, defaultFiles } = readTrash()
  const counts = { jpg: 0, raw: 0, other: 0 }
  for (const f of plan.flatMap((p) => p.files)) counts[isRawPath(f) ? 'raw' : /\.jpe?g$/i.test(f) ? 'jpg' : 'other']++
  return {
    items: rows.map((r) => ({
      id: r.id,
      files: rawKindOf(r.storageKey, r.rawKey) === 'jpg+raw' ? (isTrashFiles(r.files) ? r.files : defaultFiles) : null,
      error: r.error ? (FAILURE_TEXT[r.error as RecycleFailure] ?? FAILURE_TEXT.failed) : null,
    })),
    defaultFiles,
    counts,
    rev: revOf(plan),
  }
}

function checkIds(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string')) throw new ApiError(400, 'ids 必须是非空字符串数组')
  return [...new Set(v as string[])]
}

function checkFiles(v: unknown): TrashFiles {
  if (!isTrashFiles(v)) throw new ApiError(400, 'files 必须是 both / jpg / raw')
  return v
}

const changed = (): TrashState => {
  broadcastEvent({ type: 'trash-changed' })
  return trashState()
}

/** 放进垃圾桶。files 只在撤销「放回」时带上：{ 照片 id: 原来单独选的 }。库里没有的 id 忽略 */
export function addToTrash(input: { ids?: unknown; files?: unknown; addedAt?: unknown }): TrashState {
  const ids = checkIds(input.ids)
  const files = (input.files && typeof input.files === 'object' ? input.files : {}) as Record<string, unknown>
  // 撤销放回时带着原来的放入时间，照片回到原来的位置
  const times = (input.addedAt && typeof input.addedAt === 'object' ? input.addedAt : {}) as Record<string, unknown>
  const timeOf = (id: string) => (typeof times[id] === 'string' && !Number.isNaN(Date.parse(times[id])) ? new Date(times[id]).toISOString() : now)
  const add = getDB().prepare('INSERT OR IGNORE INTO trash (photoId, files, addedAt) SELECT id, ?, ? FROM photos WHERE id = ?')
  const now = new Date().toISOString()
  const n = getDB().transaction(() => ids.reduce((sum, id) => sum + add.run(isTrashFiles(files[id]) ? files[id] : null, timeOf(id), id).changes, 0))()
  if (!n && !ids.some((id) => getDB().prepare('SELECT 1 FROM trash WHERE photoId = ?').get(id))) throw new ApiError(404, '照片不存在')
  return changed()
}

/** 放回。带回每张单独选过的文件，撤销时原样放进来 */
export function putBack(input: { ids?: unknown }): TrashState & { undo: { ids: string[]; files: Record<string, TrashFiles>; addedAt: Record<string, string> } } {
  const ids = checkIds(input.ids)
  const get = getDB().prepare('SELECT files, addedAt FROM trash WHERE photoId = ?')
  const del = getDB().prepare('DELETE FROM trash WHERE photoId = ?')
  const undo = { ids: [] as string[], files: {} as Record<string, TrashFiles>, addedAt: {} as Record<string, string> }
  getDB().transaction(() => {
    for (const id of ids) {
      const row = get.get(id) as { files: string | null; addedAt: string } | undefined
      if (!row) continue
      undo.ids.push(id)
      undo.addedAt[id] = row.addedAt
      if (isTrashFiles(row.files)) undo.files[id] = row.files
      del.run(id)
    }
  })()
  return { ...changed(), undo }
}

/** 单张或整批改「删除哪个文件」，不影响默认值 */
export function chooseFiles(input: { ids?: unknown; files?: unknown }): TrashState {
  const ids = checkIds(input.ids)
  const files = checkFiles(input.files)
  const set = getDB().prepare('UPDATE trash SET files = ? WHERE photoId = ? AND photoId IN (SELECT id FROM photos WHERE rawKey IS NOT NULL)')
  getDB().transaction(() => ids.forEach((id) => set.run(files, id)))()
  return changed()
}

export function setDefaultFiles(input: { files?: unknown }): TrashState {
  setSetting(DEFAULT_KEY, checkFiles(input.files))
  return changed()
}

export type DeleteResult = { deleted: number; failed: number; cancelled: boolean }

/** 按清单逐张删除。每个文件确认进了回收站才改数据库，没删成的照片留在垃圾桶里并记下原因 */
export async function deletePlan(plan: Plan, bin: Recycler, ctx: { report(done: number, total: number): void; cancelled(): boolean }): Promise<DeleteResult> {
  const db = getDB()
  const read = db.prepare(`${SELECT} WHERE p.id = ?`)
  const result: DeleteResult = { deleted: 0, failed: 0, cancelled: false }
  // sharp 会留着最近读过的文件不关，Windows 上被占用的文件删不掉
  const cache = sharp.cache()
  sharp.cache(false)
  try {
    for (const [i, item] of plan.entries()) {
      ctx.report(i, plan.length)
      if (ctx.cancelled()) {
        result.cancelled = true
        break
      }
      const row = read.get(item.id) as Row | undefined
      // 确认之后又放回、又改了选择的，不删
      if (!row || revOf([{ id: row.id, files: filesOf(row, getDefaultFiles()) }]) !== revOf([item])) continue
      const error = await deleteOne(row, item.files, bin)
      if (error) {
        result.failed++
        db.prepare('UPDATE trash SET error = ? WHERE photoId = ?').run(error, row.id)
      } else result.deleted++
    }
  } finally {
    sharp.cache({ memory: cache.memory.max, files: cache.files.max, items: cache.items.max })
  }
  ctx.report(plan.length, plan.length)
  return result
}

async function deleteOne(row: Row, files: string[], bin: Recycler): Promise<RecycleFailure | null> {
  const db = getDB()
  releaseTileSource(tileKey(row.id, false))
  releaseTileSource(tileKey(row.id, true))
  const gone = new Set<string>()
  let error: RecycleFailure | null = null
  for (const file of files) {
    const stamp = await stampOf(file)
    const failure = await bin.recycle(file)
    if (failure) {
      error ??= failure
      continue
    }
    gone.add(file)
    keepDeletedFile(row.id, stamp)
  }
  if (!gone.size) return error
  const jpgGone = gone.has(row.storageKey)
  const rawGone = !!row.rawKey && gone.has(row.rawKey)
  if (jpgGone && (!row.rawKey || rawGone)) {
    keepDeletedPhoto(row.id)
    removePhotoRecord(db.prepare('SELECT id, thumbnailKey, miniThumbnailKey, previewKey FROM photos WHERE id = ?').get(row.id) as Parameters<typeof removePhotoRecord>[0])
    return null
  }
  if (rawGone) db.prepare('UPDATE photos SET rawKey = NULL WHERE id = ?').run(row.id)
  else if (!(await switchToRaw(row.id))) console.warn(`[Trash] 改用 RAW 失败，下次扫描再试：${row.id}`)
  // 要删的都删了：剩下的那个文件不是要删的，照片离开垃圾桶。没删全的留着，单独选过的不再有意义
  if (error) db.prepare('UPDATE trash SET files = NULL WHERE photoId = ? AND photoId IN (SELECT id FROM photos WHERE rawKey IS NULL)').run(row.id)
  else db.prepare('DELETE FROM trash WHERE photoId = ?').run(row.id)
  return error
}

/** 照片少了：成片配对、连拍、地点组都要重算，再通知界面 */
function settle(): void {
  for (const step of [recomputeEditDetection, recomputeSequenceGroups, assignPlaceGroups, resolvePhotos, invalidateLibraryStorage]) {
    try {
      step()
    } catch (e) {
      console.error(`[Trash] ${step.name} 失败：`, e)
    }
  }
  for (const type of ['trash-changed', 'photos-changed', 'albums-changed', 'suggestions-changed'] as const) broadcastEvent({ type })
}

/** 「全部删除」：登记成后台任务，与扫描等读硬盘的任务排队，不会同时进行 */
export function startDelete(input: { rev?: unknown }, open: () => Recycler = openRecycler): { task: TaskInfo; duplicate: boolean } {
  const { plan } = readTrash()
  if (!plan.length) throw new ApiError(409, '垃圾桶是空的')
  if (input.rev !== revOf(plan)) throw new ApiError(409, '垃圾桶里的照片有变化，请重新确认')
  if (hasActiveTask('delete')) throw new ApiError(409, '正在删除')
  return enqueueTask({
    kind: 'delete',
    target: null,
    run: async (ctx) => {
      const bin = open()
      try {
        return await deletePlan(plan, bin, ctx)
      } finally {
        bin.close()
        settle()
      }
    },
  })
}
