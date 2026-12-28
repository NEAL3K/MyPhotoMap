import assert from 'node:assert/strict'
import { after, beforeEach, describe, it } from 'node:test'
import { useTempHome } from './helpers'

/** 人物的自动归入和主人的整理。特征用算好相似度的短向量，不需要识别服务 */
const home = useTempHome()
const { closeDB, getDB, prepareDB } = await import('../src/db')
const { saveFaces } = await import('../src/services/faceTask')
const people = await import('../src/services/people')
const { removePhotoRecord } = await import('../src/services/scan')
const { alikeOrder, MIN_SIMILARITY } = await import('../src/services/faceGroup')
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
/** 每个人物的名字和照片，起过名字的在前、照片多的在前 */
const list = () => people.listPeople().map((p) => ({ name: p.name, photos: people.personDetail(p.id).photoIds.sort() }))
const refsOf = (id: number, ...photos: string[]) => people.personDetail(id).faces.filter((f) => !photos.length || photos.includes(f.photoId)).map((f) => f.ref)
/** 全部重新分组，再像重启一样重新读库 */
async function regroup() {
  await people.regroupAll()
  closeDB()
  people.forgetVectors()
  prepareDB()
}
const face = (photo: string, i = 0) => people.photoFaces(photo).faces[i]

beforeEach(() => {
  getDB().exec('DELETE FROM faces; DELETE FROM face_scans; DELETE FROM face_marks; DELETE FROM face_exclusions; DELETE FROM people; DELETE FROM people_ops; DELETE FROM photos; DELETE FROM settings')
  people.setFaceModel(MODEL)
  people.forgetVectors()
})

describe('自动归入', () => {
  it('够三张相近的就是一个人物，不用确认；后来的直接归进去，附近没归属的旧脸一起补上', async () => {
    await shot('a1', [vec(0)])
    await shot('a2', [vec(0)])
    assert.deepEqual(list(), [])
    assert.equal(people.listLoose(10).total, 2)
    await shot('a3', [vec(0)])
    assert.deepEqual(list(), [{ name: null, photos: ['a1', 'a2', 'a3'] }])
    const { id } = people.listPeople()[0]
    await shot('b1', [vec(1)])
    await shot('a4', [vec(0)])
    assert.deepEqual(list(), [{ name: null, photos: ['a1', 'a2', 'a3', 'a4'] }])
    assert.equal(people.listPeople()[0].id, id)
    assert.deepEqual(people.peopleCounts(), { people: 1, hidden: 0, loose: 1 })
    assert.equal(people.lastOp(), null, '自动归入不算主人的操作')
  })

  it('刚好到门槛的算相近，差一点的不算', async () => {
    await shot('a1', [vec(0, 1)])
    await shot('a2', [vec(0, 1)])
    await shot('in', [mix(0, 1, MIN_SIMILARITY + 0.001, 0)])
    await shot('out', [mix(0, 1, MIN_SIMILARITY - 0.001, 0)])
    assert.deepEqual(list(), [{ name: null, photos: ['a1', 'a2', 'in'] }])
  })

  it('同一张照片里的两张脸不进同一个人，更像的那张留下', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const like = await shot('both', [mix(0, 1, 0.7, 0), vec(0)])
    assert.deepEqual(refsOf(people.listPeople()[0].id, 'both'), refs(like[1]))
    assert.equal(face('both', 0).personId, null)
  })

  it('附近的脸各自跟了更像的，不留下只有一张的人物', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0, 0.99)])
    // x 只和 y1、y2 相近，先开了一个；y1、y2 更像 a，各自跟了过去
    const batch: number[] = []
    for (const [id, v] of [['x', vec(1, 0.99)], ['y1', mix(0, 1, 0.7, 0.65)], ['y2', mix(0, 1, 0.7, 0.65)]] as const) {
      getDB().prepare('INSERT INTO photos (id, storageKey, dateTaken) VALUES (?, ?, ?)').run(id, `C:/lib/${id}.jpg`, '2026-05-01T10:00:00')
      batch.push(...saveFaces(id, MODEL, '1', PIC, [{ box: BOXES[0], score: 0.9, vec: v, crop: Buffer.from('crop') }]))
    }
    await people.placeFaces(batch)
    assert.deepEqual(list(), [{ name: null, photos: ['a1', 'a2', 'a3', 'x', 'y1', 'y2'] }])
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM people').pluck().get(), 1)
  })

  it('不同模型的特征不混', async () => {
    await shot('a1', [vec(0)])
    await shot('a2', [vec(0)])
    await shot('a3', [vec(0)], { model: 'insightface/other' })
    assert.deepEqual(list(), [])
  })
})

