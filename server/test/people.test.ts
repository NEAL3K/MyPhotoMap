import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

/** 人物分组和主人的确认、更正。特征用算好相似度的短向量，不需要识别服务 */
const home = useTempHome()
const { closeDB, getDB, prepareDB } = await import('../src/db')
const { saveFaces } = await import('../src/services/faceTask')
const people = await import('../src/services/people')
const { removePhotoRecord } = await import('../src/services/scan')
const { MIN_SIMILARITY } = await import('../src/services/faceGroup')
prepareDB()
after(() => home.cleanup())

const MODEL = 'insightface/buffalo_l'
const PIC = { width: 1000, height: 800, source: 'original' as const }

/** 第 who 个人的脸：不同人之间相似度为 0，同一个人之间为 near（默认 0.9） */
let seq = 0
function vec(who: number, near = 0.9): Float32Array {
  const v = new Float32Array(400)
  v[who] = Math.sqrt(near)
  v[20 + (seq++ % 380)] = Math.sqrt(1 - near)
  return v
}
const mix = (a: number, b: number, wa: number, wb: number): Float32Array => {
  const v = new Float32Array(400)
  v[a] = wa
  v[b] = wb
  v[20 + (seq++ % 380)] = Math.sqrt(1 - wa * wa - wb * wb)
  return v
}
const BOXES = [{ x: 0.1, y: 0.1, w: 0.2, h: 0.25 }, { x: 0.5, y: 0.1, w: 0.2, h: 0.25 }, { x: 0.75, y: 0.5, w: 0.2, h: 0.25 }]

/** 一张照片分析完：每个特征一张脸，从左到右 */
async function shot(id: string, vecs: Float32Array[], opts: { fp?: string; model?: string; boxes?: typeof BOXES } = {}): Promise<number[]> {
  getDB().prepare('INSERT OR IGNORE INTO photos (id, storageKey, dateTaken) VALUES (?, ?, ?)').run(id, `C:/lib/${id}.jpg`, '2026-05-01T10:00:00')
  const ids = saveFaces(id, opts.model ?? MODEL, opts.fp ?? '1', PIC, vecs.map((v, i) => ({ box: (opts.boxes ?? BOXES)[i], score: 0.9, vec: v, crop: Buffer.from('crop') })))
  await people.placeFaces(ids)
  return ids
}
const refs = (...ids: number[]) => ids.map((i) => `f${i}`)
const pending = () => people.listPending().map((g) => ({ name: g.name, photos: g.faces.map((f) => f.photoId).sort() }))
const face = (photo: string, i = 0) => people.photoFaces(photo).faces[i]

beforeEach(() => {
  getDB().exec('DELETE FROM faces; DELETE FROM face_scans; DELETE FROM face_marks; DELETE FROM face_exclusions; DELETE FROM people; DELETE FROM people_ops; DELETE FROM photos; DELETE FROM settings')
  people.setFaceModel(MODEL)
  people.forgetVectors()
})

describe('增量分组', () => {
  it('够三张相近的才成组，后来的加进原来的组，附近没归属的旧脸一起补上', async () => {
    await shot('a1', [vec(0)])
    await shot('a2', [vec(0)])
    assert.deepEqual(pending(), [])
    assert.equal(people.listReview(10).total, 2)
    await shot('a3', [vec(0)])
    assert.deepEqual(pending(), [{ name: null, photos: ['a1', 'a2', 'a3'] }])
    const key = people.listPending()[0].key
    await shot('b1', [vec(1)])
    await shot('a4', [vec(0)])
    assert.deepEqual(pending(), [{ name: null, photos: ['a1', 'a2', 'a3', 'a4'] }])
    assert.equal(people.listPending()[0].key, key)
  })

  it('刚好到门槛的算相近，差一点的不算', async () => {
    await shot('a1', [vec(0, 1)])
    await shot('a2', [vec(0, 1)])
    await shot('in', [mix(0, 1, MIN_SIMILARITY + 0.001, 0)])
    await shot('out', [mix(0, 1, MIN_SIMILARITY - 0.001, 0)])
    assert.deepEqual(pending(), [{ name: null, photos: ['a1', 'a2', 'in'] }])
  })

  it('同一张照片里的两张脸不进同一个人，更像的那张留下', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const like = await shot('both', [mix(0, 1, 0.7, 0), vec(0)])
    const group = people.listPending()[0]
    assert.deepEqual(group.faces.filter((f) => f.photoId === 'both').map((f) => f.ref), refs(like[1]))
    assert.equal(face('both', 0).state, 'none')
  })

  it('附近的脸各自跟了更像的，不留下只有一张的组', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0, 0.99)])
    // x 只和 y1、y2 相近，先开了组；y1、y2 更像 a 组，各自跟了过去
    const batch: number[] = []
    for (const [id, v] of [['x', vec(1, 0.99)], ['y1', mix(0, 1, 0.7, 0.65)], ['y2', mix(0, 1, 0.7, 0.65)]] as const) {
      getDB().prepare('INSERT INTO photos (id, storageKey, dateTaken) VALUES (?, ?, ?)').run(id, `C:/lib/${id}.jpg`, '2026-05-01T10:00:00')
      batch.push(...saveFaces(id, MODEL, '1', PIC, [{ box: BOXES[0], score: 0.9, vec: v, crop: Buffer.from('crop') }]))
    }
    await people.placeFaces(batch)
    assert.deepEqual(pending(), [{ name: null, photos: ['a1', 'a2', 'a3', 'x', 'y1', 'y2'] }])
  })

  it('不同模型的特征不混', async () => {
    await shot('a1', [vec(0)])
    await shot('a2', [vec(0)])
    await shot('a3', [vec(0)], { model: 'insightface/other' })
    assert.deepEqual(pending(), [])
  })
})

