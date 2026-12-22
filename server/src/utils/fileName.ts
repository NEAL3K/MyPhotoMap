/**
 * 按文件名搜索的唯一匹配规则：只看路径的最后一段（含扩展名），不分大小写，按普通文字“包含”匹配
 * （% _ \ 等没有通配含义）。SQL（db.ts 注册的 file_name / file_name_contains）与分面计数共用
 */
export function fileNameOf(storageKey: string | null | undefined): string {
  if (!storageKey) return ''
  return storageKey.slice(Math.max(storageKey.lastIndexOf('/'), storageKey.lastIndexOf('\\')) + 1)
}

/** lowerNeedle 必须已经转成小写 */
export function fileNameContains(storageKey: string | null | undefined, lowerNeedle: string): boolean {
  return fileNameOf(storageKey).toLowerCase().includes(lowerNeedle)
}
