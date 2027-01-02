import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { unlinkSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { after, beforeEach, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

/** 人物的自动归入和主人的整理。特征用算好相似度的短向量，不需要识别服务 */
const home = useTempHome()
const { closeDB, getDB, prepareDB } = await import('../src/db')
const { analyseAgain, faceCounts, saveFaces } = await import('../src/services/faceTask')
const { stageFaces, publishFaces } = await import('../src/services/faceResults')
const { saveSwitches } = await import('../src/services/ai/store')
const { saveFaceService } = await import('../src/services/faceClient')
const { onTaskChange } = await import('../src/services/tasks')
const { peopleModule } = await import('../src/services/peopleAi')
const clearAnalysis = (ids: string[]) => peopleModule.prepareClear!(ids)(ids)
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
function detect(id: string, vecs: Float32Array[], opts: { fp?: string; model?: string; boxes?: typeof BOXES } = {}) {
  getDB().prepare('INSERT OR IGNORE INTO photos (id, storageKey, dateTaken) VALUES (?, ?, ?)').run(id, `C:/lib/${id}.jpg`, '2026-05-01T10:00:00')
  return saveFaces(id, opts.model ?? MODEL, opts.fp ?? '1', PIC, vecs.map((v, i) => ({ box: (opts.boxes ?? BOXES)[i], score: 0.9, vec: v, crop: Buffer.from('crop') })))
}
async function shot(...args: Parameters<typeof detect>): Promise<number[]> {
  const ids = detect(...args)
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

const HISTORY = ['people_ops', 'people_op_links', 'people_op_faces', 'people_op_crops', 'people_steps', 'people_undone_marks']
const count = (table: string) => getDB().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number
/** 换回早先的结构：恢复用的数据和记录在同一行，头像指向 face_marks */
function oldOps() {
  const db = getDB()
  const rows = db.prepare('SELECT o.id, o.kind, o.createdAt, s.before FROM people_ops o JOIN people_steps s ON s.opId = o.id').all()
  db.exec(`${HISTORY.map((t) => `DROP TABLE ${t}`).join('; ')};
    CREATE TABLE people_ops (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, before TEXT NOT NULL, createdAt TEXT NOT NULL, detail TEXT)`)
  for (const row of rows) db.prepare('INSERT INTO people_ops (id, kind, before, createdAt) VALUES (@id, @kind, @before, @createdAt)').run(row)
}
function restart() {
  closeDB()
  people.forgetVectors()
  prepareDB()
  people.upgradeHistory()
}

beforeEach(() => {
  getDB().exec(['faces', 'face_scans', 'face_marks', 'face_exclusions', 'people', 'photos', 'trash', 'settings', ...HISTORY].map((t) => `DELETE FROM ${t}`).join(';'))
  people.setFaceModel(MODEL)
  people.forgetVectors()
})

describe('自动归入', () => {
  it('单人详情与列表逐项相同，成员翻倍不逐张读取特征', async t => {
    const db = getDB()
    const reads = t.mock.method(db, 'prepare')
    const counts: number[] = []
    for (const n of [16, 32]) {
      for (let i = n === 16 ? 0 : 16; i < n; i++) await shot('test' + i, [vec(0), vec(1)])
      const [summary] = people.listPeople()
      reads.mock.resetCalls()
      const { faces, merged, photoIds, ...detail } = people.personDetail(summary.id)
      counts.push(reads.mock.callCount())
      assert.deepEqual(detail, summary)
      assert.equal(faces.length, n)
      assert.equal(photoIds.length, faces.length)
      assert.deepEqual(merged, [])
      assert.ok(!reads.mock.calls.some(c => String(c.arguments[0]).includes('SELECT embedding FROM faces WHERE id = ?')))
      assert.deepEqual(people.listLoose(10), { total: 0, items: [] })
    }
    assert.equal(counts[0], counts[1])
  })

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
    assert.deepEqual(people.listPeople().map(p => p.hidden).sort(), [false])
    assert.equal(people.listLoose(0).total, 1)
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
  it('合并、撤销、移入垃圾桶和换模型后，缓存列表与重新连接的全量汇总相同', async () => {
    const { jia, yi } = await two()
    const check = () => {
      const cached = people.listPeople()
      closeDB()
      prepareDB()
      assert.deepEqual(cached, people.listPeople())
    }
    people.listPeople()
    const merged = await people.mergePeople([jia, yi], jia)
    check()
    await people.undoOp(merged.opId)
    check()
    getDB().exec("INSERT INTO trash(photoId,addedAt) VALUES ('a1','2026')")
    check()
    people.setFaceModel('ai:test')
    check()
  })


  it('人物状态随识别、整理、照片可见性和模型变化更新，与完整清单一致', async () => {
    const db = getDB()
    const check = () => {
      const all = people.listPeople()
      const hidden = all.filter(p => p.hidden).length
      assert.deepEqual(people.peoplePresence(), {
        hasPeople: all.length > hidden, hasHidden: hidden > 0, hasLoose: people.listLoose(0).total > 0,
      })
    }
    check()
    const { jia } = await two()
    check()
    await shot('loose', [vec(5)])
    check()
    await people.regroupAll()
    check()
    const other = face('b1').personId!
    await people.hidePeople([other], true)
    check()
    const merged = await people.mergePeople([jia, other], jia)
    check()
    const back = await people.undoOp(merged.opId)
    check()
    await people.redoOp(back.opId)
    check()
    await people.undoOp(merged.opId)
    await people.assignFaces([face('loose').ref], { personId: jia })
    check()
    await people.rejectFaces([face('loose').ref])
    check()
    db.exec("INSERT INTO trash(photoId,addedAt) SELECT id,'2026' FROM photos WHERE id LIKE 'b%' OR id='loose'")
    check()
    db.exec('DELETE FROM trash')
    check()
    db.exec("UPDATE face_marks SET lost=1 WHERE photoId='a1'")
    check()
    removePhotoRecord({ id: 'loose', thumbnailKey: null, miniThumbnailKey: null, previewKey: null })
    check()
    clearAnalysis(['a1', 'a2', 'b1'])
    check()
    const local = 'ai:test'
    detect('new', [vec(6)], { model: local })
    people.setFaceModel(local)
    check()
    people.setFaceModel(MODEL)
    check()
    await people.clearPeople()
    check()
  })

  /** 甲 a1–a3（起了名），乙 b1–b3 */
  async function two() {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    const [jia, yi] = [face('a1').personId!, face('b1').personId!]
    await people.renamePerson(jia, '甲')
    return { jia, yi }
  }

  it('连续两次合并只成功一次，撤销后保留名字和原来的归属', async () => {
    const { jia, yi } = await two()
    const before = people.listPeople()
    const merge = () => people.mergePeople([jia, yi], yi)
    const [first, second] = await Promise.allSettled([merge(), merge()])
    assert.equal(first.status, 'fulfilled')
    assert.equal(second.status, 'rejected')
    assert.equal(people.listHistory().items.filter(item => item.kind === 'merge').length, 1)
    assert.equal(people.personDetail(jia).name, '甲')
    await people.undoOp(first.value.opId)
    assert.deepEqual(people.listPeople(), before)
  })

  const setOwner = (id: number, owner: number) => getDB().prepare('UPDATE faces SET personId = ? WHERE id = ?').run(owner, id)
  function extraFaces() {
    return getDB().transaction(() => Array.from({ length: 270 }, (_, i) => detect('extra' + i, [vec(3)])[0]))()
  }

  it('大图移出期间另一窗口移给别人，只排除原人物', async () => {
    const { jia, yi } = await two()
    extraFaces()
    const target = refsOf(jia, 'a1')
    const pending = people.rejectFaces(target)
    await people.assignFaces(target, { personId: yi })
    await pending
    assert.equal(face('a1').personId, yi)
    assert.deepEqual(getDB().prepare('SELECT personId FROM face_exclusions').pluck().all(), [jia])
  })

  it('两次计算中断后仍保留后台刚改的自动归属', async () => {
    const { jia, yi } = await two()
    const [id] = detect('auto', [vec(0)])
    setOwner(id, jia)
    extraFaces()
    const pending = people.rejectFaces(refs(id))
    people.bumpFaces()
    await new Promise(resolve => setImmediate(resolve))
    setOwner(id, yi)
    people.bumpFaces()
    await pending
    assert.equal(face('auto').personId, yi)
    assert.deepEqual(face('auto').not, [{ id: jia, name: '甲' }])
  })

  it('大图移出期间原人物被合并，按合并后的人物移出', async () => {
    const { jia, yi } = await two()
    await people.renamePerson(yi, '乙')
    extraFaces()
    const pending = people.rejectFaces(refsOf(jia, 'a1'))
    await people.mergePeople([jia, yi], yi)
    await pending
    assert.equal(face('a1').personId, null)
    assert.deepEqual(face('a1').not, [{ id: yi, name: '乙' }])
  })

  it('零散脸等待期间有了归属，不排除新人物', async () => {
    const { yi } = await two()
    const [id] = detect('loose', [vec(2)])
    extraFaces()
    const pending = people.rejectFaces(refs(id))
    setOwner(id, yi)
    people.bumpFaces()
    await assert.rejects(pending, { status: 409 })
    assert.equal(face('loose').personId, yi)
    assert.equal(count('face_exclusions'), 0)
  })

  for (const external of [false, true]) {
    it(`纠错等待期间${external ? '其他连接' : '识别服务'}写入的新脸参加匹配`, async () => {
      const { jia, yi } = await two()
      extraFaces()
      // two 留有特征缓存，第一批之前已经取完全部编号，后加的脸必须重新取编号才能看到。
      const pending = people.rejectFaces(refsOf(jia, 'a1'))
      if (external) {
        const other = new Database(getDB().name)
        try {
          other.prepare(`INSERT INTO faces (photoId, model, x, y, w, h, score, embedding, personId)
            SELECT 'extra0', model, x, y, w, h, score, embedding, ? FROM faces WHERE photoId='a1'`).run(yi)
        } finally {
          other.close()
        }
      } else {
        // 第一批已经读过 extra0，重新识别这张照片会换掉原来的脸编号。
        setOwner(detect('extra0', [vec(0)])[0], yi)
      }
      await pending
      assert.equal(face('a1').personId, yi)
      assert.equal(people.personDetail(jia).name, '甲')
      assert.equal(people.personDetail(yi).photoCount, 5)
    })
  }

  it('补读特征时扫描已删掉后续批次的一张脸', async () => {
    const { jia } = await two()
    const ids = extraFaces()
    const pending = people.rejectFaces(refsOf(jia, 'a1'))
    getDB().prepare('DELETE FROM faces WHERE id=?').run(ids.at(-1))
    await pending
    assert.equal(face('a1').personId, null)
  })

  for (const large of [false, true]) {
    it(`纠错${large ? '分批读取中' : '写回前'}换库返回 409 且不写新库`, async () => {
      const { jia } = await two()
      if (large) extraFaces()
      const pending = people.rejectFaces(refsOf(jia, 'a1'))
      const path = getDB().name
      closeDB()
      unlinkSync(path)
      people.forgetVectors()
      prepareDB()
      await assert.rejects(pending, { status: 409, message: '图库已更改' })
      assert.equal(count('people_ops'), 0)
      assert.equal(count('face_marks'), 0)
    })
  }

  it('固定种子小图库逐次比对单脸候选和整库匹配，覆盖门槛、同分及合照占位', async () => {
    let seed = 159
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
    const db = getDB()
    for (let i = 0; i < 24; i++) {
      const axis = i * 5
      const sample = (score: number) => {
        const v = new Float32Array(120)
        if (score === 1) return v.fill(0.5, axis, axis + 4)
        // 把舍入余量分到另外两维，使和目标的点积可以恰好等于门槛。
        v[axis] = v[axis + 1] = score
        let remaining = 2 * (score - v[axis])
        v[axis + 2] = remaining
        remaining -= v[axis + 2]
        v[axis + 3] = remaining
        v[axis + 4] = Math.sqrt(1 - 2 * score ** 2)
        return v
      }
      const add = async (suffix: string, score: number) => {
        const ids = detect(i + suffix, [sample(score)])
        return (await people.assignFaces(refs(...ids), { unnamed: true })).personId!
      }
      const score = i % 4 === 0 ? MIN_SIMILARITY : MIN_SIMILARITY + random() * 0.1
      const first = await add('first', score)
      const second = await add('second', MIN_SIMILARITY - 0.000001)
      // 先插入的脸有人工标记，后插入的自动脸同分时按原索引排在前面。
      const [tie] = detect(i + 'tie', [sample(i % 4 === 1 ? score : random() * 0.5)])
      setOwner(tie, second)
      const group = i % 4 === 2
      const [id, rival] = detect(i + 'target', group ? [sample(1), sample(0)] : [sample(1)])
      if (group) setOwner(rival, first)
      const source = await add('source', 1)
      await people.assignFaces(refs(id), { personId: source })
      const state = () => [face(i + 'target'), people.listPeople(), db.prepare('SELECT * FROM face_exclusions ORDER BY markId, personId').all()]
      const op = await people.rejectFaces(refs(id))
      const actual = state()
      assert.equal(face(i + 'target').personId, group ? null : i % 4 === 1 ? second : first)
      await people.undoOp(op.opId)
      await people.rejectFaces(refs(id, id))
      assert.deepEqual(state(), actual, '第 ' + i + ' 组')
    }
  })

  // 每让出一次就发布一批，最多六批，避免回归时测试本身一直等待。
  async function interrupt<T>(pending: Promise<T>, owner: number) {
    let done = false
    const result = pending.finally(() => { done = true })
    const db = getDB()
    let batches = 0
    while (!done && batches < 6) {
      const id = 'batch' + ++batches
      db.transaction(() => {
        db.prepare('INSERT INTO photos (id, storageKey) VALUES (?, ?)').run(id, id)
        // 只有第二批带来和 a1 相似、已经归给乙的脸。
        stageFaces(id, MODEL, '1', PIC, [{ box: BOXES[0], score: 1, vec: vec(batches === 2 ? 0 : 2), crop: null }])
        publishFaces(MODEL, [id], true)
        db.prepare('UPDATE faces SET personId = ? WHERE photoId = ?').run(owner, id)
      })()
      await new Promise(resolve => setImmediate(resolve))
    }
    const value = await result
    assert.equal(batches, 2)
    return value
  }

  it('持续发布时单脸纠错只尝试两次，结果与整库匹配一致', async () => {
    const { jia, yi } = await two()
    for (let i = 0; i < 260; i++) detect('extra' + i, [vec(3)])
    people.forgetVectors()
    const [ref] = refsOf(jia, 'a1')
    const op = await interrupt(people.rejectFaces([ref]), yi)
    assert.equal(face('a1').personId, yi)
    assert.equal(people.listHistory().items.filter(item => item.kind === 'reject').length, 1)
    const state = () => [face('a1'), people.personDetail(jia), people.personDetail(yi)]
    const actual = state()
    await people.undoOp(op.opId)
    // 多选走原有整库入口，targetsOf 会把重复引用去重。
    await people.rejectFaces([ref, ref])
    assert.deepEqual(state(), actual)
  })

  it('持续发布时后台分组仍能推进，保留本批范围', async () => {
    const { yi } = await two()
    for (let i = 0; i < 260; i++) detect('extra' + i, [vec(3)])
    const ids = detect('pending', [vec(1)])
    await interrupt(people.placeFaces(ids, { scope: new Set(['pending']), cancelled: () => false }), yi)
    assert.equal(face('pending').personId, yi)
    assert.equal(face('extra0').personId, null)
  })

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
    assert.deepEqual(people.listPeople().map(p => p.hidden).sort(), [false, true])
    assert.equal(people.listLoose(0).total, 0)
    await regroup()
    await shot('b4', [vec(1)])
    assert.equal(people.personDetail(yi).photoCount, 4)
    assert.equal(people.personDetail(yi).hidden, true)
    await people.hidePeople([yi], false)
    assert.equal(people.listPeople().filter(p => p.hidden).length, 0)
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
    for (const table of ['face_marks', 'face_exclusions']) assert.equal(count(table), 0)
    assert.equal(people.lastOp(), null)
  })

  it('撤销前照片重新识别过：脸不会丢，回到原来的人物', async () => {
    const id = await mixed()
    const op = await people.assignFaces(refsOf(id, 'b1', 'b2', 'b3'), { unnamed: true })
    await shot('b1', [vec(1, 0.95)])
    await people.undoOp(op.opId)
    assert.equal(face('b1').personId, id)
  })

  it('清除过程中启动恢复直接返回，重复请求共用结果，完成后的新名字保留', async () => {
    const { jia } = await two()
    const db = getDB()
    for (let i = 0; i < 260; i++) detect('same-' + i, [vec(0)])
    db.prepare('UPDATE faces SET personId=? WHERE personId IS NULL').run(jia)
    const first = people.clearPeople()
    const resume = people.resumeClearPeople()
    const duplicate = people.clearPeople()
    assert.equal(duplicate, first)
    await resume
    assert.ok(db.prepare("SELECT 1 FROM settings WHERE key='clearingPeople'").get())
    await first
    const id = face('a1').personId!
    await people.renamePerson(id, '新名字')
    await duplicate
    assert.equal(face('a1').name, '新名字')
  })

  it('第二批清除报错后不再自动续做，之后起的名字保留', async () => {
    const { jia } = await two()
    const db = getDB()
    for (let i = 0; i < 260; i++) detect('old-' + i, [vec(0)])
    db.prepare('UPDATE faces SET personId=? WHERE personId IS NULL').run(jia)
    const clearing = people.clearPeople()
    assert.equal(db.prepare('SELECT COUNT(*) FROM faces WHERE personId IS NULL AND markId IS NULL').pluck().get(), 256)
    db.exec("CREATE TEMP TRIGGER fail_clear BEFORE UPDATE ON faces BEGIN SELECT RAISE(ABORT, 'second batch failed'); END")
    try { await assert.rejects(clearing, /second batch failed/) }
    finally { db.exec('DROP TRIGGER fail_clear') }
    assert.equal(db.prepare("SELECT 1 FROM settings WHERE key='clearingPeople'").get(), undefined)
    await people.renamePerson(jia, '新名字')
    await people.resumeClearPeople()
    assert.ok(list().some(p => p.name === '新名字'))
  })

  it('第一批清除后关闭数据库，下次启动接着清完并重新分组', async () => {
    const { jia } = await two()
    const db = getDB()
    for (let i = 0; i < 260; i++) detect('old-' + i, [vec(0)])
    db.prepare('UPDATE faces SET personId=? WHERE personId IS NULL').run(jia)
    db.exec('SAVEPOINT reference')
    await people.clearPeople()
    const expected = list()
    db.exec('ROLLBACK TO reference; RELEASE reference')
    people.forgetVectors()
    const clearing = people.clearPeople()
    assert.equal(count('faces') - 256, db.prepare('SELECT COUNT(*) FROM faces WHERE personId IS NOT NULL OR markId IS NOT NULL').pluck().get())
    restart()
    await assert.rejects(clearing)
    await people.resumeClearPeople()
    assert.deepEqual(list(), expected)
    for (const table of ['face_marks', 'face_exclusions', ...HISTORY]) assert.equal(count(table), 0)
    assert.equal(getDB().prepare('SELECT 1 FROM faces WHERE markId IS NOT NULL').get(), undefined)
    assert.equal(getDB().prepare("SELECT 1 FROM settings WHERE key='clearingPeople'").get(), undefined)
  })

  it('清除途中写入新脸，最终与一次清除的分组一致且没有失效归属', async () => {
    const { jia } = await two()
    const db = getDB()
    db.transaction(() => {
      for (let i = 0; i < 260; i++) detect('old-' + i, [vec(1)], { model: 'previous' })
      db.prepare("UPDATE faces SET personId=? WHERE model='previous'").run(jia)
    })()
    const insert = () => {
      const [id] = detect('late', [vec(0)])
      const [other] = detect('late-other', [vec(1)], { model: 'previous' })
      db.prepare('UPDATE faces SET personId=? WHERE id IN (?,?)').run(jia, id, other)
    }
    db.exec('SAVEPOINT reference')
    insert()
    db.exec('UPDATE faces SET markId=NULL; DELETE FROM face_exclusions; DELETE FROM face_marks; DELETE FROM people')
    await people.regroupAll()
    const expected = list()
    db.exec('ROLLBACK TO reference; RELEASE reference')
    people.forgetVectors()
    const clearing = people.clearPeople()
    assert.ok(count('face_marks') > 0)
    assert.ok(db.prepare('SELECT 1 FROM faces WHERE personId IS NOT NULL').get())
    insert()
    await clearing
    assert.deepEqual(list(), expected)
    assert.equal(db.prepare('SELECT 1 FROM faces WHERE personId NOT IN (SELECT id FROM people)').get(), undefined)
    assert.equal(count('face_marks'), 0)
    for (const table of HISTORY) assert.equal(count(table), 0)
  })

  it('清除人物后按原特征重新分组', async () => {
    await two()
    await people.clearPeople()
    assert.deepEqual(people.listPeople().map((p) => p.name), [null, null])
  })
})

describe('重新识别和重启', () => {
  it('关闭其他图库后重新识别，只重算开启的图库里不在垃圾桶里的照片，恢复后原来的归属仍在', async (t) => {
    const db = getDB()
    const root = home.dir.replaceAll('\\', '/')
    const folder = `${root}/selected`
    await mkdir(folder)
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const a = face('a1').personId!
    await people.renamePerson(a, '甲')
    for (const id of ['later', 'trashed']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    const b = face('b1').personId!
    for (const id of ['loose', 'hidden']) await shot(id, [vec(2)])
    const [old] = await shot('inside', [vec(1)], { fp: ':' })
    assert.equal(face('inside').personId, b)
    people.setFaceModel('other')
    for (const id of ['inside', 'other1', 'other2']) await shot(id, [vec(3)], { model: 'other' })
    people.setFaceModel(MODEL)
    db.prepare(`UPDATE photos SET scanRoot = CASE WHEN id IN ('inside', 'trashed', 'hidden') THEN ? ELSE ? END`).run(folder, root)
    db.exec("UPDATE photos SET storageKey = scanRoot || '/' || id || '.jpg'")
    await sharp({ create: { width: 100, height: 80, channels: 3, background: 'white' } }).jpeg().toFile(`${folder}/inside.jpg`)
    const outside = () => ({
      faces: db.prepare("SELECT id, photoId, markId, personId FROM faces WHERE photoId <> 'inside' OR model <> ? ORDER BY id").all(MODEL),
      scans: db.prepare("SELECT * FROM face_scans WHERE photoId <> 'inside' OR model <> ? ORDER BY photoId, model").all(MODEL),
      marks: db.prepare('SELECT * FROM face_marks ORDER BY id').all(),
    })
    const before = outside()
    db.exec("INSERT INTO trash (photoId, addedAt) VALUES ('trashed', 'now'), ('hidden', 'now')")
    saveSwitches('facial-recognition', [folder], true)
    saveSwitches('facial-recognition', [root], false)
    assert.equal(faceCounts().get(folder)!.total, 1)
    assert.equal(faceCounts().get(folder)!.analysed, 1, '范围内原本已识别，重新识别仍会再次检测')

    // 这次检测到的脸和范围外、垃圾桶里各一张零散脸相似，不能把三张拉成新人物。
    let calls = 0
    const server = createServer((req, res) => {
      req.resume()
      const found = { embedding: [...vec(2)], face_confidence: 0.9, facial_area: { x: 10, y: 10, w: 32, h: 32 } }
      if (req.url === '/represent') calls++
      res.end(JSON.stringify({ detector_backend: 'insightface', recognition_model: 'buffalo_l', result: req.url === '/check' ? 'pass' : [found] }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    saveFaceService({ address: `http://127.0.0.1:${(server.address() as { port: number }).port}`, key: 'test' })
    const done = new Promise<void>((resolve, reject) => {
      const off = onTaskChange((task) => {
        if (task.kind !== 'faces' || !task.finishedAt) return
        off()
        if (task.status === 'done') resolve()
        else reject(new Error(task.error ?? task.status))
      })
      t.after(off)
    })
    await analyseAgain()
    await done
    assert.equal(calls, 1)
    assert.equal(faceCounts().get(folder)!.analysed, 1)
    assert.notEqual(face('inside').ref, `f${old}`)
    db.exec('DELETE FROM trash')
    assert.deepEqual(['a1', 'later', 'trashed', 'b1', 'inside', 'loose', 'hidden'].map((id) => face(id).personId), [a, a, a, b, null, null, null])
    assert.deepEqual(outside(), before)
  })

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
    clearAnalysis(['a1', 'a2', 'a3'])
    assert.equal(count('faces'), 0)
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

describe('操作历史', () => {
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
    const cover = (w: { cover: string | null } | null) => getDB().prepare('SELECT photoId FROM people_op_crops WHERE id = ?').pluck().get(Number(w!.cover!.slice(1))) as string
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
    const dump = () => ['people', 'face_marks', 'face_exclusions', 'faces'].map((t) => getDB().prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all())
    const kept = dump()
    oldOps()
    restart()
    assert.deepEqual(dump(), kept)
    const personal = new Set(['merge', 'rename', 'hide'])
    assert.deepEqual(told(), live.map((d) => (personal.has(d![0] as string) ? [...d!.slice(0, 4), null] : d)))
    assert.deepEqual([photosAt(2), photosAt(4)], [['a4'], ['b1', 'b2', 'b3']])

    for (let left = people.listHistory().steps; left; left--) await people.undoOp(people.lastOp()!.id)
    assert.equal(people.lastOp(), null)
    assert.deepEqual([photosAt(8), photosAt(10)], [['a4'], ['b1', 'b2', 'b3']], '撤销以后仍能展开看')
  })

  it('旧记录对不上原来的脸时，不猜是谁、动了几张', async () => {
    for (const id of ['a1', 'a2', 'a3', 'a4']) await shot(id, [vec(0)])
    for (const id of ['b1', 'b2', 'b3']) await shot(id, [vec(1)])
    const [a, b] = [face('a1').personId!, face('b1').personId!]
    await people.assignFaces(refsOf(a, 'a4'), { personId: b })
    getDB().exec("UPDATE people_steps SET before = json_set(before, '$.faces', json('[]'))")
    oldOps()
    restart()
    assert.deepEqual(told(), [['assign', [], null, null, null]])
    assert.deepEqual(photosAt(0), [])
  })

  it('最近 30 步能撤，更早的只能看；撤销过再操作也不会少留；过期、过时的请求不执行', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const { id } = people.listPeople()[0]
    const first = await people.renamePerson(id, '甲0')
    for (let i = 1; i < 31; i++) await people.renamePerson(id, `甲${i}`)
    const { limit, steps, items } = people.listHistory()
    assert.deepEqual([limit, steps, items.length, count('people_steps')], [30, 30, 31, 30])
    assert.deepEqual(items.map((i) => i.back), [false, ...Array(29).fill(true), false], '最近一步之后没有可撤的，过期的回不去')
    await assert.rejects(people.undoOp(first.opId), /已不能撤销/)
    await assert.rejects(people.returnTo(first.opId, people.historyHead()), /只能查看/)
    assert.throws(() => people.previewReturn(first.opId), /只能查看/)
    await assert.rejects(people.undoOp(items[1].id), /之后又有改动/)
    for (let i = 0; i < 5; i++) await people.undoOp(people.lastOp()!.id)
    await assert.rejects(people.undoOp(items[0].id), /已不能撤销/)
    assert.equal(people.listPeople()[0].name, '甲25')
    await people.renamePerson(id, '乙')
    assert.deepEqual([people.listHistory().steps, people.listHistory().total], [26, 37])
    // 同时点两次同一步，只撤一步
    const last = people.lastOp()!.id
    const both = await Promise.allSettled([people.undoOp(last), people.undoOp(last)])
    assert.deepEqual(both.map((r) => r.status), ['fulfilled', 'rejected'])
    assert.equal(people.listPeople()[0].name, '甲25')
    // 按钮还对着同一步，但中间撤销又重做过
    const seen = people.historyHead()
    await people.redoOp(seen)
    await assert.rejects(people.undoOp(last, seen), /已有变化/)
    await assert.rejects(people.undoOp(last, null), /已有变化/)
    assert.equal(people.listPeople()[0].name, '乙')
  })

  it('只列最近的一部分，要看更早的某一条时一直列到它', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const { id } = people.listPeople()[0]
    const ids: number[] = []
    for (let i = 0; i < 8; i++) ids.unshift((await people.renamePerson(id, `甲${i}`)).opId)
    assert.deepEqual(people.listHistory(3).items.map((i) => i.id), ids.slice(0, 3))
    assert.deepEqual(people.listHistory(3, ids[5]).items.map((i) => i.id), ids.slice(0, 6))
    assert.deepEqual(people.listHistory(3, ids[1]).items.length, 3)
    assert.equal(people.listHistory(50).items.length, 8)
  })
})

describe('回退和重做', () => {
  /** 归属的全部内容：谁有哪些脸、名字、合并、隐藏、排除 */
  const state = () => ({
    people: getDB().prepare('SELECT id, name, mergedInto, mergedAt, rootId, hidden FROM people ORDER BY id').all(),
    marks: getDB().prepare('SELECT * FROM face_marks ORDER BY id').all(),
    not: getDB().prepare('SELECT * FROM face_exclusions ORDER BY markId, personId').all(),
    faces: getDB().prepare('SELECT id, markId, personId FROM faces ORDER BY id').all(),
  })
  const record = (id: number) => people.listHistory(5000).items.find((i) => i.id === id)!

  for (const action of ['移出', '取消排除']) {
    it(`${action}只重判选中的脸，不挤走合照里相似度较低的自动归属，撤销和重做与预览一致`, async () => {
      for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0, 1)])
      const a = face('a1').personId!
      await people.renamePerson(a, '甲')
      const [weak, strong] = detect('both', [mix(0, 1, 0.7, 0), vec(0, 1)])
      const keep = action === '移出'
        ? await people.assignFaces(refs(strong), { name: '乙' })
        : await people.rejectFaces(refs(strong), a)
      await people.placeFaces([weak])
      assert.equal(face('both').personId, a)
      assert.equal(face('both').ref, `f${weak}`)
      const before = state()
      const target = face('both', 1).ref
      const op = action === '移出' ? await people.rejectFaces([target]) : await people.allowPerson(target, a)
      assert.deepEqual(people.photoFaces('both').faces.map((f) => f.personId), [a, null])
      assert.deepEqual(people.historyFaces(op.opId).map((f) => f.photoId), ['both'])
      const after = state()
      const preview = people.previewReturn(keep.opId)
      assert.deepEqual([preview.photos, preview.ops[0].detail!.faces], [1, 1])
      assert.deepEqual(state(), after)
      const undo = await people.undoOp(op.opId, preview.head)
      assert.deepEqual(state(), before)
      restart()
      await people.redoOp(undo.opId)
      assert.deepEqual(state(), after)
    })
  }

  it('移出后重新识别，撤销时原来一起固定的其他脸仍归原人物', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const a = face('a1').personId!
    const op = await people.rejectFaces([face('a3').ref])
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const owners = () => ['a1', 'a2', 'a3'].map((id) => face(id).personId)
    assert.deepEqual(owners(), [a, a, null])
    const undo = await people.undoOp(op.opId)
    assert.deepEqual(owners(), [a, a, a])
    await people.redoOp(undo.opId)
    assert.deepEqual(owners(), [a, a, null])
  })

  it('移出和取消排除后重新识别，撤销、重做按接回的脸恢复排除和归属', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const a = face('a1').personId!
    await people.renamePerson(a, '甲')
    const reject = await people.rejectFaces([face('a3').ref])
    const undo = await people.undoOp(reject.opId)
    await shot('a3', [vec(0)])
    await people.redoOp(undo.opId)
    assert.equal(face('a3').personId, null)
    const allow = await people.allowPerson(face('a3').ref, a)
    await shot('a3', [vec(0)])
    assert.equal(face('a3').personId, a)
    const back = await people.undoOp(allow.opId)
    assert.deepEqual(face('a3').not.map((p) => p.id), [a])
    assert.equal(face('a3').personId, null)
    await people.redoOp(back.opId)
    assert.equal(face('a3').personId, a)
  })

  it('批量移出只匹配无冲突的已有人物，不拉零散脸开新组，整批回退重做不改变其他脸', async () => {
    for (const id of ['a1', 'a2', 'a3']) await shot(id, [vec(0)])
    const a = face('a1').personId!
    for (const id of ['near1', 'near2']) await shot(id, [vec(1)])
    const targets = [...detect('match', [vec(0)]), ...detect('alone', [vec(1)])]
    const keep = await people.assignFaces(refs(...targets), { name: '乙' })
    const before = state()
    const op = await people.rejectFaces([face('match').ref, face('alone').ref])
    assert.deepEqual(['match', 'alone', 'near1', 'near2'].map((id) => face(id).personId), [a, null, null, null])
    assert.equal(count('people'), 1)
    const after = state()
    const preview = people.previewReturn(keep.opId)
    assert.deepEqual([preview.photos, record(op.opId).detail!.faces], [2, 2])
    const undo = await people.returnTo(keep.opId, preview.head)
    assert.deepEqual(state(), before)
    await people.redoOp(undo.opId)
    assert.deepEqual(state(), after)
  })

  /** 甲 a1–a4、乙 b1–b4、丙 c1–c3；依次改名、拆分、移动、合并、移出、隐藏，每一步之后的样子都记下来 */
  async function busy() {
    for (const [who, n] of [['a', 4], ['b', 4], ['c', 3]] as const) for (let i = 1; i <= n; i++) await shot(`${who}${i}`, [vec(who.charCodeAt(0) - 97)])
    const [a, b, c] = ['a1', 'b1', 'c1'].map((p) => face(p).personId!)
    const steps: { id: number; after: ReturnType<typeof state> }[] = []
    const start = state()
    const step = async (r: Promise<{ opId: number; personId: number | null }>) => {
      const { opId, personId } = await r
      steps.push({ id: opId, after: state() })
      return personId!
    }
    await step(people.renamePerson(a, '甲'))
    const d = await step(people.assignFaces(refsOf(b, 'b3', 'b4'), { unnamed: true }))
    await step(people.assignFaces(refsOf(a, 'a4'), { personId: d }))
    await step(people.mergePeople([b, c], b))
    await step(people.rejectFaces(refsOf(a, 'a3')))
    await step(people.hidePeople([d, a], true))
    return { a, b, c, d, steps, start }
  }

  it('回到某一条之后：先看会撤掉什么，看完不变；一次撤掉后面几步，这一条留着；一次重做回来', async () => {
    const { a, steps } = await busy()
    const [, split, , , , last] = steps
    const p = people.previewReturn(split.id)
    assert.deepEqual([p.keep.id, p.ops.map((o) => o.id), p.people, p.photos], [split.id, steps.slice(2).map((s) => s.id).reverse(), 4, 11])
    assert.deepEqual(state(), last.after)
    assert.equal(people.historyHead(), last.id)

    const undo = await people.returnTo(split.id, p.head)
    assert.deepEqual(undo.ops, p.ops.map((o) => o.id))
    const marks = (s: ReturnType<typeof state>) => ({ ...s, faces: 0 })
    assert.deepEqual(marks(state()), marks(split.after))
    assert.deepEqual([face('a4').personId, face('a3').personId], [a, a])
    assert.deepEqual([people.lastOp()!.id, people.listHistory().steps, people.listHistory().redo!.id], [split.id, 2, undo.opId])
    // 双向关联：撤销记录指明是哪几条，每一条也能找到撤销它的记录
    assert.deepEqual(record(undo.opId).ops.map((o) => o.id), undo.ops)
    for (const id of undo.ops) assert.deepEqual([record(id).undone, record(id).acts.map((x) => x.id)], [true, [undo.opId]])
    assert.deepEqual([record(split.id).undone, record(split.id).acts], [false, []])
    await assert.rejects(people.returnTo(steps[3].id, people.historyHead()), /只能查看/, '已经撤掉的回不去')

    restart()
    const redo = await people.redoOp(undo.opId)
    assert.deepEqual(state(), last.after)
    assert.deepEqual([redo.ops, count('people_undone_marks'), people.listHistory().steps, people.listHistory().redo], [undo.ops, 0, 6, null])
    for (const id of redo.ops) assert.deepEqual([record(id).undone, record(id).acts.map((x) => x.kind)], [false, ['redo', 'undo']])
    await assert.rejects(people.redoOp(undo.opId), /已不能重做/)
    // 重做回来的还能接着撤
    await people.undoOp(last.id)
    assert.deepEqual(marks(state()), marks(steps[4].after))
  })

  it('逐步撤到最初，再逐步重做回来，每一步都和当时一样', async () => {
    const { steps, start } = await busy()
    const undos: number[] = []
    for (const s of [...steps].reverse()) undos.push((await people.undoOp(s.id)).opId)
    assert.deepEqual([state().marks, state().not, state().people], [[], [], start.people])
    assert.deepEqual(state().faces, start.faces)
    await assert.rejects(people.redoOp(undos[0]), /已不能重做/, '后撤销的先重做')
    for (const [i, act] of [...undos].reverse().entries()) {
      await people.redoOp(act)
      assert.deepEqual(state(), steps[i].after, `第 ${i + 1} 步`)
    }
  })

  it('撤销后有了新的操作：原来的不能再重做，历史都还在', async () => {
    const { a, steps } = await busy()
    const undo = await people.returnTo(steps[2].id, people.historyHead())
    assert.ok(count('people_undone_marks') > 0)
    const next = await people.renamePerson(a, '戊')
    assert.equal(count('people_undone_marks'), 0)
    await assert.rejects(people.redoOp(undo.opId), /已不能重做/)
    const h = people.listHistory()
    assert.deepEqual([h.redo, h.steps, h.undo!.id], [null, 4, next.opId])
    assert.deepEqual(h.items.map((i) => i.id), [next.opId, undo.opId, ...steps.map((s) => s.id).reverse()])
    assert.deepEqual(h.items.map((i) => i.undone), [false, false, true, true, true, false, false, false])
    assert.deepEqual(people.historyFaces(steps[4].id).map((f) => f.photoId), ['a3'])
    assert.ok(record(steps[3].id).detail!.from[0].cover)
  })

  it('单独撤销合并也指明是哪一次合并；它自己被撤销、重做后，关联跟着变', async () => {
    const { b, c, steps } = await busy()
    const merge = steps[3].id
    const un = await people.unmergePerson(c)
    const acts = () => record(merge).acts.map((x) => [x.id, x.kind, x.undone])
    assert.deepEqual(record(un.opId).ops.map((o) => o.id), [merge])
    assert.deepEqual([acts(), record(merge).undone, record(merge).back], [[[un.opId, 'unmerge', false]], false, true])
    const undo = await people.undoOp(un.opId)
    assert.deepEqual([acts(), face('c1').personId], [[[un.opId, 'unmerge', true]], b])
    await people.redoOp(undo.opId)
    assert.deepEqual([acts(), face('c1').personId], [[[un.opId, 'unmerge', false]], c])
    // 再合并一次：之后的撤销合并对应新的这次
    const again = await people.mergePeople([b, c], b)
    assert.deepEqual(record((await people.unmergePerson(c)).opId).ops.map((o) => o.id), [again.opId])
  })

  it('撤销以后重新识别过、来了新照片：重做照样回来，新照片各归各的', async () => {
    const { a, b, steps } = await busy()
    const a3 = face('a3').personId
    const undo = await people.returnTo(steps[0].id, people.historyHead())
    for (const [id, who] of [['a1', 0], ['a4', 0], ['b3', 1], ['b4', 1], ['c1', 2]] as const) await shot(id, [vec(who)])
    await shot('b5', [vec(1)])
    await shot('c4', [vec(2)])
    await regroup()
    await people.redoOp(undo.opId)
    const d = record(steps[1].id).detail!.to!.id
    assert.deepEqual(['a1', 'a4', 'b1', 'b3', 'b4', 'c1', 'c4'].map((p) => face(p).personId), [a, d, b, d, d, b, b])
    assert.equal(face('a3').personId, a3)
    assert.deepEqual(people.listPeople().map((p) => p.id).sort(), [a, b, d].sort(), '没有多出人物')
    for (const p of people.listPeople()) assert.equal(new Set(people.personDetail(p.id).faces.map((f) => f.photoId)).size, people.personDetail(p.id).faces.length)
  })

  it('撤销合并期间来了两人的合照：重做后一张照片里不会有两张脸是同一个人', async () => {
    const { b, steps } = await busy()
    const undo = await people.returnTo(steps[2].id, people.historyHead())
    await shot('both', [vec(1), vec(2)])
    assert.equal(new Set(people.photoFaces('both').faces.map((f) => f.personId)).size, 2)
    await people.redoOp(undo.opId)
    assert.equal(people.photoFaces('both').faces.filter((f) => f.personId === b).length, 1)
  })

  it('中途出错时一步都不撤', async () => {
    const { steps } = await busy()
    const before = state()
    getDB().prepare("UPDATE people_steps SET before = '{' WHERE opId = ?").run(steps[2].id)
    await assert.rejects(people.returnTo(steps[0].id, people.historyHead()))
    assert.deepEqual(state(), before)
    assert.deepEqual([people.historyHead(), people.listHistory().steps, count('people_undone_marks')], [steps[5].id, 6, 0])
  })

  it('只记到照片、去掉照片里的人，撤销再重做也对得上', async () => {
    const { a } = await busy()
    await shot('back', [])
    const add = await people.addPhotoPerson('back', { personId: a })
    const removed = await people.settleMark(people.photoFaces('back').loose[0].ref, false)
    const end = state()
    const undo = await people.returnTo(add.opId, removed.opId)
    assert.equal(people.photoFaces('back').loose.length, 1)
    await people.redoOp(undo.opId)
    assert.deepEqual(state(), end)
    const u2 = await people.undoOp(removed.opId)
    assert.equal(people.photoFaces('back').loose.length, 1)
    await people.redoOp(u2.opId)
    assert.deepEqual(state(), end)
  })

  it('清除人物连同历史一起清掉；彻底删掉的照片，历史里也不留头像', async () => {
    const { purgeDeletedPhotos } = await import('../src/services/deletedPhotos')
    const { steps } = await busy()
    removePhotoRecord({ id: 'a4', thumbnailKey: null, miniThumbnailKey: null, previewKey: null })
    assert.deepEqual(people.historyFaces(steps[2].id), [], '不在图库里的不列')
    getDB().prepare("INSERT INTO deleted_photos (photoId, deletedAt) VALUES ('a4', '2020-01-01')").run()
    purgeDeletedPhotos()
    assert.equal(getDB().prepare("SELECT COUNT(*) FROM people_op_crops WHERE photoId = 'a4'").pluck().get(), 0)
    await people.clearPeople()
    for (const table of HISTORY) assert.equal(count(table), 0, table)
  })
})

