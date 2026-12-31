import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import type { PhotoMark } from './websocket'
import { tagKey, uniqueTags } from './filterDefs'
export { tagKey }

/**
 * 主人给照片加的标签：photos.userTags，JSON 字符串数组，按加上的先后排；没有标签存 NULL。
 * 只存在数据库里，不写进照片文件；和自动识别的场景与物品（scene_*）没有关系。
 * 没有单独的标签表：「用过的标签」就是现在有照片在用的那些。
 */
export const MAX_TAG_LENGTH = 30

/** 去掉两头和重复的空格；空的、超过 30 个字的返回 null */
export function cleanTag(tag: unknown): string | null {
  if (typeof tag !== 'string') return null
  const text = tag.normalize('NFC').trim().replace(/\s+/g, ' ')
  return text && [...text].length <= MAX_TAG_LENGTH ? text : null
}

export const parseTags = (json: unknown): string[] => (typeof json === 'string' && json ? JSON.parse(json) : [])
const packTags = (tags: string[]) => (tags.length ? JSON.stringify(tags) : null)

/** 由合并事务调用。RAW 行仍在库里，已有写法就是它自己的写法，无需为每个标签再查全库。 */
export function mergeRawTags(jpegId: string, rawTags: string | null) {
  if (!rawTags) return
  const db = getDB()
  const current = db.prepare('SELECT userTags FROM photos WHERE id = ?').pluck().get(jpegId)
  const merged = packTags(uniqueTags([...parseTags(current), ...parseTags(rawTags)]))
  if (merged !== current) db.prepare('UPDATE photos SET userTags = ? WHERE id = ?').run(merged, jpegId)
}

export type TagGroup = { tag: string; tags: string[]; ids: string[] }
type Change = { changed: PhotoMark[]; previous: TagGroup[] }
type Edit = { tag: string; on: boolean; before?: string[] }

/** 库里已经有的写法；刚删除、还能还原的照片用过的也算，还原后不会变成两个标签 */
function usedSpelling(tag: string): string {
  const db = getDB()
  const key = tagKey(tag)
  for (const table of ['photos', 'deleted_photos']) {
    const used = db.prepare(`SELECT DISTINCT t.value FROM ${table} p, json_each(p.userTags) t`).pluck().all() as string[]
    const same = used.find((u) => u === tag) ?? used.find((u) => tagKey(u) === key)
    if (same) return same
  }
  return tag
}

/** 撤销去掉标签时，把它插回仍在的前一个标签后面。其他标签按当前顺序保留。 */
function insertAt(current: string[], before: string[], key: string) {
  const positions = new Map(current.map((name, i) => [tagKey(name), i]))
  let at = 0
  for (const name of before) {
    const previous = tagKey(name)
    if (previous === key) break
    const i = positions.get(previous)
    if (i !== undefined) at = i + 1
  }
  return at
}

/** 逐张核对这一个标签的状态，只有实际改变的照片才写入和通知。 */
function write(ids: Iterable<string>, edit: (id: string) => Edit, undo = false): Change {
  const db = getDB()
  const read = db.prepare('SELECT userTags FROM photos WHERE id = ?')
  const save = db.prepare('UPDATE photos SET userTags = ? WHERE id = ?')
  const changed: PhotoMark[] = []
  const previous = new Map<string, TagGroup>()
  const spellings = new Map<string, string>()
  let found = false
  db.transaction(() => {
    for (const id of ids) {
      const row = read.get(id) as { userTags: string | null } | undefined
      if (!row) continue
      found = true
      const old = parseTags(row.userTags)
      const { tag, on, before } = edit(id)
      const key = tagKey(tag)
      const index = old.findIndex(t => tagKey(t) === key)
      if (on === (index >= 0)) continue
      // 另一窗口去掉后换了写法重新加上的，也不撤销。
      if (undo && !on && old[index] !== tag) continue
      const tags = [...old]
      let name = old[index]
      if (on) {
        name = spellings.get(key) ?? usedSpelling(tag)
        spellings.set(key, name)
        tags.splice(before ? insertAt(old, before, key) : old.length, 0, name)
      } else tags.splice(index, 1)
      save.run(packTags(tags), id)
      changed.push({ id, userTags: tags })
      const was = JSON.stringify([name, old])
      const same = previous.get(was)
      if (same) same.ids.push(id)
      else previous.set(was, { tag: name, tags: old, ids: [id] })
    }
  })()
  if (!found && !undo) throw new ApiError(404, '照片不存在')
  return { changed, previous: [...previous.values()] }
}

const checkIds = (ids: unknown): Set<string> => {
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string')) throw new ApiError(400, 'ids 必须是非空字符串数组')
  return new Set(ids)
}

/** 给一张或很多张照片加上（on）或去掉一个标签。previous 是改了的照片各自原来的标签，传给 restoreTags 就是撤销 */
export function setTag(rawIds: unknown, rawTag: unknown, on: unknown): Change {
  const ids = checkIds(rawIds)
  const tag = cleanTag(rawTag)
  if (!tag) throw new ApiError(400, `标签必须是 1 到 ${MAX_TAG_LENGTH} 个字`)
  if (typeof on !== 'boolean') throw new ApiError(400, 'on 必须是 true 或 false')
  return write(ids, () => ({ tag, on }))
}

/** 原来有这个标签就补回，原来没有就去掉。原列表只用来判断当时的状态和位置。 */
export function restoreTags(groups: unknown): Change {
  if (!Array.isArray(groups) || !groups.length) throw new ApiError(400, 'groups 必须是非空数组')
  const target = new Map<string, Edit>()
  for (const g of groups) {
    const tag = cleanTag(g?.tag)
    const tags: (string | null)[] | null = Array.isArray(g?.tags) ? g.tags.map(cleanTag) : null
    if (!tag || !tags || tags.includes(null)) throw new ApiError(400, '撤销需要标签和原来的标签列表')
    const before = tags as string[]
    const key = tagKey(tag)
    const on = before.some(t => tagKey(t) === key)
    const edit = { tag, on, before }
    for (const id of checkIds(g.ids)) {
      if (target.has(id)) throw new ApiError(400, '同一张照片不能出现两次')
      target.set(id, edit)
    }
  }
  return write(target.keys(), id => target.get(id)!, true)
}
