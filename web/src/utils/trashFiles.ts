import { ui, isEnglish } from '../composables/uiText'

/** 单张或整组在垃圾桶里用居中标记，部分成员在里面才显示张数。 */
export function trashMark(members: readonly { id: string }[], trash: { has(id: string): boolean }) {
  let count = 0
  for (const photo of members) if (trash.has(photo.id)) count++
  return count && count === members.length ? 'all' : count
}

/** 要删的文件：整张 / 只删 JPG（实况视频跟着它走）/ 只删 RAW */
export type TrashFiles = 'both' | 'jpg' | 'raw'
const KINDS = ['jpg', 'heic', 'raw', 'other', 'mov'] as const
/** mov 是实况照片的视频 */
export type FileKind = typeof KINDS[number]
export type FileCounts = Record<FileKind, number>
export const fileCounts = (of: (kind: FileKind) => number): FileCounts => Object.fromEntries(KINDS.map((k) => [k, of(k)])) as FileCounts
export const totalFiles = (counts: FileCounts) => KINDS.reduce((n, k) => n + counts[k], 0)
/** 可选的三项，按面板里从上到下的顺序 */
export const FILE_CHOICES = ['both', 'jpg', 'raw'] as const
/** 垃圾桶页和确认框里分组的先后 */
const GROUP_ORDER = ['both', 'raw', 'jpg'] as const

/** 照片同时有 JPG 和 RAW，才能只删其中一个。HEIC、PNG 等不和 RAW 配成一张 */
export const isPair = (photo: { fileKind?: string | null } | null | undefined) => photo?.fileKind === 'jpg+raw'
/** 实况视频是照片的一部分，不算另一种文件 */
export const isPairItem = (item: { kinds: FileKind[] }) => item.kinds.filter((k) => k !== 'mov').length > 1
/** 快捷键：换成只删这一种，已经是了就回到删 JPG + RAW */
export const switchFiles = (current: TrashFiles, key: 'jpg' | 'raw'): TrashFiles => current === key ? 'both' : key

export function filesLabel(files: TrashFiles): string {
  if (files === 'raw') return ui('只删 RAW')
  return files === 'jpg' ? ui('只删 JPG') : ui('删 JPG + RAW')
}
export function groupLabel(files: TrashFiles): string {
  if (files === 'both') return ui('整张删除')
  return files === 'raw' ? ui('只删 RAW，留下 JPG') : ui('只删 JPG，留下 RAW')
}
/** 放进垃圾桶前的确认框里写明之后删什么 */
export const laterText = (files: TrashFiles) =>
  files === 'both' ? '' : files === 'raw' ? ui('之后只删 RAW，JPG 留下。') : ui('之后只删 JPG，RAW 留下。')
/** 放进垃圾桶后的提示，接在「已放进垃圾桶」后面 */
export function putTail(files: TrashFiles, skipped = 0): string {
  return (files === 'both' ? '' : files === 'raw' ? ui('，之后只删 RAW') : ui('，之后只删 JPG'))
    + (skipped ? ui('，跳过 {0} 张只有一种文件的照片', skipped) : '')
}
type PhotoFile = { fileKind?: string | null; storageKey?: string | null }
/** 只有一种文件的照片是哪种：RAW、JPG，其他格式写后缀。两种都有时为空 */
export function onlyFile(photo: PhotoFile | null | undefined): string {
  if (!photo || isPair(photo)) return ''
  if (photo.fileKind === 'raw') return 'RAW'
  const ext = (photo.storageKey ?? '').split('.').pop()!.toUpperCase()
  return ext === 'JPEG' ? 'JPG' : ext
}
/** 大图里这张没有可以单独删的文件，没有放进去的原因 */
export function blockedText(photo: PhotoFile, files: 'jpg' | 'raw'): string {
  const only = onlyFile(photo)
  if ((only === 'RAW') === (files === 'raw')) return ui('这张只有 {0}，没有放进垃圾桶', only)
  return files === 'raw' ? ui('这张没有 RAW 可删，没有放进垃圾桶') : ui('这张没有 JPG 可删，没有放进垃圾桶')
}

/** 按要删的文件分组，空的组不列 */
export function groupByFiles<T>(list: T[], of: (entry: T) => TrashFiles): { files: TrashFiles; list: T[] }[] {
  return GROUP_ORDER.map((files) => ({ files, list: list.filter((entry) => of(entry) === files) })).filter((g) => g.list.length)
}

/** 这几张一共会删哪些文件。每张删什么由服务端给出（remove），这里只数个数 */
export function deletion(items: { id: string; files: TrashFiles; remove: FileKind[] }[]) {
  const count = (list: typeof items) => {
    const counts = fileCounts(() => 0)
    for (const item of list) for (const k of item.remove) counts[k]++
    return counts
  }
  const list = items.filter((item) => item.remove.length)
  return {
    ids: list.map((item) => item.id),
    counts: count(list),
    groups: groupByFiles(list, (item) => item.files).map((g) => ({ files: g.files, n: g.list.length, counts: count(g.list) })),
  }
}

/** 有几个 JPG、HEIC、RAW、其他格式和实况视频 */
export function countsText(counts: FileCounts): string {
  return [
    counts.jpg && ui('{0} 个 JPG', counts.jpg),
    counts.heic && ui('{0} 个 HEIC', counts.heic),
    counts.raw && ui('{0} 个 RAW', counts.raw),
    counts.other && ui('{0} 个其他格式文件', counts.other),
    counts.mov && ui('{0} 个实况视频', counts.mov),
  ]
    .filter(Boolean).join(isEnglish.value ? ', ' : '、')
}
/** 确认和完成删除时共用 */
export function filesText(counts: FileCounts, verb: '将' | '已' = '将'): string {
  if (isEnglish.value) return `${verb === '将' ? 'Move' : 'Moved'} ${countsText(counts)} to the Windows Recycle Bin`
  return `${countsText(counts)}${counts.other || counts.mov ? '' : ' '}${verb}放入 Windows 回收站`
}
