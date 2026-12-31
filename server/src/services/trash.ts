/**
 * 软件里的垃圾桶。放进来只记一条，文件不动；删除时才把文件放进 Windows 回收站（recycleBin.ts）。
 * 每张照片记着自己要删的文件（整张 / 只删 JPG / 只删 RAW），删哪些文件只由这份记录决定，不接受网页传来的类型。
 */
import crypto from 'node:crypto'
import { open } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { getDB, getSetting, setSetting } from '../db'
import { createLimiter } from '../utils/concurrency'
import { ApiError } from '../utils/apiError'
import { isRawPath } from '../utils/rawFile'
import { recomputeEditDetection } from './editDetection'
import { recomputeSequenceGroups } from './sequenceGroups'
import { assignPlaceGroups, resolvePhotos } from './places'
import { filesOf, keepDeletedFile, keepDeletedPhoto, stampOf, type FileStamp } from './deletedPhotos'
import { invalidateLibraryStorage } from './libraryStorage'
import { isLiveVideoPath, liveProblem, liveVideoStamp, type LiveProblem } from './livePhotos'
import { openRecycler, type Recycler, type RecycleFailure } from './recycleBin'
import { removePhotoRecord, switchToRaw } from './scan'
import { enqueueTask, hasActiveTask, type TaskInfo } from './tasks'
import { releaseTileSource, tileKey } from './tiles'
import { broadcastEvent } from './websocket'

/** 要删的文件：整张 / 只删 JPG（实况视频跟着它走）/ 只删 RAW */
type TrashFiles = 'both' | 'jpg' | 'raw'
const isTrashFiles = (v: unknown): v is TrashFiles => v === 'both' || v === 'jpg' || v === 'raw'

/** 放进垃圾桶时用的选项，大图、画廊多选和设置共用这一份。以前可以存「都不删」，和无效值一样按整张 */
const DEFAULT_KEY = 'trashFiles'
const getDefaultFiles = (): TrashFiles => {
  const v = getSetting(DEFAULT_KEY)
  return isTrashFiles(v) ? v : 'both'
}

type DeleteFailure = RecycleFailure | 'pair-changed' | 'keep-missing' | 'keep-changed' | 'keep-unreadable' | 'video-missing' | LiveProblem
const FAILURE_TEXT: Record<DeleteFailure, string> = {
  'not-file': '无法确认是普通文件',
  folder: '不能删除文件夹',
  symlink: '不能删除符号链接',
  junction: '图库在目录联接下，请重新指定到真实位置',
  'cloud-only': '文件只在云端，请先下载到本机',
  'pair-changed': '文件配对有变化，请先恢复照片，再放进垃圾桶',
  unconfirmed: '无法确认文件是否已放入 Windows 回收站',
  'no-space': 'Windows 回收站空间不足',
  'too-long': '文件路径太长',
  'unsafe-path': '文件名或文件夹名以点或空格结尾',
  'keep-missing': '找不到要保留的文件',
  'keep-changed': '要保留的文件有变化',
  'keep-unreadable': '无法读取要保留的文件',
  'video-missing': '找不到实况视频',
  'video-changed': '实况视频有变化，请恢复照片并重新扫描',
  'video-new': '旁边有这张照片的实况视频，请恢复照片并重新扫描',
  'video-taken': '实况视频属于另一张同名照片，请恢复照片并重新扫描',
  'video-unreadable': '无法读取同名的视频',
  'photo-unreadable': '无法读取这张照片',
  'other-unreadable': '无法读取另一张同名照片',
  changed: '文件有变化，请恢复照片并重新扫描',
  'no-bin': '所在位置不支持 Windows 回收站',
  missing: '找不到文件',
  'in-use': '文件正在被其他软件使用',
  denied: '没有删除权限',
  failed: '放入 Windows 回收站失败',
}

