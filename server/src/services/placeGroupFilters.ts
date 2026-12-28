import { createHash } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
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
export type FilterUndo = {
  changes: Change[]
  anchors: [number, string][]
  // place_groups.id 自增。只需一个边界就能区分原有邻组和纠偏后才重建的组。
  lastGroupId?: number
  residents?: [number, string, string][]
}

// 原组拆到已有邻组时，按原条件把本批移入的成员并入邻组规则。
// 邻组没选过就只收名单；原本整组或带排除项时仍自动收录。
function mergeNeighbours(neighbours: Move[], ranges: Change['before'], ids: number[], scopes: Record<number, Scope>) {
  const sources = new Map(ranges.map(r => [r.gid, r]))
  const targets = new Map<number, { open: boolean; photos: Set<string> }>()
  for (const { id, from, to } of neighbours) {
    const source = sources.get(from)
    const include = source && source.index >= 0 && (!source.scope ||
      (Array.isArray(source.scope) ? source.scope.includes(id) : !source.scope.exclude.includes(id)))
    let target = targets.get(to)
    if (!target) {
      const scope = scopes[to]
      target = { open: ids.includes(to) && !Array.isArray(scope), photos: new Set(Array.isArray(scope) ? scope : scope?.exclude) }
      targets.set(to, target)
    }
    if (target.open) {
      if (include) target.photos.delete(id)
      else target.photos.add(id)
    } else if (include) target.photos.add(id)
  }
  for (const [gid, { open, photos }] of targets) {
    if (photos.size) {
      if (!ids.includes(gid)) ids.push(gid)
      scopes[gid] = open ? { exclude: [...photos] } : [...photos]
    } else delete scopes[gid]
  }
}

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

function groupMembers(touched: Set<number>) {
  const members = new Map<number, string[]>()
  const rows = getDB().prepare('SELECT id, placeGroupId FROM photos WHERE placeGroupId IN (SELECT value FROM json_each(?)) ORDER BY id')
    .iterate(JSON.stringify([...touched])) as Iterable<{ id: string; placeGroupId: number }>
  for (const { id, placeGroupId: gid } of rows) {
    if (!members.has(gid)) members.set(gid, [])
    members.get(gid)!.push(id)
  }
  return members
}

function membersDigest(ids: string[]) {
  return createHash('sha256').update(JSON.stringify(ids)).digest('base64url')
}

/**
 * 照片重新分组后，在填地点的事务里接回相册和忽略范围。
 * 原组还有照片时，普通的部分纠偏不改条件。整组拆开时按实际去向展开；
 * 并入已有组时按照片区分双方，不能直接把两组的筛选范围合成一个。
 */
export function moveGroupFilters(before: Map<string, Member>, after: Member[], lastGroupId: number) {
  const db = getDB()
  const exists = db.prepare('SELECT 1 FROM place_groups WHERE id = ?')
  const alive = new Map<number, boolean>()
  function groupExists(id: number) {
    if (!alive.has(id)) alive.set(id, !!exists.get(id))
    return alive.get(id)
  }
  const undo: FilterUndo = { changes: [], anchors: [], lastGroupId, residents: [] }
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
  const members = groupMembers(touched)
  const entering = new Set([...partial, ...moves].map(m => m.id))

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
        // 排除名单之外的原成员全都移走，只留下被排除的照片时也跟随。
        if (scope && !Array.isArray(scope) && partial.some(m => m.from === gid && membership.includes(gid, m.id))) {
          const remaining = members.get(gid)?.filter(id => !entering.has(id))
          if (remaining?.length && remaining.every(id => !membership.includes(gid, id))) follow.add(gid)
        }
      }
      const changes = [...moves]
      for (const move of partial) {
        const targetOnly = selected.has(move.to) && !membership.includes(move.from, move.id)
        if (follow.has(move.from) || targetOnly) changes.push(move)
      }
      const next = changes.length ? remap(f, changes, members, membership, follow) : f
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
    // 另一个窗口可能把目标组原有成员整批移走。只留一个定位点及摘要，不能凭一张照片认领新组。
    if (moved.has(gid) && gid <= lastGroupId) {
      const residents = members.get(gid)?.filter(id => !entering.has(id))
      if (residents?.length) undo.residents!.push([gid, residents[0], membersDigest(residents)])
    }
  }
  return { undo, albumsChanged }
}

