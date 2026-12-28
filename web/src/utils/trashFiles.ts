import { ui, isEnglish } from '../composables/uiText'
export type TrashFiles = 'both' | 'jpg' | 'raw' | 'none'
export type FileKey = 'jpg' | 'raw'
export type FileKind = FileKey | 'other'

export const isDeleted = (choice: TrashFiles, key: FileKey) => choice === 'both' || choice === key
export function toggleFile(choice: TrashFiles, key: FileKey): TrashFiles {
  if (choice === 'both') return key === 'jpg' ? 'raw' : 'jpg'
  if (choice === 'none') return key
  return choice === key ? 'none' : 'both'
}

export function deletion(items: { id: string; kinds: FileKind[]; uncertain?: boolean }[], choice: TrashFiles) {
  const counts = { jpg: 0, raw: 0, other: 0 }
  const ids: string[] = []
  const kinds = new Set<FileKind>()
  for (const item of items) {
    if (item.uncertain) continue
    const matched = item.kinds.filter((k) => choice === 'both' || k === choice || (k === 'other' && choice === 'jpg'))
    if (matched.length) ids.push(item.id)
    for (const k of matched) {
      counts[k]++
      kinds.add(k)
    }
  }
  return { ids, kinds: [...kinds], counts }
}

/** 确认和完成删除时共用：有几个 JPG、几个 RAW、几个其他格式 */
export function filesText(counts: { jpg: number; raw: number; other: number }, verb: '将' | '已' = '将'): string {
  const parts = [counts.jpg && ui('{0} 个 JPG', counts.jpg), counts.raw && ui('{0} 个 RAW', counts.raw), counts.other && ui('{0} 个其他格式文件', counts.other)].filter(Boolean)
  if (isEnglish.value) return `${verb === '将' ? 'Move' : 'Moved'} ${parts.join(', ')} to the Windows Recycle Bin`
  return `${parts.join('、')}${counts.other ? '' : ' '}${verb}放入 Windows 回收站`
}
