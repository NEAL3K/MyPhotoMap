import { createHash } from 'node:crypto'
import { getDB } from '../db'
import { validateFilter, type PhotoFilter } from './photoFilter'

type Member = { id: string; placeGroupId: number | null }
type Move = { id: string; from: number; to: number }
type Stored = { id: number; filter: string }

// 按纠偏前的组和成员规则判断这张照片是否属于原条件。不能用今天的成员数推断是否自动收录。
function groupMembership(f: PhotoFilter) {
  const selected = new Set(f.placeGroupIds)
  const scopes = new Map([...selected].map(id => {
    const scope = f.placeGroupScopes?.[id]
    return [id, scope && new Set(Array.isArray(scope) ? scope : scope.exclude)]
  }))
  const open = (gid: number) => selected.has(gid) && !Array.isArray(f.placeGroupScopes?.[gid])
  function includes(gid: number, photo: string) {
    if (!selected.has(gid)) return false
    const ids = scopes.get(gid)
    if (!ids) return true
    return open(gid) ? !ids.has(photo) : ids.has(photo)
  }
  return { selected, open, includes }
}

type Scope = NonNullable<PhotoFilter['placeGroupScopes']>[number]
type Change = {
  table: 'albums' | 'dismissed_suggestions'
  id: number
  // 只保留需要接回的组。下标 -1 表示原来没选，缺少 scope 表示整组自动收录。
  before: { gid: number; index: number; scope?: Scope }[]
  check: number[]
  expected: string
}
export type FilterUndo = { changes: Change[]; anchors: [number, string][] }

// 未选、整组、指定成员、排除成员是四种不同条件，与当前有几张照片无关。
function range(f: PhotoFilter, gid: number) {
  return f.placeGroupIds?.includes(gid) ? f.placeGroupScopes?.[gid] ?? true : false
}

function fingerprint(f: PhotoFilter, groups: number[]) {
  const ranges = groups.map(gid => range(f, gid))
  return createHash('sha256').update(JSON.stringify(ranges)).digest('base64url')
}

function readFilter(row: Stored | undefined) {
  if (!row) return
  try { return validateFilter(JSON.parse(row.filter)) } catch { return } // 不覆盖损坏的旧记录
}

function saveFilter(table: Change['table'], id: number, filter: PhotoFilter) {
  const db = getDB()
  const json = JSON.stringify(filter)
  if (table === 'albums') db.prepare('UPDATE albums SET filter = ?, updatedAt = ? WHERE id = ?').run(json, new Date().toISOString(), id)
  else db.prepare('UPDATE dismissed_suggestions SET filter = ? WHERE id = ?').run(json, id)
}

/**
 * 照片重新分组后，在填地点的事务里接回相册和忽略范围。
 * 原组还有照片时，普通的部分纠偏不改条件。整组拆开时按实际去向展开；
 * 并入已有组时按照片区分双方，不能直接把两组的筛选范围合成一个。
 */
export function moveGroupFilters(before: Map<string, Member>, after: Member[]) {
  const db = getDB()
  const exists = db.prepare('SELECT 1 FROM place_groups WHERE id = ?')
  const alive = new Map<number, boolean>()
  function groupExists(id: number) {
    if (!alive.has(id)) alive.set(id, !!exists.get(id))
    return alive.get(id)
  }
  const undo: FilterUndo = { changes: [], anchors: [] }
  const moves: Move[] = [], partial: Move[] = []
  const touched = new Set<number>()
  for (const { id, placeGroupId: to } of after) {
    const from = before.get(id)?.placeGroupId
    if (from == null || from === to) continue
    // 无 GPS 照片清掉手动坐标后没有去向，条件还指向旧编号。撤销也要接到重建的组。
    if (to == null) {
      if (!groupExists(from)) touched.add(from)
      continue
    }
    touched.add(from)
    touched.add(to)
    if (!groupExists(from)) moves.push({ id, from, to })
    else partial.push({ id, from, to })
  }
  let albumsChanged = false
  if (!touched.size) return { undo, albumsChanged }

  const leaving = new Map(partial.map(m => [m.id, m.from]))
  const members = new Map<number, string[]>()
  const rows = db.prepare('SELECT id, placeGroupId FROM photos WHERE placeGroupId IN (SELECT value FROM json_each(?)) ORDER BY id')
    .iterate(JSON.stringify([...touched])) as Iterable<{ id: string; placeGroupId: number }>
  for (const { id, placeGroupId: gid } of rows) {
    if (!members.has(gid)) members.set(gid, [])
    members.get(gid)!.push(id)
  }

  for (const table of ['albums', 'dismissed_suggestions'] as const) {
    const filters = db.prepare(`SELECT id, filter FROM ${table} WHERE filter LIKE '%"placeGroupIds"%'`).all() as Stored[]
    for (const row of filters) {
      const f = readFilter(row)
      if (!f?.placeGroupIds?.some(id => touched.has(id))) continue
      const membership = groupMembership(f)
      const { selected } = membership
      const follow = new Set<number>()
      for (const gid of selected) {
        // 上次并组后，条件可能只收录组里的一部分。这个范围整体移走，等同于原组变空。
        const scope = f.placeGroupScopes?.[gid]
        if (Array.isArray(scope) && scope.every(photo => leaving.get(photo) === gid)) follow.add(gid)
      }
      const changes = [...moves]
      for (const move of partial) {
        const targetOnly = selected.has(move.to) && !membership.includes(move.from, move.id)
        if (follow.has(move.from) || targetOnly) changes.push(move)
      }
      const next = changes.length ? remap(f, changes, members, membership) : f
      const ids = f.placeGroupIds
      const check = [...new Set([...ids, ...(next.placeGroupIds ?? [])])].filter(id => touched.has(id))
      const old = check.filter(gid => !groupExists(gid) || JSON.stringify(range(f, gid)) !== JSON.stringify(range(next, gid)))
      if (!old.length) continue
      undo.changes.push({
        table, id: row.id, check, expected: fingerprint(next, check),
        before: old.map(gid => ({ gid, index: ids.indexOf(gid), scope: f.placeGroupScopes?.[gid] })),
      })
      if (next !== f) {
        saveFilter(table, row.id, next)
        if (table === 'albums') albumsChanged = true
      }
    }
  }
  // 连续整组移动再逐次撤销时，组会重建。用组内一张照片定位重建后的编号。
  const moved = new Map(after.map(p => [p.placeGroupId, p.id]))
  for (const gid of new Set(undo.changes.flatMap(c => c.check))) {
    const anchor = moved.get(gid) ?? members.get(gid)?.[0]
    if (anchor) undo.anchors.push([gid, anchor])
  }
  return { undo, albumsChanged }
}

