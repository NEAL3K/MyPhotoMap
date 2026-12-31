/** 主人加的标签在界面里的规则。存取在服务端 server/src/services/tags.ts，两边的 tagKey 由 server/test/tags.test.ts 比对 */
export const MAX_TAG_LENGTH = 30

/** 只差大小写或空格的算同一个标签。输入和相册筛选要即时判断，服务端见 services/filterDefs.ts。 */
export const tagKey = (tag: string) => tag.normalize('NFC').replace(/\s+/g, '').toLowerCase()

/** 保留第一次出现的写法和顺序，已有条件和现在的标签不会列出两遍。 */
export function uniqueTags(tags: string[]) {
  const seen = new Set<string>()
  return tags.filter(tag => {
    const key = tagKey(tag)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

type Tagged = { userTags?: string[] }
export type TagCount = { name: string; count: number }

/** 这些照片用到的标签各有几张，用得多的排前面，一样多按名称 */
export function countTags(photos: Iterable<Tagged>): TagCount[] {
  const counts = new Map<string, TagCount>()
  for (const p of photos) {
    if (!p.userTags?.length) continue
    for (const name of uniqueTags(p.userTags)) {
      const key = tagKey(name)
      const entry = counts.get(key)
      if (entry) entry.count++
      else counts.set(key, { name, count: 1 })
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
}