type PhotoFiles = { storageKey: string; rawKey: string | null; livePhotoVideoKey: string | null; fileSize: number | null; lastModified: string | null }
type Row = PhotoFiles & { id: string; addedAt: string; error: string | null; filesAtAdd: string | null; deleteKind: string | null }
const scannedFile = (p: PhotoFiles): FileStamp => ({ path: p.storageKey, fileSize: p.fileSize, lastModified: p.lastModified })
const SELECT = 'SELECT p.id, p.storageKey, p.rawKey, p.livePhotoVideoKey, p.fileSize, p.lastModified, t.addedAt, t.error, t.filesAtAdd, t.deleteKind FROM trash t JOIN photos p ON p.id = t.photoId'
const KINDS = ['jpg', 'heic', 'raw', 'other', 'mov'] as const
type Kind = typeof KINDS[number]
type Counts = Record<Kind, number>
const kind = (path: string): Kind => isRawPath(path) ? 'raw' : /\.jpe?g$/i.test(path) ? 'jpg' : /\.heic$/i.test(path) ? 'heic' : isLiveVideoPath(path) ? 'mov' : 'other'
const countKinds = (files: string[]): Counts => Object.fromEntries(KINDS.map((k) => [k, files.filter((f) => kind(f) === k).length])) as Counts
/** 同时有 JPG 和 RAW，才能只删其中一个。扫描只给 JPG 配 RAW（raw.ts 的 pairRawFiles）；实况视频是照片的一部分，不算另一种 */
const isPair = (p: PhotoFiles) => !!p.rawKey && isRawPath(p.rawKey) && !isRawPath(p.storageKey)
/** 这张照片记下的「要删的文件」。没记过的旧条目按整张 */
const chosen = (row: Pick<Row, 'deleteKind'>): TrashFiles => isTrashFiles(row.deleteKind) ? row.deleteKind : 'both'
/** 真正要删的文件。记的是只删一种、现在却只剩一个文件时一个都不删，免得把要留下的那份删掉 */
function doomed(row: Row): string[] {
  const files = chosen(row)
  if (files === 'both') return filesOf(row)
  if (!isPair(row)) return []
  return files === 'raw' ? [row.rawKey!] : filesOf({ ...row, rawKey: null })
}
const readTrash = () => getDB().prepare(`${SELECT} ORDER BY t.addedAt, t.rowid`).all() as Row[]
const revOf = (rows: Row[]) => crypto.createHash('sha1').update(JSON.stringify(rows)).digest('hex')
type Plan = { row: Row; files: string[] }[]

const uncertain = (row: Row) => row.error?.startsWith('unconfirmed:')
const stoppedMessage = (name: string) => `无法确认「${name}」是否已放入 Windows 回收站。请先查看回收站，再重新扫描图库。`

export function trashState() {
  const rows = readTrash()
  return {
    items: rows.map((r) => {
      const remove = doomed(r)
      // remove 是这次会删的，确认框按它数个数。去向不明的不参加删除
      const item = { id: r.id, kinds: filesOf(r).map(kind), files: chosen(r), remove: uncertain(r) ? [] : remove.map(kind) }
      if (r.error && uncertain(r)) return { ...item, uncertain: true, error: stoppedMessage(r.error.slice('unconfirmed:'.length)) }
      if (!remove.length) return { ...item, error: FAILURE_TEXT['pair-changed'] }
      return { ...item, error: r.error ? FAILURE_TEXT[r.error as DeleteFailure] ?? r.error : null }
    }),
    defaultFiles: getDefaultFiles(),
    rev: revOf(rows),
  }
}
type TrashState = ReturnType<typeof trashState>

function checkIds(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !x.length)) throw new ApiError(400, 'ids 必须是非空字符串数组')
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

// 同一毫秒批量放进来的照片也有稳定的先后顺序。撤销恢复时沿用原值。
let lastTick = 0
function addedTime(original: unknown): string {
  if (typeof original === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,9}Z$/.test(original) && Number.isFinite(Date.parse(original))) return original
  lastTick = Math.max(Date.now() * 1000, lastTick + 1)
  return new Date(Math.floor(lastTick / 1000)).toISOString().replace('Z', String(lastTick % 1000).padStart(3, '0') + 'Z')
}

// 主文件沿用扫描信息，配对 RAW 没有单独的扫描记录，放进垃圾桶时异步补读。
const readRaw = createLimiter(4)
/**
 * files 是要删的文件，不写用当前选项。只删一种、照片却没有另一份可留时不放进来，编号列在 skipped 里。
 * 撤销恢复时 files 按编号给出原来记下的，原样放回，不跳过
 */