/** 甲 a1–a4 和乙 b1–b3 被中间的一张脸连成了一个人物 */
async function mixed() {
  for (const id of ['a1', 'a2', 'a3', 'a4']) await shot(id, [vec(0, 0.95)])
  await shot('mid', [mix(0, 1, 0.7, 0.7)])
  for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1, 0.95)])
  const all = people.listPeople()
  assert.equal(all.length, 1, '先确认确实混在一起')
  assert.equal(all[0].photoCount, 8)
  return all[0].id
}

describe('把误混的两个人拆开', () => {
  it('一次选中几张拆成新人物，不用起名；其余留在原处', async () => {
    const a = await mixed()
    const r = await people.assignFaces(refsOf(a, 'b1', 'b2', 'b3'), { unnamed: true })
    assert.deepEqual(list(), [{ name: null, photos: ['a1', 'a2', 'a3', 'a4', 'mid'] }, { name: null, photos: ['b1', 'b2', 'b3'] }])
    assert.notEqual(r.personId, a)
    assert.equal(people.listPeople()[0].id, a)
  })

  it('重新分组、重启、来了新照片、原照片重新识别，都不会并回去；新照片各归各的', async () => {
    const a = await mixed()
    const b = (await people.assignFaces(refsOf(a, 'b1', 'b2', 'b3'), { unnamed: true })).personId!
    const apart = () => {
      assert.deepEqual(people.personDetail(a).photoIds.filter((p) => p[0] === 'b'), [])
      assert.deepEqual(people.personDetail(b).photoIds.filter((p) => p[0] !== 'b'), [])
    }
    await regroup()
    apart()
    await shot('b4', [vec(1, 0.95)])
    await shot('a5', [vec(0, 0.95)])
    assert.equal(face('b4').personId, b)
    assert.equal(face('a5').personId, a)
    for (const id of ['a1', 'mid', 'b1']) await shot(id, [id === 'mid' ? mix(0, 1, 0.7, 0.7) : vec(id === 'a1' ? 0 : 1, 0.95)])
    await regroup()
    apart()
    assert.equal(people.personDetail(a).photoCount, 6)
    assert.equal(people.personDetail(b).photoCount, 4)
  })

  it('两个分开过的人都很像时不猜，留给主人', async () => {
    const a = await mixed()
    // 去掉中间那张，免得它替其中一边说话
    removePhotoRecord({ id: 'mid', thumbnailKey: null, miniThumbnailKey: null, previewKey: null })
    const b = (await people.assignFaces(refsOf(a, 'b1', 'b2', 'b3'), { unnamed: true })).personId!
    await shot('twin', [mix(0, 1, 0.7, 0.7)])
    assert.equal(face('twin').personId, null)
    // 甲已经在这张照片里，另一张就不会是甲
    const both = await shot('pair', [vec(0, 0.95), mix(0, 1, 0.7, 0.7)])
    assert.equal(both.length, 2)
    assert.deepEqual(people.photoFaces('pair').faces.map((f) => f.personId), [a, b])
  })

  it('批量移到已有的人物：合照里只动选中的脸，已经有这个人的那张不移', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    await shot('ab', [vec(0), vec(1)])
    const [a, b] = [face('a1').personId!, face('b1').personId!]
    // 目标人物的脸还都是自动归入的，也不会被挤成零散
    const first = await people.assignFaces(refsOf(a, 'a1', 'ab'), { personId: b })
    assert.equal(first.skipped, 1)
    assert.deepEqual(people.photoFaces('ab').faces.map((f) => f.personId), [a, b])
    await people.undoOp(first.opId)
    await people.renamePerson(b, '乙')
    const r = await people.assignFaces(refsOf(a, 'a1', 'ab'), { personId: b })
    assert.equal(r.skipped, 1)
    assert.deepEqual(people.photoFaces('ab').faces.map((f) => f.personId), [a, b], '合照里的两张脸都没动')
    assert.deepEqual(list(), [{ name: '乙', photos: ['a1', 'ab', 'b1', 'b2', 'b3'] }, { name: null, photos: ['a2', 'a3', 'ab'] }])
    await assert.rejects(people.assignFaces([face('ab', 0).ref], { personId: b }), /已经是「乙」/)
    await regroup()
    assert.equal(face('a1').personId, b)
    // 移错了可以直接移回去，不用先取消排除
    await people.assignFaces([face('a1').ref], { personId: a })
    assert.equal(face('a1').personId, a)
  })

  it('移出：不再归给这个人，重新识别也不会；取消排除后恢复', async () => {
    for (const id of ['a1', 'a2', 'a3', 'a4']) await shot(id, [vec(0)])
    const a = people.listPeople()[0].id
    await people.renamePerson(a, '甲')
    await people.rejectFaces([face('a4').ref])
    assert.equal(face('a4').personId, null)
    assert.deepEqual(face('a4').not, [{ id: a, name: '甲' }])
    await shot('a4', [vec(0)])
    await regroup()
    assert.equal(face('a4').personId, null)
    // 原图改过、特征也对不上：排除记在照片上，仍不归给甲
    await shot('a4', [mix(0, 2, 0.75, 0.6)], { fp: '2' })
    assert.equal(face('a4').personId, null)
    await shot('a4', [vec(0)])
    await people.allowPerson(face('a4').ref, a)
    assert.equal(face('a4').personId, a)
  })

  it('人脸按像不像排：混进来的人排在一起，人多的在前', async () => {
    const vecs = Array.from({ length: 20 }, (_, i) => vec(i % 4 === 1 ? 1 : 0, 0.8))
    const who = alikeOrder(vecs).map((i) => (i % 4 === 1 ? 'b' : 'a')).join('')
    assert.equal(who, 'a'.repeat(15) + 'b'.repeat(5))
    assert.deepEqual(alikeOrder([]), [])
    const same = vec(0)
    assert.deepEqual(alikeOrder([same, same, same]), [0, 1, 2])
  })
})

