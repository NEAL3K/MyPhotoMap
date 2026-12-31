/**
 * iPhone 的实况照片：一个 HEIC 或 JPG，加一个同名的 MOV。
 * 只凭文件名不能算一对（iPhone 编号到 9999 会从头开始，备份软件也会改名），还要核对苹果写在两个文件里的编号。
 * 编号不一样、有一边读不到，都不配对，那个 MOV 当作没看见。
 */
import path from 'node:path'
import { open, readdir } from 'node:fs/promises'
import { exiftool } from 'exiftool-vendored'
import { getDB } from '../db'
import { stampOf, type FileStamp } from './deletedPhotos'
import { stemKey } from './raw'
import type { RecycleOutcome } from './recycleBin'
import { pathCompareKey } from '../utils/folderPath'

const VIDEO = /\.mov$/i
const STILL = /\.(heic|jpe?g)$/i
export const isLiveVideoPath = (p: string): boolean => VIDEO.test(p)

/** 同一文件夹里同名的照片和 MOV，都按先后排好：HEIC 在前，一个 MOV 只归排在最前面、编号对得上的那张 */
export type LiveGroup = { photos: string[]; videos: string[] }

/** 只有同名 MOV 在旁边的照片才列出来：照片路径 → 它所在的一组。没有 MOV 的图库什么都不做 */
export function liveGroups(files: string[]): Map<string, LiveGroup> {
  const byStem = new Map<string, LiveGroup>()
  for (const f of files) {
    if (!VIDEO.test(f)) continue
    const key = stemKey(f)
    const group = byStem.get(key)
    if (group) group.videos.push(f)
    else byStem.set(key, { photos: [], videos: [f] })
  }
  const groups = new Map<string, LiveGroup>()
  if (!byStem.size) return groups
  for (const f of files) {
    const group = STILL.test(f) ? byStem.get(stemKey(f)) : undefined
    if (!group) continue
    group.photos.push(f)
    groups.set(f, group)
  }
  const heicFirst = (p: string) => Number(!/\.heic$/i.test(p))
  for (const g of new Set(groups.values())) {
    g.photos.sort((a, b) => heicFirst(a) - heicFirst(b) || (a < b ? -1 : 1))
    g.videos.sort()
  }
  return groups
}

const asId = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null)

/** 苹果写在文件里的编号。null 是文件里没有；undefined 是这次读不到（被占用、没有权限），以后还要再读 */
export async function readContentId(file: string): Promise<string | null | undefined> {
  const native = path.normalize(file)
  try {
    await (await open(native, 'r')).close()
    // 不加 -fast：iPhone 的 MOV 把这些信息写在文件末尾
    const tags = (await exiftool.readRaw(native, { readArgs: ['-G1', '-ContentIdentifier'] })) as Record<string, unknown>
    return asId(Object.entries(tags).find(([name]) => name.endsWith(':ContentIdentifier'))?.[1])
  } catch {
    return undefined
  }
}

/** photos 表里和实况有关的几列。liveCheck 是上次核对时这一组文件的名称、大小、修改时间，没变就不重读编号 */
export type LiveState = { isLivePhoto: number; livePhotoVideoKey: string | null; liveCheck: string | null }
export const NOT_LIVE: LiveState = { isLivePhoto: 0, livePhotoVideoKey: null, liveCheck: null }
type CheckedFile = [name: string, fileSize: number, lastModified: string]

const beside = (photo: string, name: string) => photo.slice(0, photo.lastIndexOf('/') + 1) + name

/**
 * 这张照片现在有没有视频。old 是库里原来记的；ownId 是扫描时已经读到的照片编号，不给就在需要时读。
 * unreadable：旁边没有列出 MOV 时，原来那个是不是暂时读不到（不能当成没了）
 */
export async function liveStateOf(
  photo: string,
  group: LiveGroup | undefined,
  old: LiveState | undefined,
  unreadable: (file: string) => boolean,
  ownId?: string | null,
): Promise<LiveState> {
  if (!group) {
    const video = old?.livePhotoVideoKey
    return video && stemKey(video) === stemKey(photo) && unreadable(video) ? old! : NOT_LIVE
  }
  const stamps = await Promise.all([...group.photos, ...group.videos].map(stampOf))
  // 原来的视频只是暂时读不到：保持原样。删除前还会核对，不会误删
  const before = stamps.find((s) => s.path === old?.livePhotoVideoKey)
  if (before?.failure && before.failure !== 'missing') return old!
  const checked = stamps.flatMap((s): CheckedFile[] => (s.failure ? [] : [[path.posix.basename(s.path), s.fileSize!, s.lastModified!]]))
  const liveCheck = JSON.stringify(checked)
  if (old?.liveCheck === liveCheck) {
    // 整个文件夹搬过家：文件没变，只换路径
    const video = old.livePhotoVideoKey && beside(photo, path.posix.basename(old.livePhotoVideoKey))
    return { isLivePhoto: Number(!!video), livePhotoVideoKey: video || null, liveCheck }
  }
  // 有文件这次读不到时不记下这次核对，下次扫描再读
  let complete = stamps.every((s) => !s.failure || s.failure === 'missing')
  const idOf = async (file: string) => {
    const id = await readContentId(file)
    if (id === undefined) complete = false
    return id
  }
  const id = ownId !== undefined ? asId(ownId) : await idOf(photo)
  let found: string | null = null
  if (id) {
    // 同名的 HEIC 和 JPG 编号也可能一样（导出过一份）：视频只归排在前面的那张
    let taken = false
    for (const other of group.photos.slice(0, group.photos.indexOf(photo))) {
      const otherId = await idOf(other)
      taken ||= otherId === id || otherId === undefined
    }
    if (!taken) for (const video of group.videos) if ((await idOf(video)) === id) { found = video; break }
  }
  return { isLivePhoto: Number(!!found), livePhotoVideoKey: found, liveCheck: complete ? liveCheck : null }
}