describe('确认和更正', () => {
  /** 甲 4 张、乙 3 张，甲已确认 */
  async function two() {
    const a = []
    for (const id of ['a1', 'a2', 'a3', 'a4']) a.push(...(await shot(id, [vec(0)])))
    const b = []
    for (const id of ['b1', 'b2', 'b3']) b.push(...(await shot(id, [vec(1)])))
    const r = await people.assignFaces(refs(...a), { name: '甲' })
    return { a, b, jia: r.personId!, op: r.opId }
  }

  it('自动只给建议：新照片里像甲的要确认后才算甲的', async () => {
    const { jia } = await two()
    await shot('a5', [vec(0)])
    assert.deepEqual(pending(), [{ name: '甲', photos: ['a5'] }, { name: null, photos: ['b1', 'b2', 'b3'] }])
    assert.equal(people.personDetail(jia).photoCount, 4)
    await people.assignFaces([face('a5').ref], { personId: jia })
    assert.equal(people.personDetail(jia).photoCount, 5)
  })

  it('只确认组里的一部分，剩下的变成对这个人的建议', async () => {
    const ids = []
    for (const id of ['a1', 'a2', 'a3', 'a4']) ids.push(...(await shot(id, [vec(0)])))
    await people.assignFaces(refs(ids[0], ids[1]), { name: '甲' })
    assert.deepEqual(pending(), [{ name: '甲', photos: ['a3', 'a4'] }])
  })

  it('不是甲：记住排除，重新分析也不再建议；取消排除后恢复', async () => {
    const { jia } = await two()
    await shot('a5', [vec(0)])
    await people.rejectFaces([face('a5').ref])
    assert.deepEqual(face('a5').not, [{ id: jia, name: '甲' }])
    assert.equal(face('a5').state, 'none')
    await shot('a5', [vec(0)])
    assert.equal(face('a5').state, 'none')
    await assert.rejects(people.assignFaces([face('a5').ref], { personId: jia }), /已排除/)
    // 原图改过、特征也对不上：排除记在照片上，仍不建议
    await shot('a5', [mix(0, 2, 0.75, 0.6)], { fp: '2' })
    assert.equal(face('a5').state, 'none')
    await shot('a5', [vec(0)])
    await people.allowPerson(face('a5').ref, jia)
    assert.equal(face('a5').state, 'suggested')
  })

  it('改为别人时排除原来的人；没起名的组里移出后不再自动归组', async () => {
    const { a, b, jia } = await two()
    const yi = (await people.assignFaces(refs(...b), { name: '乙' })).personId!
    await people.assignFaces(refs(a[0]), { personId: yi })
    assert.deepEqual(face('a1'), { ...face('a1'), name: '乙', state: 'confirmed', not: [{ id: jia, name: '甲' }] })
    for (const id of ['c1', 'c2', 'c3', 'c4']) await shot(id, [vec(2)])
    await people.rejectFaces([face('c1').ref])
    await shot('c5', [vec(2)])
    assert.deepEqual(pending(), [{ name: null, photos: ['c2', 'c3', 'c4', 'c5'] }])
  })

  it('另分一组：先不起名，仍在待确认，起名后变成人物', async () => {
    const { a } = await two()
    await people.assignFaces(refs(a[0], a[1]), { unnamed: true })
    const group = people.listPending().find((g) => g.faces.some((f) => f.photoId === 'a1'))!
    assert.deepEqual(group.faces.map((f) => f.photoId).sort(), ['a1', 'a2'])
    await people.assignFaces(group.faces.map((f) => f.ref), { name: '丙' })
    assert.deepEqual(people.listPeople().map((p) => [p.name, p.photoCount]), [['甲', 2], ['丙', 2]])
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM people').pluck().get(), 2, '空掉的组不留')
  })

  it('合照：两张脸分别确认，不能是同一个人', async () => {
    const { jia } = await two()
    const both = await shot('ab', [vec(0), vec(1)])
    assert.deepEqual(people.photoFaces('ab').faces.map((f) => f.state), ['suggested', 'grouped'])
    await people.assignFaces(refs(both[0]), { personId: jia })
    await assert.rejects(people.assignFaces(refs(both[1]), { personId: jia }), /同一张照片/)
    await assert.rejects(people.assignFaces(refs(...both), { name: '丁' }), /已有变更|同一张照片/)
    await people.assignFaces(refs(both[1]), { name: '乙' })
    assert.deepEqual(people.photoFaces('ab').faces.map((f) => f.name), ['甲', '乙'])
  })

  it('补回漏掉的：列出有几分像的，排除过的不列；没找到脸的照片可以只记到照片', async () => {
    const { jia } = await two()
    const [side] = await shot('side', [mix(0, 3, 0.5, 0.5)])
    assert.deepEqual(people.listCandidates(jia).map((f) => f.photoId), ['side'])
    await people.assignFaces(refs(side), { personId: jia })
    assert.deepEqual(people.listCandidates(jia), [])
    await shot('back', [])
    await people.addPhotoPerson('back', { personId: jia })
    assert.equal(people.personDetail(jia).photoCount, 6)
    assert.equal(people.photoFaces('back').loose[0].name, '甲')
    // 之后找到了脸：确认时换成具体位置，不重复
    const [found] = await shot('back', [vec(0)])
    await people.assignFaces(refs(found), { personId: jia })
    assert.equal(people.photoFaces('back').loose.length, 0)
    assert.equal(people.personDetail(jia).photoCount, 6)
  })
})

