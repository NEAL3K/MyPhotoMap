import { randomUUID } from 'node:crypto'
import { COVER_HISTORY_LIMIT, coverHistory, dataVersion, replaceSlot, resolveSlots, retryCovers, savedCovers, saveMissing } from './autoCovers'
import { ApiError } from '../utils/apiError'
import { getDB, getSetting, setSetting } from '../db'
import { dayKey } from './days'
import { TAKEN_SQL } from './photoFilter'
import { getMissingThumbIds } from './libraryStorage'
import { hasActiveTask } from './tasks'
import { getLastScanAt, keyOf } from './librarySettings'
import { photoPreviewUrl } from './screenPreview'

/**
 * 图库封面：最多 9 格，第一格是大的那张。没选过的格子自动挑，选过的格子固定用那张照片。
 * 选过的照片被删除、放进垃圾桶或移出图库以后，那一格变回自动挑（读取时判断；删除时记录由外键一起删掉）。
 */
export const COVER_SLOTS = 9
export type CoverLayout = 'mix' | 'eight' | 'four'
export const COVER_LAYOUTS: readonly CoverLayout[] = ['mix', 'eight', 'four']
const KEY_LAYOUT = 'libraryCoverLayout'

export type LibraryCover = {
  slot: number
  hasPin: boolean
  pinCount: number
  id: string
  thumbnailUrl: string
  previewUrl: string | null
  aspectRatio: number | null
  /** 主人自己选的 */
  pinned: boolean
}

type Candidate = {
  id: string
  root: string | null
  thumbnailUrl: string
  previewUrl: string | null
  mimeType: string | null
  width: number | null
  height: number | null
  fileSize: number | null
  storageKey: string | null
  aspectRatio: number | null
  dateTaken: string | null
  placeGroupId: number | null
  extreme: number
}

/** 排法对所有图库一起生效 */
export function getCoverLayout(): CoverLayout {
  const v = getSetting(KEY_LAYOUT) as CoverLayout | null
  return v && COVER_LAYOUTS.includes(v) ? v : 'mix'
}
export const setCoverLayout = (layout: CoverLayout) => setSetting(KEY_LAYOUT, layout)

/**
 * 自动挑的先后：五星、成片、四星、其他。前一档不够 9 张才用后一档，各档不重叠。
 * order 要固定，不能每次打开都换：照片编号是路径的哈希，按它排就是固定的随机顺序。
 */
const NEWEST = `(dateTaken IS NULL), ${TAKEN_SQL('photos')} DESC, id`
const TIERS: { where: string; order: string }[] = [
  { where: 'rating = 5', order: NEWEST },
  { where: 'isFinal = 1 AND rating IS NOT 5', order: NEWEST },
  { where: 'isFinal IS NOT 1 AND rating = 4', order: NEWEST },
  { where: 'isFinal IS NOT 1 AND COALESCE(rating, 0) < 4', order: 'id' },
]
/** 太宽的全景、太长的截图：裁进格子里看不出是什么，同一档里排在最后 */
const EXTREME = '(COALESCE(aspectRatio, 1.5) NOT BETWEEN 0.5 AND 2.1)'
/** 每档每个图库最多看这么多张，够挑出不相似的就行 */
const POOL = 200

const COLUMNS = `id, scanRoot AS root, thumbnailUrl, previewUrl, mimeType, width, height, fileSize, storageKey,
  aspectRatio, dateTaken, placeGroupId, ${EXTREME} AS extreme`
/** 缩略图文件不在的照片做封面会是裂图，垃圾桶里的也不用 */
const USABLE = 'id NOT IN (SELECT value FROM json_each(@missing)) AND id NOT IN (SELECT photoId FROM trash)'

function groupBy<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const r of rows) {
    const k = key(r)
    const list = out.get(k)
    if (list) list.push(r)
    else out.set(k, [r])
  }
  return out
}

