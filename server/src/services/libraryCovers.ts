import { getDB, getSetting, setSetting } from '../db'
import { dayKey } from './days'
import { TAKEN_SQL } from './photoFilter'
import { getMissingThumbIds } from './libraryStorage'
import { keyOf } from './librarySettings'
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

type Pin = Candidate & { slot: number; library: string }
/** 还能用的选中照片：照片还在这个图库里，不在垃圾桶里 */
function pinsByLibrary(missing: string): Map<string, Pin[]> {
  const rows = getDB().prepare(`
    SELECT c.library, c.slot, p.* FROM library_covers c
    JOIN (SELECT ${COLUMNS} FROM photos WHERE ${USABLE}) p ON p.id = c.photoId
  `).all({ missing }) as Pin[]
  return groupBy(rows.filter((r) => keyOf(r.root) === r.library), (r) => r.library)
}

/** 各图库的封面。照片不够 9 张时有几张给几张，同一张照片不会出现两次 */
export function libraryCovers(roots: (string | null)[], missingIds = getMissingThumbIds()): Map<string | null, LibraryCover[]> {
  const missing = JSON.stringify(missingIds)
  const pins = pinsByLibrary(missing)
  const out = new Map<string | null, LibraryCover[]>()
  for (const [root, auto] of autoCovers(roots, missing)) {
    const bySlot = new Map((pins.get(keyOf(root)) ?? []).filter((p) => p.slot < auto.length).map((p) => [p.slot, p]))
    const used = new Set([...bySlot.values()].map((p) => p.id))
    // 选中的照片本来也会被自动挑到别的格子：那一格换成被它顶掉的，其他格子不动
    const spare = auto.filter((c, i) => bySlot.has(i) && !used.has(c.id))
    out.set(root, auto.map((c, i) => {
      const pin = bySlot.get(i)
      const p = pin ?? (used.has(c.id) ? spare.shift()! : c)
      return { id: p.id, thumbnailUrl: p.thumbnailUrl, previewUrl: photoPreviewUrl({ ...p, scanRoot: p.root }), aspectRatio: p.aspectRatio, pinned: !!pin }
    }))
  }
  return out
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
  getDB().prepare('UPDATE library_covers SET library = ? WHERE library = ?').run(keyOf(newRoot), keyOf(oldRoot))
}