describe('整理人物', () => {
  /** 甲 a1–a3（起了名），乙 b1–b3 */
  async function two() {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    const [jia, yi] = [face('a1').personId!, face('b1').personId!]
    await people.renamePerson(jia, '甲')
    return { jia, yi }
  }

  it('名字可以起、改、去掉；重名不行；新照片自动算进来', async () => {
    const { jia, yi } = await two()
    await shot('a4', [vec(0)])
    assert.equal(people.personDetail(jia).photoCount, 4)
    await assert.rejects(people.renamePerson(yi, '甲'), /已经有/)
    await people.renamePerson(jia, '')
    assert.equal(people.personDetail(jia).name, null)
  })

  it('一次合并几个，合进有名字的；重新分组后仍是一个人；一步撤销', async () => {
    const { jia, yi } = await two()
    for (const id of ['c1', 'c2', 'c3']) await shot(id, [vec(2)])
    const bing = face('c1').personId!
    const before = list()
    const r = await people.mergePeople([yi, bing, jia], bing)
    assert.equal(r.personId, jia, '名字不会丢')
    assert.deepEqual(list(), [{ name: '甲', photos: ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'c1', 'c2', 'c3'] }])
    assert.deepEqual(people.personDetail(jia).merged.map((m) => [m.id, m.photoCount]), [[yi, 3], [bing, 3]])
    await regroup()
    assert.equal(people.listPeople().length, 1)
    await shot('b4', [vec(1)])
    assert.equal(face('b4').personId, jia)
    await people.undoOp(r.opId)
    assert.equal(face('b4').personId, yi, '合并后归进来的跟着更像的走')
    getDB().prepare("DELETE FROM photos WHERE id = 'b4'").run()
    assert.deepEqual(list(), before)
  })

  it('撤销其中一个合并，合并以后归进来的更像谁就跟谁', async () => {
    const { jia, yi } = await two()
    await people.mergePeople([jia, yi], jia)
    // 「合并以后」按时间先后认，两步不能落在同一毫秒
    await new Promise((resolve) => setTimeout(resolve, 5))
    await shot('b4', [vec(1)])
    await people.renamePerson(jia, '甲甲')
    await people.unmergePerson(yi)
    assert.deepEqual(list(), [{ name: '甲甲', photos: ['a1', 'a2', 'a3'] }, { name: null, photos: ['b1', 'b2', 'b3', 'b4'] }])
  })

  it('同时出现在一张照片里的不能合并；拆错了的可以直接合回去', async () => {
    const { jia, yi } = await two()
    await shot('ab', [vec(0), vec(1)])
    assert.deepEqual(people.sharedPhotos([jia, yi]), ['ab'])
    await assert.rejects(people.mergePeople([yi, jia], jia), /同时出现/)
    const half = (await people.assignFaces(refsOf(yi, 'b1', 'b2'), { unnamed: true })).personId!
    await people.mergePeople([half, yi], yi)
    assert.equal(people.personDetail(yi).photoCount, 4)
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM face_exclusions').pluck().get(), 0)
  })

  it('隐藏的不列出来，重新分组后仍然隐藏，新照片照样归进去', async () => {
    const { yi } = await two()
    await people.hidePeople([yi], true)
    assert.deepEqual(people.peopleCounts(), { people: 1, hidden: 1, loose: 0 })
    await regroup()
    await shot('b4', [vec(1)])
    assert.equal(people.personDetail(yi).photoCount, 4)
    assert.equal(people.personDetail(yi).hidden, true)
    await people.hidePeople([yi], false)
    assert.equal(people.peopleCounts().hidden, 0)
  })

  it('找最像的人物：同一个人的另一组排在前面', async () => {
    const { jia } = await two()
    for (const id of ['x1', 'x2', 'x3']) await shot(id, [mix(0, 3, 0.55, 0.83)])
    const near = face('x1').personId!
    assert.notEqual(near, jia)
    assert.equal(people.similarPeople({ personId: jia })[0], near)
    assert.equal(people.similarPeople({ refs: [face('x1').ref] })[0], near)
  })

  it('可能遗漏只列没归属的，排除过的不列；没找到脸的照片可以只记到照片', async () => {
    const { jia } = await two()
    const [side] = await shot('side', [mix(0, 3, 0.5, 0.5)])
    assert.deepEqual(people.listCandidates(jia).map((f) => f.photoId), ['side'])
    await people.rejectFaces(refs(side), jia)
    assert.deepEqual(people.listCandidates(jia), [])
    await people.assignFaces([face('side').ref], { personId: jia })
    await shot('back', [])
    await people.addPhotoPerson('back', { personId: jia })
    assert.equal(people.personDetail(jia).photoCount, 5)
    assert.equal(people.photoFaces('back').loose[0].name, '甲')
    // 之后找到了脸：指出来以后换成具体位置，不重复
    const [found] = await shot('back', [vec(0)])
    await people.assignFaces(refs(found), { personId: jia })
    assert.equal(people.photoFaces('back').loose.length, 0)
    assert.equal(people.personDetail(jia).photoCount, 5)
  })

  it('撤销只能从最近一步开始，连续撤销回到最初', async () => {
    const id = await mixed()
    const start = list()
    const first = await people.assignFaces(refsOf(id, 'b1', 'b2', 'b3'), { unnamed: true })
    const second = await people.renamePerson(first.personId, '乙')
    const third = await people.rejectFaces([face('a1').ref])
    await assert.rejects(people.undoOp(first.opId), /无法撤销/)
    await people.undoOp(third.opId)
    assert.equal(face('a1').personId, id)
    await people.undoOp(second.opId)
    assert.equal(face('b1').name, null)
    await people.undoOp(first.opId)
    assert.deepEqual(list(), start)
    for (const table of ['face_marks', 'face_exclusions', 'people_ops']) assert.equal(getDB().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), 0)
  })

  it('撤销前照片重新识别过：脸不会丢，回到原来的人物', async () => {
    const id = await mixed()
    const op = await people.assignFaces(refsOf(id, 'b1', 'b2', 'b3'), { unnamed: true })
    await shot('b1', [vec(1, 0.95)])
    await people.undoOp(op.opId)
    assert.equal(face('b1').personId, id)
  })

  it('清除人物后按原特征重新分组', async () => {
    await two()
    await people.clearPeople()
    assert.deepEqual(people.listPeople().map((p) => p.name), [null, null])
  })
})

