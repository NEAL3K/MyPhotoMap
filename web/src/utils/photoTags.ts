/** 主人加的标签在界面里的规则。存取在服务端 server/src/services/tags.ts，两边的 tagKey 由 server/test/tags.test.ts 比对 */
export const MAX_TAG_LENGTH = 30

/** 只差大小写或空格的算同一个标签 */
export const tagKey = (tag: string) => tag.normalize('NFC').replace(/\s+/g, '').toLowerCase()

type Tagged = { userTags?: string[] }
export type TagCount = { name: string; count: number }

/** 这些照片用到的标签各有几张，用得多的排前面，一样多按名称 */
export function countTags(photos: Iterable<Tagged>): TagCount[] {
  const counts = new Map<string, number>()
  for (const p of photos) for (const tag of p.userTags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
}