export async function addToTrash(input: { ids?: unknown; addedAt?: unknown; files?: unknown }): Promise<TrashState & { added: string[]; skipped: string[]; addedAt: Record<string, string> }> {
  const ids = checkIds(input.ids)
  const back = input.files && typeof input.files === 'object' ? input.files as Record<string, unknown> : null
  const one = back ? null : input.files === undefined ? getDefaultFiles() : checkFiles(input.files)
  const kinds = new Map(ids.map((id) => [id, one ?? checkFiles(back![id])]))
  const times = (input.addedAt && typeof input.addedAt === 'object' ? input.addedAt : {}) as Record<string, unknown>
  const db = getDB()
  const photo = db.prepare('SELECT storageKey, rawKey, livePhotoVideoKey, liveCheck, fileSize, lastModified FROM photos WHERE id = ?')
  const add = db.prepare('INSERT OR IGNORE INTO trash (photoId, addedAt, filesAtAdd, deleteKind) VALUES (?, ?, ?, ?)')
  const added: string[] = []
  const inserted = new Map<string, string>()
  const skipped: string[] = []
  const pending: { id: string; addedAt: string; known: FileStamp[]; raw: string }[] = []
  db.transaction(() => {
    let found = false
    for (const id of ids) {
      const p = photo.get(id) as (PhotoFiles & { liveCheck: string | null }) | undefined
      if (!p) continue
      found = true
      const files = kinds.get(id)!
      if (!back && files !== 'both' && !isPair(p)) {
        skipped.push(id)
        continue
      }
      const addedAt = addedTime(times[id])
      // 视频用核对编号时的大小和修改时间，不重新读：扫描后换过的视频不能算成这张照片的
      const video = liveVideoStamp(p)
      const known = video ? [scannedFile(p), video] : [scannedFile(p)]
      if (!add.run(id, addedAt, JSON.stringify(known), files).changes) continue
      added.push(id)
      inserted.set(id, addedAt)
      if (p.rawKey) pending.push({ id, addedAt, known, raw: p.rawKey })
    }
    if (!found) throw new ApiError(404, '照片不存在')
  })()
  if (pending.length) {
    const stamps = await Promise.all(pending.map((p) => readRaw(() => stampOf(p.raw))))
    // 补读期间扫描可能已认出照片移动，不能把新路径写回旧路径。
    const save = db.prepare('UPDATE trash SET filesAtAdd = ? WHERE photoId = ? AND addedAt = ? AND filesAtAdd = ?')
    db.transaction(() => pending.forEach((p, i) => save.run(JSON.stringify([...p.known, stamps[i]]), p.id, p.addedAt, JSON.stringify(p.known))))()
  }
  return { ...(added.length ? changed() : trashState()), added, skipped, addedAt: Object.fromEntries(inserted) }
}

/** 改垃圾桶里这些照片要删的文件。只有一种文件的不变，编号列在 skipped 里 */
export function setTrashFiles(input: { ids?: unknown; files?: unknown }): TrashState & { changed: string[]; skipped: string[] } {
  const ids = checkIds(input.ids)
  const files = checkFiles(input.files)
  if (recyclingId && ids.includes(recyclingId)) throw new ApiError(409, '正在删除这张照片，请等删除结束后再改')
  const db = getDB()
  const get = db.prepare(`${SELECT} WHERE p.id = ?`)
  // 上次没删成的原因是按原来的选择得出的，改了就不再算数。回收结果没确认的要留着，它决定能不能删
  const save = db.prepare("UPDATE trash SET deleteKind = ?, error = CASE WHEN error LIKE 'unconfirmed:%' THEN error END WHERE photoId = ?")
  const result = { changed: [] as string[], skipped: [] as string[] }
  db.transaction(() => {
    for (const id of ids) {
      const row = get.get(id) as Row | undefined
      if (!row) continue
      if (!isPair(row)) {
        result.skipped.push(id)
        continue
      }
      if (chosen(row) !== files) save.run(files, id)
      result.changed.push(id)
    }
  })()
  if (!result.changed.length && !result.skipped.length) throw new ApiError(404, '照片不在垃圾桶里')
  return { ...changed(), ...result }
}

// Windows 已接手的这一张不能再向界面报告恢复成功。尚未轮到的照片仍可恢复。
let recyclingId: string | null = null