const day = (c: Candidate) => dayKey(c.dateTaken) ?? ''
// 地点组为空视为各不相同
const sameGroup = (a: Candidate, b: Candidate) => a.placeGroupId !== null && a.placeGroupId === b.placeGroupId

/** 从 pool 里接着挑，直到 picked 够 9 张：先挑日期和地点都没出现过的，再挑其中一样没出现过的，最后按顺序补 */
function fill(picked: Candidate[], pool: Candidate[]) {
  const fits: ((p: Candidate, c: Candidate) => boolean)[] = [
    (p, c) => day(p) !== day(c) && !sameGroup(p, c),
    (p, c) => day(p) !== day(c) || !sameGroup(p, c),
    () => true,
  ]
  for (const fit of fits) {
    for (const c of pool) {
      if (picked.length >= COVER_SLOTS) return
      if (!picked.includes(c) && picked.every((p) => fit(p, c))) picked.push(c)
    }
  }
}

function autoCovers(roots: (string | null)[], missing: string): Map<string | null, Candidate[]> {
  const out = new Map<string | null, Candidate[]>(roots.map((r) => [r, []]))
  for (const tier of TIERS) {
    const needed = [...out.keys()].filter(root => out.get(root)!.length < COVER_SLOTS)
    if (!needed.length) break
    // 多库共用一次扫描。窗口只排序行号，入选后才读取封面详情。
    const rows = needed.length === 1
      ? getDB().prepare(`
          SELECT ${COLUMNS} FROM photos
          WHERE COALESCE(scanRoot,'')=COALESCE(@root,'') AND scanRoot IS @root AND ${tier.where} AND ${USABLE}
          ORDER BY ${EXTREME}, ${tier.order} LIMIT ${POOL}
        `).all({ root: needed[0], missing })
      : getDB().prepare(`
          WITH ranked AS (
            SELECT rowid AS rid, ROW_NUMBER() OVER (PARTITION BY scanRoot ORDER BY ${EXTREME}, ${tier.order}) AS rn
            FROM photos WHERE ${tier.where} AND ${USABLE}
              AND (scanRoot IN (SELECT value FROM json_each(@roots)) OR (@unassigned AND scanRoot IS NULL))
          )
          SELECT ${COLUMNS} FROM ranked JOIN photos ON photos.rowid = ranked.rid
          WHERE rn <= ${POOL} ORDER BY rn
        `).all({ roots: JSON.stringify(needed), unassigned: Number(needed.includes(null)), missing })
    for (const [root, pool] of groupBy(rows as Candidate[], r => r.root)) {
      const picked = out.get(root)!
      fill(picked, pool.filter((c) => !c.extreme))
      fill(picked, pool.filter((c) => c.extreme))
    }
  }
  return out
}

// 记录完成时间之前建的图库也能固定。只在该库确有扫描任务时才查完成时间。
export function waitingForFirstScan(root: string | null) {
  return hasActiveTask('scan', root) && !getLastScanAt(root)
}

// 仅打开选照片窗口时检查是否能再换一张，不在列表展示时探测候选。
export function canChangeLibraryCover(root: string | null) {
  if (waitingForFirstScan(root)) return false
  const missing = getMissingThumbIds(false)
  const shown = readLibrary(root, missing, false).map(c => c.id)
  return !!getDB().prepare(`SELECT 1 FROM photos WHERE scanRoot IS @root AND ${USABLE} LIMIT 1`)
    .get({ root, missing: JSON.stringify([...missing, ...shown]) })
}

type Pin = { slot: number; photoId: string }
function pins(owner: string) {
  return getDB().prepare('SELECT slot, photoId FROM library_covers WHERE library=? ORDER BY slot').all(owner) as Pin[]
}

