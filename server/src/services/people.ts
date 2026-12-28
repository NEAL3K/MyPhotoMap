/**
 * 人物：主人确认的名字、归属、排除、合并，以及待确认 / 待核对 / 已确认三份清单。张数和状态只在这里算。
 *
 * - 主人的决定记在 people、face_marks、face_exclusions；faces 里的 groupId / suggestId 是自动分组的结果，随时可以重算。
 * - 自动分组只给建议，不写 face_marks。
 * - 每次改动记一条 people_ops（改之前的样子），可以从最近一次开始逐次撤销，重启后仍可撤销。
 * - 脸的编号（ref）：主人动过的是 m<face_marks.id>，没动过的是 f<faces.id>。重新分析会换掉 faces 的行，m 开头的不变
 */
import { getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { broadcastEvent } from './websocket'
import { CANDIDATE_SIMILARITY, FaceIndex, FacePlacer, similarity, type Box, type FaceNode, type Owner } from './faceGroup'

const KEY_MODEL = 'faceModel'
const KEY_GROUP_SEQ = 'faceGroupSeq'
const KEEP_OPS = 30

/** 当前使用的模型（检测器/识别模型）；分组、建议、待核对只看这个模型的结果 */
export const getFaceModel = (): string => getSetting(KEY_MODEL) ?? ''
export function setFaceModel(model: string): void {
  if (model === getFaceModel()) return
  setSetting(KEY_MODEL, model)
  forgetVectors()
}

// ---------- 人物 ----------

type Person = { id: number; name: string | null; mergedInto: number | null; mergedAt: string | null; rootId: number }

const loadPeople = (): Map<number, Person> =>
  new Map((getDB().prepare('SELECT id, name, mergedInto, mergedAt, rootId FROM people').all() as Person[]).map((p) => [p.id, p]))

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
  fingerprint: string | null; model: string | null; solo: number; lost: number; confirmedAt: string | null
}
const MARK_COLUMNS = 'id, photoId, personId, x, y, w, h, fingerprint, model, solo, lost, confirmedAt'
type MarkSnap = MarkRow & { not: number[]; embedding?: string | null; crop?: string | null }
type FaceSnap = { id: number; markId: number | null; groupId: number | null; suggestId: number | null }
type Snapshot = {
  /** null = 这次才新建的，撤销时删掉 */
  marks: [number, MarkSnap | null][]
  people: [number, Person | null][]
  faces: FaceSnap[]
}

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
    if (!this.people.has(id)) this.people.set(id, getDB().prepare('SELECT id, name, mergedInto, mergedAt, rootId FROM people WHERE id = ?').get(id) as Person)
  }
  newPerson(name: string | null): number {
    const db = getDB()
    const id = Number(db.prepare('INSERT INTO people (name, createdAt) VALUES (?, ?)').run(name, new Date().toISOString()).lastInsertRowid)
    db.prepare('UPDATE people SET rootId = id WHERE id = ?').run(id)
    this.people.set(id, null)
    return id
  }
  /** 清掉自动分组的结果，稍后重新找归属 */
  release(faceIds: number[]): void {
    const db = getDB()
    const get = db.prepare('SELECT id, markId, groupId, suggestId FROM faces WHERE id = ?')
    const clear = db.prepare('UPDATE faces SET groupId = NULL, suggestId = NULL WHERE id = ?')
    for (const id of faceIds) {
      this.face(get.get(id) as FaceSnap | undefined)
      clear.run(id)
      this.replace.add(id)
    }
  }
  face(row: FaceSnap | undefined): void {
    if (row && !this.faces.has(row.id)) this.faces.set(row.id, row)
  }

  /** 没有照片、也没有别人合进来的人物不留 */
  tidyPeople(): void {
    const db = getDB()
    const empty = db.prepare(
      `SELECT id FROM people p WHERE NOT EXISTS (SELECT 1 FROM face_marks m WHERE m.personId = p.id)
         AND NOT EXISTS (SELECT 1 FROM people c WHERE c.mergedInto = p.id)`,
    ).pluck()
    for (let ids = empty.all() as number[]; ids.length; ids = empty.all() as number[]) {
      for (const id of ids) {
        this.person(id)
        this.release(db.prepare('SELECT id FROM faces WHERE suggestId = ?').pluck().all(id) as number[])
        for (const markId of db.prepare('SELECT markId FROM face_exclusions WHERE personId = ?').pluck().all(id) as number[]) this.mark(markId)
        db.prepare('DELETE FROM face_exclusions WHERE personId = ?').run(id)
        db.prepare('DELETE FROM people WHERE id = ?').run(id)
      }
    }
  }

  save(kind: string): number {
    const db = getDB()
    const before: Snapshot = { marks: [...this.marks], people: [...this.people], faces: [...this.faces.values()] }
    const id = Number(db.prepare('INSERT INTO people_ops (kind, before, createdAt) VALUES (?, ?, ?)').run(kind, JSON.stringify(before), new Date().toISOString()).lastInsertRowid)
    db.prepare('DELETE FROM people_ops WHERE id <= ?').run(id - KEEP_OPS)
    return id
  }
}