export function putBack(input: { ids?: unknown; expected?: { addedAt: string; files: TrashFiles } }): TrashState & { undo: { ids: string[]; addedAt: Record<string, string>; files: Record<string, TrashFiles> } } {
  const ids = checkIds(input.ids)
  if (recyclingId && ids.includes(recyclingId)) throw new ApiError(409, '正在删除这张照片，请等删除结束后再恢复')
  const get = getDB().prepare('SELECT addedAt, deleteKind FROM trash WHERE photoId = ?')
  const del = getDB().prepare('DELETE FROM trash WHERE photoId = ?')
  const undo = { ids: [] as string[], addedAt: {} as Record<string, string>, files: {} as Record<string, TrashFiles> }
  getDB().transaction(() => {
    for (const id of ids) {
      const row = get.get(id) as Pick<Row, 'addedAt' | 'deleteKind'> | undefined
      if (!row) continue
      // 撤销只收回当时放进去的那一项，不能覆盖别处重新放入或换过的选项。
      const expected = input.expected
      if (expected !== undefined && (row.addedAt !== expected?.addedAt || chosen(row) !== expected.files)) continue
      undo.ids.push(id)
      undo.addedAt[id] = row.addedAt
      undo.files[id] = chosen(row)
      del.run(id)
    }
  })()
  return { ...changed(), undo }
}

export function setDefaultFiles(input: { files?: unknown }): TrashState {
  setSetting(DEFAULT_KEY, checkFiles(input.files))
  return changed()
}

type DeleteResult = Counts & { deleted: number; failed: number; cancelled: boolean }