describe('旧库升级', () => {
  it('没有人物的旧库：补上表，原有照片不变', async () => {
    const { peopleStatus } = await import('../src/services/faceTask')
    const db = getDB()
    db.prepare("INSERT INTO photos (id, storageKey) VALUES ('old', 'C:/lib/old.jpg')").run()
    db.exec(['people', 'face_exclusions', 'face_marks', 'face_scans', 'faces', ...HISTORY].map((t) => `DROP TABLE ${t}`).join(';'))
    closeDB()
    prepareDB()
    prepareDB()
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM photos').pluck().get(), 1)
    const s = peopleStatus()
    assert.deepEqual(s, { hasFaces: false, hasPeople: false, hasHidden: false, hasLoose: false })
  })

  it('早期预览版：待确认的组原样变成匿名人物，名字、建议、排除和撤销都接得上，不重新识别', async () => {
    const ids: Record<string, number> = {}
    for (const [who, names] of [['a', ['a1', 'a2', 'a3', 'a4']], ['b', ['b1', 'b2', 'b3']], ['c', ['c1', 'c2', 'c3', 'c4']]] as const) {
      for (const id of names) [ids[id]] = await shot(id, [vec(who.charCodeAt(0) - 97)])
    }
    oldOps()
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
    assert.equal(people.listLoose(0).total, 1)
  })
})