export const sameLiveState = (a: LiveState, b: LiveState): boolean =>
  a.isLivePhoto === b.isLivePhoto && a.livePhotoVideoKey === b.livePhotoVideoKey && a.liveCheck === b.liveCheck

/** 配对时视频的大小和修改时间。放进垃圾桶时记下它，之后换过的视频对不上，不会被删 */
export function liveVideoStamp(row: Pick<LiveState, 'livePhotoVideoKey' | 'liveCheck'>): FileStamp | null {
  if (!row.livePhotoVideoKey) return null
  const name = path.posix.basename(row.livePhotoVideoKey)
  const [, fileSize = null, lastModified = null] = (JSON.parse(row.liveCheck || '[]') as CheckedFile[]).find((f) => f[0] === name) ?? []
  return { path: row.livePhotoVideoKey, fileSize, lastModified }
}

export type LiveProblem = 'cloud-only' | 'missing' | 'video-changed' | 'video-new' | 'video-taken' | 'video-unreadable' | 'photo-unreadable' | 'other-unreadable'

/**
 * 删除照片前核对视频归谁，可以删时返回 null。video 是库里配好、要一起删的视频；null 是没有配对，这时看旁边有没有漏掉的视频。
 * 重新列一次文件夹，按扫描的规则（liveGroups）判断。「读不到」不等于「不一样」：读不到就不删。
 * inspect 先查文件是不是只在云端，不能为了读编号去下载它
 */
export async function liveProblem(
  photo: string,
  video: string | null,
  inspect?: (file: string) => Promise<RecycleOutcome>,
): Promise<LiveProblem | null> {
  if (!STILL.test(photo)) return null
  let files: string[]
  try {
    const entries = await readdir(path.normalize(beside(photo, '')), { withFileTypes: true })
    files = entries.filter((e) => !e.isDirectory()).map((e) => beside(photo, e.name)).filter((f) => stemKey(f) === stemKey(photo))
  } catch (error) {
    return !video && (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'video-unreadable'
  }
  const group = [...liveGroups(files).values()][0]
  const own = group ? group.photos.findIndex((p) => pathCompareKey(p) === pathCompareKey(photo)) : -1
  // 照片或视频刚刚不见了。没有配对的照片由后面逐个删除时报「找不到文件」
  if (own < 0) return video ? 'missing' : null

  type Read = { id: string | null; problem?: undefined } | { id?: undefined; problem: LiveProblem }
  const read = async (file: string, unreadable: LiveProblem): Promise<Read> => {
    const state = await inspect?.(file)
    if (state === 'missing') return { id: null }
    if (state) return { problem: state === 'cloud-only' ? state : unreadable }
    const id = await readContentId(file)
    return id === undefined ? { problem: unreadable } : { id }
  }

  if (!video) {
    const owner = getDB().prepare('SELECT 1 FROM photos WHERE livePhotoVideoKey = ? COLLATE NOCASE')
    // 已经归另一张照片的，不是漏掉的
    const strays = group.videos.filter((file) => !owner.get(file))
    if (!strays.length) return null
    // 照片里没有编号就不可能是实况照片，旁边的视频读不读得到都和它无关
    const { id, problem } = await read(photo, 'photo-unreadable')
    if (problem || !id) return problem ?? null
    let found = false
    for (const file of strays) {
      const clip = await read(file, 'video-unreadable')
      if (clip.problem) return clip.problem
      found ||= clip.id === id
    }
    if (!found) return null
    // 排在前面的同名照片编号也相同时，视频归它，哪怕它坏了、没能入库。这张可以单独删
    for (const file of group.photos.slice(0, own)) {
      const other = await read(file, 'other-unreadable')
      if (other.problem) return other.problem
      if (other.id === id) return null
    }
    return 'video-new'
  }

  const mine = await read(photo, 'photo-unreadable')
  if (mine.problem) return mine.problem
  const clip = await read(video, 'video-unreadable')
  if (clip.problem) return clip.problem
  if (!mine.id || mine.id !== clip.id) return 'video-changed'
  // 排在前面的同名照片编号也相同时，重新扫描后视频归它。排在后面的不影响
  for (const file of group.photos.slice(0, own)) {
    const other = await read(file, 'other-unreadable')
    if (other.problem) return other.problem
    if (other.id === mine.id) return 'video-taken'
  }
  return null
}
