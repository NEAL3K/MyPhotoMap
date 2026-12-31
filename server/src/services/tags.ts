import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import type { PhotoMark } from './websocket'

/**
 * 主人给照片加的标签：photos.userTags，JSON 字符串数组，按加上的先后排；没有标签存 NULL。
 * 只存在数据库里，不写进照片文件；和自动识别的场景与物品（scene_*）没有关系。
 * 没有单独的标签表：「用过的标签」就是现在有照片在用的那些。
 */
export const MAX_TAG_LENGTH = 30

/** 只差大小写或空格的算同一个标签。界面里的同一份在 web/src/utils/photoTags.ts，由 test/tags.test.ts 比对 */
export const tagKey = (tag: string) => tag.normalize('NFC').replace(/\s+/g, '').toLowerCase()

/** 去掉两头和重复的空格；空的、超过 30 个字的返回 null */
export function cleanTag(tag: unknown): string | null {
  if (typeof tag !== 'string') return null
  const text = tag.normalize('NFC').trim().replace(/\s+/g, ' ')
  return text && [...text].length <= MAX_TAG_LENGTH ? text : null
}

export const parseTags = (json: unknown): string[] => (typeof json === 'string' && json ? JSON.parse(json) : [])
const packTags = (tags: string[]) => (tags.length ? JSON.stringify(tags) : null)

export type TagGroup = { tags: string[]; ids: string[] }
type Change = { changed: PhotoMark[]; previous: TagGroup[] }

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

/** 逐张算出新的标签并写入，全部成功或全部不改。没有变化的、已经不在库里的不算 */
function write(ids: Iterable<string>, next: (id: string, old: string[]) => string[]): Change {
  const db = getDB()
  const read = db.prepare('SELECT userTags FROM photos WHERE id = ?')
  const save = db.prepare('UPDATE photos SET userTags = ? WHERE id = ?')
  const changed: PhotoMark[] = []
  const previous = new Map<string, string[]>()
  let found = false
  db.transaction(() => {
    for (const id of ids) {
      const row = read.get(id) as { userTags: string | null } | undefined
      if (!row) continue
      found = true
      const old = parseTags(row.userTags)
      const tags = next(id, old)
      const was = JSON.stringify(old)
      if (JSON.stringify(tags) === was) continue
      save.run(packTags(tags), id)
      changed.push({ id, userTags: tags })
      const same = previous.get(was)
      if (same) same.push(id)
      else previous.set(was, [id])
    }
  })()
  if (!found) throw new ApiError(404, '照片不存在')
  return { changed, previous: [...previous].map(([tags, ids]) => ({ tags: JSON.parse(tags), ids })) }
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
  const key = tagKey(tag)
  if (!on) return write(ids, (_id, old) => old.filter((t) => tagKey(t) !== key))
  const name = usedSpelling(tag)
  return write(ids, (_id, old) => (old.some((t) => tagKey(t) === key) ? old : [...old, name]))
}

/** 把照片的标签改回给出的样子，撤销用 */
export function restoreTags(groups: unknown): Change {
  if (!Array.isArray(groups) || !groups.length) throw new ApiError(400, 'groups 必须是非空数组')
  const target = new Map<string, string[]>()
  for (const g of groups) {
    const tags = Array.isArray(g?.tags) ? g.tags.map(cleanTag) : null
    if (!tags || tags.includes(null)) throw new ApiError(400, 'tags 必须是标签数组')
    for (const id of checkIds(g.ids)) {
      if (target.has(id)) throw new ApiError(400, '同一张照片不能出现两次')
      target.set(id, tags as string[])
    }
  }
  return write(target.keys(), (id) => target.get(id)!)
}