describe('重新分析和重启', () => {
  it('原图没变按位置接回，换了模型也一样；原图变了按特征接回，对不上的待核对', async () => {
    const [f] = await shot('p', [vec(0), vec(1)])
    const jia = (await people.assignFaces(refs(f), { name: '甲' })).personId!
    const moved = BOXES.map((b) => ({ ...b, x: b.x + 0.02 }))
    await shot('p', [vec(0), vec(1)], { boxes: moved })
    assert.deepEqual(people.photoFaces('p').faces.map((x) => x.name), ['甲', null])
    people.setFaceModel('insightface/new')
    await shot('p', [vec(5), vec(6)], { model: 'insightface/new' })
    assert.deepEqual(people.photoFaces('p').faces.map((x) => x.name), ['甲', null])
    // 裁剪过：两张脸换了位置，跟着特征走
    await shot('p', [vec(6), vec(5)], { model: 'insightface/new', fp: '2' })
    assert.deepEqual(people.photoFaces('p').faces.map((x) => x.name), [null, '甲'])
    // 认不出来：不猜位置，照片仍算甲的
    await shot('p', [vec(7), vec(8)], { model: 'insightface/new', fp: '3' })
    assert.deepEqual(people.photoFaces('p').faces.map((x) => x.name), [null, null])
    const lost = people.listReview(10).items[0]
    assert.equal(lost.lost, '甲')
    assert.equal(people.personDetail(jia).photoCount, 1)
    const op = await people.settleMark(lost.ref, true)
    assert.equal(people.photoFaces('p').loose[0].lost, false)
    people.undoOp(op.opId)
    assert.equal(people.photoFaces('p').loose[0].lost, true)
    // 指出是哪张脸后，原来那条不再待核对
    await people.assignFaces([face('p', 1).ref], { personId: jia })
    assert.deepEqual(people.photoFaces('p').loose, [])
  })

  it('重启、清掉分析结果后名字和更正都在，仍能认人；可以接着撤销', async () => {
    const ids = []
    for (const id of ['a1', 'a2', 'a3']) ids.push(...(await shot(id, [vec(0)])))
    const { personId, opId } = await people.assignFaces(refs(...ids), { name: '甲' })
    closeDB()
    people.forgetVectors()
    prepareDB()
    assert.equal(people.personDetail(personId).photoCount, 3)
    people.clearAnalysis()
    assert.equal(face('a1').state, 'confirmed')
    assert.equal(people.cropOf(people.listPeople()[0].cover!).toString(), 'crop')
    await shot('a4', [vec(0)])
    assert.equal(face('a4').name, '甲')
    assert.equal(people.lastOp()!.id, opId)
    people.undoOp(opId)
    assert.deepEqual(people.listPeople(), [])
  })

  it('照片移出图库后确认还在，回来后接上', async () => {
    const [f] = await shot('p', [vec(0)])
    await people.assignFaces(refs(f), { name: '甲' })
    removePhotoRecord({ id: 'p', thumbnailKey: null, miniThumbnailKey: null, previewKey: null })
    assert.equal(people.listPeople()[0].photoCount, 0)
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM faces').pluck().get(), 0)
    await shot('p', [vec(0)])
    assert.equal(face('p').state, 'confirmed')
    assert.equal(people.listPeople()[0].photoCount, 1)
  })
})