export function restoreGroupFilters(undo: FilterUndo, before: Map<string, Member>, states: Member[], after: Member[]) {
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
  const neighbours: Move[] = [], deleted: Move[] = []
  const gone = new Set([...leaving].filter((id): id is number => id != null && !exists.get(id)))
  for (const { id, placeGroupId: to } of after) {
    if (to == null) continue
    const from = before.get(id)?.placeGroupId
    if (from != null && gone.has(from)) deleted.push({ id, from, to })
    const old = original.get(id)
    if (old == null) continue
    if (!restored.has(old)) restored.set(old, new Set())
    if (to !== resolve(old) && to <= (undo.lastGroupId ?? 0)) neighbours.push({ id, from: old, to })
    else restored.get(old)!.add(to)
  }
  if (!undo.changes.length && !deleted.length && !neighbours.length) return false

  // 乱序撤销时，原目标组可能刚被删空，原有成员已被另一次操作整体移到别处。
  const relocated = new Map<number, number | null>()
  for (const [gid, anchor, digest] of undo.residents ?? []) {
    if (!gone.has(resolve(gid))) continue
    relocated.set(resolve(gid), null)
    const actual = groupOf.get(anchor) as number | null
    if (actual == null) continue
    const all = groupMembers(new Set([actual])).get(actual)
    if (all && membersDigest(all) === digest) relocated.set(resolve(gid), actual)
  }

  const members = groupMembers(new Set(deleted.map(m => m.to)))
  const affected = new Set([...gone, ...neighbours.map(m => m.to)])
  let albumsChanged = false
  for (const table of ['albums', 'dismissed_suggestions'] as const) {
    const changes = new Map(undo.changes.filter(c => c.table === table).map(c => [c.id, c]))
    if (!changes.size && !affected.size) continue
    const rows = db.prepare(`SELECT id, filter FROM ${table} WHERE filter LIKE '%"placeGroupIds"%'`).all() as Stored[]
    for (const row of rows) {
      const f = readFilter(row)
      if (!f?.placeGroupIds) continue
      const change = changes.get(row.id)
      const match = change && fingerprint(f, change.check.map(resolve)) === change.expected
      if (!match && !f.placeGroupIds.some(gid => affected.has(gid))) continue
      // 先恢复没有另改的范围，再处理后来新建、加选或改选的条件。只有本次删空的组才需要跟随。
      const ranges = match ? change.before : []
      const remove = new Set(ranges.map(r => resolve(r.gid)))
      const ids = f.placeGroupIds.filter(gid => !remove.has(gid))
      const scopes = { ...f.placeGroupScopes }
      for (const gid of remove) delete scopes[gid]
      for (const { gid, index, scope } of ranges) {
        if (index < 0) continue
        for (const actual of restored.get(gid) ?? [resolve(gid)]) {
          if (ids.includes(actual)) continue
          ids.splice(index, 0, actual)
          if (scope) scopes[actual] = scope
        }
      }
      if (match) {
        for (const [old, actual] of relocated) {
          const i = ids.indexOf(old)
          if (i < 0) continue
          // 两个窗口乱序撤销，原目标组又有别的成员时无法确认对应关系。
          // 不猜收录范围，整批回滚，仍可先撤销后一次操作。
          if (actual == null || ids.includes(actual)) throw new ApiError(409, '照片的地点已修改，无法撤销')
          ids[i] = actual
          if (scopes[old]) scopes[actual] = scopes[old]
          delete scopes[old]
        }
      }
      const migrate = deleted.filter(m => ids.includes(m.from))
      const migrating = new Set(migrate.map(m => m.id))
      // 后加的条件若本来就选中这张仍在邻组的照片，不能额外排除它。
      const incoming = neighbours.filter(m => !migrating.has(m.id) && (match || before.get(m.id)?.placeGroupId !== m.to))
      if (incoming.length) mergeNeighbours(incoming, ranges, ids, scopes)
      if (!ids.length) continue
      let next = validateFilter({ ...f, placeGroupIds: ids, placeGroupScopes: Object.keys(scopes).length ? scopes : undefined })
      if (migrate.length) next = remap(next, migrate, members, groupMembership(next))
      if (JSON.stringify(f) === JSON.stringify(next)) continue
      saveFilter(table, row.id, next)
      if (table === 'albums') albumsChanged = true
    }
  }
  return albumsChanged
}

function remap(f: PhotoFilter, changes: Move[], members: Map<number, string[]>, membership: ReturnType<typeof groupMembership>, follow?: Set<number>) {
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
      if (!keep.length && (follow?.has(gid) || !(open && all.length))) continue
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