export type OpResult = { opId: number; personId: number | null }

async function change(kind: string, fn: (op: Op) => number | null | void): Promise<OpResult> {
  const op = new Op()
  const result = getDB().transaction(() => {
    const personId = fn(op) ?? null
    recomputeRoots()
    op.tidyPeople()
    return { opId: op.save(kind), personId }
  })()
  bumpFaces()
  await placeFaces(op.replace)
  broadcastEvent({ type: 'people-changed' })
  return result
}

/** 最近一次可以撤销的改动 */
export const lastOp = (): { id: number; kind: string } | null =>
  (getDB().prepare('SELECT id, kind FROM people_ops ORDER BY id DESC LIMIT 1').get() as { id: number; kind: string } | undefined) ?? null

/** 只能撤销最近一次，免得盖掉之后的改动 */
export function undoOp(opId: unknown): { kind: string } {
  const db = getDB()
  const row = db.prepare('SELECT id, kind, before FROM people_ops ORDER BY id DESC LIMIT 1').get() as { id: number; kind: string; before: string } | undefined
  if (!row || row.id !== Number(opId)) throw new ApiError(409, '之后又有改动，无法撤销这一步')
  const before = JSON.parse(row.before) as Snapshot
  db.transaction(() => {
    for (const [id, p] of before.people) {
      if (p) {
        db.prepare(
          `INSERT INTO people (id, name, mergedInto, mergedAt, rootId, createdAt) VALUES (@id, @name, @mergedInto, @mergedAt, @rootId, @now)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, mergedInto = excluded.mergedInto, mergedAt = excluded.mergedAt`,
        ).run({ ...p, now: new Date().toISOString() })
      }
    }
    for (const [id, m] of before.marks) {
      if (!m) {
        db.prepare('UPDATE faces SET markId = NULL WHERE markId = ?').run(id)
        db.prepare('DELETE FROM face_marks WHERE id = ?').run(id)
        continue
      }
      const blob = (s: string | null | undefined) => (s ? Buffer.from(s, 'base64') : null)
      if (m.embedding !== undefined) {
        db.prepare(`INSERT OR IGNORE INTO face_marks (${MARK_COLUMNS}, embedding, crop) VALUES (@id, @photoId, @personId, @x, @y, @w, @h, @fingerprint, @model, @solo, @lost, @confirmedAt, @embedding, @crop)`)
          .run({ ...m, not: undefined, embedding: blob(m.embedding), crop: blob(m.crop) })
      }
      // 期间可能重新分析过，位置以现在的为准；只有改成「只记到照片」的要把位置放回来
      db.prepare('UPDATE face_marks SET personId = @personId, solo = @solo, confirmedAt = @confirmedAt WHERE id = @id').run({ id, personId: m.personId, solo: m.solo, confirmedAt: m.confirmedAt })
      if (m.x !== null) db.prepare('UPDATE face_marks SET x = @x, y = @y, w = @w, h = @h, lost = @lost WHERE id = @id AND x IS NULL').run({ id, x: m.x, y: m.y, w: m.w, h: m.h, lost: m.lost })
      db.prepare('DELETE FROM face_exclusions WHERE markId = ?').run(id)
      for (const n of m.not) db.prepare('INSERT OR IGNORE INTO face_exclusions (markId, personId) SELECT id, ? FROM face_marks WHERE id = ?').run(n, id)
    }
    for (const f of before.faces) db.prepare('UPDATE faces SET groupId = ?, suggestId = ? WHERE id = ?').run(f.groupId, f.suggestId, f.id)
    for (const [id, p] of before.people) if (!p) db.prepare('DELETE FROM people WHERE id = ?').run(id)
    recomputeRoots()
    db.prepare('DELETE FROM people_ops WHERE id = ?').run(row.id)
  })()
  bumpFaces()
  broadcastEvent({ type: 'people-changed' })
  return { kind: row.kind }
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

function vectorsOf(ids: number[], model: string): Map<number, Float32Array> {
  if (releaseTimer) clearTimeout(releaseTimer)
  releaseTimer = setTimeout(() => (vectors = null), VECTOR_IDLE_MS)
  releaseTimer.unref()
  const old = vectors
  const next = new Map<number, Float32Array>()
  if (!old) {
    for (const r of getDB().prepare('SELECT id, embedding FROM faces WHERE model = ?').iterate(model) as Iterable<{ id: number; embedding: Buffer }>) next.set(r.id, toVector(r.embedding))
  } else {
    const get = getDB().prepare('SELECT embedding FROM faces WHERE id = ?').pluck()
    for (const id of ids) next.set(id, old.get(id) ?? toVector(get.get(id) as Buffer))
  }
  vectors = next
  return next
}

function newGroupId(): number {
  const id = Number(getSetting(KEY_GROUP_SEQ) ?? 0) + 1
  setSetting(KEY_GROUP_SEQ, String(id))
  return id
}

function loadIndex(): FaceIndex {
  const db = getDB()
  const model = getFaceModel()
  const people = loadPeople()
  const root = (id: number | null) => (id === null ? null : (people.get(id)?.rootId ?? null))
  const faces = db.prepare(
    `SELECT f.id, f.photoId, f.groupId, f.suggestId, f.markId, m.personId, COALESCE(m.solo, 0) AS solo
     FROM faces f LEFT JOIN face_marks m ON m.id = f.markId WHERE f.model = ?`,
  ).all(model) as { id: number; photoId: string; groupId: number | null; suggestId: number | null; markId: number | null; personId: number | null; solo: number }[]
  const vecs = vectorsOf(faces.map((f) => f.id), model)

  const not = new Map<number, Set<number>>()
  // 排除过的脸现在对不上：这张照片里谁都不再建议成那个人
  const photoNot = new Map<string, Set<number>>()
  const add = <K>(map: Map<K, Set<number>>, key: K, id: number) => map.set(key, (map.get(key) ?? new Set()).add(id))
  for (const e of db.prepare(
    `SELECT e.markId, e.personId, m.photoId, EXISTS (SELECT 1 FROM faces f WHERE f.markId = m.id AND f.model = ?) AS found
     FROM face_exclusions e JOIN face_marks m ON m.id = e.markId`,
  ).all(model) as { markId: number; personId: number; photoId: string; found: number }[]) {
    const id = root(e.personId)
    if (id === null) continue
    if (e.found) add(not, e.markId, id)
    else add(photoNot, e.photoId, id)
  }

  const nodes: FaceNode[] = faces.map((f) => {
    const person = root(f.personId)
    const suggest = root(f.suggestId)
    const owner: Owner | null = person !== null ? `p${person}` : suggest !== null ? `p${suggest}` : f.groupId !== null ? `g${f.groupId}` : null
    const own = f.markId === null ? undefined : not.get(f.markId)
    const all = photoNot.get(f.photoId)
    return { id: f.id, photoId: f.photoId, vec: vecs.get(f.id)!, owner, fixed: person !== null, solo: !!f.solo, not: own && all ? new Set([...own, ...all]) : (own ?? all ?? null) }
  })
  // 确认过、但这个模型下还没有对应的脸（还没重新分析到、位置对不上、分析结果清掉了）：仍用它的特征认人
  const loose = db.prepare(
    `SELECT m.id, m.photoId, m.personId, m.embedding FROM face_marks m
     WHERE m.personId IS NOT NULL AND m.model = ? AND m.embedding IS NOT NULL AND NOT EXISTS (SELECT 1 FROM faces f WHERE f.markId = m.id AND f.model = m.model)`,
  ).all(model) as { id: number; photoId: string; personId: number; embedding: Buffer }[]
  for (const m of loose) {
    const id = root(m.personId)
    if (id !== null) nodes.push({ id: -m.id, photoId: `m${m.id}`, vec: toVector(m.embedding), owner: `p${id}`, fixed: true, solo: false, not: null, anchor: true })
  }
  return new FaceIndex(nodes, newGroupId)
}

/** 每处理这么久让出一次，别的请求不用等 */
const SLICE_MS = 40

/** 给这些脸找归属（以及附近还没有归属的旧脸）。已有特征直接用，不重新分析照片 */
export async function placeFaces(ids: Iterable<number>, cancelled: () => boolean = () => false): Promise<void> {
  const placer = new FacePlacer(ids)
  const save = getDB().prepare('UPDATE faces SET groupId = ?, suggestId = ? WHERE id = ?')
  let index: FaceIndex | null = null
  let rev = -1
  while (placer.left && !cancelled()) {
    if (!index || rev !== facesRev) {
      index = loadIndex()
      rev = facesRev
    }
    const current = index
    const until = performance.now() + SLICE_MS
    do placer.step(current)
    while (placer.left && performance.now() < until)
    if (current.touched.size) {
      getDB().transaction(() => {
        for (const id of current.touched) {
          const owner = current.nodes.get(id)?.owner
          const n = owner ? Number(owner.slice(1)) : null
          save.run(owner?.[0] === 'g' ? n : null, owner?.[0] === 'p' ? n : null, id)
        }
      })()
      current.touched.clear()
      rev = ++facesRev
    }
    if (placer.left) await new Promise((r) => setImmediate(r))
  }
}

/** 全部重新分组：确认过的不动 */
export async function regroupAll(): Promise<void> {
  const db = getDB()
  db.prepare('UPDATE faces SET groupId = NULL, suggestId = NULL').run()
  bumpFaces()
  await placeFaces(db.prepare('SELECT id FROM faces WHERE model = ? ORDER BY score DESC').pluck().all(getFaceModel()) as number[])
}

// ---------- 改动 ----------

type Target = { id: number; photoId: string; personId: number | null; faceId: number | null; groupId: number | null; suggestId: number | null }

const refPattern = /^([fm])(\d{1,15})$/

/** 把界面传来的编号换成 face_marks 的行，没动过的脸现在建一行 */
function targetsOf(op: Op, refs: unknown): Target[] {
  if (!Array.isArray(refs) || !refs.length || refs.length > 5000) throw new ApiError(400, '请先选择人脸')
  const db = getDB()
  const model = getFaceModel()
  return [...new Set(refs)].map((ref) => {
    const m = typeof ref === 'string' ? refPattern.exec(ref) : null
    if (!m) throw new ApiError(400, '请先选择人脸')
    const face = db.prepare(`SELECT id, photoId, markId, groupId, suggestId FROM faces WHERE ${m[1] === 'f' ? 'id = ?' : 'markId = ? AND model = ?'}`)
      .get(...(m[1] === 'f' ? [Number(m[2])] : [Number(m[2]), model])) as { id: number; photoId: string; markId: number | null; groupId: number | null; suggestId: number | null } | undefined
    op.face(face)
    const markId = m[1] === 'm' ? Number(m[2]) : face?.markId
    if (markId) {
      const mark = db.prepare('SELECT id, photoId, personId FROM face_marks WHERE id = ?').get(markId) as { id: number; photoId: string; personId: number | null } | undefined
      if (!mark) throw new ApiError(409, '人脸已更新，请重新选择')
      op.mark(markId)
      return { ...mark, faceId: face?.id ?? null, groupId: face?.groupId ?? null, suggestId: face?.suggestId ?? null }
    }
    if (!face) throw new ApiError(409, '人脸已更新，请重新选择')
    const id = Number(db.prepare(
      `INSERT INTO face_marks (photoId, x, y, w, h, fingerprint, model, embedding, crop)
       SELECT f.photoId, f.x, f.y, f.w, f.h, s.fingerprint, f.model, f.embedding, f.crop
       FROM faces f LEFT JOIN face_scans s ON s.photoId = f.photoId AND s.model = f.model WHERE f.id = ?`,
    ).run(face.id).lastInsertRowid)
    op.newMark(id)
    db.prepare('UPDATE faces SET markId = ? WHERE id = ?').run(id, face.id)
    return { id, photoId: face.photoId, personId: null, faceId: face.id, groupId: face.groupId, suggestId: face.suggestId }
  })
}

const exclude = (markId: number, personId: number) => getDB().prepare('INSERT OR IGNORE INTO face_exclusions (markId, personId) VALUES (?, ?)').run(markId, personId)

/** 归到哪个人：已有的、起个新名字、或先单独成一组不起名 */
export type Destination = { personId?: unknown; name?: unknown; unnamed?: unknown }

function destinationOf(op: Op, to: Destination): Person {
  if (to.personId !== undefined) return personOf(to.personId)
  const name = to.unnamed === true ? null : cleanName(to.name)
  const id = op.newPerson(name)
  return { id, name, mergedInto: null, mergedAt: null, rootId: id }
}

/** 确认是某人（确认建议、命名、改为、另分一组、补回漏掉的都走这里）。改成别人时记住「不是原来那个人」 */
export function assignFaces(refs: unknown, to: Destination): Promise<OpResult> {
  return change(to.unnamed === true ? 'split' : 'assign', (op) => {
    const db = getDB()
    const targets = targetsOf(op, refs)
    if (new Set(targets.map((t) => t.photoId)).size !== targets.length) throw new ApiError(409, '同一张照片里的两张脸不能是同一个人')
    const people = loadPeople()
    const person = destinationOf(op, to)
    const ids = [person.id, ...[...people.values()].filter((p) => p.rootId === person.id && p.id !== person.id).map((p) => p.id)]
    const marks = ids.map(() => '?').join(',')
    const label = person.name ?? ''
    const others = db.prepare(`SELECT id, x, lost FROM face_marks WHERE photoId = ? AND id <> ? AND personId IN (${marks})`)
    const denied = db.prepare(`SELECT 1 FROM face_exclusions WHERE markId = ? AND personId IN (${marks})`)
    const rivals = db.prepare(`SELECT id FROM faces WHERE photoId = ? AND markId IS NOT ? AND suggestId IN (${marks})`).pluck()
    const now = new Date().toISOString()

    for (const t of targets) {
      if (denied.get(t.id, ...ids)) throw new ApiError(409, `已排除「${label}」，请先取消排除`)
      for (const o of others.all(t.photoId, t.id, ...ids) as { id: number; x: number | null; lost: number }[]) {
        if (o.x !== null && !o.lost) throw new ApiError(409, `同一张照片里的另一张脸已经是「${label}」`)
        // 原来只知道照片里有这个人，现在知道是哪张脸了
        op.mark(o.id, true)
        db.prepare('DELETE FROM face_marks WHERE id = ?').run(o.id)
      }
      const from = people.get(people.get(t.personId ?? t.suggestId ?? -1)?.rootId ?? -1)
      if (from?.name && from.id !== person.id) exclude(t.id, from.id)
      // 换了模型或原图后确认的：特征、位置记成现在这张脸的
      if (t.faceId !== null) {
        db.prepare(
          `UPDATE face_marks SET (x, y, w, h, fingerprint, model, embedding, crop) =
             (SELECT f.x, f.y, f.w, f.h, s.fingerprint, f.model, f.embedding, f.crop FROM faces f LEFT JOIN face_scans s ON s.photoId = f.photoId AND s.model = f.model WHERE f.id = ?)
           WHERE id = ?`,
        ).run(t.faceId, t.id)
        db.prepare('UPDATE faces SET groupId = NULL, suggestId = NULL WHERE id = ?').run(t.faceId)
      }
      // 合并过的人物里，原来就归这个人的不改写，撤销合并时才能各回各处
      const keep = t.personId !== null && ids.includes(t.personId)
      db.prepare('UPDATE face_marks SET personId = ?, solo = 0, lost = 0, confirmedAt = COALESCE(CASE WHEN ? THEN confirmedAt END, ?) WHERE id = ?').run(keep ? t.personId : person.id, keep ? 1 : 0, now, t.id)
      op.release(rivals.all(t.photoId, t.id, ...ids) as number[])
    }
    // 同组剩下的重新找归属：和刚确认的人相近的，会变成对这个人的建议
    const mine = new Set(targets.map((t) => t.faceId))
    for (const g of new Set(targets.map((t) => t.groupId))) {
      if (g !== null) op.release((db.prepare('SELECT id FROM faces WHERE groupId = ?').pluck().all(g) as number[]).filter((id) => !mine.has(id)))
    }
    return person.id
  })
}

/** 「不是这个人」：记住排除，重新分析也不会再建议。还没有名字的组里移出来的，不再自动归组。
 *  personId：指明不是谁（从「可能漏掉的」里排除）；这张脸本来就没归给这个人时，只记排除，归属不动 */
export function rejectFaces(refs: unknown, personId?: unknown): Promise<OpResult> {
  return change('reject', (op) => {
    const db = getDB()
    const people = loadPeople()
    const not = personId === undefined ? null : personOf(personId)
    for (const t of targetsOf(op, refs)) {
      const from = people.get(people.get(t.personId ?? t.suggestId ?? -1)?.rootId ?? -1)
      if (not && from?.id !== not.id) {
        exclude(t.id, not.id)
        continue
      }
      if (from?.name) exclude(t.id, from.id)
      db.prepare('UPDATE face_marks SET personId = NULL, confirmedAt = NULL, solo = ? WHERE id = ?').run(from?.name ? 0 : 1, t.id)
      if (t.faceId !== null) op.release([t.faceId])
    }
  })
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
  })
}