describe('重新识别和重启', () => {
  it('原图没变按位置接回，换了模型也一样；原图变了按特征接回，对不上的另外列出', async () => {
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
    const lost = people.listLoose(10).items[0]
    assert.equal(lost.lost, '甲')
    assert.equal(people.personDetail(jia).photoCount, 1)
    const op = await people.settleMark(lost.ref, true)
    assert.equal(people.photoFaces('p').loose[0].lost, false)
    await people.undoOp(op.opId)
    assert.equal(people.photoFaces('p').loose[0].lost, true)
    // 指出是哪张脸后，原来那条不再列出
    await people.assignFaces([face('p', 1).ref], { personId: jia })
    assert.deepEqual(people.photoFaces('p').loose, [])
  })

  it('重启、清掉分析结果后整理过的都在，仍能认人；可以接着撤销', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const { personId, opId } = await people.renamePerson(people.listPeople()[0].id, '甲')
    closeDB()
    people.forgetVectors()
    prepareDB()
    assert.equal(people.personDetail(personId).photoCount, 3)
    people.clearAnalysis()
    assert.equal(face('a1').name, '甲')
    assert.equal(people.personDetail(personId).faces.length, 3)
    assert.equal(people.cropOf(people.listPeople()[0].cover!).toString(), 'crop')
    await shot('a4', [vec(0)])
    assert.equal(face('a4').name, '甲')
    assert.equal(people.lastOp()!.id, opId)
    await people.undoOp(opId)
    assert.deepEqual(list(), [{ name: null, photos: ['a4'] }])
  })

  it('照片移出图库后整理过的还在，回来后接上', async () => {
    const [f] = await shot('p', [vec(0)])
    await people.assignFaces(refs(f), { name: '甲' })
    removePhotoRecord({ id: 'p', thumbnailKey: null, miniThumbnailKey: null, previewKey: null })
    assert.equal(people.listPeople()[0].photoCount, 0)
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM faces').pluck().get(), 0)
    await shot('p', [vec(0)])
    assert.equal(face('p').name, '甲')
    assert.equal(people.listPeople()[0].photoCount, 1)
  })
})

