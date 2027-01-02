/** 读取已发布的对照组并应用人工忽略记录。这里不启动扫描、推理或重新配对。 */
import { currentDatabaseId, getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { createLimiter } from '../utils/concurrency'
import { ContentError, digestOf } from './fileContent'
import { librarySnapshot } from './compareLibrary'

type Row = { id: string; path: string }
const NOT_IN_TRASH = 'NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId = p.id)'

function rowOf(id: string): Row | undefined {
  return getDB().prepare(`SELECT p.id, p.storageKey AS path FROM photos p WHERE p.id = ? AND ${NOT_IN_TRASH}`).get(id) as Row | undefined
}

// ---------- 忽略 ----------

type Ignored = { photoA: string; photoB: string; digestA: string; digestB: string; ignoredAt: string }

const readId = (v: unknown): string => {
  if (typeof v !== 'string' || !v) throw new ApiError(400, '请求格式不正确')
  return v
}

/** 忽略一对。digests 是界面上显示的那次结果里的，文件已经变了就不记 */
export async function ignorePair(body: { a?: unknown; b?: unknown; digestA?: unknown; digestB?: unknown }): Promise<void> {
  const a = readId(body.a)
  const b = readId(body.b)
  if (a === b) throw new ApiError(400, '请求格式不正确')
  const db = getDB()
  const [rowA, rowB] = [rowOf(a), rowOf(b)]
  if (!rowA || !rowB) throw new ApiError(404, '照片不存在')
  let now: string[]
  try {
    now = await Promise.all([rowA, rowB].map((r) => digestOf(r.path, { fresh: true })))
  } catch (e) {
    if (e instanceof ContentError) throw new ApiError(409, '文件已更改或无法读取，请等待图库更新')
    throw e
  }
  // 读文件的时候照片可能被移走或删掉
  if (!db.open || db !== getDB() || now[0] !== body.digestA || now[1] !== body.digestB || rowOf(a)?.path !== rowA.path || rowOf(b)?.path !== rowB.path) {
    throw new ApiError(409, '文件已更改或无法读取，请等待图库更新')
  }
  const [first, second] = a < b ? [[a, now[0]], [b, now[1]]] : [[b, now[1]], [a, now[0]]]
  getDB()
    .prepare('INSERT OR REPLACE INTO compare_ignored (photoA, photoB, digestA, digestB, ignoredAt) VALUES (?, ?, ?, ?, ?)')
    .run(first[0], second[0], first[1], second[1], new Date().toISOString())
}

/** 找回 */
export function restorePair(body: { a?: unknown; b?: unknown }): void {
  const [a, b] = [readId(body.a), readId(body.b)].sort()
  const { changes } = getDB().prepare('DELETE FROM compare_ignored WHERE photoA = ? AND photoB = ?').run(a, b)
  if (!changes) throw new ApiError(404, '这一对已不在已忽略里')
}

const verifySlot = createLimiter(16)

export function compareView() {
  const database = currentDatabaseId()
  const ignored = getDB().prepare('SELECT * FROM compare_ignored').all() as Ignored[]
  const data = librarySnapshot(ignored)
  if (!data) return { database, ignoredCount: ignored.length, run: null }
  const { files } = data
  const canonical = new Map<string, string>()
  for (const [id, f] of Object.entries(files)) {
    if (!canonical.has(id)) canonical.set(id, id)
    f.aliases = f.aliases.filter(alias => files[alias])
    for (const alias of f.aliases) canonical.set(alias, id)
  }
  const blocked = new Map<string, Set<string>>()
  const excluded: [string, string][] = []
  function block(a: string, b: string) {
    if (!blocked.has(a)) blocked.set(a, new Set())
    blocked.get(a)!.add(b)
  }
  for (const r of ignored) {
    if (files[r.photoA]?.digest !== r.digestA || files[r.photoB]?.digest !== r.digestB) continue
    const a = canonical.get(r.photoA)!
    const b = canonical.get(r.photoB)!
    if (a === b || blocked.get(a)?.has(b)) continue
    block(a, b)
    block(b, a)
    excluded.push([a, b])
  }
  // 只有再也找不到可核对对象时才隐藏一个成员，并且不展开所有组合。
  function visible(group: string[]) {
    const ids = group.filter(id => files[id])
    return ids.filter(id => {
      const skip = blocked.get(id)
      return ids.length > 1 && (!skip || skip.size < ids.length - 1 || ids.some(other => other !== id && !skip.has(other)))
    })
  }
  const exact = data.exact.map(visible).filter(g => g.length)
  const similar = data.similar.map(visible).filter(g => new Set(g.map(id => files[id].digest)).size > 1)
  const used = new Set([...exact.flat(), ...similar.flat()])
  for (const id of used) for (const alias of files[id].aliases) used.add(alias)
  for (const id of Object.keys(files)) if (!used.has(id)) delete files[id]
  return { database, ignoredCount: excluded.length, run: { ...data, exact, similar, excluded } }
}

export type IgnoredPair = { a: string; b: string; digestA: string; digestB: string; exact: boolean }

/** 已忽略的照片对，最近忽略的在前；照片不在了或内容变了的不列 */
export async function ignoredPairs(): Promise<IgnoredPair[]> {
  const rows = getDB().prepare('SELECT * FROM compare_ignored ORDER BY ignoredAt DESC, photoA, photoB').all() as Ignored[]
  const out = await Promise.all(rows.map(async (r): Promise<IgnoredPair | null> => {
    const checks = await Promise.all([[r.photoA, r.digestA], [r.photoB, r.digestB]].map(([id, digest]) => verifySlot(async () => {
      const row = rowOf(id)
      if (!row) return false
      try {
        return (await digestOf(row.path)) === digest
      } catch {
        return false
      }
    })))
    return checks.every(Boolean) ? { a: r.photoA, b: r.photoB, digestA: r.digestA, digestB: r.digestB, exact: r.digestA === r.digestB } : null
  }))
  return out.filter((x) => x !== null)
}
