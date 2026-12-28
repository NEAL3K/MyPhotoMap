import { createHash } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { validateFilter, type PhotoFilter } from './photoFilter'
import { updatePriorFill } from './placeFillUndo'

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
  watch?: boolean
  combined?: boolean
}
export type FilterUndo = {
  changes: Change[]
  prior?: string
  // 紧邻操作撤销后，有些照片已提前回到原组，或被分到不同组。只记录这批实际去向。
  returned?: [string, number, number, boolean][]
  anchors: [number, string][]
  // place_groups.id 自增。只需一个边界就能区分原有邻组和纠偏后才重建的组。
  lastGroupId?: number
  residents?: [number, string, string][]
}

// 原组拆到已有邻组时，按原条件把本批移入的成员并入邻组规则。
// 邻组没选过就只收名单；原本整组或带排除项时仍自动收录。
function mergeNeighbours(neighbours: Move[], ranges: Change['before'], ids: number[], scopes: Record<number, Scope>,
  unknown: Map<number, Set<number>>) {
  const sources = new Map(ranges.map(r => [r.gid, r]))
  const targets = new Map<number, { open: boolean; photos: Set<string> }>()
  for (const { id, from, to } of neighbours) {
    const source = sources.get(from)
    const include = source && source.index >= 0 && (!source.scope ||
      (Array.isArray(source.scope) ? source.scope.includes(id) : !source.scope.exclude.includes(id)))
    let target = targets.get(to)
    if (!target) {
      const scope = scopes[to]
      // 原处是补导建组，无法确定由哪个来源接替。所有可能来源原本都自动收录时才继续开放。
      const origins = unknown.get(to)
      const open = ids.includes(to) ? !Array.isArray(scope) : !!origins && [...origins].every(gid => {
        const r = sources.get(gid)
        return r && r.index >= 0 && !Array.isArray(r.scope)
      })
      if (open && !ids.includes(to)) ids.push(to)
      target = { open, photos: new Set(Array.isArray(scope) ? scope : scope?.exclude) }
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
    if (from == null) continue
    if (from === to) {
      touched.add(from)
      continue
    }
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
      // 部分移走时原组条件可能没有变化。下一次撤销若把照片提前送回这里，
      // 需要原规则判断临时排除的照片是否应接回。
      const old = check.filter(gid => !groupExists(gid) || JSON.stringify(range(f, gid)) !== JSON.stringify(range(next, gid)))
      const watch = !old.length
      if (watch) old.push(...check)
      if (!old.length) continue
      undo.changes.push({
        table, id: row.id, check, expected: fingerprint(next, check), watch: watch || undefined,
        before: old.map(gid => ({ gid, index: ids.indexOf(gid), scope: watch ? undefined : f.placeGroupScopes?.[gid] })),
      })
      if (JSON.stringify(next) !== JSON.stringify(f)) {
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

type Projection = { logical: PhotoFilter; actual: PhotoFilter }

// 只有后一次改位前的条件和前一次保存的结果完全接得上，才承认重分组造成的范围变化。
// 若两次操作之间或之后用户改过相关条件，仍让原有的签名检查保护用户的修改。
function linkRestores(prior: FilterUndo, projections: Map<string, Projection>, returned: NonNullable<FilterUndo['returned']>) {
  const touched = new Set(returned.flatMap(([, from, to]) => [from, to]))
  let changed = false
  for (const entry of prior.changes) {
    const projection = projections.get(entry.table + entry.id)
    if (!projection || !entry.check.some(gid => touched.has(gid)) ||
      fingerprint(projection.logical, entry.check) !== entry.expected) continue
    // 先还原前一次操作开始时的条件，再用刚刚撤销后的实际范围作为下次比对依据。
    const { logical, actual } = projection
    const check = [...new Set([...entry.check, ...touched])].filter(gid =>
      entry.check.includes(gid) || logical.placeGroupIds?.includes(gid) || actual.placeGroupIds?.includes(gid))
    const old = new Map(entry.before.map(r => [r.gid, r]))
    entry.before = check.map(gid => !entry.watch && old.has(gid) ? old.get(gid)! :
      { gid, index: logical.placeGroupIds?.indexOf(gid) ?? -1, scope: logical.placeGroupScopes?.[gid] })
    entry.check = check
    entry.expected = fingerprint(actual, check)
    entry.combined = true
    delete entry.watch
    changed = true
  }
  if (changed || returned.some(([, from, to]) => from !== to)) {
    // 两次撤销之间还可能做了独立的改位再撤回。保留先前已经重建的组，
    // 同一张照片再次重建时沿用最初的来源，不能用后一次的组号覆盖。
    const routes = new Map((prior.returned ?? []).map(r => [r[0], r]))
    for (const row of returned) {
      const [id, from, to, anchor] = row
      const old = routes.get(id)
      routes.set(id, old && old[2] === from ? [id, old[1], to, anchor || (old[3] && from === to)] : row)
    }
    prior.returned = [...routes.values()]
    return true
  }
  return false
}

function destinations(original: Map<string, number | null>, after: Member[], createdBy: Map<number, string>,
  lastGroupId: number, resolve: (id: number) => number, rebuilt: Map<number, number>) {
  // 两个原组可能重建成同一个组。由实际建组的照片确定哪个原组继续自动收录。
  // 如果是期间补导建的组，只有单一来源时才能直接接替，多个来源不能抢占同一个组。
  const sources = new Map<number, Set<number>>()
  for (const { id, placeGroupId: to } of after) {
    const from = original.get(id)
    if (to == null || from == null) continue
    if (!sources.has(to)) sources.set(to, new Set())
    sources.get(to)!.add(from)
  }
  const restored = new Map<number, Set<number>>()
  const neighbours: Move[] = []
  const unknown = new Map<number, Set<number>>()
  for (const { id, placeGroupId: to } of after) {
    const old = original.get(id)
    if (old == null || to == null) continue
    if (!restored.has(old)) restored.set(old, new Set())
    const anchor = createdBy.get(to)
    const owner = anchor && original.get(anchor)
    const origins = sources.get(to)!
    const mixed = to > lastGroupId && !rebuilt.has(to) && origins.size > 1
    if (mixed && owner == null) unknown.set(to, origins)
    const other = rebuilt.has(to) ? rebuilt.get(to) !== old :
      to <= lastGroupId ? to !== resolve(old) : mixed && owner !== old
    if (other) neighbours.push({ id, from: old, to })
    else restored.get(old)!.add(to)
  }
  return { restored, neighbours, unknown }
}

export function restoreGroupFilters(undo: FilterUndo, before: Map<string, Member>, states: Member[], after: Member[],
  createdBy: Map<number, string>, pending?: FilterUndo) {
  const db = getDB()
  const groupOf = db.prepare('SELECT placeGroupId FROM photos WHERE id = ?').pluck()
  const exists = db.prepare('SELECT 1 FROM place_groups WHERE id = ?')
  const leaving = new Set([...before.values()].map(p => p.placeGroupId))
  const current = new Map<number, number>()
  for (const [gid, photo] of undo.anchors) {
    // 原组仍在时，不能跟着后来单独移走的参照照片跳到别组。
    if (leaving.has(gid) || exists.get(gid)) continue
    const actual = before.has(photo) ? before.get(photo)!.placeGroupId : groupOf.get(photo) as number | null
    // 参照照片若进了操作前就存在的别组，不能把两个原组误认成同一组。
    if (actual != null && actual > (undo.lastGroupId ?? 0)) current.set(gid, actual)
  }
  const resolve = (gid: number) => current.get(gid) ?? gid
  const original = new Map(states.map(s => [s.id, s.placeGroupId]))
  const rebuilt = new Map<number, number>()
  const returnedSources = new Map<number, Set<number>>()
  for (const [, from, to, anchor] of undo.returned ?? []) {
    if (to <= (undo.lastGroupId ?? 0)) continue
    if (!returnedSources.has(to)) returnedSources.set(to, new Set())
    returnedSources.get(to)!.add(from)
    if (anchor && from <= (undo.lastGroupId ?? 0)) rebuilt.set(to, from)
  }
  for (const [to, origins] of returnedSources) {
    const [from] = origins
    if (origins.size === 1 && from <= (undo.lastGroupId ?? 0)) rebuilt.set(to, from)
  }
  const routes = destinations(original, after, createdBy, undo.lastGroupId ?? 0, resolve, rebuilt)
  const deleted: Move[] = []
  const gone = new Set([...leaving].filter((id): id is number => id != null && !exists.get(id)))
  for (const { id, placeGroupId: to } of after) {
    const from = before.get(id)?.placeGroupId
    if (to != null && from != null && gone.has(from)) deleted.push({ id, from, to })
  }
  if (!undo.changes.length && !deleted.length && !routes.neighbours.length) return false

  // 合并两次的实际去向时，同一张照片用最早的来源和最后的去向。没有再次移动的
  // 照片只参与条件计算，不重写坐标。若中途又有移动，不能依旧对照表重新选组。
  const combinedOriginal = new Map(original)
  const combinedAfter = [...after]
  let stale = false
  for (const [id, from, to, anchor] of undo.returned ?? []) {
    if (anchor) createdBy.set(to, id)
    if (original.has(id)) continue
    if (groupOf.get(id) !== to) stale = true
    combinedOriginal.set(id, from)
    combinedAfter.push({ id, placeGroupId: to })
  }
  const combined = undo.returned && destinations(combinedOriginal, combinedAfter, createdBy, undo.lastGroupId ?? 0, gid => gid, rebuilt)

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
  const projections = new Map<string, Projection>()
  const relink = undo.prior && combinedAfter.some(p => combinedOriginal.get(p.id) !== p.placeGroupId)
  const affected = new Set([...gone, ...routes.neighbours.map(m => m.to)])
  let albumsChanged = false
  for (const table of ['albums', 'dismissed_suggestions'] as const) {
    const changes = new Map(undo.changes.filter(c => c.table === table).map(c => [c.id, c]))
    const later = new Map(pending?.changes.filter(c => c.table === table && !c.watch).map(c => [c.id, c]))
    if (!changes.size && !affected.size) continue
    const rows = db.prepare(`SELECT id, filter FROM ${table} WHERE filter LIKE '%"placeGroupIds"%'`).all() as Stored[]
    for (const row of rows) {
      const f = readFilter(row)
      if (!f?.placeGroupIds) continue
      const change = changes.get(row.id)
      const unchanged = change && fingerprint(f, change.combined ? change.check : change.check.map(resolve)) === change.expected
      // 先撤较早操作时，若新选入的目标组仍受后一次操作约束，不能把它当手改条件跳过。
      const subsequent = later.get(row.id)
      if (change && !unchanged && subsequent && fingerprint(f, subsequent.check) === subsequent.expected &&
        change.before.some(r => r.index < 0 && f.placeGroupIds!.includes(r.gid) && subsequent.check.includes(r.gid))) {
        throw new ApiError(409, '照片的地点已修改，无法撤销')
      }
      const match = unchanged && !change.watch
      const linked = match && change.combined && combined
      if (linked && stale) throw new ApiError(409, '照片的地点已修改，无法撤销')
      const { restored, neighbours, unknown } = linked || routes
      const mapped = linked ? (id: number) => id : resolve
      if (!match && !f.placeGroupIds.some(gid => affected.has(gid))) continue
      // 先恢复没有另改的范围，再处理后来新建、加选或改选的条件。只有本次删空的组才需要跟随。
      const ranges = match ? change.before : []
      const remove = new Set(ranges.map(r => mapped(r.gid)))
      const ids = f.placeGroupIds.filter(gid => !remove.has(gid))
      const scopes = { ...f.placeGroupScopes }
      for (const gid of remove) delete scopes[gid]
      for (const { gid, index, scope } of ranges) {
        if (index < 0) continue
        for (const actual of restored.get(gid) ?? [mapped(gid)]) {
          if (ids.includes(actual)) continue
          ids.splice(index, 0, actual)
          if (scope) scopes[actual] = scope
        }
      }
      if (unchanged) {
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
      if (incoming.length) mergeNeighbours(incoming, ranges, ids, scopes, unknown)
      if (!ids.length) continue
      let next = validateFilter({ ...f, placeGroupIds: ids, placeGroupScopes: Object.keys(scopes).length ? scopes : undefined })
      if (migrate.length) next = remap(next, migrate, members, groupMembership(next))
      if (relink && (match || !change || change.watch)) {
        const logicalIds = f.placeGroupIds.filter(gid => !remove.has(gid))
        const logicalScopes = { ...f.placeGroupScopes }
        for (const gid of remove) delete logicalScopes[gid]
        for (const { gid, index, scope } of ranges) {
          if (index < 0) continue
          logicalIds.push(gid)
          if (scope) logicalScopes[gid] = scope
        }
        projections.set(table + row.id, { logical: { placeGroupIds: logicalIds, placeGroupScopes: logicalScopes }, actual: next })
      }
      if (JSON.stringify(f) === JSON.stringify(next)) continue
      saveFilter(table, row.id, next)
      if (table === 'albums') albumsChanged = true
    }
  }
  if (relink) {
    const returned: NonNullable<FilterUndo['returned']> = []
    for (const { id, placeGroupId: to } of combinedAfter) {
      const from = combinedOriginal.get(id)
      if (from != null && to != null) returned.push([id, from, to, createdBy.get(to) === id])
    }
    updatePriorFill(undo.prior, prior => linkRestores(prior, projections, returned))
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
