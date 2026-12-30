import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import type { AiPlan } from '../src/services/ai/contracts'
import { model, pictures, services } from './people-fixture'

const dir = mkdtempSync(join(tmpdir(), 'people-ai-'))
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = dir
const root = dir.replaceAll('\\', '/') + '/pictures'
const { getDB, prepareDB, closeDB, closeUsageDB } = await import('../src/db')
const { aiLibrary: ai, resumeAi, suspendAi } = await import('../src/services/ai')
const { saveFaceService } = await import('../src/services/faceClient')
const { clearFaces, setPeopleFolders, startPeople } = await import('../src/services/faceTask')
const { registerPeopleAi, recognitionStatus, photoRecognition, recognizePhoto, peopleModule, useMtFaces } = await import('../src/services/peopleAi')
const { addPhotos, createAlbum } = await import('../src/services/albums')
const { removeLibrary } = await import('../src/services/libraries')
const { findActiveTask } = await import('../src/services/tasks')
const p = await import('../src/services/people')

const plan: AiPlan = { task: model.task, mode: 'eager', model, scopes: [{ kind: 'library', root }] }
const photo = (i: number) => p.photoFaces(String(i))
const face = (i: number) => photo(i).faces[0]
const who = (i: number) => face(i).personId!
const refs = (...ids: number[]) => ids.map(i => face(i).ref)
async function until(done: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (done()) return
    await delay(20)
  }
  assert.fail('等待识别超时 ' + JSON.stringify(recognitionStatus().ai))
}
const finished = () => until(() => recognitionStatus().ai?.status === 'idle' &&
  !getDB().prepare('SELECT 1 FROM face_scans WHERE needsGrouping=1').get())