describe('撤销历史', () => {
  const who = (w: { name: string | null } | null) => w && (w.name ?? '匿名')
  /** 去掉时间和编号，只看做了什么 */
  const told = () => people.listHistory().items.map(({ kind, detail: d }) => d && [kind, d.from.map(who), who(d.to), d.faces, d.photos])
  const photosAt = (i: number) => people.historyFaces(people.listHistory().items[i].id).map((f) => f.photoId).sort()
  /** 甲（a1–a4）混进了乙（b1–b3），另有一张零散的 x */
  async function mixed(): Promise<number> {
    for (const id of ['a1', 'a2', 'a3', 'a4']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    await shot('x', [vec(5)])
    const [a, b] = [face('a1').personId!, face('b1').personId!]
    await people.mergePeople([a, b], a)
    return a
  }

  it('每一步写明是谁、动了几张脸；之后改名、合并不影响以前的记录', async () => {
    const a = await mixed()
    const { personId: b } = await people.assignFaces(refsOf(a, 'b1', 'b2', 'b3'), { unnamed: true })
    await people.renamePerson(b, '乙')
    await people.assignFaces(refsOf(a, 'a4'), { personId: b })
    await people.renamePerson(b, '丙')
    await people.assignFaces([face('x').ref], { name: '丁' })
    await people.addPhotoPerson('a1', { personId: b })
    await people.hidePeople([a, b], true)
    await people.rejectFaces(refsOf(a, 'a3'))
    const expected = [
      ['reject', ['匿名'], null, 1, 1],
      ['hide', ['匿名', '丙'], null, null, 7],
      ['assign', [], '丙', 0, 1],
      ['assign', [], '丁', 1, 1],
      ['rename', [], '丙', null, 4],
      ['assign', ['匿名'], '乙', 1, 1],
      ['rename', [], '乙', null, 3],
      ['split', ['匿名'], '匿名', 3, 3],
      ['merge', ['匿名'], '匿名', null, 7],
    ]
    assert.deepEqual(told(), expected)
    const items = people.listHistory().items
    assert.deepEqual([items[4].detail!.names, items[6].detail!.names], [['乙', '丙'], [null, '乙']])
    assert.deepEqual(items.map((i) => i.detail!.made), [false, false, false, true, false, false, false, true, false])
    // 代表脸：移走以后的甲用留下的脸，新人物用移过去的脸
    const cover = (w: { cover: string | null } | null) => getDB().prepare('SELECT photoId FROM face_marks WHERE id = ?').pluck().get(Number(w!.cover!.slice(1))) as string
    assert.match(cover(items[7].detail!.from[0]), /^a/)
    assert.match(cover(items[7].detail!.to), /^b/)
    assert.deepEqual([photosAt(7), photosAt(5), photosAt(1)], [['b1', 'b2', 'b3'], ['a4'], []])

    await people.mergePeople([b, a], b).catch(() => {}) // 同图时会被拦下，不影响历史
    await people.renamePerson(face('x').personId, '戊')
    await regroup()
    assert.deepEqual(told().slice(-9), expected, '改名、重新分组、重启以后仍是当时的内容')
  })

  it('从「可能遗漏」排除、取消排除、撤销合并、去掉照片里的人，也都写明是谁', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    await shot('side', [mix(0, 3, 0.5, 0.5)])
    const [a, b] = [face('a1').personId!, face('b1').personId!]
    await people.renamePerson(a, '甲')
    await people.rejectFaces([face('side').ref, face('b1').ref], a)
    await people.allowPerson(face('side').ref, a)
    await people.mergePeople([a, b], a)
    await people.unmergePerson(b)
    await shot('back', [])
    await people.addPhotoPerson('back', { personId: a })
    await people.settleMark(people.photoFaces('back').loose[0].ref, false)
    assert.deepEqual(told(), [
      ['remove', [], '甲', 0, 1],
      ['assign', [], '甲', 0, 1],
      ['unmerge', ['甲'], '匿名', null, 3],
      ['merge', ['匿名'], '甲', null, 6],
      ['allow', [], '甲', 1, 1],
      ['reject', [], '甲', 2, 2],
      ['rename', [], '甲', null, 3],
    ])
  })

  it('旧记录补上能确定的内容，不确定的数量留空；库里的归属不变，照样能逐步撤销', async () => {
    const a = await mixed()
    const { personId: b } = await people.assignFaces(refsOf(a, 'b1', 'b2', 'b3'), { unnamed: true })
    await people.renamePerson(b, '乙')
    await people.assignFaces(refsOf(a, 'a4'), { personId: b })
    await people.renamePerson(b, '丙')
    await people.hidePeople([a], true)
    const live = told()
    const db = getDB()
    const dump = () => ['people', 'face_marks', 'face_exclusions', 'faces'].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all())
    const kept = dump()
    db.exec('UPDATE people_ops SET detail = NULL')
    assert.deepEqual(told(), live.map(() => null))
    people.describeOldOps()
    assert.deepEqual(dump(), kept)
    const personal = new Set(['merge', 'rename', 'hide'])
    assert.deepEqual(told(), live.map((d) => (personal.has(d![0] as string) ? [...d!.slice(0, 4), null] : d)))

    for (let left = people.listHistory().items.length; left; left--) await people.undoOp(people.lastOp()!.id)
    assert.deepEqual(people.listHistory().items, [])
  })

  it('旧记录对不上原来的脸时，不猜是谁、动了几张', async () => {
    for (const id of ['a1', 'a2', 'a3', 'a4']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    const [a, b] = [face('a1').personId!, face('b1').personId!]
    await people.assignFaces(refsOf(a, 'a4'), { personId: b })
    const db = getDB()
    db.exec("UPDATE people_ops SET detail = NULL, before = json_set(before, '$.faces', json('[]'))")
    people.describeOldOps()
    assert.deepEqual(told(), [['assign', [], null, null, null]])
    assert.deepEqual(photosAt(0), [])
  })

  it('只留最近 30 步；撤销过再操作也不会少留；已经撤掉、已经过期的不能再撤', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const { id } = people.listPeople()[0]
    const first = await people.renamePerson(id, '甲0')
    for (let i = 1; i < 31; i++) await people.renamePerson(id, `甲${i}`)
    const { limit, items } = people.listHistory()
    assert.deepEqual([limit, items.length], [30, 30])
    await assert.rejects(people.undoOp(first.opId), /已不在撤销历史里/)
    await assert.rejects(people.undoOp(items[1].id), /之后又有改动/)
    for (let i = 0; i < 5; i++) await people.undoOp(people.lastOp()!.id)
    await assert.rejects(people.undoOp(items[0].id), /已不在撤销历史里/)
    assert.equal(people.listPeople()[0].name, '甲25')
    await people.renamePerson(id, '乙')
    assert.equal(people.listHistory().items.length, 26)
    // 同时点两次同一步，只撤一步
    const last = people.lastOp()!.id
    const both = await Promise.allSettled([people.undoOp(last), people.undoOp(last)])
    assert.deepEqual(both.map((r) => r.status), ['fulfilled', 'rejected'])
    assert.equal(people.listPeople()[0].name, '甲25')
  })
})