export function renamePerson(id: unknown, rawName: unknown): Promise<OpResult> {
  return change('rename', (op) => {
    const person = personOf(id)
    const name = cleanName(rawName, person.id)
    op.person(person.id)
    getDB().prepare('UPDATE people SET name = ? WHERE id = ?').run(name, person.id)
    return person.id
  })
}

/** 把 from 合进 into。两人在同一张照片里出现过，或者互相排除过，说明不是同一个人，不能合并 */
export function mergePeople(fromId: unknown, intoId: unknown): Promise<OpResult> {
  return change('merge', (op) => {
    const db = getDB()
    const from = personOf(fromId)
    const into = personOf(intoId)
    if (from.id === into.id) throw new ApiError(400, '请选择另一个人物')
    const inRoot = 'personId IN (SELECT id FROM people WHERE rootId = ?)'
    if (db.prepare(`SELECT 1 FROM face_marks WHERE ${inRoot} AND photoId IN (SELECT photoId FROM face_marks WHERE ${inRoot})`).get(from.id, into.id)) {
      throw new ApiError(409, '两人出现在同一张照片里，请先核对这张照片')
    }
    const denied = db.prepare(`SELECT 1 FROM face_exclusions e JOIN face_marks m ON m.id = e.markId WHERE m.${inRoot} AND e.${inRoot}`)
    if (denied.get(from.id, into.id) || denied.get(into.id, from.id)) throw new ApiError(409, '两人之间有排除记录，请先取消排除')
    op.person(from.id)
    db.prepare('UPDATE people SET mergedInto = ?, mergedAt = ? WHERE id = ?').run(into.id, new Date().toISOString(), from.id)
    // 对这个人的建议按合并后的人重新核一遍（同一张照片里可能已经有了）
    op.release(db.prepare('SELECT id FROM faces WHERE suggestId IN (SELECT id FROM people WHERE rootId = ?)').pluck().all(from.id) as number[])
    return into.id
  })
}

