import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { model, pictures, services } from './people-fixture'

const dir = mkdtempSync(join(tmpdir(), 'people-ai-'))
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = dir
const root = dir.replaceAll('\\', '/') + '/pictures'
const { getDB, prepareDB, closeDB, closeUsageDB } = await import('../src/db')
const { aiLibrary: ai, resumeAi, suspendAi } = await import('../src/services/ai')
const { relink } = await import('../src/services/ai/link')
const { saveFaceService } = await import('../src/services/faceClient')
const { resumeFaceTask } = await import('../src/services/faceTask')
const { registerPeopleAi, recognitionStatus, photoRecognition, peopleModule, usePeopleProvider, recognizeAgain } = await import('../src/services/peopleAi')
const { cancelTask, findActiveTask } = await import('../src/services/tasks')
const p = await import('../src/services/people')

const task = model.task
const photo = (i: number) => p.photoFaces(String(i))
const face = (i: number) => photo(i).faces[0]
const who = (i: number) => face(i).personId!
const refs = (...ids: number[]) => ids.map(i => face(i).ref)
const library = (at = root) => ai.state().features.find(f => f.task === task)!.libraries.find(l => l.root === at)!
async function until(done: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (done()) return
    await delay(20)
  }
  assert.fail('等待识别超时 ' + JSON.stringify([recognitionStatus(), ai.state()]))
}
const idle = () => !ai.state().running && !findActiveTask('faces') && !getDB().prepare('SELECT 1 FROM face_scans WHERE needsGrouping=1').get()
const settled = () => until(() => idle() && ['idle', 'waiting', 'paused'].includes(recognitionStatus().status))