/** 按清单逐张删除。每个文件确认进了回收站才改数据库，没删成的照片留在垃圾桶里并记下原因 */
async function deletePlan(plan: Plan, bin: Recycler, ctx: { report(done: number, total: number): void; cancelled(): boolean }): Promise<DeleteResult> {
  const db = getDB()
  const read = db.prepare(`${SELECT} WHERE p.id = ?`)
  const result: DeleteResult = { ...countKinds([]), deleted: 0, failed: 0, cancelled: false }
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
      const row = read.get(item.row.id) as Row | undefined
      // 排队期间被恢复、重新放入或换了文件，跳过这张。
      if (!row || revOf([row]) !== revOf([item.row])) continue
      let error: DeleteFailure | null
      recyclingId = row.id
      try {
        error = await deleteOne(row, item.files, bin, result)
      } finally {
        recyclingId = null
      }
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

async function deleteOne(row: Row, files: string[], bin: Recycler, counts: Counts): Promise<DeleteFailure | null> {
  const db = getDB()
  releaseTileSource(tileKey(row.id, false))
  releaseTileSource(tileKey(row.id, true))
  const gone = new Set<string>()
  let error: DeleteFailure | null = null
  const saved: FileStamp[] = row.filesAtAdd ? JSON.parse(row.filesAtAdd) : [scannedFile(row)]
  // 重扫可能已解除配对，原来要保留的文件也要查。只有已确认进回收站的文件才从快照移除。
  const current = filesOf(row)
  if (saved.some((s) => !current.includes(s.path))) return 'pair-changed'
  // 放进来之后才配上的文件没有核对过，不能只删掉原来的那一个。
  if (current.some((file) => !saved.some((s) => s.path === file))) return 'pair-changed'
  // 先查目录项属性，再核对文件和试读保留项。不能为检查而下载云端占位文件。
  for (const file of current) {
    const problem = await bin.inspect?.(file)
    if (!problem) continue
    if (!files.includes(file) && problem === 'missing') return 'keep-missing'
    if (problem !== 'missing') return problem
  }
  for (const file of current) {
    if (files.includes(file)) continue
    const stamp = await stampOf(file)
    if (stamp.failure) return stamp.failure === 'missing' ? 'keep-missing' : 'keep-unreadable'
    const expected = saved.find((s) => s.path === file)
    if (!expected || expected.fileSize !== stamp.fileSize || expected.lastModified !== stamp.lastModified) return 'keep-changed'
    try {
      const handle = await open(file, 'r')
      await handle.close()
    } catch {
      return 'keep-unreadable'
    }
  }
  // 照片进了回收站，它的视频不能不声不响留在文件夹里
  if (!row.livePhotoVideoKey && files.includes(row.storageKey)) {
    const problem = await liveProblem(row.storageKey, null, bin.inspect)
    if (problem) return problem
  }
  // 视频和照片要一起进回收站。先把每个文件都核对一遍，有一个对不上就整张不动
  const video = row.livePhotoVideoKey && files.includes(row.livePhotoVideoKey) ? row.livePhotoVideoKey : null
  if (video) {
    for (const file of files) {
      const stamp = await stampOf(file)
      const expected = saved.find((s) => s.path === file)
      if (stamp.failure) return file === video && stamp.failure === 'missing' ? 'video-missing' : stamp.failure
      if (expected?.fileSize !== stamp.fileSize || expected?.lastModified !== stamp.lastModified) return file === video ? 'video-changed' : 'changed'
    }
    // 视频还是这张照片的，也没有该归另一张同名照片
    const problem = await liveProblem(row.storageKey, video, bin.inspect)
    if (problem) return problem
    // 视频先放。放不进去时照片还在，不会只剩一段没人认领的视频
    files = [video, ...files.filter((f) => f !== video)]
  }
  for (const file of files) {
    const stamp = await stampOf(file)
    // 同一路径可能已被覆盖，或重扫后多配上了另一个文件。不能把新文件一并删掉。
    const expected = saved.find((s) => s.path === file)
    if (stamp.failure || stamp.fileSize == null || !stamp.lastModified || !expected || expected.fileSize !== stamp.fileSize || expected.lastModified !== stamp.lastModified) {
      error ??= stamp.failure ?? 'changed'
      if (file === video) break
      continue
    }
    const failure = await bin.recycle(file, { fileSize: stamp.fileSize, lastModified: stamp.lastModified }).catch(() => 'failed' as const)
    if (failure === 'cloud-only') {
      error = failure
      break
    }
    if (failure !== null) {
      // 超时、进程退出、协议错误也走这里。原文件去向不明时，连本张的下一份文件都不能再动。
      const after = await stampOf(file)
      if (failure === 'unconfirmed' || after.failure || after.fileSize !== stamp.fileSize || after.lastModified !== stamp.lastModified) {
        const name = path.basename(file)
        db.prepare('UPDATE trash SET error = ?, filesAtAdd = ? WHERE photoId = ?')
          .run('unconfirmed:' + name, JSON.stringify(saved.filter((s) => !gone.has(s.path))), row.id)
        const completed = KINDS.reduce((n, k) => n + counts[k], 0)
        throw new Error(`删除已停止，已放入回收站 ${completed} 个文件。${stoppedMessage(name)}后续文件未删除。`)
      }
      error ??= failure
      if (file === video) break
      continue
    }
    counts[kind(file)]++
    gone.add(file)
    // 照片靠自己的文件认回来，视频还原后由扫描重新核对编号。后面的文件没删成时，照片不能还标着这个视频
    if (file === video) db.prepare('UPDATE photos SET isLivePhoto = 0, livePhotoVideoKey = NULL, liveCheck = NULL WHERE id = ?').run(row.id)
    else keepDeletedFile(row.id, stamp)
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
  else if (jpgGone) await switchToRaw(row.id, error === 'cloud-only')
  if (!error) db.prepare('DELETE FROM trash WHERE photoId = ?').run(row.id)
  else db.prepare('UPDATE trash SET filesAtAdd = ? WHERE photoId = ?').run(JSON.stringify(saved.filter((s) => !gone.has(s.path))), row.id)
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
  broadcastEvent({ type: 'trash-changed' })
  broadcastEvent({ type: 'photos-changed', invalidated: true })
  broadcastEvent({ type: 'albums-changed' })
  broadcastEvent({ type: 'suggestions-changed' })
}

/**
 * 删除：登记成后台任务，与扫描等读硬盘的任务排队，不会同时进行。
 * 删哪些文件按每张照片记下的来。counts 是确认框里写的各类文件个数，只用来核对，和要删的对不上就整次不删
 */
export function startDelete(input: { rev?: unknown; ids?: unknown; counts?: unknown }, open: () => Recycler = openRecycler): { task: TaskInfo; duplicate: boolean } {
  const rows = readTrash()
  if (input.rev !== revOf(rows)) throw new ApiError(409, '垃圾桶里的照片有变化，请重新确认')
  const ids = new Set(checkIds(input.ids))
  const plan = rows.filter((r) => ids.has(r.id) && !uncertain(r)).map((row) => ({ row, files: doomed(row) })).filter((entry) => entry.files.length)
  if (!plan.length) throw new ApiError(409, '没有可删除的文件')
  const shown = (input.counts && typeof input.counts === 'object' ? input.counts : {}) as Record<string, unknown>
  const counts = countKinds(plan.flatMap((entry) => entry.files))
  if (KINDS.some((k) => shown[k] !== counts[k])) throw new ApiError(409, '确认的文件个数和要删的不一致，请刷新页面后重新确认')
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