type Merged = { id: number; name: string; unsure: number }

/** 合并期间确认的脸里，更像被合并那个人的：撤销合并时要问归谁 */
function unsureMarks(person: Person): number[] {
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
  const during = items.filter((i) => !i.theirs && (i.confirmedAt ?? '') > (person.mergedAt ?? ''))
  const best = (i: (typeof items)[number], theirs: boolean) =>
    Math.max(-1, ...items.filter((o) => o.theirs === theirs && o.model === i.model && !during.includes(o)).map((o) => similarity(i.vec, o.vec)))
  return during.filter((i) => best(i, true) > best(i, false)).map((i) => i.id)
}

/** 撤销合并：各自回到原来的名字和照片。back：合并期间确认、更像原来那个人的，退回待确认；否则留在合并后的人里 */
export function unmergePerson(id: unknown, back: boolean): Promise<OpResult> {
  return change('unmerge', (op) => {
    const db = getDB()
    const person = loadPeople().get(Number(id))
    if (!person?.mergedInto) throw new ApiError(404, '合并记录不存在')
    if (back) {
      for (const markId of unsureMarks(person)) {
        op.mark(markId)
        db.prepare('UPDATE face_marks SET personId = NULL, confirmedAt = NULL WHERE id = ?').run(markId)
        op.release(db.prepare('SELECT id FROM faces WHERE markId = ?').pluck().all(markId) as number[])
      }
    }
    op.person(person.id)
    op.release(db.prepare('SELECT id FROM faces WHERE suggestId IN (SELECT id FROM people WHERE rootId = ?)').pluck().all(person.rootId) as number[])
    db.prepare('UPDATE people SET mergedInto = NULL, mergedAt = NULL WHERE id = ?').run(person.id)
    return person.id
  })
}