function prepareLibrary(root: string | null, missingIds: string[], canSave: boolean) {
  const db = getDB()
  const owner = keyOf(root)
  if (canSave) retryCovers('library', owner)
  const version = dataVersion()
  const rows = savedCovers('library', owner)
  const manual = new Map(pins(owner).map(p => [p.slot, p.photoId]))
  const ids = [...manual.values(), ...rows.map(r => r.photoId)]
  const existing = db.prepare(`SELECT ${COLUMNS} FROM photos WHERE id IN (SELECT value FROM json_each(?))
    AND scanRoot IS ? AND id NOT IN (SELECT photoId FROM trash)`).all(JSON.stringify(ids), root) as Candidate[]
  const photos = new Map(existing.map(c => [c.id, c]))
  const state = resolveSlots(COVER_SLOTS, rows, new Set(photos.keys()), manual)
  const { slots, holes, used, changes } = state
  // 手选占了别格的自动图时，只在显示时对调。解除手选后仍能恢复原来的固定顺序。
  const spareIds = rows.filter(r => !r.priority && manual.has(r.slot) && photos.has(r.photoId) && !used.has(r.photoId))
  for (const slot of [...holes]) {
    if (!rows.some(r => r.slot === slot && used.has(r.photoId))) continue
    const spare = spareIds.find(r => !used.has(r.photoId))
    if (!spare) break
    slots.set(slot, spare.photoId)
    used.add(spare.photoId)
    holes.splice(holes.indexOf(slot), 1)
  }
  // 少于九张时最多数到九。已选照片缺缩略图也占格，不再为其找替代。
  const missing = holes.length ? JSON.stringify(missingIds.filter(id => !used.has(id))) : '[]'
  const more = holes.length && db.prepare(`SELECT 1 FROM photos WHERE scanRoot IS @root AND ${USABLE}
    LIMIT 1 OFFSET @shown`).get({ root, missing, shown: slots.size })
  const skip = more && rows.length ? [...used] : []
  function finish(pool: Candidate[]): LibraryCover[] {
    for (const p of pool) photos.set(p.id, p)
    // 首次固定沿用旧版的格序，手选撞格时用被顶掉的照片补位。
    const spare = pool.filter((p, i) => slots.has(i) && !used.has(p.id))
    const free = pool.filter(p => !used.has(p.id))
    for (const slot of holes) {
      const original = pool[slot]
      const pick = rows.length ? free.shift() : original && !used.has(original.id) ? original : spare.shift()
      if (pick) state.fill(slot, pick.id)
    }
    if (canSave && !saveMissing('library', owner, changes, version)) {
      return readLibrary(root, missingIds, false)
    }
    return [...slots].sort(([a], [b]) => a - b).map(([slot, id]) => {
      const p = photos.get(id)!
      return { slot, id, thumbnailUrl: p.thumbnailUrl, previewUrl: photoPreviewUrl({ ...p, scanRoot: p.root }),
        aspectRatio: p.aspectRatio, pinned: manual.get(slot) === id, hasPin: manual.has(slot), pinCount: manual.size }
    })
  }
  return { root, more, skip, finish }
}

function readLibrary(root: string | null, missing: string[], save: boolean) {
  const plan = prepareLibrary(root, missing, save)
  const pool = plan.more ? autoCovers([root], JSON.stringify([...missing, ...plan.skip])).get(root)! : []
  return plan.finish(pool)
}

export function libraryCovers(roots: (string | null)[], missing = getMissingThumbIds()) {
  const plans = roots.map(root => prepareLibrary(root, missing, !waitingForFirstScan(root)))
  const needed = plans.filter(p => p.more)
  // 照片编号全库唯一。合并排除清单，保留多图库首次挑图的批量查询。
  const pools = needed.length ? autoCovers(needed.map(p => p.root), JSON.stringify([...missing, ...needed.flatMap(p => p.skip)])) : null
  return new Map(plans.map(p => [p.root, p.finish(pools?.get(p.root) ?? [])]))
}

