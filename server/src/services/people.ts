import { batches } from './cacheFiles'
import { readRevision } from './readRevision'
/**
 * 人物：自动聚好的每一组脸就是一个人物，可以一直不起名。谁有哪些脸、几张照片只在这里算。
 *
 * - faces.personId 是自动归入的，随时可以重算；主人整理过的人物（移动、拆分、合并、起名、隐藏）把当时的脸都记进
 *   face_marks，自动分组和重新识别不再改动它们，拆开的两个人不会又并回去。
 * - 新的脸自动归进最像的人物；从谁那里移走过，就不再归给谁（face_exclusions）。
 * - 每次改动记一条 people_ops（当时涉及谁、动了几张脸），一直留着；撤销和重做也各记一条，用 people_op_links 指明针对哪几条。
 *   恢复用的数据另存在 people_steps，只留最近 30 步，从最近一步开始往回撤，撤销后没有新的改动就能重做，重启后都有效。
 * - 脸的编号（ref）：记进 face_marks 的是 m<face_marks.id>，其余是 f<faces.id>。重新分析会换掉 faces 的行，m 开头的不变
 */
import { createHash } from 'node:crypto'
import { getDB, getOpenDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { broadcastEvent } from './websocket'
import { alikeOrder, CANDIDATE_SIMILARITY, FaceIndex, FacePlacer, MIN_SIMILARITY, matchMarks, pairKey, similarity, type Box, type FaceNode, type Owner } from './faceGroup'

const KEY_MODEL = 'faceModel'
/** 最多能往回撤多少步 */
const KEEP_OPS = 30

/** 当前使用的模型（检测器/识别模型）；分组和张数只看这个模型的结果 */
export const getFaceModel = (): string => getSetting(KEY_MODEL) ?? ''
export function setFaceModel(model: string): void {
  if (model === getFaceModel()) return
  setSetting(KEY_MODEL, model)
  forgetVectors()
}

// ---------- 人物 ----------

type Person = { id: number; name: string | null; mergedInto: number | null; mergedAt: string | null; rootId: number; hidden: number }
const PERSON_COLUMNS = 'id, name, mergedInto, mergedAt, rootId, hidden'

const loadPeople = (): Map<number, Person> =>
  new Map((getDB().prepare(`SELECT ${PERSON_COLUMNS} FROM people`).all() as Person[]).map((p) => [p.id, p]))

/** 合并后算到同一个人名下的所有编号 */
const idsUnder = (people: Map<number, Person>, id: number): number[] => [...people.values()].filter((p) => p.rootId === id).map((p) => p.id)

function insertPerson(name: string | null): number {
  const db = getDB()
  const id = Number(db.prepare('INSERT INTO people (name, createdAt) VALUES (?, ?)').run(name, new Date().toISOString()).lastInsertRowid)
  db.prepare('UPDATE people SET rootId = id WHERE id = ?').run(id)
  return id
}

function recomputeRoots(): void {
  const all = loadPeople()
  const save = getDB().prepare('UPDATE people SET rootId = ? WHERE id = ?')
  for (const p of all.values()) {
    let root = p
    for (let next = all.get(root.mergedInto ?? -1); next && next.id !== p.id; next = all.get(root.mergedInto ?? -1)) root = next
    if (p.rootId !== root.id) save.run(root.id, p.id)
  }
}

function personOf(id: unknown): Person {
  const all = loadPeople()
  const p = all.get(all.get(Number(id))?.rootId ?? -1)
  if (!p) throw new ApiError(404, '人物不存在')
  return p
}

function cleanName(raw: unknown, except?: number): string {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
  if (!name) throw new ApiError(400, '请填写名字')
  if (name.length > 40) throw new ApiError(400, '名字最多 40 个字')
  for (const p of loadPeople().values()) {
    if (p.id === p.rootId && p.id !== except && p.name?.toLowerCase() === name.toLowerCase()) throw new ApiError(409, `已经有「${name}」，请直接选择`)
  }
  return name
}

// ---------- 记录改动，供撤销 ----------

type MarkRow = {
  id: number; photoId: string; personId: number | null; x: number | null; y: number | null; w: number | null; h: number | null
  fingerprint: string | null; model: string | null; lost: number; confirmedAt: string | null
}
const MARK_COLUMNS = 'id, photoId, personId, x, y, w, h, fingerprint, model, lost, confirmedAt'
type MarkSnap = MarkRow & { not: number[]; embedding?: string | null; crop?: string | null }
type FaceSnap = { id: number; personId: number | null }
type Snapshot = {
  /** null = 那时还没有，恢复时删掉 */
  marks: [number, MarkSnap | null][]
  people: [number, Person | null][]
  faces: FaceSnap[]
  /** 纠错时放开的脸对应的标记。重新识别会换脸的编号，不能把一起固定、清理的标记也拿来重判。 */
  releasedMarks?: number[]
}
/** 撤销前的样子，重做时用。links：哪张脸接着哪条 face_marks；keep：里面提到的人物，期间没有了就补回来 */
type AfterSnapshot = Snapshot & { links: [faceId: number, markId: number][]; keep: Person[] }

const EMPTY_PERSON = `NOT EXISTS (SELECT 1 FROM face_marks m WHERE m.personId = p.id) AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.personId = p.id)
  AND NOT EXISTS (SELECT 1 FROM people c WHERE c.mergedInto = p.id)`

/** 一次改动：改哪一行之前先在这里登记原样 */
class Op {
  private readonly marks = new Map<number, MarkSnap | null>()
  private readonly people = new Map<number, Person | null>()
  private readonly faces = new Map<number, FaceSnap>()
  /** 改完后要重新找归属的脸 */
  readonly replace = new Set<number>()

  mark(id: number, deleting = false): void {
    const seen = this.marks.get(id)
    if (seen === null || (seen && (!deleting || seen.embedding !== undefined))) return
    const db = getDB()
    const row = seen ?? (db.prepare(`SELECT ${MARK_COLUMNS} FROM face_marks WHERE id = ?`).get(id) as MarkRow)
    const snap: MarkSnap = { ...row, not: seen?.not ?? (db.prepare('SELECT personId FROM face_exclusions WHERE markId = ?').pluck().all(id) as number[]) }
    if (deleting) {
      const blob = db.prepare('SELECT embedding, crop FROM face_marks WHERE id = ?').get(id) as { embedding: Buffer | null; crop: Buffer | null }
      snap.embedding = blob.embedding?.toString('base64') ?? null
      snap.crop = blob.crop?.toString('base64') ?? null
    }
    this.marks.set(id, snap)
  }
  newMark(id: number): void {
    this.marks.set(id, null)
  }
  person(id: number): void {
    if (!this.people.has(id)) this.people.set(id, getDB().prepare(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`).get(id) as Person)
  }
  newPerson(name: string | null): number {
    const id = insertPerson(name)
    this.people.set(id, null)
    return id
  }
  /** 清掉自动归入的人物，稍后重新找归属 */
  release(faceIds: number[]): void {
    for (const id of faceIds) {
      this.place(id, null)
      this.replace.add(id)
    }
  }
  /** 改一张脸自动归入的人物 */
  place(faceId: number, personId: number | null): void {
    const db = getDB()
    if (!this.faces.has(faceId)) this.faces.set(faceId, db.prepare('SELECT id, personId FROM faces WHERE id = ?').get(faceId) as FaceSnap)
    db.prepare('UPDATE faces SET personId = ? WHERE id = ?').run(personId, faceId)
  }

  /** 一张脸都没有、也没有别人合进来的人物不留 */
  tidyPeople(): void {
    const db = getDB()
    const empty = db.prepare(`SELECT id FROM people p WHERE ${EMPTY_PERSON}`).pluck()
    for (let ids = empty.all() as number[]; ids.length; ids = empty.all() as number[]) {
      for (const id of ids) {
        this.person(id)
        for (const markId of db.prepare('SELECT markId FROM face_exclusions WHERE personId = ?').pluck().all(id) as number[]) this.mark(markId)
        db.prepare('DELETE FROM face_exclusions WHERE personId = ?').run(id)
        db.prepare('DELETE FROM people WHERE id = ?').run(id)
      }
    }
  }

  save(kind: string): number {
    const db = getDB()
    const before: Snapshot = { marks: [...this.marks], people: [...this.people], faces: [...this.faces.values()] }
    if (isCorrection(kind)) {
      before.releasedMarks = db.prepare('SELECT markId FROM faces WHERE id IN (SELECT value FROM json_each(?)) AND markId IS NOT NULL').pluck().all(jsonIds(this.replace)) as number[]
    }
    const id = addRecord(kind)
    const told = describe(kind, before, true)
    saveDetail(id, told)
    if (kind === 'unmerge') linkUnmerge(id, told.detail)
    // 有了新的改动，撤销过的就不能再重做，只留在历史里
    db.exec('DELETE FROM people_steps WHERE undoneBy IS NOT NULL; DELETE FROM people_undone_marks')
    db.prepare('INSERT INTO people_steps (opId, before, photos) VALUES (?, ?, ?)').run(id, JSON.stringify(before), told.photoIds && JSON.stringify(told.photoIds))
    db.prepare('DELETE FROM people_steps WHERE opId NOT IN (SELECT opId FROM people_steps ORDER BY opId DESC LIMIT ?)').run(KEEP_OPS)
    return id
  }
}

const addRecord = (kind: string): number =>
  Number(getDB().prepare('INSERT INTO people_ops (kind, createdAt) VALUES (?, ?)').run(kind, new Date().toISOString()).lastInsertRowid)

/** personId：归到了谁那里，或改的是谁；skipped：因为同一张照片里已经有这个人，没有移动的张数 */
export type OpResult = { opId: number; personId: number | null; skipped: number }

const isCorrection = (kind: string) => kind === 'reject' || kind === 'allow'
// 连续被打断后同步读最新数据，避免识别一直发布时整理操作无法推进。
const MAX_BATCH_ATTEMPTS = 2

/** 移出、取消排除只给放开的脸找已有的空位。和操作记录一起提交，不启动整批分组。 */
function matchReleased(ids: ReadonlySet<number>, candidates?: MatchCandidates): void {
  if (!ids.size) return
  const subset = candidates && ids.size === 1 && ids.has(candidates.target) ? candidates : undefined
  const index = subset ? loadIndex(undefined, subset.rows(), subset.vecs) : loadIndex()
  const save = getDB().prepare('UPDATE faces SET personId = ? WHERE id = ?')
  for (const id of ids) {
    index.place(id, true, 'match')
    if (index.touched.has(id)) save.run(index.nodes.get(id)!.owner, id)
  }
}

async function change(
  kind: string,
  fn: (op: Op) => { personId?: number; skipped?: number } | void,
  correction?: { refs: unknown; personId?: unknown },
): Promise<OpResult> {
  const db = getDB()
  const op = new Op()
  const commit = db.transaction((candidates?: MatchCandidates) => {
    // 在写事务的快照里核对，识别或其他整理操作先完成时，整批候选作废。
    if (candidates && (candidates.rev !== facesRev || candidates.version !== db.pragma('data_version', { simple: true }))) return null
    const { personId = null, skipped = 0 } = fn(op) ?? {}
    recomputeRoots()
    op.tidyPeople()
    if (isCorrection(kind)) matchReleased(op.replace, candidates)
    return { opId: op.save(kind), personId, skipped }
  })
  let result: OpResult | null = null
  if (correction && Array.isArray(correction.refs) && correction.refs.length === 1) {
    for (let attempt = 0; attempt < MAX_BATCH_ATTEMPTS && !result; attempt++) {
      const candidates = await matchCandidates(correction.refs[0], kind, correction.personId)
      if (getOpenDB() !== db) throw new ApiError(409, '图库已更改')
      result = commit.immediate(candidates)
    }
    // 不带候选时，matchReleased 在同一个写事务中按整库最新归属匹配。
    result ??= commit.immediate()!
  } else {
    result = commit()!
  }
  bumpFaces()
  if (!isCorrection(kind)) await placeFaces(op.replace)
  broadcastEvent({ type: 'people-changed' })
  return result
}

// ---------- 撤销、重做 ----------

/** 最近一步有效的改动，撤销从它开始 */
export const lastOp = (): { id: number; kind: string } | null =>
  (getDB().prepare('SELECT o.id, o.kind FROM people_steps s JOIN people_ops o ON o.id = s.opId WHERE s.undoneBy IS NULL ORDER BY s.opId DESC LIMIT 1').get() as { id: number; kind: string } | undefined) ?? null

/** 下一次重做的是哪一次撤销：后撤销的先重做，一次撤了几步就一起重做 */
const nextRedo = (): number | null => getDB().prepare('SELECT MAX(undoneBy) FROM people_steps').pluck().get() as number | null

/** 历史里最新一条的编号；撤销和重做也会加一条，变了就说明界面上看到的已经过时 */
export const historyHead = (): number => (getDB().prepare('SELECT MAX(id) FROM people_ops').pluck().get() as number | null) ?? 0

function assertHead(seen: unknown): void {
  if (Number(seen) !== historyHead()) throw new ApiError(409, '操作历史已有变化，请重新查看')
}

const jsonIds = (ids: Iterable<number>) => JSON.stringify([...ids])

/** 恢复之前先记下这些行现在的样子，供重做（在事务里调用） */
function capture(before: Snapshot): AfterSnapshot {
  const db = getDB()
  const markOf = db.prepare(`SELECT ${MARK_COLUMNS} FROM face_marks WHERE id = ?`)
  const notOf = db.prepare('SELECT personId FROM face_exclusions WHERE markId = ?').pluck()
  const marks = before.marks.map(([id]): [number, MarkSnap | null] => {
    const row = markOf.get(id) as MarkRow | undefined
    return [id, row ? { ...row, not: notOf.all(id) as number[] } : null]
  })
  // 恢复时会删掉的行整行另存，特征和头像都在
  const dropped = jsonIds(before.marks.flatMap(([id, m]) => (m ? [] : [id])))
  db.prepare(`INSERT OR REPLACE INTO people_undone_marks (${MARK_COLUMNS}, embedding, crop) SELECT ${MARK_COLUMNS}, embedding, crop FROM face_marks WHERE id IN (SELECT value FROM json_each(?))`).run(dropped)
  const links = db.prepare('SELECT id, markId FROM faces WHERE markId IN (SELECT value FROM json_each(?))').raw().all(dropped) as [number, number][]

  const now = loadPeople()
  const people = before.people.map(([id]): [number, Person | null] => [id, now.get(id) ?? null])
  const faces = db.prepare(
    `SELECT id, personId FROM faces WHERE id IN (SELECT value FROM json_each(@faces)) OR personId IN (SELECT value FROM json_each(@made))`,
  ).all({ faces: jsonIds([...before.faces.map((f) => f.id), ...links.map(([id]) => id)]), made: jsonIds(before.people.flatMap(([id, p]) => (p ? [] : [id]))) }) as FaceSnap[]
  const named = new Set([...marks.flatMap(([, m]) => (m ? [m.personId, ...m.not] : [])), ...faces.map((f) => f.personId), ...people.map(([, p]) => p?.mergedInto ?? null)])
  return { marks, people, faces, links, releasedMarks: before.releasedMarks, keep: [...named].flatMap((id) => now.get(id ?? -1) ?? []) }
}

/** 重做时脸已经重新识别过，编号对不上：按位置或特征接回新的脸 */
function relink(markIds: number[]): void {
  const db = getDB()
  const model = getFaceModel()
  const vecOf = (b: Buffer | null) => (b ? toVector(b) : null)
  const rows = db.prepare(
    `SELECT id, photoId, x, y, w, h, fingerprint, model, embedding FROM face_marks k
     WHERE id IN (SELECT value FROM json_each(?)) AND x IS NOT NULL AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.markId = k.id AND f.model = ?)`,
  ).all(jsonIds(markIds), model) as (Box & { id: number; photoId: string; fingerprint: string | null; model: string | null; embedding: Buffer | null })[]
  const facesIn = db.prepare('SELECT id, x, y, w, h, embedding FROM faces WHERE photoId = ? AND model = ? AND markId IS NULL')
  const scanned = db.prepare('SELECT fingerprint FROM face_scans WHERE photoId = ? AND model = ?').pluck()
  const link = db.prepare('UPDATE faces SET markId = ? WHERE id = ?')
  for (const photoId of new Set(rows.map((r) => r.photoId))) {
    const faces = facesIn.all(photoId, model) as (Box & { id: number; embedding: Buffer })[]
    const own = rows.filter((r) => r.photoId === photoId).map((r) => ({ id: r.id, box: r, fingerprint: r.fingerprint, model: r.model, vec: vecOf(r.embedding) }))
    for (const [markId, i] of matchMarks(own, faces.map((f) => ({ box: f, vec: toVector(f.embedding) })), scanned.get(photoId, model) as string ?? '', model)) link.run(markId, faces[i].id)
  }
}

/** 换成快照里的样子（在事务里调用）。返回没有归属的脸，要重新找一次：期间重新分析过、自动归进了会消失的人物，或归属要重新看 */
function restore(snap: Snapshot | AfterSnapshot, correction: boolean): Set<number> {
  const db = getDB()
  const redo = 'links' in snap ? snap : null
  const releasedMarks = snap.releasedMarks && new Set(snap.releasedMarks)
  const orphans = new Set<number>()
  const free = (rows: unknown[]) => (rows as number[]).forEach((id) => orphans.add(id))
  // 拆开合并：合并以后自动归进来的，也重新看更像谁
  const now = loadPeople()
  for (const [id, p] of snap.people) {
    const root = now.get(id)?.rootId
    if (!p || p.mergedInto || root === undefined || root === id) continue
    free(db.prepare('UPDATE faces SET personId = NULL WHERE personId IN (SELECT id FROM people WHERE rootId = ?) RETURNING id').pluck().all(root))
  }
  const savePerson = (p: Person, conflict: string) =>
    db.prepare(`INSERT INTO people (id, name, mergedInto, mergedAt, rootId, hidden, createdAt) VALUES (@id, @name, @mergedInto, @mergedAt, @rootId, @hidden, @now) ON CONFLICT(id) DO ${conflict}`)
      .run({ ...p, hidden: p.hidden ?? 0, now: new Date().toISOString() })
  for (const [, p] of snap.people) if (p) savePerson(p, 'UPDATE SET name = excluded.name, mergedInto = excluded.mergedInto, mergedAt = excluded.mergedAt, hidden = excluded.hidden')
  // 期间重新识别过，没起名的人物可能已经换了编号
  for (const p of redo?.keep ?? []) savePerson(p, 'NOTHING')

  const kept = snap.marks.flatMap(([id, m]) => (m ? [id] : []))
  // 又有一个人物回来了：现在归着这些脸的人那里，期间自动归进去的也重新看更像谁
  // 撤销移出最后一张脸也会恢复人物，但不能因此重分接收方的其他脸。
  const back = !correction && snap.people.some(([id, p]) => p && !now.has(id))
  const holders = new Set<number>()
  const holdersOf = db.prepare(
    `SELECT DISTINCT COALESCE(k.personId, f.personId) FROM faces f LEFT JOIN face_marks k ON k.id = f.markId
     WHERE f.id IN (SELECT value FROM json_each(@faces)) OR f.markId IN (SELECT value FROM json_each(@marks))`,
  ).pluck()
  const hold = () => (holdersOf.all({ faces: jsonIds(snap.faces.map((f) => f.id)), marks: jsonIds(kept) }) as (number | null)[]).forEach((id) => id !== null && holders.add(id))
  hold()
  if (redo) {
    const ids = jsonIds(kept)
    db.prepare(`INSERT OR IGNORE INTO face_marks (${MARK_COLUMNS}, embedding, crop) SELECT ${MARK_COLUMNS}, embedding, crop FROM people_undone_marks WHERE id IN (SELECT value FROM json_each(?))`).run(ids)
    db.prepare('DELETE FROM people_undone_marks WHERE id IN (SELECT value FROM json_each(?))').run(ids)
    const link = db.prepare('UPDATE faces SET markId = ? WHERE id = ? AND markId IS NULL AND EXISTS (SELECT 1 FROM face_marks WHERE id = ?)')
    for (const [faceId, markId] of redo.links) link.run(markId, faceId, markId)
    relink(kept)
    hold()
  }

  if (releasedMarks?.size) {
    // 重新识别后只接得上标记。新脸可能还自动归在刚恢复的排除对象名下，解除标记前先找到它。
    free(db.prepare(
      `UPDATE faces SET personId = NULL WHERE model = ? AND markId IN (SELECT value FROM json_each(?))
       AND id NOT IN (SELECT value FROM json_each(?)) RETURNING id`,
    ).pluck().all(getFaceModel(), jsonIds(releasedMarks), jsonIds(snap.faces.map((f) => f.id))))
  }
  if (!redo && releasedMarks) {
    // 移出时 pin 把同一人物的其他自动归属转成了人工标记。即使脸换过编号，撤销时也原样转回。
    const pinned = snap.marks.flatMap(([id, m]) => !m?.personId && !releasedMarks.has(id) ? [id] : [])
    db.prepare(
      `UPDATE faces AS f SET personId = m.personId FROM face_marks m
       WHERE f.markId = m.id AND f.model = ? AND m.personId IS NOT NULL AND m.id IN (SELECT value FROM json_each(?))`,
    ).run(getFaceModel(), jsonIds(pinned))
  }
  for (const [id, m] of snap.marks) {
    if (!m) {
      const unlinked = db.prepare('UPDATE faces SET markId = NULL WHERE markId = ? RETURNING id').pluck().all(id)
      if (!releasedMarks || releasedMarks.has(id)) free(unlinked)
      db.prepare('DELETE FROM face_marks WHERE id = ?').run(id)
      continue
    }
    const blob = (s: string | null | undefined) => (s ? Buffer.from(s, 'base64') : null)
    if (m.embedding !== undefined) {
      db.prepare(`INSERT OR IGNORE INTO face_marks (${MARK_COLUMNS}, embedding, crop) VALUES (@id, @photoId, @personId, @x, @y, @w, @h, @fingerprint, @model, @lost, @confirmedAt, @embedding, @crop)`)
        .run({ ...m, not: undefined, embedding: blob(m.embedding), crop: blob(m.crop) })
    }
    // 期间可能重新分析过，位置以现在的为准；只有「只记到照片」的来回要改位置
    db.prepare('UPDATE face_marks SET personId = @personId, confirmedAt = @confirmedAt WHERE id = @id').run({ id, personId: m.personId, confirmedAt: m.confirmedAt })
    if (m.x !== null) db.prepare('UPDATE face_marks SET x = @x, y = @y, w = @w, h = @h, lost = @lost WHERE id = @id AND x IS NULL').run({ id, x: m.x, y: m.y, w: m.w, h: m.h, lost: m.lost })
    else if (redo) db.prepare('UPDATE face_marks SET x = NULL, y = NULL, w = NULL, h = NULL, lost = 0 WHERE id = ?').run(id)
    db.prepare('DELETE FROM face_exclusions WHERE markId = ?').run(id)
    for (const n of m.not) db.prepare('INSERT OR IGNORE INTO face_exclusions (markId, personId) SELECT id, ? FROM face_marks WHERE id = ?').run(n, id)
  }
  for (const f of snap.faces) {
    db.prepare('UPDATE faces SET personId = ? WHERE id = ?').run(f.personId, f.id)
    // 纠错前本来就零散的脸也按快照恢复，只有换过编号等情况才需要再匹配。
    if (correction) orphans.delete(f.id)
  }
  // 归属已经定下来的脸不再留自动归入的人物
  if (redo) db.prepare('UPDATE faces SET personId = NULL WHERE markId IN (SELECT id FROM face_marks WHERE personId IS NOT NULL AND id IN (SELECT value FROM json_each(?)))').run(jsonIds(kept))
  for (const [id, p] of snap.people) if (!p) db.prepare('DELETE FROM people WHERE id = ?').run(id)
  free(db.prepare('UPDATE faces INDEXED BY idx_faces_person SET personId = NULL WHERE personId NOT IN (SELECT id FROM people) RETURNING id').pluck().all())
  db.prepare('DELETE FROM face_exclusions WHERE personId NOT IN (SELECT id FROM people)').run()
  recomputeRoots()

  const loosen = `UPDATE faces SET personId = NULL WHERE NOT EXISTS (SELECT 1 FROM face_marks k WHERE k.id = faces.markId AND k.personId IS NOT NULL)`
  if (back) {
    free(db.prepare(
      `${loosen} AND personId IN (SELECT id FROM people WHERE rootId IN (SELECT rootId FROM people WHERE id IN (SELECT value FROM json_each(?)))) AND id NOT IN (SELECT value FROM json_each(?)) RETURNING id`,
    ).pluck().all(jsonIds(holders), jsonIds(snap.faces.map((f) => f.id))))
  }
  // 期间来了新照片，里面两张脸各归了一个人，现在又是同一个人了：定下来的留着，自动归入的重新找
  for (const { photoId, rootId } of db.prepare(
    `SELECT m.photoId, p.rootId FROM ${MEMBERS} m JOIN people p ON p.id = m.personId WHERE m.located GROUP BY m.photoId, p.rootId HAVING COUNT(*) > 1`,
  ).all({ model: getFaceModel() }) as { photoId: string; rootId: number }[]) {
    free(db.prepare(`${loosen} AND photoId = ? AND personId IN (SELECT id FROM people WHERE rootId = ?) RETURNING id`).pluck().all(photoId, rootId))
  }
  return orphans
}

/** opId 是新加的这条撤销或重做，ops 是它针对的那几条，最近的在前 */
export type TravelResult = { opId: number; ops: number[] }

/** 撤销或重做几步：要么全部完成，要么一步不动 */
async function travel(kind: 'undo' | 'redo', pick: () => number[]): Promise<TravelResult> {
  const db = getDB()
  const orphans = new Set<number>()
  const result = db.transaction(() => {
    const ops = pick()
    const act = addRecord(kind)
    for (const id of ops) {
      const row = db.prepare('SELECT s.before, s.after, o.kind FROM people_steps s JOIN people_ops o ON o.id = s.opId WHERE s.opId = ?').get(id) as { before: string; after: string | null; kind: string }
      const target = JSON.parse(kind === 'undo' ? row.before : row.after!) as Snapshot | AfterSnapshot
      const after = kind === 'undo' ? JSON.stringify(capture(target)) : null
      const correction = isCorrection(row.kind)
      const released = restore(target, correction)
      if (correction) matchReleased(released)
      else for (const face of released) orphans.add(face)
      db.prepare('UPDATE people_steps SET after = ?, undoneBy = ? WHERE opId = ?').run(after, kind === 'undo' ? act : null, id)
      db.prepare('INSERT INTO people_op_links (actId, opId) VALUES (?, ?)').run(act, id)
    }
    return { opId: act, ops: [...ops].sort((a, b) => b - a) }
  })()
  bumpFaces()
  // 恢复快照时已经归回原人物的脸，FaceIndex.place 会直接跳过。
  // 只给仍无归属的脸建索引，保留原队列的顺序。
  const loose = orphans.size && db.prepare(
    'SELECT id FROM faces WHERE id IN (SELECT value FROM json_each(?)) AND model = ? AND personId IS NULL LIMIT 1',
  ).get(jsonIds(orphans), getFaceModel())
  await placeFaces(loose ? orphans : [])
  broadcastEvent({ type: 'people-changed' })
  return result
}

const isActiveStep = (id: number): boolean => !!getDB().prepare('SELECT 1 FROM people_steps WHERE opId = ? AND undoneBy IS NULL').get(id)
/** 这一条之后还有效的操作，最近的在前 */
const stepsAfter = (id: number) => getDB().prepare('SELECT opId FROM people_steps WHERE undoneBy IS NULL AND opId > ? ORDER BY opId DESC').pluck().all(id) as number[]

/** 撤销最近一步。之后又改过的不能跳过去单独撤 */
export const undoOp = (opId: unknown, seen: unknown = historyHead()): Promise<TravelResult> =>
  travel('undo', () => {
    const id = Number(opId)
    if (lastOp()?.id !== id) throw new ApiError(409, isActiveStep(id) ? '之后又有改动，无法撤销这一步' : '这一步已不能撤销')
    assertHead(seen)
    return [id]
  })

/** 回到这一条刚做完的时候：它自己留着，之后的一起撤销 */
export const returnTo = (opId: unknown, seen: unknown): Promise<TravelResult> =>
  travel('undo', () => {
    assertHead(seen)
    return laterSteps(Number(opId))
  })

function laterSteps(id: number): number[] {
  if (!isActiveStep(id)) throw new ApiError(409, '无法回到这一步，只能查看')
  const ops = stepsAfter(id)
  if (!ops.length) throw new ApiError(409, '之后没有可撤销的操作')
  return ops
}

/** 重做最近撤销的那一次；actId 是那条撤销记录 */
export const redoOp = (actId: unknown, seen: unknown = historyHead()): Promise<TravelResult> =>
  travel('redo', () => {
    if (!nextRedo() || nextRedo() !== Number(actId)) throw new ApiError(409, '这一步已不能重做')
    assertHead(seen)
    return getDB().prepare('SELECT opId FROM people_steps WHERE undoneBy = ? ORDER BY opId').pluck().all(Number(actId)) as number[]
  })

// ---------- 操作历史 ----------

/** 当时的名字和代表脸；之后改名、合并都不影响 */
type Who = { id: number; name: string | null; cover: string | null }
type OpDetail = {
  /** 原来是谁；合并、隐藏时是涉及的几位 */
  from: Who[]
  /** 归到谁、合到谁，或改的是谁 */
  to: Who | null
  /** to 是这次新建的 */
  made: boolean
  /** 改名前后 */
  names: [string | null, string | null] | null
  /** 动了几张脸、涉及几张照片；旧记录里推不出来的为 null */
  faces: number | null
  photos: number | null
}
type CropRow = { photoId: string; crop: Buffer }
/** faces：动了哪些脸，按这个顺序展开；photoIds：涉及哪些照片，旧记录里不确定的为 null；crops：用到的头像 */
type Told = { detail: OpDetail; faces: string[]; photoIds: string[] | null; crops: Map<string, CropRow> }

/** 沿着合并关系找到最后算谁 */
function rootIn(people: Map<number, Person>, id: number | null | undefined): number | null {
  let p = people.get(id ?? -1)
  for (let next = people.get(p?.mergedInto ?? -1); next && next.id !== id; next = people.get(next.mergedInto ?? -1)) p = next
  return p?.id ?? null
}

/** 这个人和合进来的所有编号；except 里的不往下找 */
function treeOf(people: Map<number, Person>, id: number, except: number[] = []): number[] {
  const own = new Set([id])
  for (let size = 0; size !== own.size;) {
    size = own.size
    for (const p of people.values()) if (own.has(p.mergedInto ?? -1) && !except.includes(p.id)) own.add(p.id)
  }
  return [...own]
}

/**
 * 一次改动做了什么：拿改之前的记录和现在的库对比，刚改完时调用。
 * live = false 是补旧记录：人物有几张照片可能已经和当时不同，不写；分不清是不是这次动的脸，张数也不写
 */
function describe(kind: string, before: Snapshot, live: boolean): Told {
  const db = getDB()
  const model = getFaceModel()
  const now = loadPeople()
  const then = new Map(now)
  for (const [id, p] of before.people) {
    if (p) then.set(id, p)
    else then.delete(id)
  }
  const detail: OpDetail = { from: [], to: null, made: false, names: null, faces: 0, photos: 0 }
  const told = (faces: string[], photoIds: string[] | null): Told => ({
    detail: { ...detail, photos: photoIds && photoIds.length }, faces, photoIds, crops: cropsOf([...faces, ...[...detail.from, detail.to].flatMap((w) => w?.cover ?? [])]),
  })

  // ---- 动了哪些脸 ----
  const markOf = db.prepare('SELECT photoId, personId, x, w * h AS area, crop IS NOT NULL AS hasCrop FROM face_marks WHERE id = ?')
  const faceOf = db.prepare('SELECT id, personId FROM faces WHERE markId = ? AND model = ?')
  const notOf = db.prepare('SELECT personId FROM face_exclusions WHERE markId = ?').pluck()
  const autoWas = new Map(before.faces.map((f) => [f.id, f.personId]))
  type Moved = { id: number; photoId: string; located: boolean; area: number; hasCrop: number; from: number | null }
  const moved: Moved[] = []
  const removed: string[] = []
  let to: number | null = null
  let unsure = false
  for (const [id, snap] of before.marks) {
    const mark = markOf.get(id) as { photoId: string; personId: number | null; x: number | null; area: number | null; hasCrop: number } | undefined
    if (!mark) continue
    const face = faceOf.get(id, model) as { id: number; personId: number | null } | undefined
    const from = rootIn(then, snap?.personId ?? (face && autoWas.has(face.id) ? autoWas.get(face.id) : face?.personId))
    const add = (was: number | null) => moved.push({ id, photoId: mark.photoId, located: mark.x !== null, area: mark.area ?? 0, hasCrop: mark.hasCrop, from: was })
    if (kind === 'assign' || kind === 'split') {
      const root = rootIn(now, mark.personId)
      if (root === null || root === from) continue
      // 重新识别过，对不上原来的脸：不知道是这次移的，还是本来就在
      if (!live && !snap && mark.x !== null && !(face && autoWas.has(face.id)) && then.has(root)) unsure = true
      else {
        to = root
        add(from)
      }
    } else if (kind === 'reject') {
      if (mark.personId === null && from !== null && (snap?.personId || (face && autoWas.has(face.id)))) add(from)
      else {
        const old = snap?.not ?? []
        const person = (notOf.all(id) as number[]).find((p) => !old.includes(p))
        if (person === undefined) continue
        // 从「可能遗漏」里排除：归属没变，只记下不是谁
        to = rootIn(now, person)
        add(null)
      }
    } else if (kind === 'allow') {
      const left = notOf.all(id) as number[]
      to = rootIn(now, snap?.not.find((p) => !left.includes(p)))
      add(null)
    } else if (kind === 'keep') {
      to = rootIn(now, mark.personId)
      add(null)
    }
  }
  if (kind === 'remove') {
    const snap = before.marks[0]?.[1]
    to = rootIn(now, snap?.personId) ?? rootIn(then, snap?.personId)
    if (snap) removed.push(snap.photoId)
  }

  // ---- 涉及谁 ----
  const skip = JSON.stringify(moved.map((m) => m.id))
  // 同面积保留原查询的顺序：先按标记和脸编号，再按人物和标记编号取没有识别结果的记录。
  const best = db.prepare(
    `SELECT m.faceId, m.markId, m.photoId FROM ${historyMembers} m WHERE m.hasCrop AND COALESCE(m.markId, 0) NOT IN (SELECT value FROM json_each(@skip))
     ORDER BY ${visible('m')} DESC, m.area DESC, m.faceId IS NULL,
       CASE WHEN m.faceId IS NULL THEN m.personId END, m.markId, m.faceId LIMIT 1`,
  )
  /** 代表脸不用这次动的那几张，免得把移走的人当成留下的人 */
  const who = (id: number, except: number[] = []): Who => {
    const person = now.get(id) ?? then.get(id)!
    const kept = best.get({ model, ids: JSON.stringify(treeOf(now, id, except)), skip }) as Parameters<typeof itemOf>[0] | undefined
    const own = moved.filter((m) => m.hasCrop && (m.from === id || (id === to && (kind === 'assign' || kind === 'split')))).sort((a, b) => b.area - a.area)[0]
    return { id, name: person.name, cover: kept ? itemOf(kept).ref : own ? `m${own.id}` : null }
  }
  const photosOf = (ids: number[]) =>
    db.prepare(`SELECT DISTINCT m.photoId FROM ${historyMembers} m WHERE ${visible('m')}`).pluck().all({ model, ids: JSON.stringify(ids) }) as string[]

  if (kind === 'rename' || kind === 'hide' || kind === 'show' || kind === 'merge' || kind === 'unmerge') {
    const changed = before.people.flatMap(([id, p]) => (p && now.has(id) ? [p] : []))
    const ids = changed.map((p) => p.id)
    const trees = ids.flatMap((id) => treeOf(now, id))
    if (kind === 'rename' && changed[0]) {
      detail.to = who(ids[0])
      detail.names = [changed[0].name, now.get(ids[0])!.name]
    } else if (kind === 'merge') {
      const into = rootIn(now, ids[0])
      if (into !== null) {
        detail.to = who(into, ids)
        trees.push(...treeOf(now, into))
      }
      detail.from = ids.map((id) => who(id))
    } else if (kind === 'unmerge' && changed[0]) {
      detail.to = who(ids[0])
      const from = rootIn(then, ids[0])
      if (from !== null && from !== ids[0]) detail.from = [who(from)]
    } else detail.from = ids.map((id) => who(id))
    detail.faces = null
    return told([], live ? photosOf(trees) : null)
  }

  detail.from = [...new Set(moved.flatMap((m) => m.from ?? []))].map((id) => who(id))
  if (to !== null && !(kind === 'reject' && detail.from.length)) {
    detail.to = who(to)
    detail.made = !then.has(to)
  }
  if (unsure) {
    detail.faces = null
    return told([], null)
  }
  const faces = moved.filter((m) => m.located)
  detail.faces = faces.length
  return told(faces.map((m) => `m${m.id}`), [...new Set([...removed, ...moved.map((m) => m.photoId)])])
}

/** 这些脸现在的头像和所在照片 */
function cropsOf(refs: string[]): Map<string, CropRow> {
  const out = new Map<string, CropRow>()
  for (const ref of refs) {
    const row = out.has(ref) ? undefined : cropRow(ref)
    if (row) out.set(ref, row)
  }
  return out
}

/** 写定这一条的内容；头像另存一份，同一张只存一次 */
function saveDetail(opId: number, told: Pick<Told, 'detail' | 'faces' | 'crops'>): void {
  const db = getDB()
  const add = db.prepare('INSERT INTO people_op_crops (photoId, hash, crop) VALUES (@photoId, @hash, @crop) ON CONFLICT DO UPDATE SET hash = excluded.hash RETURNING id').pluck()
  const ids = new Map([...told.crops].map(([ref, c]) => [ref, add.get({ ...c, hash: createHash('sha1').update(c.crop).digest('hex') }) as number]))
  const link = db.prepare('INSERT INTO people_op_faces (opId, seq, cropId) VALUES (?, ?, ?)')
  told.faces.forEach((ref, seq) => ids.has(ref) && link.run(opId, seq, ids.get(ref)))
  const own = (w: Who): Who => ({ ...w, cover: w.cover && ids.has(w.cover) ? `h${ids.get(w.cover)}` : null })
  const detail = { ...told.detail, from: told.detail.from.map(own), to: told.detail.to && own(told.detail.to) }
  db.prepare('UPDATE people_ops SET detail = ? WHERE id = ?').run(JSON.stringify(detail), opId)
}

/** 最后一次撤销或重做是撤销的，现在就是已撤销 */
const undoneSql = (id: string) =>
  `COALESCE((SELECT last.kind = 'undo' FROM people_op_links t JOIN people_ops last ON last.id = t.actId WHERE t.opId = ${id} AND last.kind IN ('undo', 'redo') ORDER BY last.id DESC LIMIT 1), 0)`

/** 撤销合并时指明是哪一次合并的。中间有内容不明的合并时不猜 */
function linkUnmerge(opId: number, detail: OpDetail): void {
  const db = getDB()
  const id = detail.to?.id
  if (id === undefined) return
  for (const m of db.prepare(`SELECT o.id, o.detail FROM people_ops o WHERE o.kind = 'merge' AND o.id < ? AND NOT ${undoneSql('o.id')} ORDER BY o.id DESC`).all(opId) as { id: number; detail: string | null }[]) {
    const from = m.detail ? (JSON.parse(m.detail) as OpDetail).from : []
    if (!from.length) return
    if (!from.some((w) => w.id === id)) continue
    db.prepare('INSERT OR IGNORE INTO people_op_links (actId, opId) VALUES (?, ?)').run(opId, m.id)
    return
  }
}

/**
 * 升级早先的记录，启动时调用一次。
 * - 没有写明做了什么的：从最近一次开始一步步倒回去，每一步都和当时的样子对比，看完全部作废，库里的归属不变；推不出来的留空，界面照实不显示
 * - 头像原来指向 face_marks，换成另存的一份；撤销合并接上对应的合并
 */
export function upgradeHistory(): void {
  const db = getDB()
  const ops = db.prepare('SELECT o.id, o.kind, o.detail, s.before FROM people_ops o JOIN people_steps s ON s.opId = o.id WHERE s.undoneBy IS NULL ORDER BY o.id DESC').all() as
    { id: number; kind: string; detail: string | null; before: string }[]
  const found = new Map<number, Pick<Told, 'detail' | 'faces' | 'photoIds' | 'crops'>>()
  if (ops.some((op) => !op.detail)) {
    const discard = new Error('只看不改')
    try {
      db.transaction(() => {
        for (const op of ops) {
          const before = JSON.parse(op.before) as Snapshot
          if (!op.detail) found.set(op.id, describe(op.kind, before, false))
          restore(before, isCorrection(op.kind))
        }
        throw discard
      })()
    } catch (e) {
      if (e !== discard) console.warn('[People] 有旧的操作记录读不出内容:', (e as Error).message)
    }
  }
  for (const op of ops) {
    if (!op.detail) continue
    const { refs, ...detail } = JSON.parse(op.detail) as OpDetail & { refs?: string[] }
    if (!refs) continue
    const crops = cropsOf([...refs, ...[...detail.from, detail.to].flatMap((w) => w?.cover ?? [])])
    const photoIds = [...new Set(refs.flatMap((ref) => crops.get(ref)?.photoId ?? []))]
    found.set(op.id, { detail, faces: refs, photoIds: refs.length && photoIds.length === detail.photos ? photoIds : null, crops })
  }
  if (!found.size) return
  db.transaction(() => {
    for (const [id, told] of found) {
      saveDetail(id, told)
      db.prepare('UPDATE people_steps SET photos = ? WHERE opId = ?').run(told.photoIds && JSON.stringify(told.photoIds), id)
    }
    for (const op of ops) if (op.kind === 'unmerge' && found.has(op.id)) linkUnmerge(op.id, found.get(op.id)!.detail)
  })()
}

type HistoryOp = { id: number; kind: string; at: string; detail: OpDetail | null }
export type HistoryItem = HistoryOp & {
  /** 撤销、重做、撤销合并针对的那几条，最近的在前 */
  ops: HistoryOp[]
  /** 针对这一条的撤销、重做和撤销合并，最近的在前 */
  acts: { id: number; kind: string; at: string; undone: boolean }[]
  undone: boolean
  /** 可以回到这一条之后 */
  back: boolean
}
export type History = {
  /** 提交撤销、重做时带上，期间有变化就不执行 */
  head: number
  limit: number
  /** 现在能往回撤几步 */
  steps: number
  undo: HistoryOp | null
  redo: { id: number; ops: HistoryOp[] } | null
  total: number
  items: HistoryItem[]
}

type OpRow = { id: number; kind: string; at: string; detail: string | null }
const OP_COLUMNS = 'o.id, o.kind, o.createdAt AS at, o.detail'

/** 照片已经从软件里彻底删掉的，头像也没有了 */
function opOf({ id, kind, at, detail }: OpRow): HistoryOp {
  if (!detail) return { id, kind, at, detail: null }
  const told = JSON.parse(detail) as OpDetail
  const shown = (w: Who): Who => ({ ...w, cover: w.cover && hasCrop(w.cover) ? w.cover : null })
  return { id, kind, at, detail: { ...told, from: told.from.map(shown), to: told.to && shown(told.to) } }
}

const opsWhere = (where: string, ...args: unknown[]): HistoryOp[] =>
  (getDB().prepare(`SELECT ${OP_COLUMNS} FROM people_ops o WHERE ${where} ORDER BY o.id DESC`).all(...args) as OpRow[]).map(opOf)

/** 全部操作，最近的在前，先给 limit 条；要看更早的某一条时 reach 是它的编号，一直列到它 */
export function listHistory(limit = 100, reach = 0): History {
  const db = getDB()
  const rows = db.prepare(
    `SELECT ${OP_COLUMNS}, ${undoneSql('o.id')} AS undone FROM people_ops o WHERE o.id >= MIN(@reach, COALESCE((SELECT id FROM people_ops ORDER BY id DESC LIMIT 1 OFFSET @skip), 0)) ORDER BY o.id DESC`,
  ).all({ reach: reach || Number.MAX_SAFE_INTEGER, skip: limit - 1 }) as (OpRow & { undone: number })[]
  const steps = db.prepare('SELECT opId FROM people_steps WHERE undoneBy IS NULL ORDER BY opId DESC').pluck().all() as number[]
  const active = new Set(steps.slice(1))
  const acts = db.prepare(`SELECT a.id, a.kind, a.createdAt AS at, ${undoneSql('a.id')} AS undone FROM people_op_links l JOIN people_ops a ON a.id = l.actId WHERE l.opId = ? ORDER BY a.id DESC`)
  const targets = 'o.id IN (SELECT opId FROM people_op_links WHERE actId = ?)'
  const redo = nextRedo()
  return {
    head: historyHead(),
    limit: KEEP_OPS,
    steps: steps.length,
    undo: steps.length ? opsWhere('o.id = ?', steps[0])[0] : null,
    redo: redo ? { id: redo, ops: opsWhere(targets, redo) } : null,
    total: db.prepare('SELECT COUNT(*) FROM people_ops').pluck().get() as number,
    items: rows.map((r) => ({
      ...opOf(r),
      ops: r.kind === 'undo' || r.kind === 'redo' || r.kind === 'unmerge' ? opsWhere(targets, r.id) : [],
      acts: (acts.all(r.id) as { id: number; kind: string; at: string; undone: number }[]).map((a) => ({ ...a, undone: !!a.undone })),
      undone: !!r.undone,
      back: active.has(r.id),
    })),
  }
}

/** 回到这一条之后会撤掉哪几步、涉及几位人物和几张照片；有旧记录不确定时数量为 null。只看不改 */
export type ReturnPreview = { head: number; keep: HistoryOp; ops: HistoryOp[]; people: number | null; photos: number | null }

export function previewReturn(opId: unknown): ReturnPreview {
  const id = Number(opId)
  laterSteps(id)
  const ops = opsWhere('o.id IN (SELECT opId FROM people_steps WHERE undoneBy IS NULL AND opId > ?)', id)
  const who = ops.map((o) => [...(o.detail?.from ?? []), ...(o.detail?.to ? [o.detail.to] : [])].map((w) => w.id))
  const photos = getDB().prepare('SELECT photos FROM people_steps WHERE undoneBy IS NULL AND opId > ?').pluck().all(id) as (string | null)[]
  return {
    head: historyHead(),
    keep: opsWhere('o.id = ?', id)[0],
    ops,
    people: who.every((w) => w.length) ? new Set(who.flat()).size : null,
    photos: photos.every((p) => p !== null) ? new Set(photos.flatMap((p) => JSON.parse(p!) as string[])).size : null,
  }
}

/** 这一步动了哪些脸；照片已经不在图库里的不列 */
export function historyFaces(id: unknown): FaceItem[] {
  const db = getDB()
  if (!db.prepare('SELECT 1 FROM people_ops WHERE id = ?').get(Number(id))) throw new ApiError(404, '记录不存在')
  return db.prepare(`SELECT 'h' || c.id AS ref, c.photoId FROM people_op_faces l JOIN people_op_crops c ON c.id = l.cropId WHERE l.opId = ? AND ${visible('c')} ORDER BY l.seq`).all(Number(id)) as FaceItem[]
}

// ---------- 自动分组 ----------

/** faces、face_marks、people 每变一次加一：正在进行的分组发现变了就重新读归属 */
let facesRev = 0
export function bumpFaces(): void {
  facesRev++
}

// 特征读一次要几百毫秒（几万张脸），连续操作时留在内存里，闲下来就放掉
let vectors: Map<number, Float32Array> | null = null
let releaseTimer: ReturnType<typeof setTimeout> | null = null
const VECTOR_IDLE_MS = 120_000

const toVector = (b: Buffer): Float32Array => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
export const fromVector = (v: Float32Array): Buffer => Buffer.from(v.buffer, v.byteOffset, v.byteLength)

function cacheVectors(next: Map<number, Float32Array>): void {
  vectors = next
  if (releaseTimer) clearTimeout(releaseTimer)
  releaseTimer = setTimeout(() => (vectors = null), VECTOR_IDLE_MS)
  releaseTimer.unref()
}

function vectorsOf(ids: number[], model: string): Map<number, Float32Array> {
  const old = vectors
  const next = new Map<number, Float32Array>()
  if (!old) {
    for (const r of getDB().prepare('SELECT id, embedding FROM faces WHERE model = ?').iterate(model) as Iterable<{ id: number; embedding: Buffer }>) next.set(r.id, toVector(r.embedding))
  } else {
    const get = getDB().prepare('SELECT embedding FROM faces WHERE id = ?').pluck()
    for (const id of ids) next.set(id, old.get(id) ?? toVector(get.get(id) as Buffer))
  }
  cacheVectors(next)
  return next
}

type IndexRow = { id: number; photoId: string; auto: number | null; markId: number | null; personId: number | null }
const indexRows = `SELECT f.id, f.photoId, f.personId AS auto, f.markId, m.personId
  FROM faces f LEFT JOIN face_marks m ON m.id = f.markId WHERE f.model = ?`

type MatchCandidates = {
  target: number
  rev: number
  version: number
  vecs: Map<number, Float32Array>
  rows: () => IndexRow[]
}

function correctionFace(ref: unknown): IndexRow | undefined {
  const m = typeof ref === 'string' && refPattern.exec(ref)
  if (!m) return
  return getDB().prepare(indexRows + ` AND f.${m[1] === 'f' ? 'id' : 'markId'} = ?`).get(getFaceModel(), Number(m[2])) as IndexRow | undefined
}

// 单脸纠错只看相近的脸和同图占位。事务外分批筛特征，归属、排除、待复核和离线标记仍在事务内读取。
// 同分按原 idx_faces_summary 的顺序交给 FaceIndex，不能按相似度预先截断。
async function matchCandidates(ref: unknown, kind: string, personId: unknown): Promise<MatchCandidates | undefined> {
  const db = getDB()
  const rev = facesRev
  const version = db.pragma('data_version', { simple: true }) as number
  const model = getFaceModel()
  const face = correctionFace(ref)
  if (!face) return
  // 只改排除记录时不读特征。实际放开了哪些脸仍由事务中的 op.release 决定。
  if (kind === 'allow' && face.personId !== null) return
  if (kind === 'reject' && personId !== undefined && rootIn(loadPeople(), face.personId ?? face.auto) !== personOf(personId).id) return
  const get = db.prepare('SELECT embedding FROM faces WHERE id = ?').pluck()
  const embedding = get.get(face.id) as Buffer | undefined
  if (!embedding) return
  const target = toVector(embedding)
  const old = vectors
  const vecs = new Map<number, Float32Array>()
  const near: number[] = []
  const page = db.prepare('SELECT id, embedding FROM faces NOT INDEXED WHERE id > ? AND model = ? ORDER BY id LIMIT 256')
  const ids = old ? db.prepare('SELECT id FROM faces WHERE model = ?').pluck().all(model) as number[] : null
  let after = 0
  while (true) {
    const rows = ids ? ids.slice(after, after + 256).map(id => ({ id, embedding: undefined }))
      : page.all(after, model) as { id: number; embedding: Buffer }[]
    for (const row of rows) {
      let vec = old?.get(row.id)
      if (!vec) {
        // 扫描可能在两批之间移除了这张脸。
        const value = row.embedding ?? get.get(row.id) as Buffer | undefined
        if (!value) continue
        vec = toVector(value)
      }
      vecs.set(row.id, vec)
      if (similarity(target, vec) >= MIN_SIMILARITY) near.push(row.id)
    }
    if (rows.length < 256) break
    after = ids ? after + rows.length : rows[rows.length - 1].id
    await new Promise(resolve => setImmediate(resolve))
    if (getOpenDB() !== db) throw new ApiError(409, '图库已更改')
    if (rev !== facesRev) break
  }
  return {
    rev, version, target: face.id, vecs,
    rows: () => {
      cacheVectors(vecs)
      return db.prepare(indexRows + ` AND f.id IN (
        SELECT value FROM json_each(?) UNION SELECT id FROM faces WHERE photoId = ? AND model = ?
      ) ORDER BY f.markId, f.id`).all(model, jsonIds(near), face.photoId, model) as IndexRow[]
    },
  }
}

// 发布后按编号分段读，段间有人工操作或模型变动时，丢弃旧快照。
async function readPublishedIndex(scope: ReadonlySet<string>, rev: number) {
  const model = getFaceModel()
  const rows: IndexRow[] = []
  const old = vectors
  const next = new Map<number, Float32Array>()
  const page = getDB().prepare(indexRows + ' AND f.id>? ORDER BY f.id LIMIT 256')
  const get = getDB().prepare('SELECT embedding FROM faces WHERE id=?').pluck()
  let after = 0
  while (rev === facesRev) {
    const batch = page.all(model, after) as IndexRow[]
    for (const row of batch) {
      rows.push(row)
      next.set(row.id, old?.get(row.id) ?? toVector(get.get(row.id) as Buffer))
      after = row.id
    }
    if (batch.length < 256) {
      vectors = next
      return loadIndex(scope, rows)
    }
    await new Promise(resolve => setImmediate(resolve))
  }
  return null
}

function loadIndex(scope?: ReadonlySet<string>, snapshot?: IndexRow[], prepared?: Map<number, Float32Array>): FaceIndex {
  const db = getDB()
  const model = getFaceModel()
  const people = loadPeople()
  const root = (id: number | null) => (id === null ? null : (people.get(id)?.rootId ?? null))
  const faces = snapshot ?? db.prepare(indexRows).all(model) as IndexRow[]
  const vecs = prepared ?? vectorsOf(faces.map((f) => f.id), model)

  const not = new Map<number, Set<number>>()
  // 排除过的脸现在对不上：这张照片里谁都不再归给那个人
  const photoNot = new Map<string, Set<number>>()
  const add = <K>(map: Map<K, Set<number>>, key: K, id: number) => map.set(key, (map.get(key) ?? new Set()).add(id))
  // 从一个人那里移到另一个人的：这两个人主人分开过
  const apart = new Set<string>()
  for (const e of db.prepare(
    `SELECT e.markId, e.personId, m.photoId, m.personId AS mine, EXISTS (SELECT 1 FROM faces f WHERE f.markId = m.id AND f.model = ?) AS found
     FROM face_exclusions e JOIN face_marks m ON m.id = e.markId`,
  ).all(model) as { markId: number; personId: number; photoId: string; mine: number | null; found: number }[]) {
    const id = root(e.personId)
    if (id === null) continue
    const mine = root(e.mine)
    if (mine !== null && mine !== id) apart.add(pairKey(mine, id))
    if (e.found) add(not, e.markId, id)
    else add(photoNot, e.photoId, id)
  }

  // 对不上的人工记录仍占一张照片。待复核时暂不把同图的新脸自动编入其他组。
  const reviewing = new Set<string>()
  for (const m of db.prepare(
    `SELECT m.photoId, m.personId, m.lost FROM face_marks m WHERE m.personId IS NOT NULL AND m.x IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.markId=m.id AND f.model=?)`,
  ).all(model) as { photoId: string; personId: number; lost: number }[]) {
    if (m.lost) reviewing.add(m.photoId)
    const owner = root(m.personId)
    if (owner !== null) add(photoNot, m.photoId, owner)
  }

  const nodes: FaceNode[] = faces.map((f) => {
    const person = root(f.personId)
    const own = f.markId === null ? undefined : not.get(f.markId)
    const all = photoNot.get(f.photoId)
    const fixed = person !== null || reviewing.has(f.photoId) || (scope !== undefined && !scope.has(f.photoId))
    return { id: f.id, photoId: f.photoId, vec: vecs.get(f.id)!, owner: person ?? root(f.auto), fixed, not: own && all ? new Set([...own, ...all]) : (own ?? all ?? null) }
  })
  // 确认过、但这个模型下还没有对应的脸（还没重新分析到、位置对不上、分析结果清掉了）：仍用它的特征认人
  const loose = db.prepare(
    `SELECT m.id, m.photoId, m.personId, m.embedding FROM face_marks m
     WHERE m.personId IS NOT NULL AND m.lost = 0 AND m.model = ? AND m.embedding IS NOT NULL AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.markId = m.id AND f.model = m.model)`,
  ).all(model) as { id: number; photoId: string; personId: number; embedding: Buffer }[]
  for (const m of loose) {
    const id = root(m.personId)
    if (id !== null) nodes.push({ id: -m.id, photoId: `m${m.id}`, vec: toVector(m.embedding), owner: id, fixed: true, not: null, anchor: true })
  }
  return new FaceIndex(nodes, () => insertPerson(null), apart)
}

/** 每处理这么久让出一次，别的请求不用等 */
const SLICE_MS = 40

/** 给这些脸找归属（以及附近还没有归属的旧脸）。已有特征直接用，不重新分析照片 */
export async function placeFaces(ids: Iterable<number>, { scope, cancelled }: { scope?: ReadonlySet<string>; cancelled?: () => boolean } = {}): Promise<void> {
  const placer = new FacePlacer(ids)
  const save = getDB().prepare('UPDATE faces SET personId = ? WHERE id = ?')
  let index: FaceIndex | null = null
  let rev = -1
  let attempts = 0
  while (placer.left && !cancelled?.()) {
    if (!index || rev !== facesRev) {
      rev = facesRev
      if (scope && cancelled && attempts < MAX_BATCH_ATTEMPTS) {
        attempts++
        index = await readPublishedIndex(scope, rev)
        if (!index || rev !== facesRev || cancelled()) continue
        if (index.nodes.size > 256) {
          await new Promise(resolve => setImmediate(resolve))
          continue
        }
      } else {
        index = loadIndex(scope)
      }
    }
    // 读完索引后让出的那一轮也可能被打断，真正开始处理人脸才清零。
    attempts = 0
    const current = index
    const until = performance.now() + (cancelled ? 20 : SLICE_MS)
    do placer.step(current)
    while (placer.left && performance.now() < until)
    if (current.touched.size) {
      getDB().transaction(() => {
        for (const id of current.touched) save.run(current.nodes.get(id)?.owner ?? null, id)
      })()
      current.touched.clear()
      rev = ++facesRev
    }
    if (placer.left) await new Promise((r) => setImmediate(r))
  }
  // 解散的组、照片都移走了的匿名人物不留
  getDB().transaction(() => {
    getDB().exec(`DELETE FROM people AS p WHERE name IS NULL AND ${EMPTY_PERSON};
      DELETE FROM face_exclusions WHERE personId NOT IN (SELECT id FROM people)`)
  })()
}

/** 全部重新分组：主人整理过的人物不动 */
export async function regroupAll(): Promise<void> {
  const db = getDB()
  db.prepare('UPDATE faces SET personId = NULL WHERE personId IS NOT NULL').run()
  await groupUnassigned()
}

async function groupUnassigned(paged = false) {
  const db = getDB()
  bumpFaces()
  const model = getFaceModel()
  if (!paged) {
    const ids = db.prepare('SELECT id FROM faces WHERE model = ? ORDER BY score DESC').pluck().all(model) as number[]
    return placeFaces(ids)
  }

  const cancelled = () => !db.open || model !== getFaceModel()
  const page = db.prepare('SELECT id, score, photoId FROM faces NOT INDEXED WHERE id > ? AND model = ? ORDER BY id LIMIT 256')
  const rows: { id: number; score: number; photoId: string }[] = []
  const scope = new Set<string>()
  let after = 0
  while (!cancelled()) {
    const part = page.all(after, model) as typeof rows
    for (const row of part) {
      rows.push(row)
      scope.add(row.photoId)
      after = row.id
    }
    if (part.length < 256) break
    await new Promise(resolve => setImmediate(resolve))
  }
  if (cancelled()) return
  rows.sort((a, b) => b.score - a.score || a.id - b.id)
  await placeFaces(rows.map(row => row.id), { scope, cancelled })
}

// ---------- 改动 ----------

type Target = { id: number; photoId: string; personId: number | null; faceId: number | null; auto: number | null }

const refPattern = /^([fm])(\d{1,15})$/

/** 给一张还没有记录的脸建 face_marks 行 */
function markFace(op: Op, faceId: number): number {
  const db = getDB()
  const id = Number(db.prepare(
    `INSERT INTO face_marks (photoId, x, y, w, h, fingerprint, model, embedding, crop)
     SELECT f.photoId, f.x, f.y, f.w, f.h, s.fingerprint, f.model, f.embedding, f.crop
     FROM faces f LEFT JOIN face_scans s ON s.photoId = f.photoId AND s.model = f.model WHERE f.id = ?`,
  ).run(faceId).lastInsertRowid)
  op.newMark(id)
  db.prepare('UPDATE faces SET markId = ? WHERE id = ?').run(id, faceId)
  return id
}

/** 把界面传来的编号换成 face_marks 的行，还没有记录的现在建一行 */
function targetsOf(op: Op, refs: unknown): Target[] {
  if (!Array.isArray(refs) || !refs.length || refs.length > 5000) throw new ApiError(400, '请先选择人脸')
  const db = getDB()
  const model = getFaceModel()
  return [...new Set(refs)].map((ref) => {
    const m = typeof ref === 'string' ? refPattern.exec(ref) : null
    if (!m) throw new ApiError(400, '请先选择人脸')
    const face = db.prepare(`SELECT id, photoId, markId, personId FROM faces WHERE ${m[1] === 'f' ? 'id' : 'markId'} = ? AND model = ?`)
      .get(Number(m[2]), model) as { id: number; photoId: string; markId: number | null; personId: number | null } | undefined
    const markId = m[1] === 'm' ? Number(m[2]) : face?.markId
    if (markId) {
      const mark = db.prepare('SELECT id, photoId, personId FROM face_marks WHERE id = ?').get(markId) as { id: number; photoId: string; personId: number | null } | undefined
      if (!mark) throw new ApiError(409, '人脸已更新，请重新选择')
      op.mark(markId)
      return { ...mark, faceId: face?.id ?? null, auto: face?.personId ?? null }
    }
    if (!face) throw new ApiError(409, '人脸已更新，请重新选择')
    return { id: markFace(op, face.id), photoId: face.photoId, personId: null, faceId: face.id, auto: face.personId }
  })
}

/** 把自动归在这个人名下的脸都记下来：主人整理过以后，重新分组不再打散，拆走的也不会又并回来 */
function pin(op: Op, id: number): void {
  const db = getDB()
  const rows = db.prepare(
    `SELECT f.id, f.markId FROM faces f INDEXED BY idx_faces_person
     WHERE f.personId IN (SELECT id FROM people WHERE rootId = ?) AND f.model = ? ORDER BY f.markId, f.id`,
  ).all(id, getFaceModel()) as { id: number; markId: number | null }[]
  const save = db.prepare('UPDATE face_marks SET personId = ?, lost = 0, confirmedAt = ? WHERE id = ?')
  const now = new Date().toISOString()
  for (const r of rows) {
    if (r.markId) op.mark(r.markId)
    save.run(id, now, r.markId ?? markFace(op, r.id))
    op.place(r.id, null)
  }
}

const exclude = (markId: number, personId: number) => getDB().prepare('INSERT OR IGNORE INTO face_exclusions (markId, personId) VALUES (?, ?)').run(markId, personId)

/** 归到哪个人：已有的、起个新名字，或新的匿名人物 */
export type Destination = { personId?: unknown; name?: unknown; unnamed?: unknown }

function destinationOf(op: Op, to: Destination): Person {
  if (to.personId !== undefined) return personOf(to.personId)
  const name = to.unnamed === true ? null : cleanName(to.name)
  const id = op.newPerson(name)
  return { id, name, mergedInto: null, mergedAt: null, rootId: id, hidden: 0 }
}

/**
 * 把选中的脸移到另一个人，或拆成一个新人物。只动选中的这几张脸，同一张照片里的其他脸不受影响。
 * 原来那个人剩下的脸留在原处；移走的记住「不是原来那个人」。
 * 目标人物在同一张照片里已经有一张定下来的脸时，这一张不移动，其余照常
 */
export function assignFaces(refs: unknown, to: Destination): Promise<OpResult> {
  return change(to.unnamed === true ? 'split' : 'assign', (op) => {
    const db = getDB()
    const targets = targetsOf(op, refs)
    if (new Set(targets.map((t) => t.photoId)).size !== targets.length) throw new ApiError(409, '同一张照片里的两张脸不能是同一个人')
    const people = loadPeople()
    const person = destinationOf(op, to)
    const ids = [...new Set([person.id, ...idsUnder(people, person.id)])]
    const marks = ids.map(() => '?').join(',')
    const others = db.prepare(`SELECT id, x, lost FROM face_marks WHERE photoId = ? AND id <> ? AND personId IN (${marks})`)
    const allow = db.prepare(`DELETE FROM face_exclusions WHERE markId = ? AND personId IN (${marks})`)
    const rivals = db.prepare(`SELECT id FROM faces WHERE model = ? AND photoId = ? AND markId IS NOT ? AND personId IN (${marks})`).pluck()
    const now = new Date().toISOString()
    const sources = new Set<number>()
    let skipped = 0

    for (const t of targets) {
      const same = others.all(t.photoId, t.id, ...ids) as { id: number; x: number | null; lost: number }[]
      // 照片里已经有这个人：自动归入的也算，不把它挤走
      if (same.some((o) => o.x !== null && !o.lost) || rivals.get(getFaceModel(), t.photoId, t.id, ...ids) !== undefined) {
        skipped++
        continue
      }
      for (const o of same) {
        // 原来只知道照片里有这个人，现在知道是哪张脸了
        op.mark(o.id, true)
        db.prepare('DELETE FROM face_marks WHERE id = ?').run(o.id)
      }
      allow.run(t.id, ...ids)
      const from = people.get(people.get(t.personId ?? t.auto ?? -1)?.rootId ?? -1)
      if (from && from.id !== person.id) {
        exclude(t.id, from.id)
        sources.add(from.id)
      }
      // 换了模型或原图后再移的：特征、位置记成现在这张脸的
      if (t.faceId !== null) {
        db.prepare(
          `UPDATE face_marks SET (x, y, w, h, fingerprint, model, embedding, crop) =
             (SELECT f.x, f.y, f.w, f.h, s.fingerprint, f.model, f.embedding, f.crop FROM faces f LEFT JOIN face_scans s ON s.photoId = f.photoId AND s.model = f.model WHERE f.id = ?)
           WHERE id = ?`,
        ).run(t.faceId, t.id)
        op.place(t.faceId, null)
      }
      // 合并过的人物里，原来就归这个人的不改写，撤销合并时才能各回各处
      const keep = t.personId !== null && ids.includes(t.personId)
      db.prepare('UPDATE face_marks SET personId = ?, lost = 0, confirmedAt = COALESCE(CASE WHEN ? THEN confirmedAt END, ?) WHERE id = ?').run(keep ? t.personId : person.id, keep ? 1 : 0, now, t.id)
    }
    if (skipped === targets.length) throw new ApiError(409, person.name ? `同一张照片里的另一张脸已经是「${person.name}」` : '同一张照片里已经有这个人的脸')
    for (const id of [...sources, person.id]) pin(op, id)
    return { personId: person.id, skipped }
  })
}

/** 移出：不是这个人，也不知道是谁。记住排除，重新识别也不会再归给他。
 *  personId：指明不是谁（从「可能遗漏」里排除）；这张脸本来就没归给这个人时，只记排除，归属不动 */
export async function rejectFaces(refs: unknown, personId?: unknown): Promise<OpResult> {
  // 大图未指定人物时，固定请求开始时看到的归属。提交时仍通过 personOf 跟随之后的合并。
  const single = personId === undefined && Array.isArray(refs) && refs.length === 1
  if (single) {
    const face = correctionFace(refs[0])
    let owner = face?.personId ?? face?.auto
    if (!face && typeof refs[0] === 'string') {
      // 重新识别后没有对应人脸的人工标记仍可移出。
      const mark = refPattern.exec(refs[0])
      if (mark?.[1] === 'm') owner = getDB().prepare('SELECT personId FROM face_marks WHERE id = ?').pluck().get(Number(mark[2])) as number | null
    }
    if (owner != null) personId = getDB().prepare('SELECT rootId FROM people WHERE id = ?').pluck().get(owner)
  }
  return change('reject', (op) => {
    const db = getDB()
    const people = loadPeople()
    const not = personId === undefined ? null : personOf(personId)
    const sources = new Set<number>()
    for (const t of targetsOf(op, refs)) {
      const from = people.get(people.get(t.personId ?? t.auto ?? -1)?.rootId ?? -1)
      if (single && !not && from) throw new ApiError(409, '人脸已更新，请重新选择')
      if (not && from?.id !== not.id) {
        exclude(t.id, not.id)
        continue
      }
      if (from) {
        exclude(t.id, from.id)
        sources.add(from.id)
      }
      db.prepare('UPDATE face_marks SET personId = NULL, confirmedAt = NULL WHERE id = ?').run(t.id)
      if (t.faceId !== null) op.release([t.faceId])
    }
    for (const id of sources) pin(op, id)
  }, { refs, personId })
}

/** 取消排除 */
export function allowPerson(ref: unknown, personId: unknown): Promise<OpResult> {
  return change('allow', (op) => {
    const person = personOf(personId)
    const db = getDB()
    for (const t of targetsOf(op, [ref])) {
      db.prepare('DELETE FROM face_exclusions WHERE markId = ? AND personId IN (SELECT id FROM people WHERE rootId = ?)').run(t.id, person.id)
      if (t.faceId !== null && t.personId === null) op.release([t.faceId])
    }
  }, { refs: [ref] })
}

/** 起名、改名；空的是去掉名字 */
export function renamePerson(id: unknown, rawName: unknown): Promise<OpResult> {
  return change('rename', (op) => {
    const person = personOf(id)
    const name = rawName === '' ? null : cleanName(rawName, person.id)
    op.person(person.id)
    getDB().prepare('UPDATE people SET name = ? WHERE id = ?').run(name, person.id)
    pin(op, person.id)
    return { personId: person.id }
  })
}

/** 隐藏或重新显示。隐藏的人物照样自动归入新照片，只是不列出来 */
export function hidePeople(ids: unknown, hidden: boolean): Promise<OpResult> {
  return change(hidden ? 'hide' : 'show', (op) => {
    for (const person of peopleOf(ids)) {
      op.person(person.id)
      getDB().prepare('UPDATE people SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, person.id)
      pin(op, person.id)
    }
  })
}

function peopleOf(ids: unknown): Person[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > 5000) throw new ApiError(400, '请先选择人物')
  return [...new Map(ids.map(personOf).map((p) => [p.id, p])).values()]
}

/** 这些人物里有两个以上同时出现的照片：说明不是同一个人，或有认错的脸，不能直接合并 */
export function sharedPhotos(ids: unknown): string[] {
  const list = peopleOf(ids).map((p) => p.id)
  return getDB().prepare(
    `SELECT m.photoId FROM ${rootMembers} m JOIN people p ON p.id = m.personId
     GROUP BY m.photoId HAVING COUNT(DISTINCT p.rootId) > 1`,
  ).pluck().all({ model: getFaceModel(), roots: jsonIds(list) }) as string[]
}

/** 把几个人物合成一个。合进有名字的那个；原来互相移走过的不再算数，主人已经说明是同一个人 */
export function mergePeople(ids: unknown, intoId: unknown): Promise<OpResult> {
  return change('merge', (op) => {
    const db = getDB()
    const picked = peopleOf(ids)
    let into = personOf(intoId)
    // 目标没有名字而别的有：合进有名字的，名字不会丢
    if (!into.name) into = picked.find((p) => p.name) ?? into
    const from = picked.filter((p) => p.id !== into.id)
    if (!from.length) throw new ApiError(400, '请选择另一个人物')
    const all = [into, ...from].map((p) => p.id)
    if (sharedPhotos(all).length) throw new ApiError(409, '有照片里同时出现了要合并的人物，请先核对这些照片')
    for (const id of all) pin(op, id)
    const roots = all.map(() => '?').join(',')
    const cross = db.prepare(
      `SELECT e.markId, e.personId FROM face_exclusions e JOIN face_marks m ON m.id = e.markId JOIN people a ON a.id = m.personId JOIN people b ON b.id = e.personId
       WHERE a.rootId IN (${roots}) AND b.rootId IN (${roots})`,
    ).all(...all, ...all) as { markId: number; personId: number }[]
    for (const e of cross) {
      op.mark(e.markId)
      db.prepare('DELETE FROM face_exclusions WHERE markId = ? AND personId = ?').run(e.markId, e.personId)
    }
    const now = new Date().toISOString()
    for (const p of from) {
      op.person(p.id)
      db.prepare('UPDATE people SET mergedInto = ?, mergedAt = ?, hidden = 0 WHERE id = ?').run(into.id, now, p.id)
    }
    return { personId: into.id }
  })
}

/** 合并以后才归进来的脸里，更像被合并那个人的 */
function closerMarks(person: Person): number[] {
  const db = getDB()
  const rows = db.prepare(
    `SELECT m.id, m.personId, m.confirmedAt, m.model, m.embedding FROM face_marks m JOIN people p ON p.id = m.personId
     WHERE p.rootId = ? AND m.embedding IS NOT NULL`,
  ).all(person.rootId) as { id: number; personId: number; confirmedAt: string | null; model: string; embedding: Buffer }[]
  const people = loadPeople()
  const under = (id: number) => {
    for (let p = people.get(id); p; p = people.get(p.mergedInto ?? -1)) if (p.id === person.id) return true
    return false
  }
  const items = rows.map((r) => ({ ...r, theirs: under(r.personId), vec: toVector(r.embedding) }))
  const during = new Set(items.filter((i) => !i.theirs && (i.confirmedAt ?? '') > (person.mergedAt ?? '')))
  const best = (i: (typeof items)[number], theirs: boolean) =>
    Math.max(-1, ...items.filter((o) => o.theirs === theirs && o.model === i.model && !during.has(o)).map((o) => similarity(i.vec, o.vec)))
  return [...during].filter((i) => best(i, true) > best(i, false)).map((i) => i.id)
}

/** 撤销合并：各自回到原来的名字和照片，合并以后归进来的脸更像谁就跟谁 */
export function unmergePerson(id: unknown): Promise<OpResult> {
  return change('unmerge', (op) => {
    const db = getDB()
    const person = loadPeople().get(Number(id))
    if (!person?.mergedInto) throw new ApiError(404, '合并记录不存在')
    for (const markId of closerMarks(person)) {
      op.mark(markId)
      db.prepare('UPDATE face_marks SET personId = ? WHERE id = ?').run(person.id, markId)
    }
    op.person(person.id)
    op.release(db.prepare('SELECT id FROM faces WHERE personId IN (SELECT id FROM people WHERE rootId = ?)').pluck().all(person.rootId) as number[])
    db.prepare('UPDATE people SET mergedInto = NULL, mergedAt = NULL WHERE id = ?').run(person.id)
    return { personId: person.id }
  })
}

/** 照片里有这个人，但没有找到脸（背影、侧脸）：只记到照片 */
export function addPhotoPerson(photoId: string, to: Destination): Promise<OpResult> {
  return change('assign', (op) => {
    const db = getDB()
    if (!db.prepare('SELECT 1 FROM photos WHERE id = ?').get(photoId)) throw new ApiError(404, '照片不存在')
    const person = destinationOf(op, to)
    if (db.prepare(`SELECT 1 FROM ${MEMBERS} m JOIN people p ON p.id = m.personId WHERE m.photoId = ? AND p.rootId = ?`).get({ model: getFaceModel() }, photoId, person.id)) {
      throw new ApiError(409, person.name ? `这张照片里已经有「${person.name}」` : '同一张照片里已经有这个人的脸')
    }
    op.newMark(Number(db.prepare('INSERT INTO face_marks (photoId, personId, confirmedAt) VALUES (?, ?, ?)').run(photoId, person.id, new Date().toISOString()).lastInsertRowid))
    pin(op, person.id)
    return { personId: person.id }
  })
}

/** 不知道是哪张脸的记录：keep = 只记到照片，否则去掉（这张照片里没有这个人） */
export function settleMark(ref: unknown, keep: boolean): Promise<OpResult> {
  return change(keep ? 'keep' : 'remove', (op) => {
    const db = getDB()
    const id = Number(refPattern.exec(String(ref))?.[2])
    const mark = db.prepare('SELECT id, lost FROM face_marks WHERE id = ? AND personId IS NOT NULL AND (lost = 1 OR x IS NULL)').get(id) as { id: number } | undefined
    if (!mark) throw new ApiError(404, '记录不存在')
    op.mark(id, true)
    if (keep) db.prepare('UPDATE face_marks SET x = NULL, y = NULL, w = NULL, h = NULL, lost = 0 WHERE id = ?').run(id)
    else db.prepare('DELETE FROM face_marks WHERE id = ?').run(id)
  })
}

// ---------- 清单 ----------

/**
 * 每张脸现在归谁：定下来的看 face_marks，其余看自动归入的。没有对应脸的记录（只记到照片、对不上位置、结果清掉了）也在内。
 * 用的时候绑定 @model
 */
const MEMBERS = `(
  SELECT f.id AS faceId, f.markId, f.photoId, COALESCE(k.personId, f.personId) AS personId, f.w * f.h AS area, 1 AS located, f.crop IS NOT NULL AS hasCrop
  FROM faces f LEFT JOIN face_marks k ON k.id = f.markId WHERE f.model = @model
  UNION ALL
  SELECT NULL, k.id, k.photoId, k.personId, k.w * k.h, k.x IS NOT NULL, k.crop IS NOT NULL
  FROM face_marks k WHERE k.personId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.markId = k.id AND f.model = @model)
)`

// 只算图库里现有、没放进垃圾桶的照片
const VISIBLE = 'EXISTS (SELECT 1 FROM photos ph WHERE ph.id = {t}.photoId) AND NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId = {t}.photoId)'
const visible = (table: string) => VISIBLE.replaceAll('{t}', table)

export type FaceItem = { ref: string; photoId: string }
const itemOf = (r: { faceId: number | null; markId: number | null; photoId: string }): FaceItem => ({ ref: r.markId ? `m${r.markId}` : `f${r.faceId}`, photoId: r.photoId })

/** name 为空是还没起名；cover 是画面里最大的一张脸 */
export type PersonSummary = { id: number; name: string | null; photoCount: number; cover: string | null; hidden: boolean }

/** 起过名字的在前，照片多的在前。没起名、照片又都不在图库里的不列 */
export function listPeople(): PersonSummary[] {
  const db = getDB()
  if (db.inTransaction) return summaries()
  const key = JSON.stringify([getFaceModel(), readRevision('people')])
  const previous = peopleCache.get(db)
  if (!previous) watchPeople()
  const changed = db.prepare('SELECT id FROM changed_people').pluck().all() as number[]
  if (previous?.key === key && !changed.length) return previous.items.map(item => ({ ...item }))
  let items: PersonSummary[]
  if (previous?.key === key && changed.length < previous.items.length / 2) {
    const dirty = new Set(changed)
    items = previous.items.filter(item => !dirty.has(item.id)).concat(summaries(changed))
    items.sort((a, b) => Number(a.name === null) - Number(b.name === null) || b.photoCount - a.photoCount || a.id - b.id)
  } else {
    items = summaries()
  }
  db.exec('DELETE FROM changed_people')
  peopleCache.set(db, { key, items })
  return items.map(item => ({ ...item }))
}

const peopleCache = new WeakMap<ReturnType<typeof getDB>, { key: string; items: PersonSummary[] }>()

// 同一次连接内只记受影响的根人物。归属改变时，旧归属和新归属都要重算。
function watchPeople() {
  const db = getDB()
  db.transaction(() => {
    db.exec('CREATE TEMP TABLE changed_people(id INTEGER PRIMARY KEY)')
    for (const table of ['people', 'faces', 'face_marks']) {
      for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
        const rows = event === 'UPDATE' ? ['OLD', 'NEW'] : [event === 'DELETE' ? 'OLD' : 'NEW']
        const changes = rows.map(row => {
          const owners = table === 'people' ? `SELECT ${row}.rootId AS id`
            : `SELECT rootId AS id FROM people WHERE id=${row}.personId OR id IN (${table === 'faces'
              ? `SELECT personId FROM face_marks WHERE id=${row}.markId`
              : `SELECT personId FROM faces WHERE markId=${row}.id`})`
          return `INSERT INTO changed_people SELECT id FROM (${owners}) WHERE id IS NOT NULL ON CONFLICT DO NOTHING;`
        })
        db.exec(`CREATE TEMP TRIGGER changed_${table}_${event} AFTER ${event} ON ${table} BEGIN ${changes.join(' ')} END`)
      }
    }
  })()
}

function summaries(roots?: number[]): PersonSummary[] {
  const members = roots ? rootMembers : MEMBERS
  // 先按根人物汇总，再补上只有名字的人物。面积相同沿用成员编号、识别脸、标记的先后顺序。
  const rows = getDB().prepare(
    `WITH ordered AS (
       SELECT p.rootId, m.photoId, m.hasCrop, m.area, m.faceId, m.markId, ${visible('m')} AS ok
       FROM ${members} m JOIN people p ON p.id=m.personId
       ORDER BY p.rootId, p.id, m.faceId IS NULL, m.faceId, m.markId
     ), totals AS (
       SELECT rootId, COUNT(DISTINCT CASE WHEN ok THEN photoId END) photoCount,
         MAX(CASE WHEN hasCrop THEN area + ok*10 END) best, faceId, markId
       FROM ordered GROUP BY rootId
     )
     SELECT r.id, r.name, r.hidden, COALESCE(t.photoCount,0) photoCount, t.best, t.faceId, t.markId
     FROM people r LEFT JOIN totals t ON t.rootId=r.id
     WHERE r.id=r.rootId ${roots ? 'AND r.id IN (SELECT value FROM json_each(@roots))' : ''}
     ORDER BY r.name IS NULL, photoCount DESC, r.id`,
  ).all({ model: getFaceModel(), roots: JSON.stringify(roots) }) as { id: number; name: string | null; hidden: number; photoCount: number; best: number | null; faceId: number | null; markId: number | null }[]
  return rows
    .filter((r) => r.name || r.photoCount)
    .map((r) => ({ id: r.id, name: r.name, photoCount: r.photoCount, cover: r.best === null ? null : r.markId ? `m${r.markId}` : `f${r.faceId}`, hidden: !!r.hidden }))
}

/** 合进来的人物，撤销合并用 */
export type Merged = { id: number; name: string | null; photoCount: number; cover: string | null }
/** photoIds 新的在前；faces 按像不像排，混进来的另一个人会排在一起 */
export type PersonDetail = PersonSummary & { merged: Merged[]; photoIds: string[]; faces: FaceItem[] }

// 自动归属和人工标记分开走 personId 索引。没有匹配识别结果的标记仍要保留。
const membersOf = (owners: string, includeVectors: boolean) => `(
  WITH owners AS (${owners})
  SELECT f.id faceId, f.markId, f.photoId, f.personId, f.w*f.h area, 1 located, f.crop IS NOT NULL hasCrop${includeVectors ? ', f.embedding' : ''}
    FROM faces f INDEXED BY idx_faces_person LEFT JOIN face_marks k ON k.id=f.markId
    WHERE f.personId IN owners AND f.model=@model AND k.personId IS NULL
  UNION ALL
  SELECT f.id, k.id, COALESCE(f.photoId,k.photoId), k.personId,
    CASE WHEN f.id IS NULL THEN k.w*k.h ELSE f.w*f.h END, f.id IS NOT NULL OR k.x IS NOT NULL,
    CASE WHEN f.id IS NULL THEN k.crop IS NOT NULL ELSE f.crop IS NOT NULL END
    ${includeVectors ? ', CASE WHEN f.id IS NOT NULL THEN f.embedding WHEN k.model=@model THEN k.embedding END' : ''}
    FROM face_marks k LEFT JOIN faces f ON f.markId=k.id AND f.model=@model
    WHERE k.personId IN owners
)`
const rootMembers = membersOf('SELECT id FROM people WHERE rootId IN (SELECT value FROM json_each(@roots))', true)
const historyMembers = membersOf('SELECT value FROM json_each(@ids)', false)

export function personDetail(id: unknown): PersonDetail {
  const db = getDB()
  const root = db.prepare('SELECT rootId FROM people WHERE id=?').pluck().get(Number(id)) as number | undefined
  if (root == null) throw new ApiError(404, '人物不存在')
  const summary = summaries([root])[0]
  if (!summary) throw new ApiError(404, '人物不存在')
  const model = getFaceModel()
  const rows = db.prepare(
    `SELECT m.* FROM ${rootMembers} m JOIN photos ph ON ph.id=m.photoId
     WHERE NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId=m.photoId) ORDER BY ph.dateTaken DESC, m.markId, m.faceId`,
  ).all({ model, roots: JSON.stringify([root]) }) as { faceId: number | null; markId: number | null; photoId: string; located: number; personId: number; area: number; hasCrop: number; embedding: Buffer | null }[]
  const located = rows.filter(r => r.located).map(r => ({ r, blob: r.embedding }))
  const known = located.filter((l): l is typeof l & { blob: Buffer } => !!l.blob)
  const order = alikeOrder(known.map((l) => toVector(l.blob)))

  const group = db.prepare(`SELECT ${PERSON_COLUMNS} FROM people WHERE rootId=?`).all(root) as Person[]
  const people = new Map(group.map(p => [p.id, p]))
  // 直接合进来的各算各的（包括再往下合进它的）
  const merged = [...people.values()].filter((p) => p.mergedInto === root).map((p) => {
    const own = new Set(treeOf(people, p.id))
    const mine = rows.filter((r) => own.has(r.personId))
    const cover = mine.filter((r) => r.hasCrop).sort((a, b) => b.area - a.area)[0]
    return { id: p.id, name: p.name, photoCount: new Set(mine.map((r) => r.photoId)).size, cover: cover ? itemOf(cover).ref : null }
  })
  return {
    ...summary,
    photoIds: [...new Set(rows.map((r) => r.photoId))],
    faces: [...order.map((i) => known[i].r), ...located.filter((l) => !l.blob).map((l) => l.r)].map(itemOf),
    merged,
  }
}

/** lost：原图变了，对不上位置的是谁（没起名的为空串）；null = 没有归属的脸 */
export type LooseFace = FaceItem & { lost: string | null }

const LOST = `m.lost = 1 AND m.personId IS NOT NULL AND ${visible('m')}`

/** 没归到任何人的零散脸：位置对不上的在前，其余按清晰程度 */
export function listLoose(limit: number): { total: number; items: LooseFace[] } {
  const db = getDB()
  const model = getFaceModel()
  const rows = db.prepare(`WITH loose AS (
    SELECT NULL faceId, m.id markId, m.photoId, COALESCE(r.name,'') lost, 0 section, NULL score
    FROM face_marks m LEFT JOIN people p ON p.id=m.personId LEFT JOIN people r ON r.id=p.rootId WHERE ${LOST}
    UNION ALL
    SELECT f.id, f.markId, f.photoId, NULL, 1, f.score
    FROM faces f LEFT JOIN face_marks k ON k.id=f.markId
    WHERE f.model=? AND f.personId IS NULL AND k.personId IS NULL AND ${visible('f')}
  ) SELECT *, COUNT(*) OVER () total FROM loose
    ORDER BY section, CASE WHEN section=0 THEN markId END, score DESC, faceId LIMIT ?`)
    .all(model, Math.max(1, limit)) as { faceId: number | null; markId: number | null; photoId: string; lost: string | null; total: number }[]
  return { total: rows[0]?.total ?? 0, items: rows.slice(0, limit).map(row => ({ ...itemOf(row), lost: row.lost })) }
}

// 菜单只关心是否存在。人工指定的归属优先；没有对应识别结果的标记也保留。
export function peoplePresence() {
  const db = getDB()
  const model = getFaceModel()
  const listed = db.prepare(`SELECT 1 FROM people p JOIN people r ON r.id=p.rootId
    WHERE r.id=r.rootId AND r.hidden=@hidden AND (
      length(r.name)>0
      OR EXISTS (SELECT 1 FROM face_marks k WHERE k.personId=p.id AND ${visible('k')})
      OR EXISTS (SELECT 1 FROM faces f LEFT JOIN face_marks k ON k.id=f.markId
        WHERE f.personId=p.id AND k.personId IS NULL AND f.model=@model AND ${visible('f')})
    ) LIMIT 1`)
  const hasLoose = !!db.prepare(`SELECT 1 FROM face_marks m WHERE ${LOST} LIMIT 1`).get()
    || !!db.prepare(`SELECT 1 FROM faces f LEFT JOIN face_marks k ON k.id=f.markId
      WHERE f.model=? AND f.personId IS NULL AND k.personId IS NULL AND ${visible('f')} LIMIT 1`).get(model)
  return { hasPeople: !!listed.get({ model, hidden: 0 }), hasHidden: !!listed.get({ model, hidden: 1 }), hasLoose }
}

export type PhotoFace = FaceItem & {
  box: Box
  /** 归给了谁；null = 零散的脸 */
  personId: number | null
  name: string | null
  not: { id: number; name: string }[]
}
/** 只知道照片里有这个人，不知道是哪张脸；lost = 原来知道，原图变了以后对不上 */
export type PhotoMarkItem = { ref: string; personId: number; name: string | null; lost: boolean }

/** 一张照片里的脸，从左到右 */
export function photoFaces(photoId: string): { analysed: boolean; faces: PhotoFace[]; loose: PhotoMarkItem[] } {
  const db = getDB()
  const model = getFaceModel()
  const people = loadPeople()
  const rootOf = (id: number | null) => people.get(people.get(id ?? -1)?.rootId ?? -1)
  const marks = db.prepare(`SELECT ${MARK_COLUMNS} FROM face_marks WHERE photoId = ?`).all(photoId) as MarkRow[]
  const rows = db.prepare('SELECT id AS faceId, photoId, x, y, w, h, markId, personId FROM faces WHERE photoId = ? AND model = ?').all(photoId, model) as
    { faceId: number; photoId: string; x: number; y: number; w: number; h: number; markId: number | null; personId: number | null }[]
  const notOf = (markId: number | null) => {
    if (!markId) return []
    const ids = db.prepare('SELECT personId FROM face_exclusions WHERE markId = ?').pluck().all(markId) as number[]
    return [...new Map(ids.map(rootOf).filter((p): p is Person => !!p?.name).map((p) => [p.id, { id: p.id, name: p.name! }])).values()]
  }
  const faces: PhotoFace[] = rows.map((r) => {
    const person = rootOf(marks.find((m) => m.id === r.markId)?.personId ?? r.personId)
    return { ...itemOf(r), box: { x: r.x, y: r.y, w: r.w, h: r.h }, personId: person?.id ?? null, name: person?.name ?? null, not: notOf(r.markId) }
  })
  const linked = new Set(rows.map((r) => r.markId))
  const loose: PhotoMarkItem[] = []
  for (const m of marks) {
    const person = rootOf(m.personId)
    if (linked.has(m.id) || !person) continue
    // 分析结果清掉了：位置是当时记下的，照样标出来
    if (m.x !== null && !m.lost) faces.push({ ref: `m${m.id}`, photoId, box: { x: m.x, y: m.y!, w: m.w!, h: m.h! }, personId: person.id, name: person.name, not: notOf(m.id) })
    else loose.push({ ref: `m${m.id}`, personId: person.id, name: person.name, lost: !!m.lost })
  }
  return { analysed: !!db.prepare('SELECT 1 FROM face_scans WHERE photoId = ? AND model = ? AND error IS NULL').get(photoId, model), faces: faces.sort((a, b) => a.box.x - b.box.x), loose }
}

const CANDIDATE_LIMIT = 60
/** 和别的脸比较时，一个人物最多取这么多张做代表 */
const SAMPLES = 16

function samplesOf(nodes: FaceNode[]): FaceNode[] {
  const step = Math.max(1, nodes.length / SAMPLES)
  return Array.from({ length: Math.min(nodes.length, SAMPLES) }, (_, i) => nodes[Math.floor(i * step)])
}

/** 可能遗漏：没归到任何人、但和这个人有几分像的，最像的在前 */
export function listCandidates(id: unknown): FaceItem[] {
  const person = personOf(id)
  const nodes = [...loadIndex().nodes.values()]
  const own = nodes.filter((n) => n.owner === person.id)
  const taken = new Set(own.map((n) => n.photoId))
  const samples = samplesOf(own)
  const scored: { id: number; sim: number }[] = []
  for (const n of nodes) {
    if (n.owner || n.not?.has(person.id) || taken.has(n.photoId)) continue
    const sim = Math.max(...samples.map((s) => similarity(s.vec, n.vec)))
    if (sim >= CANDIDATE_SIMILARITY) scored.push({ id: n.id, sim })
  }
  scored.sort((a, b) => b.sim - a.sim)
  const get = getDB().prepare(`SELECT f.id AS faceId, f.markId, f.photoId FROM faces f WHERE f.id = ? AND ${visible('f')}`)
  return scored.slice(0, CANDIDATE_LIMIT).flatMap((s) => (get.get(s.id) as { faceId: number; markId: number | null; photoId: string } | undefined) ?? []).map(itemOf)
}

/** 其他人物的编号，和这个人（或这几张脸）最像的在前：合并、移动时要找的人通常就在最前面 */
export function similarPeople(from: { personId?: unknown; refs?: unknown }): number[] {
  const nodes = [...loadIndex().nodes.values()]
  let own: FaceNode[]
  let self: number | null = null
  if (from.personId !== undefined) {
    self = personOf(from.personId).id
    own = nodes.filter((n) => n.owner === self)
  } else {
    if (!Array.isArray(from.refs) || from.refs.length > 5000) throw new ApiError(400, '请先选择人脸')
    const byMark = getDB().prepare('SELECT id FROM faces WHERE markId = ? AND model = ?').pluck()
    const ids = new Set(from.refs.map((ref) => {
      const m = refPattern.exec(String(ref))
      return m?.[1] === 'm' ? ((byMark.get(Number(m[2]), getFaceModel()) as number | undefined) ?? -Number(m[2])) : Number(m?.[2])
    }))
    own = nodes.filter((n) => ids.has(n.id))
  }
  // 每张代表脸和对方最像的一张，取平均：混进一两张别人的脸不会排到最前
  const samples = samplesOf(own)
  const best = new Map<number, number[]>()
  for (const n of nodes) {
    if (!n.owner || n.owner === self) continue
    let row = best.get(n.owner)
    if (!row) best.set(n.owner, (row = samples.map(() => -1)))
    for (let i = 0; i < samples.length; i++) row[i] = Math.max(row[i], similarity(samples[i].vec, n.vec))
  }
  const total = (row: number[]) => row.reduce((sum, x) => sum + x, 0)
  return [...best].sort((a, b) => total(b[1]) - total(a[1])).map(([id]) => id)
}

// ---------- 头像 ----------

const CROP_TABLES: Record<string, string> = { f: 'faces', m: 'face_marks', h: 'people_op_crops' }
/** h 开头的是操作历史里另存的那份 */
const cropSource = (ref: string): [table: string, id: number] | null => {
  const m = /^([fmh])(\d{1,15})$/.exec(ref)
  return m && [CROP_TABLES[m[1]], Number(m[2])]
}
const cropRow = (ref: string): CropRow | undefined => {
  const from = cropSource(ref)
  return from ? (getDB().prepare(`SELECT photoId, crop FROM ${from[0]} WHERE id = ? AND crop IS NOT NULL`).get(from[1]) as CropRow | undefined) : undefined
}
const hasCrop = (ref: string): boolean => {
  const from = cropSource(ref)
  return !!from && !!getDB().prepare(`SELECT 1 FROM ${from[0]} WHERE id = ? AND crop IS NOT NULL`).get(from[1])
}
export function cropOf(ref: string): Buffer {
  const row = cropRow(ref)
  if (!row) throw new ApiError(404, '头像不存在')
  return row.crop
}

// ---------- 照片记录变动时跟着处理 ----------

/** 照片从图库里去掉：分析结果删掉，主人整理过的留着（照片回来后继续有效） */
export function dropPhotoFaces(where: string, ...args: unknown[]): void {
  const db = getDB()
  db.prepare(`DELETE FROM faces WHERE photoId IN (SELECT id FROM photos WHERE ${where})`).run(...args)
  db.prepare(`DELETE FROM face_scans WHERE photoId IN (SELECT id FROM photos WHERE ${where})`).run(...args)
  bumpFaces()
}

/** 同一张照片的 RAW 和 JPG 两条记录合成一条：JPG 上没有记录的，用 RAW 那条的 */
export function mergePhotoMarks(keepId: string, dropId: string): void {
  const db = getDB()
  dropPhotoFaces('id = ?', dropId)
  if (db.prepare('SELECT 1 FROM face_marks WHERE photoId = ?').get(keepId)) db.prepare('DELETE FROM face_marks WHERE photoId = ?').run(dropId)
  else db.prepare('UPDATE face_marks SET photoId = ? WHERE photoId = ?').run(keepId, dropId)
  // 操作历史和撤销用的数据也跟着换
  db.prepare('UPDATE OR IGNORE people_op_crops SET photoId = ? WHERE photoId = ?').run(keepId, dropId)
  db.prepare('UPDATE people_undone_marks SET photoId = ? WHERE photoId = ?').run(keepId, dropId)
  db.prepare('UPDATE people_steps SET before = replace(before, @from, @to), after = replace(after, @from, @to), photos = replace(photos, @from, @to)').run({ from: JSON.stringify(dropId), to: JSON.stringify(keepId) })
}

/** 数据库重置后编号从头开始，内存里的特征对不上了 */
export function forgetVectors(): void {
  vectors = null
  bumpFaces()
}

/**
 * 清掉这些照片的人脸识别结果。只清一种服务的，另一种的留着，换回去还能用；local 为 true 是 MyPhotoMap AI，否则是 MT Photos AI。
 * 换服务期间人物页还显示原来那种的结果，所以正在显示的总会清掉。人工整理都留着
 */
export function clearAnalysis(photoIds: readonly string[], scope: {
  local: boolean; model: string; face: number; scans: Map<string, number[]>
}): void {
  const db = getDB()
  const remove = db.prepare('DELETE FROM face_scans WHERE rowid=? AND photoId=?')
  db.transaction(() => {
    db.prepare(`DELETE FROM faces WHERE photoId IN (SELECT value FROM json_each(?))
      AND id<=? AND (model=? OR (model LIKE 'ai:%' OR model LIKE 'pending:ai:%')=?)`)
      .run(JSON.stringify(photoIds), scope.face, scope.model, Number(scope.local))
    for (const id of photoIds) for (const row of scope.scans.get(id) ?? []) remove.run(row, id)
  })()
  forgetVectors()
}

const CLEARING = 'clearingPeople'
const clearing = new WeakMap<ReturnType<typeof getDB>, Promise<void>>()

export async function resumeClearPeople() {
  if (!clearing.has(getDB()) && getSetting(CLEARING)) await clearPeople()
}

/** 删掉主人起的名字、所有整理和操作历史，按现有特征重新分组 */
export function clearPeople(): Promise<void> {
  const db = getDB()
  const running = clearing.get(db)
  if (running) return running
  const task = runClearPeople(db).finally(() => clearing.delete(db))
  clearing.set(db, task)
  return task
}

async function runClearPeople(db: ReturnType<typeof getDB>) {
  setSetting(CLEARING, '1')
  const forgetClear = () => db.prepare('DELETE FROM settings WHERE key=?').run(CLEARING)
  try {
    const linked = 'SELECT id FROM faces INDEXED BY idx_faces_summary WHERE markId IS NOT NULL OR personId IS NOT NULL'
    const clear = `UPDATE faces SET markId = NULL, personId = NULL WHERE id IN`
    const ids = db.prepare(linked).pluck().all() as number[]
    const reset = db.prepare(clear + ' (SELECT value FROM json_each(?))')
    await batches(ids, part => { reset.run(JSON.stringify(part)); bumpFaces() }, 256)
    // 人工记录保留到最后一个事务，和分批期间产生的新归属一起清除。
    db.transaction(() => {
      forgetClear()
      db.exec(`${clear} (${linked});
        DELETE FROM face_exclusions; DELETE FROM face_marks; DELETE FROM people;
        DELETE FROM people_ops; DELETE FROM people_op_links; DELETE FROM people_op_faces; DELETE FROM people_op_crops; DELETE FROM people_steps; DELETE FROM people_undone_marks`)
    })()
  } catch (error) {
    // 请求失败后由用户决定是否重试。退出时原连接已关闭，保留标记供下次启动继续。
    try { forgetClear() } catch { /* 保留原始错误 */ }
    throw error
  }
  await new Promise(resolve => setImmediate(resolve))
  if (!db.open) return
  await groupUnassigned(true)
  broadcastEvent({ type: 'people-changed' })
}