describe('合并和撤销', () => {
  async function split() {
    const make = async (ids: string[], who: number) => {
      const out = []
      for (const id of ids) out.push(...(await shot(id, [vec(who)])))
      return out
    }
    const jia = (await people.assignFaces(refs(...(await make(['a1', 'a2', 'a3'], 0))), { name: '甲' })).personId!
    const yi = (await people.assignFaces(refs(...(await make(['b1', 'b2', 'b3'], 1))), { name: '乙' })).personId!
    return { jia, yi }
  }

  it('合并后按一个人算；撤销合并时各回各处，期间确认的可以退回', async () => {
    const { jia, yi } = await split()
    await people.mergePeople(yi, jia)
    assert.deepEqual(people.listPeople().map((p) => [p.name, p.photoCount]), [['甲', 6]])
    // 「合并期间确认的」按时间先后认，两步不能落在同一毫秒
    await new Promise((resolve) => setTimeout(resolve, 5))
    await shot('b4', [vec(1)])
    assert.equal(face('b4').name, '甲')
    await people.assignFaces([face('b4').ref], { personId: jia })
    assert.deepEqual(people.personDetail(jia).merged, [{ id: yi, name: '乙', unsure: 1 }])
    const { opId } = await people.unmergePerson(yi, true)
    assert.deepEqual(people.listPeople().map((p) => [p.name, p.photoCount]), [['甲', 3], ['乙', 3]])
    assert.equal(face('b4').state, 'suggested')
    assert.equal(face('b4').name, '乙')
    people.undoOp(opId)
    await people.unmergePerson(yi, false)
    assert.deepEqual(people.listPeople().map((p) => [p.name, p.photoCount]), [['甲', 4], ['乙', 3]])
  })

  it('同框或互相排除过的不能合并', async () => {
    const { jia, yi } = await split()
    const op = await people.assignFaces([face('b1').ref], { personId: jia })
    await assert.rejects(people.mergePeople(yi, jia), /排除记录/)
    people.undoOp(op.opId)
    const both = await shot('ab', [vec(0), vec(1)])
    await people.assignFaces(refs(both[0]), { personId: jia })
    await people.assignFaces(refs(both[1]), { personId: yi })
    await assert.rejects(people.mergePeople(yi, jia), /同一张照片/)
  })

  it('撤销只能从最近一步开始，连续撤销回到最初', async () => {
    const ids = []
    for (const id of ['a1', 'a2', 'a3']) ids.push(...(await shot(id, [vec(0)])))
    const start = pending()
    const first = await people.assignFaces(refs(...ids), { name: '甲' })
    const second = await people.renamePerson(first.personId, '甲甲')
    const third = await people.rejectFaces([face('a1').ref])
    assert.throws(() => people.undoOp(first.opId), /无法撤销/)
    people.undoOp(third.opId)
    assert.equal(face('a1').name, '甲甲')
    people.undoOp(second.opId)
    assert.equal(face('a1').name, '甲')
    people.undoOp(first.opId)
    assert.deepEqual(pending(), start)
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM face_marks').pluck().get(), 0)
  })

  it('重名要选已有的；清掉名字后按原特征重新分组', async () => {
    await split()
    await assert.rejects(people.renamePerson(people.listPeople()[0].id, '乙'), /已经有/)
    await people.clearPeople()
    assert.deepEqual(people.listPeople(), [])
    assert.equal(people.listPending().length, 2)
  })
})

it('旧库升级：补上人物的表，原有照片不变，默认关闭', async () => {
  const { peopleStatus } = await import('../src/services/faceTask')
  const db = getDB()
  db.prepare("INSERT INTO photos (id, storageKey) VALUES ('old', 'C:/lib/old.jpg')").run()
  db.exec('DROP TABLE people; DROP TABLE face_exclusions; DROP TABLE face_marks; DROP TABLE people_ops; DROP TABLE face_scans; DROP TABLE faces')
  closeDB()
  prepareDB()
  prepareDB()
  assert.equal(getDB().prepare('SELECT COUNT(*) FROM photos').pluck().get(), 1)
  const s = peopleStatus()
  assert.equal(s.enabled, false)
  assert.deepEqual([s.total, s.counts], [0, { pending: 0, review: 0, people: 0 }])
})