/** 选一张照片放进某一格。它原来就选在另一格时，两格对调。照片不在这个图库里返回 false */
export function pinLibraryCover(root: string | null, slot: number, photoId: string): boolean {
  const db = getDB()
  const photo = db.prepare('SELECT scanRoot FROM photos WHERE id = ? AND id NOT IN (SELECT photoId FROM trash)').get(photoId) as { scanRoot: string | null } | undefined
  if (!photo || keyOf(photo.scanRoot) !== keyOf(root)) return false
  const library = keyOf(root)
  db.transaction(() => {
    const at = db.prepare('SELECT slot FROM library_covers WHERE library = ? AND photoId = ?').pluck().get(library, photoId) as number | undefined
    if (at === slot) return
    const here = db.prepare('SELECT photoId FROM library_covers WHERE library = ? AND slot = ?').pluck().get(library, slot) as string | undefined
    db.prepare('DELETE FROM library_covers WHERE library = ? AND slot IN (?, ?)').run(library, slot, at ?? slot)
    const add = db.prepare('INSERT INTO library_covers (library, slot, photoId) VALUES (?, ?, ?)')
    add.run(library, slot, photoId)
    if (at !== undefined && here !== undefined) add.run(library, at, here)
  })()
  return true
}

/** 这个图库选过的都去掉，全部改回自动挑 */
export const clearLibraryCovers = (root: string | null) => {
  getDB().prepare('DELETE FROM library_covers WHERE library = ?').run(keyOf(root))
}

/** 重新指定图库位置：换到新根的键下 */
export function moveLibraryCovers(oldRoot: string, newRoot: string) {
  if (keyOf(oldRoot) === keyOf(newRoot)) return
  clearLibraryCovers(newRoot)
  getDB().prepare("DELETE FROM auto_covers WHERE kind='library' AND owner=?").run(keyOf(newRoot))
  getDB().prepare("UPDATE auto_covers SET owner=? WHERE kind='library' AND owner=?").run(keyOf(newRoot), keyOf(oldRoot))
  getDB().prepare('UPDATE library_covers SET library = ? WHERE library = ?').run(keyOf(newRoot), keyOf(oldRoot))
}

// 每次撤销只比较并恢复这次改过的格子。另一窗口随后编辑的格子不动。
function snapshot(owner: string) {
  const manual = pins(owner)
  const rows = savedCovers('library', owner)
  return Array.from({ length: COVER_SLOTS }, (_, slot) => ({
    pin: manual.find(p => p.slot === slot)?.photoId,
    rows: rows.filter(r => r.slot === slot),
  }))
}
type Snapshot = ReturnType<typeof snapshot>
const history = new Map<string, { db: ReturnType<typeof getDB>; owner: string; before: Snapshot; after: Snapshot }>()
type Change = { action: 'group' | 'single' | 'reset' | 'undo' | 'pin'; photoId?: string; excludeCoverIds?: string[]; slot?: number; token?: string }