describe('旧库升级', () => {
  it('没有人物的旧库：补上表，原有照片不变，默认关闭', async () => {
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
    assert.deepEqual([s.total, s.counts], [0, { people: 0, hidden: 0, loose: 0 }])
  })

  it('早期预览版：待确认的组原样变成匿名人物，名字、建议、排除和撤销都接得上，不重新识别', async () => {
    const ids: Record<string, number> = {}
    for (const [who, names] of [['a', ['a1', 'a2', 'a3', 'a4']], ['b', ['b1', 'b2', 'b3']], ['c', ['c1', 'c2', 'c3', 'c4']]] as const) {
      for (const id of names) [ids[id]] = await shot(id, [vec(who.charCodeAt(0) - 97)])
    }
    // 退回旧结构：a1–a3 已确认是甲、a4 是对甲的建议；b 是第 7 组；c1–c3 是第 8 组，c4 被移出后不再归组
    const db = getDB()
    db.exec(`DROP INDEX idx_faces_person; ALTER TABLE faces RENAME COLUMN personId TO suggestId; ALTER TABLE faces ADD COLUMN groupId INTEGER;
      ALTER TABLE people DROP COLUMN hidden; ALTER TABLE face_marks ADD COLUMN solo INTEGER NOT NULL DEFAULT 0;
      DELETE FROM people; UPDATE faces SET suggestId = NULL; INSERT INTO people (id, name, rootId, createdAt) VALUES (100, '甲', 100, '');
      INSERT INTO settings (key, value) VALUES ('faceGroupSeq', '8')`)
    const mark = (photo: string, person: number | null, solo: number) => {
      const id = db.prepare(`INSERT INTO face_marks (photoId, personId, x, y, w, h, fingerprint, model, embedding, crop, solo)
        SELECT photoId, ?, x, y, w, h, '1', model, embedding, crop, ? FROM faces WHERE photoId = ?`).run(person, solo, photo).lastInsertRowid
      db.prepare('UPDATE faces SET markId = ? WHERE photoId = ?').run(id, photo)
      return Number(id)
    }
    const marks = ['a1', 'a2', 'a3'].map((p) => mark(p, 100, 0))
    mark('c4', null, 1)
    db.prepare("UPDATE faces SET suggestId = 100 WHERE photoId = 'a4'").run()
    db.exec("UPDATE faces SET groupId = 7 WHERE photoId LIKE 'b%'; UPDATE faces SET groupId = 8 WHERE photoId IN ('c1', 'c2', 'c3')")
    const before = { marks: marks.map((m) => [m, null]), people: [[100, null]], faces: ['a1', 'a2', 'a3'].map((p, i) => ({ id: ids[p], markId: marks[i], groupId: 5, suggestId: null })) }
    db.prepare("INSERT INTO people_ops (kind, before, createdAt) VALUES ('assign', ?, '')").run(JSON.stringify(before))
    const vectors = () => getDB().prepare('SELECT id, embedding, crop FROM faces ORDER BY id').all()
    const kept = vectors()
    closeDB()
    people.forgetVectors()
    prepareDB()
    prepareDB()

    assert.deepEqual(list(), [{ name: '甲', photos: ['a1', 'a2', 'a3', 'a4'] }, { name: null, photos: ['b1', 'b2', 'b3'] }, { name: null, photos: ['c1', 'c2', 'c3'] }])
    assert.deepEqual(vectors(), kept, '脸的编号和特征都没变')
    const c4 = face('c4').ref
    await people.placeFaces([ids.c4])
    assert.equal(face('c4').personId, null, '移出过的不会归回那一组')
    assert.equal(face('c4').ref, c4)
    // 新的照片接着归入；旧版的操作还能撤销
    await shot('b4', [vec(1)])
    assert.equal(face('b4').personId, face('b1').personId)
    await people.undoOp(people.lastOp()!.id)
    assert.deepEqual(list().map((p) => p.name), [null, null, null])
    assert.equal(people.peopleCounts().loose, 1)
  })
})
