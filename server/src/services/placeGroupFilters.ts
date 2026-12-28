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

// 撤销只认本次改过、地点组条件仍相同的记录。不把整本相册或筛选条件交给前端回写。
function signature(table: string, id: number, gid: number | string, scope?: string[] | { exclude: string[] }) {
  return createHash('sha256').update(JSON.stringify([table, id, gid, scope])).digest('base64url')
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
  const moves: Move[] = [], partial: Move[] = []
  for (const { id, placeGroupId: to } of after) {
    if (to == null) continue
    // 清除手动坐标时可能暂时没有目标组。撤销时从原来的空组编号接回。
    const original = originals.get(id)
    const from = before.get(id)?.placeGroupId ?? original
    if (from == null || from === to) continue
    if (!groupExists(from)) moves.push({ id, from, to })
    else partial.push({ id, from, to })
  }
  const signatures: string[] = []
  let albumsChanged = false
  if (!moves.length && !partial.length) return { signatures, albumsChanged }

  const touched = new Set([...moves, ...partial].flatMap(m => [m.from, m.to]))
  // 连续整组移动再逐次撤销时，组会重建、编号会变。用同一批移动中的照片定位条件。
  const anchors = new Map<number, string>()
  for (const m of [...moves, ...partial]) {
    const group = undo ? m.from : m.to
    const anchor = anchors.get(group)
    if (!anchor || m.id < anchor) anchors.set(group, m.id)
  }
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
    const save = db.prepare(`UPDATE ${table} SET filter = ?${table === 'albums' ? ', updatedAt = ?' : ''} WHERE id = ?`)
    for (const row of filters) {
      let f: PhotoFilter
      try { f = validateFilter(JSON.parse(row.filter)) } catch { continue } // 不覆盖损坏的旧记录
      if (!f.placeGroupIds?.some(id => touched.has(id))) continue
      const membership = groupMembership(f)
      const { selected } = membership
      // 分组逐一比对，允许用户在纠偏后增删其他地点条件。撤销部分移动时，
      // 原组条件从未迁移，照片回到该组就会自然命中。
      const follow = new Set<number>()
      const whole = new Set<number>()
      const incoming = new Set<number>()
      const automatic = new Set<number>()
      for (const gid of selected) {
        const scope = f.placeGroupScopes?.[gid]
        if (undo) {
          const anchor = signature(table, row.id, anchors.get(gid) ?? gid, scope)
          const key = undo.signatures.has(anchor) ? anchor : signature(table, row.id, gid, scope)
          if (undo.signatures.has(key)) follow.add(gid)
          if (undo.signatures.has('whole:' + key)) whole.add(gid)
          if (undo.signatures.has('incoming:' + key)) incoming.add(gid)
        } else {
          // 上次并组后，条件可能只收录组里的一部分。这个范围整体移走，等同于原组变空。
          if (Array.isArray(scope) && scope.every(photo => leaving.get(photo) === gid)) follow.add(gid)
        }
      }
      const changes = [...moves]
      for (const move of partial) {
        // 只选了目标组的条件也要保护，不能因其他组移来照片而扩大。
        const targetOnly = !undo && selected.has(move.to) && !membership.includes(move.from, move.id)
        if (follow.has(move.from) || targetOnly) changes.push(move)
      }
      if (!changes.length || (undo && !changes.some(m => selected.has(m.from)))) continue
      if (undo) {
        for (const { id, to } of changes) {
          const old = originals.get(id)
          if (old && undo.signatures.has('auto:' + signature(table, row.id, old))) automatic.add(to)
        }
      }
      const next = remap(f, changes, members, membership, { whole, incoming, automatic })
      const json = JSON.stringify(next)
      if (json === JSON.stringify(f)) continue
      if (table === 'albums') {
        save.run(json, new Date().toISOString(), row.id)
        albumsChanged = true
      } else save.run(json, row.id)
      if (!undo) {
        for (const gid of selected) {
          if (touched.has(gid) && membership.open(gid)) signatures.push('auto:' + signature(table, row.id, gid))
        }
        for (const gid of next.placeGroupIds ?? []) {
          if (!touched.has(gid)) continue
          const key = signature(table, row.id, anchors.get(gid) ?? gid, next.placeGroupScopes?.[gid])
          signatures.push(key)
          // 并组期间可能有新照片入库，撤销不能靠当前成员数猜测原来是否选了整个目标组。
          if (!selected.has(gid)) signatures.push('incoming:' + key)
          else if (!f.placeGroupScopes?.[gid]) signatures.push('whole:' + key)
        }
      }
    }
  }
  return { signatures, albumsChanged }
}

function remap(f: PhotoFilter, changes: Move[], members: Map<number, string[]>, membership: ReturnType<typeof groupMembership>,
  { whole, incoming, automatic }: { whole: Set<number>; incoming: Set<number>; automatic: Set<number> }) {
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
      const keep = all.filter(photo => {
        // 撤销时，原本整组勾选的目标组继续自动收录；只因纠偏才出现的组不留下新成员。
        if (whole.has(gid) && !from.has(photo)) return true
        if (incoming.has(gid) && !from.has(photo)) return false
        return membership.includes(from.get(photo) ?? gid, photo)
      })
      // 目标组仍开放，只排除从其他条件迁来的旧照。原有名单不能靠人数推断成整组。
      // 全新组只在所有来源都已选中且自动收录时接替原组。撤销按原来的规则恢复。
      const open = whole.has(gid) || (membership.open(gid) && !incoming.has(gid)) ||
        (!selected.has(gid) && all.every(photo => {
          const old = from.get(photo)
          return old != null && (automatic.has(gid) || membership.open(old))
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