/** 照片里有这个人，但没有找到脸（背影、侧脸）：只记到照片 */
export function addPhotoPerson(photoId: string, to: Destination): Promise<OpResult> {
  return change('assign', (op) => {
    const db = getDB()
    if (!db.prepare('SELECT 1 FROM photos WHERE id = ?').get(photoId)) throw new ApiError(404, '照片不存在')
    const person = destinationOf(op, to)
    if (db.prepare('SELECT 1 FROM face_marks m JOIN people p ON p.id = m.personId WHERE m.photoId = ? AND p.rootId = ?').get(photoId, person.id)) {
      throw new ApiError(409, `这张照片里已经有「${person.name}」`)
    }
    op.newMark(Number(db.prepare('INSERT INTO face_marks (photoId, personId, confirmedAt) VALUES (?, ?, ?)').run(photoId, person.id, new Date().toISOString()).lastInsertRowid))
    return person.id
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

// 只算图库里现有、没放进垃圾桶的照片
const VISIBLE = 'EXISTS (SELECT 1 FROM photos ph WHERE ph.id = {t}.photoId) AND NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId = {t}.photoId)'
const visible = (table: string) => VISIBLE.replaceAll('{t}', table)

export type FaceItem = { ref: string; photoId: string }
const itemOf = (r: { id: number; markId: number | null; photoId: string }): FaceItem => ({ ref: r.markId ? `m${r.markId}` : `f${r.id}`, photoId: r.photoId })

export type PersonSummary = { id: number; name: string; photoCount: number; cover: string | null }

/** 起过名字的人，照片多的在前 */
export function listPeople(): PersonSummary[] {
  return getDB().prepare(
    `SELECT r.id, r.name, COUNT(DISTINCT CASE WHEN ${visible('m')} THEN m.photoId END) AS photoCount,
       (SELECT 'm' || c.id FROM face_marks c JOIN people cp ON cp.id = c.personId WHERE cp.rootId = r.id AND c.crop IS NOT NULL ORDER BY c.w * c.h DESC, c.id LIMIT 1) AS cover
     FROM people r JOIN people p ON p.rootId = r.id LEFT JOIN face_marks m ON m.personId = p.id
     WHERE r.id = r.rootId AND r.name IS NOT NULL GROUP BY r.id ORDER BY photoCount DESC, r.id`,
  ).all() as PersonSummary[]
}

export type PersonDetail = PersonSummary & { merged: Merged[]; photoIds: string[]; faces: FaceItem[] }

export function personDetail(id: unknown): PersonDetail {
  const person = personOf(id)
  const summary = listPeople().find((p) => p.id === person.id)
  if (!summary) throw new ApiError(404, '人物不存在')
  const rows = getDB().prepare(
    `SELECT m.id, m.photoId, m.x FROM face_marks m JOIN people p ON p.id = m.personId JOIN photos ph ON ph.id = m.photoId
     WHERE p.rootId = ? AND ${visible('m')} ORDER BY ph.dateTaken DESC, m.id`,
  ).all(person.id) as { id: number; photoId: string; x: number | null }[]
  return {
    ...summary,
    photoIds: [...new Set(rows.map((r) => r.photoId))],
    faces: rows.filter((r) => r.x !== null).map((r) => ({ ref: `m${r.id}`, photoId: r.photoId })),
    merged: [...loadPeople().values()].filter((p) => p.mergedInto && p.rootId === person.id).map((p) => ({ id: p.id, name: p.name ?? '', unsure: unsureMarks(p).length })),
  }
}

export type PendingGroup = { key: Owner; personId: number | null; name: string | null; faces: FaceItem[] }

/** 待确认：对已有人物的建议在前，其次是没起名的组；同类里脸多的在前 */
export function listPending(): PendingGroup[] {
  const people = loadPeople()
  const rows = getDB().prepare(
    `SELECT f.id, f.markId, f.photoId, f.groupId, f.suggestId, NULL AS personId, f.score FROM faces f
     WHERE f.model = ? AND (f.groupId IS NOT NULL OR f.suggestId IS NOT NULL) AND ${visible('f')}
     UNION ALL
     SELECT 0, m.id, m.photoId, NULL, NULL, m.personId, 1 FROM face_marks m JOIN people p ON p.id = m.personId
     WHERE p.name IS NULL AND ${visible('m')}
     ORDER BY score DESC`,
  ).all(getFaceModel()) as { id: number; markId: number | null; photoId: string; groupId: number | null; suggestId: number | null; personId: number | null }[]
  const groups = new Map<Owner, PendingGroup>()
  for (const r of rows) {
    const person = people.get(people.get(r.personId ?? r.suggestId ?? -1)?.rootId ?? -1)
    const key: Owner = person ? `p${person.id}` : `g${r.groupId!}`
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { key, personId: person?.name ? person.id : null, name: person?.name ?? null, faces: [] }))
    g.faces.push(itemOf(r))
  }
  return [...groups.values()].sort((a, b) => Number(!!b.name) - Number(!!a.name) || b.faces.length - a.faces.length || a.key.localeCompare(b.key, 'en', { numeric: true }))
}

/** lost：原图变了，对不上位置的人物名字；null = 没有归属的脸 */
export type ReviewItem = FaceItem & { lost: string | null }

const UNPLACED = `f.model = ? AND f.groupId IS NULL AND f.suggestId IS NULL AND (m.id IS NULL OR m.personId IS NULL) AND ${visible('f')}`
const LOST = `m.lost = 1 AND m.personId IS NOT NULL AND ${visible('m')}`

/** 待核对：位置对不上的在前，然后是主人排除、移出过的，最后是没有相近的脸的 */
export function listReview(limit: number): { total: number; items: ReviewItem[] } {
  const db = getDB()
  const model = getFaceModel()
  const people = loadPeople()
  const lost = db.prepare(`SELECT m.id, m.photoId, m.personId FROM face_marks m WHERE ${LOST} ORDER BY m.id`).all() as { id: number; photoId: string; personId: number }[]
  const faces = db.prepare(`SELECT f.id, f.markId, f.photoId FROM faces f LEFT JOIN face_marks m ON m.id = f.markId WHERE ${UNPLACED} ORDER BY f.markId IS NULL, f.score DESC LIMIT ?`)
    .all(model, limit) as { id: number; markId: number | null; photoId: string }[]
  return {
    total: countReview(),
    items: [
      ...lost.map((m) => ({ ref: `m${m.id}`, photoId: m.photoId, lost: people.get(people.get(m.personId)?.rootId ?? -1)?.name ?? '' })),
      ...faces.map((f) => ({ ...itemOf(f), lost: null })),
    ].slice(0, limit),
  }
}

function countReview(): number {
  const db = getDB()
  return (
    (db.prepare(`SELECT COUNT(*) FROM face_marks m WHERE ${LOST}`).pluck().get() as number) +
    (db.prepare(`SELECT COUNT(*) FROM faces f LEFT JOIN face_marks m ON m.id = f.markId WHERE ${UNPLACED}`).pluck().get(getFaceModel()) as number)
  )
}

export const peopleCounts = () => ({ pending: listPending().length, review: countReview(), people: listPeople().length })

export type PhotoFace = FaceItem & {
  box: Box
  personId: number | null
  name: string | null
  /** confirmed 已确认 / suggested 建议是某人 / grouped 在待确认的组里 / none 待核对 */
  state: 'confirmed' | 'suggested' | 'grouped' | 'none'
  not: { id: number; name: string }[]
}
/** 只知道照片里有这个人，不知道是哪张脸；lost = 原来知道，原图变了以后对不上 */
export type PhotoMarkItem = { ref: string; personId: number; name: string; lost: boolean }

/** 一张照片里的脸，从左到右 */
export function photoFaces(photoId: string): { analysed: boolean; faces: PhotoFace[]; loose: PhotoMarkItem[] } {
  const db = getDB()
  const model = getFaceModel()
  const people = loadPeople()
  const rootOf = (id: number | null) => people.get(people.get(id ?? -1)?.rootId ?? -1)
  const marks = db.prepare(`SELECT ${MARK_COLUMNS} FROM face_marks WHERE photoId = ?`).all(photoId) as MarkRow[]
  const rows = db.prepare('SELECT id, photoId, x, y, w, h, markId, groupId, suggestId FROM faces WHERE photoId = ? AND model = ?').all(photoId, model) as
    { id: number; photoId: string; x: number; y: number; w: number; h: number; markId: number | null; groupId: number | null; suggestId: number | null }[]
  const notOf = (markId: number | null) => {
    if (!markId) return []
    const ids = db.prepare('SELECT personId FROM face_exclusions WHERE markId = ?').pluck().all(markId) as number[]
    return [...new Map(ids.map(rootOf).filter((p): p is Person => !!p?.name).map((p) => [p.id, { id: p.id, name: p.name! }])).values()]
  }
  const faces: PhotoFace[] = rows.map((r) => {
    const own = rootOf(marks.find((m) => m.id === r.markId)?.personId ?? null)
    const person = own ?? rootOf(r.suggestId)
    const state = own?.name ? 'confirmed' : person?.name ? 'suggested' : person || r.groupId !== null ? 'grouped' : 'none'
    return { ...itemOf(r), box: { x: r.x, y: r.y, w: r.w, h: r.h }, personId: person?.name ? person.id : null, name: person?.name ?? null, state, not: notOf(r.markId) }
  })
  const linked = new Set(rows.map((r) => r.markId))
  const loose: PhotoMarkItem[] = []
  for (const m of marks) {
    const person = rootOf(m.personId)
    if (linked.has(m.id) || !person?.name) continue
    // 分析结果清掉了：位置是确认时记下的，照样标出来
    if (m.x !== null && !m.lost) faces.push({ ref: `m${m.id}`, photoId, box: { x: m.x, y: m.y!, w: m.w!, h: m.h! }, personId: person.id, name: person.name, state: 'confirmed', not: notOf(m.id) })
    else loose.push({ ref: `m${m.id}`, personId: person.id, name: person.name, lost: !!m.lost })
  }
  return { analysed: !!db.prepare('SELECT 1 FROM face_scans WHERE photoId = ? AND model = ? AND error IS NULL').get(photoId, model), faces: faces.sort((a, b) => a.box.x - b.box.x), loose }
}

const CANDIDATE_LIMIT = 60
const CANDIDATE_SAMPLES = 24

/** 可能漏掉的：还没归给这个人、但和已确认的脸有几分像的，最像的在前 */
export function listCandidates(id: unknown): FaceItem[] {
  const person = personOf(id)
  const index = loadIndex()
  const owner: Owner = `p${person.id}`
  const known: FaceNode[] = []
  const taken = new Set<string>()
  for (const n of index.nodes.values()) {
    if (n.owner !== owner) continue
    taken.add(n.photoId)
    if (n.fixed) known.push(n)
  }
  const step = Math.max(1, known.length / CANDIDATE_SAMPLES)
  const samples = Array.from({ length: Math.min(known.length, CANDIDATE_SAMPLES) }, (_, i) => known[Math.floor(i * step)])
  const inPhoto = new Set(getDB().prepare('SELECT m.photoId FROM face_marks m JOIN people p ON p.id = m.personId WHERE p.rootId = ? AND m.x IS NOT NULL AND m.lost = 0').pluck().all(person.id) as string[])
  const scored: { id: number; sim: number }[] = []
  for (const n of index.nodes.values()) {
    if (n.fixed || n.owner === owner || n.not?.has(person.id) || taken.has(n.photoId) || inPhoto.has(n.photoId)) continue
    const sim = Math.max(...samples.map((s) => similarity(s.vec, n.vec)))
    if (sim >= CANDIDATE_SIMILARITY) scored.push({ id: n.id, sim })
  }
  scored.sort((a, b) => b.sim - a.sim)
  const get = getDB().prepare(`SELECT f.id, f.markId, f.photoId FROM faces f WHERE f.id = ? AND ${visible('f')}`)
  return scored.slice(0, CANDIDATE_LIMIT).flatMap((s) => (get.get(s.id) as { id: number; markId: number | null; photoId: string } | undefined) ?? []).map(itemOf)
}

/** 头像 */
export function cropOf(ref: string): Buffer {
  const m = refPattern.exec(ref)
  const row = m && (getDB().prepare(`SELECT crop FROM ${m[1] === 'f' ? 'faces' : 'face_marks'} WHERE id = ?`).pluck().get(Number(m[2])) as Buffer | null | undefined)
  if (!row) throw new ApiError(404, '头像不存在')
  return row
}

// ---------- 照片记录变动时跟着处理 ----------

/** 照片从图库里去掉：分析结果删掉，主人确认的留着（照片回来后继续有效） */
export function dropPhotoFaces(where: string, ...args: unknown[]): void {
  const db = getDB()
  db.prepare(`DELETE FROM faces WHERE photoId IN (SELECT id FROM photos WHERE ${where})`).run(...args)
  db.prepare(`DELETE FROM face_scans WHERE photoId IN (SELECT id FROM photos WHERE ${where})`).run(...args)
  bumpFaces()
}

/** 同一张照片的 RAW 和 JPG 两条记录合成一条：JPG 上没有确认过的，用 RAW 那条的 */
export function mergePhotoMarks(keepId: string, dropId: string): void {
  const db = getDB()
  dropPhotoFaces('id = ?', dropId)
  if (db.prepare('SELECT 1 FROM face_marks WHERE photoId = ?').get(keepId)) db.prepare('DELETE FROM face_marks WHERE photoId = ?').run(dropId)
  else db.prepare('UPDATE face_marks SET photoId = ? WHERE photoId = ?').run(keepId, dropId)
}

/** 数据库重置后编号从头开始，内存里的特征对不上了 */
export function forgetVectors(): void {
  vectors = null
  bumpFaces()
}

/** 清掉自动分析、分组的结果；名字、确认、排除都留着 */
export function clearAnalysis(): void {
  getDB().exec('DELETE FROM faces; DELETE FROM face_scans')
  forgetVectors()
  broadcastEvent({ type: 'people-changed' })
}

/** 删掉主人起的名字、确认和排除，按现有特征重新分组 */
export async function clearPeople(): Promise<void> {
  getDB().transaction(() => {
    getDB().exec('UPDATE faces SET markId = NULL; DELETE FROM face_exclusions; DELETE FROM face_marks; DELETE FROM people; DELETE FROM people_ops')
  })()
  bumpFaces()
  await regroupAll()
  broadcastEvent({ type: 'people-changed' })
}