export function changeLibraryCovers(root: string | null, input: Change) {
  const db = getDB()
  const owner = keyOf(root)
  const { action, slot, token } = input
  const version = dataVersion()
  const before = snapshot(owner)
  const missing = getMissingThumbIds(false)
  const undo = token && history.get(token)
  const drop = db.prepare('DELETE FROM library_covers WHERE library=? AND slot=?')
  if (action === 'undo') {
    if (!undo || undo.db !== db || undo.owner !== owner) throw new ApiError(409, '无法撤销这次更改')
    const restored = db.transaction(() => {
      const eligible = new Set<number>()
      const latest = snapshot(owner)
      for (const [i, old] of undo.before.entries()) {
        const expected = JSON.stringify(undo.after[i])
        if (expected === JSON.stringify(old) || expected !== JSON.stringify(latest[i])) continue
        if ([old.pin, ...old.rows.map(r => r.photoId)].some(id => id && !db.prepare('SELECT 1 FROM photos WHERE id=?').get(id))) continue
        eligible.add(i)
      }
      // 对调时先腾出两格。后续操作占用了旧照片时，连带跳过依赖它的格子。
      let size
      do {
        size = eligible.size
        for (const i of eligible) {
          const pin = undo.before[i].pin
          if (pin && latest.some((s, j) => s.pin === pin && !eligible.has(j))) eligible.delete(i)
        }
      } while (eligible.size !== size)
      for (const i of eligible) drop.run(owner, i)
      for (const i of eligible) {
        const old = undo.before[i]
        if (old.pin) db.prepare('INSERT INTO library_covers VALUES (?, ?, ?)').run(owner, i, old.pin)
        replaceSlot('library', owner, i, old.rows)
      }
      return eligible.size
    }).immediate()
    history.delete(token!)
    return { restored, covers: libraryCovers([root], missing).get(root)! }
  }
  if (!['pin', 'single', 'group', 'reset'].includes(action)) throw new ApiError(400, '未知的封面操作')
  if (action === 'pin' && (!Number.isInteger(slot) || slot! < 0 || slot! >= COVER_SLOTS || typeof input.photoId !== 'string' || !input.photoId)) {
    throw new ApiError(400, '缺少 slot 或 photoId')
  }
  const current = action === 'pin' ? [] : readLibrary(root, missing, false)
  const shown = current.map(c => c.id)
  const targets = action === 'single' ? current.filter(c => c.slot === slot) :
    current.filter(c => action === 'group' ? !c.hasPin : c.hasPin)
  const release = action === 'reset' || (action === 'single' && targets[0]?.hasPin)
  if (!targets.length && action !== 'reset' && action !== 'pin') throw new ApiError(400, '没有可更换的封面')
  const pool: string[] = []
  let nextHistory: string[] | undefined
  if (!release && action !== 'pin') {
    if (waitingForFirstScan(root)) throw new ApiError(409, '请先完成图库扫描')
    const seen = coverHistory(input.excludeCoverIds) ?? []
    const draw = (skip: string[]) => {
      const excluded = JSON.stringify([...missing, ...shown, ...skip, ...pool])
      for (const tier of TIERS) {
        const rows = db.prepare(`SELECT id FROM photos WHERE scanRoot IS @root AND ${tier.where} AND ${USABLE}
          ORDER BY ${EXTREME}, random() LIMIT @limit`).pluck().all({ root, missing: excluded, limit: targets.length - pool.length })
        pool.push(...rows as string[])
        if (pool.length === targets.length) break
      }
    }
    draw(seen)
    nextHistory = [...new Set([...seen, ...shown])]
    if (pool.length < targets.length && seen.length) {
      draw([])
      nextHistory = []
    }
    if (nextHistory.length >= COVER_HISTORY_LIMIT) nextHistory = []
    if (!pool.length) throw new ApiError(409, '没有其他照片可换')
    for (const c of targets) if (pool.length < targets.length && !missing.includes(c.id)) pool.push(c.id)
  }
  const covers = db.transaction(() => {
    if (version !== dataVersion() || JSON.stringify(snapshot(owner)) !== JSON.stringify(before)) throw new ApiError(409, '封面已更改，请重试')
    if (action === 'pin' && !pinLibraryCover(root, slot!, input.photoId!)) throw new ApiError(404, '这张照片不在这个图库里')
    if (action === 'reset') clearLibraryCovers(root)
    for (const [i, c] of targets.entries()) {
      if (release) drop.run(owner, c.slot)
      if (pool[i]) replaceSlot('library', owner, c.slot, [{ slot: c.slot, priority: 0, photoId: pool[i] }])
    }
    return libraryCovers([root], missing).get(root)!
  }).immediate()
  const after = snapshot(owner)
  if (action === 'pin' && JSON.stringify(before) === JSON.stringify(after)) return { covers }
  const undoToken = randomUUID()
  if (history.size >= 32) history.delete(history.keys().next().value!)
  history.set(undoToken, { db, owner, before, after })
  return { covers, undoToken, nextHistory }
}
