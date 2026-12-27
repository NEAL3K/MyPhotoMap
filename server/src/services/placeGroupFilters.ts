import { createHash } from 'node:crypto'
import { getDB } from '../db'
import { validateFilter, type PhotoFilter } from './photoFilter'

type Member = { id: string; placeGroupId: number | null }
type Move = { id: string; from: number; to: number }
type Stored = { id: number; filter: string }

// 撤销只认本次改过、地点组条件仍相同的记录。不把整本相册或筛选条件交给前端回写。
function signature(table: string, id: number, gid: number, f: PhotoFilter) {
  return createHash('sha256').update(JSON.stringify([table, id, gid, f.placeGroupScopes?.[gid]])).digest('base64url')
}

/**
 * 照片重新分组后，在填地点的事务里接回相册和忽略范围。
 * 原组还有照片时，普通的部分纠偏不改条件。整组拆开时按实际去向展开；
 * 并入已有组时按照片区分双方，不能直接把两组的筛选范围合成一个。
 */
export function moveGroupFilters(before: Map<string, Member>, after: Member[], undo?: { states: Member[]; signatures: Set<string> }) {
  const db = getDB()
  const exists = db.prepare('SELECT 1 FROM place_groups WHERE id = ?')
  const alive = new Map<number, boolean>()
  function groupExists(id: number) {
    if (!alive.has(id)) alive.set(id, !!exists.get(id))
    return alive.get(id)
  }
  const originals = new Map(undo?.states.map(s => [s.id, s.placeGroupId]))
  const moves: Move[] = [], returning: Move[] = []
  for (const { id, placeGroupId: to } of after) {
    if (to == null) continue
    // 清除手动坐标时可能暂时没有目标组。撤销时从原来的空组编号接回。
    const original = originals.get(id)
    const from = before.get(id)?.placeGroupId ?? original
    if (from == null || from === to) continue
    if (!groupExists(from)) moves.push({ id, from, to })
    else if (original != null && !groupExists(original)) returning.push({ id, from, to })
  }
  const signatures: string[] = []
  let albumsChanged = false
  if (!moves.length && !returning.length) return { signatures, albumsChanged }

  const touched = new Set([...moves, ...returning].flatMap(m => [m.from, m.to]))
  const returningGroups = new Set(returning.map(m => m.from))
  const members = new Map<number, string[]>()
  const rows = db.prepare('SELECT id, placeGroupId FROM photos WHERE placeGroupId IN (SELECT value FROM json_each(?)) ORDER BY id')
    .iterate(JSON.stringify([...touched])) as Iterable<{ id: string; placeGroupId: number }>
  for (const { id, placeGroupId: gid } of rows) {
    if (!members.has(gid)) members.set(gid, [])
    members.get(gid)!.push(id)
  }

  for (const table of ['albums', 'dismissed_suggestions'] as const) {
    const filters = db.prepare(`SELECT id, filter FROM ${table} WHERE filter LIKE '%"placeGroupIds"%'`).all() as Stored[]
    const save = db.prepare(`UPDATE ${table} SET filter = ?${table === 'albums' ? ', updatedAt = ?' : ''} WHERE id = ?`)
    for (const row of filters) {
      let f: PhotoFilter
      try { f = validateFilter(JSON.parse(row.filter)) } catch { continue } // 不覆盖损坏的旧记录
      const selected = f.placeGroupIds
      if (!selected?.some(id => touched.has(id))) continue
      // 分组逐一比对，允许用户在纠偏后增删其他地点条件。撤销部分移动时，
      // 原组条件从未迁移，照片回到该组就会自然命中。
      const restoring = new Set<number>()
      if (undo) {
        for (const gid of selected) {
          if (returningGroups.has(gid) && undo.signatures.has(signature(table, row.id, gid, f))) restoring.add(gid)
        }
        if (!restoring.size && !moves.some(m => selected.includes(m.from))) continue
      }
      const changes = restoring.size ? [...moves, ...returning.filter(m => restoring.has(m.from))] : moves
      const next = remap(f, changes, members)
      const json = JSON.stringify(next)
      if (json === JSON.stringify(f)) continue
      if (table === 'albums') {
        save.run(json, new Date().toISOString(), row.id)
        albumsChanged = true
      } else save.run(json, row.id)
      if (!undo) {
        for (const gid of next.placeGroupIds ?? []) {
          if (touched.has(gid)) signatures.push(signature(table, row.id, gid, next))
        }
      }
    }
  }
  return { signatures, albumsChanged }
}

function remap(f: PhotoFilter, changes: Move[], members: Map<number, string[]>) {
  const from = new Map(changes.map(m => [m.id, m.from]))
  const targets = new Map<number, Set<number>>()
  for (const m of changes) {
    if (!targets.has(m.from)) targets.set(m.from, new Set())
    targets.get(m.from)!.add(m.to)
  }
  const selected = new Set(f.placeGroupIds)
  const scopes = new Map([...selected].map(id => [id, f.placeGroupScopes?.[id] && new Set(f.placeGroupScopes[id])]))
  const groups = new Set<number>()
  const nextScopes: Record<number, string[]> = {}
  // 原有顺序优先，同一目标只写一次。未受影响的编号（包括其他已失效的条件）原样保留。
  const affected = new Set(changes.flatMap(m => [m.from, m.to]))
  for (const id of selected) {
    if (!affected.has(id)) {
      groups.add(id)
      if (f.placeGroupScopes?.[id]) nextScopes[id] = f.placeGroupScopes[id]
      continue
    }
    for (const gid of [id, ...(targets.get(id) ?? [])]) {
      if (groups.has(gid)) continue
      const all = members.get(gid) ?? []
      const keep = all.filter(photo => {
        const old = from.get(photo) ?? gid
        return selected.has(old) && (scopes.get(old)?.has(photo) ?? true)
      })
      if (!keep.length) continue
      groups.add(gid)
      if (keep.length !== all.length) nextScopes[gid] = keep
    }
  }
  // 没有可迁移的照片不能删掉最后一个地点条件，否则其他条件会匹配到整库。
  if (!groups.size) return f
  return validateFilter({ ...f, placeGroupIds: [...groups], placeGroupScopes: nextScopes })
}