test('MT 与本机服务按图库开关，来回切换、重启、清除都保留人工整理', async t => {
  const mock = await services()
  t.after(() => {
    suspendAi()
    mock.close()
    closeDB()
    closeUsageDB()
    rmSync(dir, { recursive: true, force: true })
  })
  process.env.PHOTOMAP_AI_URL = mock.local.address
  process.env.PHOTOMAP_AI_TOKEN = mock.local.key
  prepareDB()
  registerPeopleAi()
  await pictures(root)
  const add = (id: string, folder: string, from = id) => {
    const file = `${root}/${from}.jpg`
    const stat = statSync(file)
    getDB().prepare('INSERT INTO photos(id,storageKey,scanRoot,fileSize,lastModified,mimeType) VALUES (?,?,?,?,?,?)')
      .run(id, file, folder, stat.size, stat.mtime.toISOString(), 'image/jpeg')
  }
  // 第二个图库放 5 到 7，文件夹真实存在，只是照片都存在同一处
  const second = dir.replaceAll('\\', '/')
  for (let i = 0; i < 13; i++) add(String(i), i >= 5 && i < 8 ? second : root)
  saveFaceService(mock.mt)
  await relink()
  assert.equal(recognitionStatus().provider, 'mt', '已经在用 MT Photos AI 的不会自动换掉')
  getDB().exec('DELETE FROM progress_face_scans')
  resumeAi()
  assert.equal(getDB().prepare('SELECT 1 FROM progress_face_scans').get(), undefined, '调度只判断是否由 MT 接管')
  assert.equal(mock.state.calls, 0)
  // 重置数据库只留下密钥，不能因此又变回 MT Photos AI
  getDB().exec("UPDATE settings SET key='kept' WHERE key='faceServiceAddress'")
  assert.equal(recognitionStatus().provider, 'ai')
  getDB().exec("UPDATE settings SET key='faceServiceAddress' WHERE key='kept'")

  // MT Photos AI 同样按图库开关
  ai.setSwitch(task, [second], false)
  await resumeFaceTask()
  await settled()
  assert.equal(mock.state.mtCalls, 10)
  assert.deepEqual([library().state, library().analysed, library(second).state, library(second).analysed], ['done', 10, 'off', 0])
  ai.setSwitch(task, [second], true)
  await until(() => library(second).state === 'done')
  await settled()
  assert.equal(mock.state.mtCalls, 13)
  add('later', second, '5')
  ai.setPaused(true)
  await resumeFaceTask()
  assert.equal(findActiveTask('faces'), null)
  assert.equal(library(second).state, 'paused')
  ai.setPaused(false)
  await until(() => library(second).analysed === 4)
  await settled()
  getDB().exec("DELETE FROM photos WHERE id='later'")

  const [a, b, c] = [who(0), who(5), who(8)]
  assert.equal(new Set([a, b, c]).size, 3)
  await p.renamePerson(a, '甲')
  const split = (await p.assignFaces(refs(3, 4), { unnamed: true })).personId!
  await p.assignFaces(refs(2), { personId: b })
  await p.mergePeople([b, c], b)
  await p.rejectFaces(refs(1))
  const check = () => {
    assert.equal(face(0).name, '甲')
    assert.notEqual(who(1), a)
    assert.deepEqual(face(1).not, [{ id: a, name: '甲' }])
    assert.equal(who(2), b)
    assert.equal(who(3), split)
    assert.equal(who(8), b)
    assert.deepEqual(photo(11).faces.map(f => f.personId), [a, b])
    assert.deepEqual(photo(12), { analysed: true, faces: [], loose: [] })
  }
  check()
  // 旧库只记录文件大小和修改时间，服务名与特征维数同新模型相同。
  getDB().exec(`UPDATE face_marks AS m SET fingerprint=p.fileSize || ':' || p.lastModified FROM photos p WHERE p.id=m.photoId`)
  for (const patch of [{ revision: 'other' }, { preprocessing: 'other' }]) assert.equal(peopleModule.accepts!({ ...model, ...patch }), false)

  // 换到 MyPhotoMap AI：全部识别完才换上，关掉的图库里识别过的也要识别
  ai.setSwitch(task, [second], false)
  mock.state.fail = 2
  await usePeopleProvider('ai')
  await until(() => idle() && ai.state().features[0].error !== null)
  assert.equal(face(0).box.x, 70 / 400)
  check()
  let release!: () => void
  mock.state.hold = new Promise(resolve => { release = resolve })
  await relink()
  ai.setPaused(true)
  release()
  mock.state.hold = undefined
  assert.equal(face(0).box.x, 70 / 400)
  check()
  const hide = await p.hidePeople([split], true)
  const history = p.listHistory()
  const restart = async () => {
    const resume = suspendAi()
    closeDB()
    p.forgetVectors()
    prepareDB()
    p.upgradeHistory()
    resume()
    await relink()
    resumeAi()
  }
  await restart()
  assert.equal(recognitionStatus().status, 'paused')
  ai.setPaused(false)
  await until(() => face(0).box.x === 71 / 400)
  await settled()
  assert.equal(recognitionStatus().provider, 'ai')
  assert.equal(p.personDetail(split).hidden, true)
  assert.deepEqual(p.listHistory(), history)
  check()
  assert.equal(library(second).enabled, false)
  assert.equal(library(second).usable, 3)
  const stored = getDB().prepare('SELECT embedding FROM faces WHERE photoId=? AND model=?').pluck().get('0', p.getFaceModel()) as Buffer
  assert.equal(stored.readFloatLE(8), 1)
  mock.state.offline = true
  await restart()
  await settled()
  check()
  const undo = await p.undoOp(hide.opId)
  assert.equal(p.personDetail(split).hidden, false)
  await p.redoOp(undo.opId)
  assert.equal(p.personDetail(split).hidden, true)

  // 在新服务上整理，换回 MT 后还可以跨重启撤销、重做合并。
  await p.renamePerson(b, '乙')
  const other = (await p.assignFaces(refs(6, 7), { unnamed: true })).personId!
  const merge = await p.mergePeople([b, other], b)
  const edited = p.listHistory()
  assert.equal(face(6).name, '乙')
  mock.state.offline = false
  mock.state.ambiguous = true
  await relink()
  await recognizeAgain()
  await until(() => library().state === 'done')
  await settled()
  assert.equal(photo(0).loose[0].lost, true)
  assert.equal(photo(0).loose[0].personId, a)
  assert.ok(photo(0).faces.every(f => f.personId === null))
  assert.equal(p.listLoose(20).items[0].lost, '甲')
  mock.state.offline = true
  await usePeopleProvider('mt')
  await settled()
  assert.equal(recognitionStatus().provider, 'mt')
  assert.equal(photo(0).loose.length, 0)
  assert.equal(face(6).name, '乙')
  await restart()
  assert.equal(recognitionStatus().provider, 'mt')
  assert.deepEqual(p.listHistory(), edited)
  const undone = await p.undoOp(merge.opId)
  assert.equal(who(6), other)
  assert.equal(face(5).name, '乙')
  await p.redoOp(undone.opId)
  assert.equal(who(6), b)
  check()

  // 两边均离线。换回 MyPhotoMap AI 已有的结果无需推理
  await usePeopleProvider('ai')
  await until(() => photo(0).loose[0]?.lost === true)
  assert.equal(recognitionStatus().provider, 'ai')

  await t.test('清除一个图库的识别结果后关闭，名字和手动整理还在，重新开启后接回', async () => {
    const marks = () => getDB().prepare('SELECT id,photoId,personId,lost,confirmedAt FROM face_marks ORDER BY id').all()
    const before = [marks(), p.listHistory(), getDB().prepare('SELECT id,name,hidden FROM people ORDER BY id').all()]
    await ai.clear(task, [root])
    assert.equal(photo(0).analysed, false)
    assert.equal(photo(6).analysed, true)
    assert.equal(library().state, 'off')
    assert.equal(library().usable, 0)
    assert.equal(p.personDetail(a).name, '甲')
    assert.equal(face(6).name, '乙')
    assert.deepEqual([marks(), p.listHistory(), getDB().prepare('SELECT id,name,hidden FROM people ORDER BY id').all()], before)
    mock.state.offline = mock.state.ambiguous = false
    await relink()
    resumeAi(true)
    await delay(50)
    assert.equal(photo(0).analysed, false, '清除后不会自动重新识别')
    // 另一种服务的结果还在，换过去马上能用
    await usePeopleProvider('mt')
    await settled()
    assert.equal(photo(0).analysed, true)
    assert.equal(face(0).box.x, 70 / 400)
    await ai.clear(task, [second])
    assert.equal(photo(6).analysed, false)
    await usePeopleProvider('ai')
    ai.setSwitch(task, [root], true)
    await until(() => library().state === 'done')
    await settled()
    assert.equal(photo(6).analysed, true, '清除 MT 的结果时，这边的还在')
    check()
  })

  await t.test('画面变了要重新识别，暂停时不识别，单张不再单独识别', async () => {
    ai.setPaused(true)
    getDB().exec(`UPDATE photos SET exif='{"Orientation":6}' WHERE id='0'`)
    assert.equal(photoRecognition('0').analysed, false)
    assert.equal(photo(0).loose[0].lost, true)
    resumeAi()
    await delay(50)
    assert.equal(photo(0).analysed, false)
    ai.setPaused(false)
    await until(() => photo(0).analysed)
  })

  await t.test('在任务列表里取消 MT 的识别等于暂停', async () => {
    await usePeopleProvider('mt')
    await settled()
    await p.renamePerson(a, '甲')
    await recognizeAgain()
    const { id } = findActiveTask('faces')!
    cancelTask(id)
    await until(idle)
    assert.equal(ai.state().paused, true)
    assert.equal(face(0).name, '甲')
  })
  await t.test('清除先删最大行号，重新开启后复用行号的新脸仍能发布', async () => {
    await usePeopleProvider('ai')
    ai.setPaused(true)
    const { photosIn, photo, writeResult } = await import('../src/services/ai/store')
    const { stageFaces, publishFaces } = await import('../src/services/faceResults')
    const { faceModelKey } = await import('../src/services/peopleAi')
    const folder = root + '/batch'
    const db = getDB()
    const key = faceModelKey(model)
    const pic = { width: 400, height: 300, source: 'original' as const }
    for (let i = 0; i < 200; i++) add('batch-' + i, folder, '1')
    const ids = photosIn([folder])
    for (const id of [...ids].reverse()) stageFaces(id, key, 'old', pic, [])
    const max = () => db.prepare('SELECT MAX(rowid) FROM face_scans').pluck().get() as number
    const before = max()
    const clearing = ai.clear(task, [folder])
    await Promise.resolve() // 识别结果为空，进入人脸清单的第一批
    assert.equal(max(), before - 96)
    ai.setSwitch(task, [folder], true)
    const id = ids.at(-1)!
    const current = photo(id)!
    db.transaction(() => {
      stageFaces(id, key, current.fingerprint, pic, [{
        box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, score: 1, vec: new Float32Array([1, 0]), crop: Buffer.from('crop'),
      }])
      writeResult(model, current, Buffer.alloc(0), null)
    })()
    assert.equal(max(), before - 95)
    await clearing
    publishFaces(key, [id])
    assert.ok(db.prepare('SELECT 1 FROM face_scans WHERE photoId=? AND model=?').get(id, key))
    assert.ok(db.prepare('SELECT 1 FROM faces WHERE photoId=? AND model=?').get(id, key))
    assert.ok(db.prepare('SELECT 1 FROM ai_results WHERE photoId=? AND task=?').get(id, task))
  })

})