export function restoreGroupFilters(undo: FilterUndo, before: Map<string, Member>, states: Member[], after: Member[]) {
  if (!undo.changes.length) return false
  const db = getDB()
  const groupOf = db.prepare('SELECT placeGroupId FROM photos WHERE id = ?').pluck()
  const exists = db.prepare('SELECT 1 FROM place_groups WHERE id = ?')
  const leaving = new Set([...before.values()].map(p => p.placeGroupId))
  const current = new Map<number, number>()
  for (const [gid, photo] of undo.anchors) {
    // 原组仍在时，不能跟着后来单独移走的参照照片跳到别组。
    if (leaving.has(gid) || exists.get(gid)) continue
    const actual = before.has(photo) ? before.get(photo)!.placeGroupId : groupOf.get(photo) as number | null
    if (actual != null) current.set(gid, actual)
  }
  const resolve = (gid: number) => current.get(gid) ?? gid
  const original = new Map(states.map(s => [s.id, s.placeGroupId]))
  const restored = new Map<number, Set<number>>()
  for (const { id, placeGroupId } of after) {
    const old = original.get(id)
    if (old == null || placeGroupId == null) continue
    if (!restored.has(old)) restored.set(old, new Set())
    restored.get(old)!.add(placeGroupId)
  }

  let albumsChanged = false
  for (const { table, id, before: ranges, check, expected } of undo.changes) {
    const row = db.prepare(table === 'albums' ? 'SELECT id, filter FROM albums WHERE id = ?'
      : 'SELECT id, filter FROM dismissed_suggestions WHERE id = ?').get(id) as Stored | undefined
    const f = readFilter(row)
    if (!f?.placeGroupIds || fingerprint(f, check.map(resolve)) !== expected) continue
    // 只替换本次改动的范围，后加的地点和日期等其他筛选沿用当前值。
    const remove = new Set(ranges.map(r => resolve(r.gid)))
    const ids = f.placeGroupIds.filter(gid => !remove.has(gid))
    const scopes = { ...f.placeGroupScopes }
    for (const gid of remove) delete scopes[gid]
    for (const { gid, index, scope } of ranges) {
      if (index < 0) continue
      const targets = restored.get(gid) ?? [resolve(gid)]
      for (const actual of targets) {
        if (ids.includes(actual)) continue
        ids.splice(index, 0, actual)
        if (scope) scopes[actual] = scope
      }
    }
    if (!ids.length) continue
    saveFilter(table, id, validateFilter({ ...f, placeGroupIds: ids, placeGroupScopes: Object.keys(scopes).length ? scopes : undefined }))
    if (table === 'albums') albumsChanged = true
  }
  return albumsChanged
}

function remap(f: PhotoFilter, changes: Move[], members: Map<number, string[]>, membership: ReturnType<typeof groupMembership>) {
  const from = new Map(changes.map(m => [m.id, m.from]))
  const targets = new Map<number, Set<number>>()
  for (const m of changes) {
    if (!targets.has(m.from)) targets.set(m.from, new Set())
    targets.get(m.from)!.add(m.to)
  }
  const { selected } = membership
  const groups = new Set<number>()
  const nextScopes: NonNullable<PhotoFilter['placeGroupScopes']> = {}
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
      const keep = all.filter(photo => membership.includes(from.get(photo) ?? gid, photo))
      // 目标组仍开放，只排除从其他条件迁来的旧照。新组只在所有来源都自动收录时接替原组。
      const open = membership.open(gid) || (!selected.has(gid) && all.every(photo => {
        const old = from.get(photo)
        return old != null && membership.open(old)
      }))
      if (!keep.length && !(open && selected.has(gid) && all.length)) continue
      groups.add(gid)
      if (!open) nextScopes[gid] = keep
      else if (keep.length !== all.length) {
        const kept = new Set(keep)
        nextScopes[gid] = { exclude: all.filter(photo => !kept.has(photo)) }
      }
    }
  }
  // 没有可迁移的照片不能删掉最后一个地点条件，否则其他条件会匹配到整库。
  if (!groups.size) return f
  return validateFilter({ ...f, placeGroupIds: [...groups], placeGroupScopes: Object.keys(nextScopes).length ? nextScopes : undefined })
}