test('MT 与本机服务切换、重启与重检保留人工整理，失败或取消不切换', async t => {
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
  for (let i = 0; i < 13; i++) {
    const file = `${root}/${i}.jpg`
    const stat = statSync(file)
    getDB().prepare('INSERT INTO photos(id,storageKey,scanRoot,fileSize,lastModified,mimeType) VALUES (?,?,?,?,?,?)')
      .run(String(i), file, root, stat.size, stat.mtime.toISOString(), 'image/jpeg')
  }
  saveFaceService(mock.mt)
  await startPeople([root])
  await until(() => !findActiveTask('faces'))
  assert.equal(recognitionStatus().provider, 'mt')
  assert.equal(mock.state.calls, 0)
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
  assert.throws(() => ai.configure({ ...plan, model: { ...model, revision: 'other' } }), { code: 'model' })
  assert.throws(() => ai.configure({ ...plan, model: { ...model, preprocessing: 'other' } }), { code: 'model' })
  assert.throws(() => ai.configure({ ...plan, mode: 'on-demand' }), { status: 409 })

  assert.equal(recognitionStatus().aiAvailable, true)
  getDB().exec("UPDATE photos SET scanRoot=NULL WHERE id='0'")
  assert.throws(() => ai.configure(plan), { status: 409, message: /MT Photos AI/ })
  assert.equal(mock.state.calls, 0)
  getDB().prepare("UPDATE photos SET scanRoot=? WHERE id='0'").run(root)

  mock.state.fail = 2
  ai.configure(plan)
  await until(() => recognitionStatus().ai?.status === 'failed')
  assert.equal(recognitionStatus().provider, 'mt')
  assert.equal(face(0).box.x, 70 / 400)
  check()
  let release!: () => void
  mock.state.hold = new Promise(resolve => { release = resolve })
  ai.action(model.task, 'retry')
  await until(() => mock.state.calls === 3)
  ai.action(model.task, 'cancel')
  release()
  assert.equal(recognitionStatus().provider, 'mt')
  check()

  ai.configure(plan)
  ai.action(model.task, 'pause')
  const hide = await p.hidePeople([split], true)
  const history = p.listHistory()
  const restart = () => {
    const resume = suspendAi()
    closeDB()
    p.forgetVectors()
    prepareDB()
    p.upgradeHistory()
    resume()
    resumeAi()
  }
  restart()
  assert.equal(recognitionStatus().ai?.status, 'paused')
  ai.action(model.task, 'resume')
  await finished()
  assert.equal(mock.state.calls, 15, '从已完成的第一张继续')
  assert.equal(recognitionStatus().provider, 'ai')
  assert.equal(face(0).box.x, 71 / 400)
  assert.equal(p.personDetail(split).hidden, true)
  assert.deepEqual(p.listHistory(), history)
  check()
  const stored = getDB().prepare('SELECT embedding FROM faces WHERE photoId=? AND model=?').pluck().get('0', p.getFaceModel()) as Buffer
  assert.equal(stored.readFloatLE(8), 1)
  mock.state.offline = true
  restart()
  await finished()
  check()
  const undo = await p.undoOp(hide.opId)
  assert.equal(p.personDetail(split).hidden, false)
  await p.redoOp(undo.opId)
  assert.equal(p.personDetail(split).hidden, true)
  ai.rebuildFaces()
  await until(() => recognitionStatus().ai?.status === 'failed')
  check()
  // 在新服务上整理，换回 MT 后还可以跨重启撤销、重做合并。
  await p.renamePerson(b, '乙')
  const other = (await p.assignFaces(refs(6, 7), { unnamed: true })).personId!
  const merge = await p.mergePeople([b, other], b)
  const edited = p.listHistory()
  assert.equal(face(6).name, '乙')
  mock.state.offline = false
  mock.state.ambiguous = true
  ai.action(model.task, 'retry')
  await finished()
  assert.equal(photo(0).loose[0].lost, true)
  assert.equal(photo(0).loose[0].personId, a)
  assert.ok(photo(0).faces.every(f => f.personId === null))
  assert.equal(p.listPeople().length, 3)
  assert.equal(p.listLoose(20).items[0].lost, '甲')
  mock.state.offline = true
  await useMtFaces()
  await until(() => !getDB().prepare('SELECT 1 FROM face_scans WHERE needsGrouping=1').get())
  assert.equal(recognitionStatus().provider, 'mt')
  assert.equal(photo(0).loose.length, 0)
  assert.equal(recognitionStatus().enabled, false)
  assert.deepEqual(recognitionStatus().folders, [root])
  assert.equal(face(6).name, '乙')
  restart()
  assert.deepEqual(p.listHistory(), edited)
  const undone = await p.undoOp(merge.opId)
  assert.equal(who(6), other)
  assert.equal(face(5).name, '乙')
  await p.redoOp(undone.opId)
  assert.equal(who(6), b)
  assert.equal(p.listPeople().length, 3)
  check()

  // MT 清理限定在原服务和选中的文件夹，另一服务同一张照片的缓存继续可用。
  const move = getDB().prepare("UPDATE photos SET storageKey=? WHERE id='6'")
  move.run(root + '/small/6.jpg')
  setPeopleFolders([root + '/small'])
  clearFaces()
  assert.equal(photo(6).analysed, false)
  assert.equal(face(6).name, '乙')
  assert.equal(photo(5).analysed, true)
  setPeopleFolders([root])
  move.run(root + '/6.jpg')

  // 两边均离线。切回已有 AI 缓存无需推理，局部清除后只在按需操作时补单张。
  ai.configure(plan)
  await finished()
  assert.equal(recognitionStatus().provider, 'ai')
  assert.equal(photo(0).loose[0].lost, true)
  assert.equal(photo(6).analysed, true)
  getDB().exec("UPDATE photos SET scanRoot=NULL WHERE id='0'")
  ai.clear(model.task, [{ kind: 'library', root: null }])
  assert.equal(photo(6).analysed, true)
  getDB().prepare("UPDATE photos SET scanRoot=? WHERE id='0'").run(root)
  assert.equal(photo(0).analysed, false)
  assert.equal(p.personDetail(a).name, '甲')
  mock.state.offline = mock.state.ambiguous = false
  ai.configure({ ...plan, mode: 'on-demand' })
  assert.equal(photoRecognition('0').canRecognize, true)
  assert.equal(photoRecognition('missing').canRecognize, false)
  const calls = mock.state.calls
  await ai.ensureFaces('0')
  await ai.ensureFaces('0')
  assert.equal(mock.state.calls, calls + 1)
  assert.equal(who(0), a)
  assert.equal(photoRecognition('0').canRecognize, undefined)
  getDB().exec(`UPDATE photos SET exif='{"Orientation":6}' WHERE id='0'`)
  assert.equal(photo(0).analysed, false)
  assert.equal(photo(0).loose[0].lost, true)
  assert.equal(getDB().prepare("SELECT COUNT(*) FROM faces WHERE photoId='0'").pluck().get(), 0)

  await t.test('移除最后一个按需范围不会扩大为全库，旧人物和历史仍可读', async () => {
    const before = p.listHistory()
    const albumId = createAlbum({ name: '单张' }).id
    addPhotos(albumId, { ids: ['0'] })
    const scopes = [{ kind: 'album' as const, albumId }]
    ai.configure({ ...plan, mode: 'on-demand', scopes })
    assert.equal(photoRecognition('0').canRecognize, true)
    const previous = mock.state.calls
    mock.state.hold = new Promise(resolve => { release = resolve })
    try {
      const pending = assert.rejects(recognizePhoto('0'))
      await until(() => mock.state.calls === previous + 1)
      getDB().prepare('DELETE FROM albums WHERE id=?').run(albumId)
      release()
      await pending
    } finally { release(); mock.state.hold = undefined }
    const blocked = async () => {
      assert.ok(!photoRecognition('0').canRecognize)
      await assert.rejects(recognizePhoto('0'))
      assert.throws(() => peopleModule.activate!(model, scopes, '0'), { code: 'cancelled' })
      assert.equal(mock.state.calls, previous + 1)
      assert.equal(getDB().prepare("SELECT 1 FROM face_scans WHERE photoId='0'").get(), undefined)
      assert.equal(getDB().prepare("SELECT 1 FROM ai_results WHERE photoId='0' AND task=?").get(model.task), undefined)
      assert.equal(photo(0).loose[0].personId, a)
      assert.equal(face(6).name, '乙')
      assert.deepEqual(p.listHistory(), before)
    }
    await blocked()
    restart()
    await blocked()
    // 移除另一图库时，未被选择的照片仍在本机。
    getDB().exec("UPDATE photos SET scanRoot=NULL WHERE id='12'")
    ai.configure({ ...plan, mode: 'on-demand', scopes: [{ kind: 'library', root: null }] })
    assert.equal(removeLibrary(null)?.removedPhotos, 1)
    await blocked()
    ai.configure({ ...plan, mode: 'on-demand', scopes: [] })
    await blocked()
    // 用户明确开启不限范围的按需识别，才允许补单张。
    ai.configure({ ...plan, mode: 'on-demand', scopes: [], unrestricted: true })
    ai.action(model.task, 'pause')
    assert.ok(!photoRecognition('0').canRecognize)
    await assert.rejects(recognizePhoto('0'), { status: 409 })
    ai.action(model.task, 'resume')
    assert.equal(photoRecognition('0').canRecognize, true)
    await recognizePhoto('0')
    assert.equal(mock.state.calls, previous + 2)
    assert.equal(who(0), a)
  })
})
