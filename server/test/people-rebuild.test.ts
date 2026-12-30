import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { useTempHome } from './helpers'
import { model, pictures, services } from './people-fixture'

const home = useTempHome()
const root = home.dir.replaceAll('\\', '/') + '/pictures'
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = home.dir
const { closeDB, getDB, getSetting, prepareDB } = await import('../src/db')
const { aiLibrary: ai, resumeAi, suspendAi } = await import('../src/services/ai')
const { saveFaceService } = await import('../src/services/faceClient')
const { analyseAgain, resumeFaceTask, startPeople } = await import('../src/services/faceTask')
const { recognitionStatus, registerPeopleAi } = await import('../src/services/peopleAi')
const { findActiveTask, listTasks } = await import('../src/services/tasks')
const { assignFaces, forgetVectors, getFaceModel, listHistory, photoFaces } = await import('../src/services/people')

const plan = { task: model.task, model, mode: 'eager' as const, scopes: [{ kind: 'library' as const, root }] }
function add(id: string) {
  const file = `${root}/${id}.jpg`
  const stat = statSync(file)
  getDB().prepare('INSERT INTO photos(id,storageKey,scanRoot,fileSize,lastModified,mimeType) VALUES (?,?,?,?,?,?)')
    .run(id, file, root, stat.size, stat.mtime.toISOString(), 'image/jpeg')
}
// 暂时访问不到原图，照片版本和已有的识别结果仍然有效。
const readable = (ok: boolean, id = '0') => getDB().prepare('UPDATE photos SET storageKey=? WHERE id=?')
  .run(`${root}/${ok ? '' : 'offline-'}${id}.jpg`, id)
const faceId = (id: string) => getDB().prepare('SELECT id FROM faces WHERE photoId=? AND model=?').pluck().get(id, getFaceModel())
async function settled() {
  for (let n = 0; n < 300; n++) {
    const state = recognitionStatus().ai?.status
    if (!findActiveTask('faces') && state !== 'queued' && state !== 'running' &&
      !getDB().prepare('SELECT 1 FROM face_scans WHERE needsGrouping=1').get()) return
    await delay(20)
  }
  assert.fail('人物识别未结束')
}

test('坏图不阻塞同一来源的重建、重启和增量，切换来源仍需完整结果', async t => {
  const mock = await services()
  t.after(async () => { suspendAi(); mock.close(); await home.cleanup() })
  process.env.PHOTOMAP_AI_URL = mock.local.address
  process.env.PHOTOMAP_AI_TOKEN = mock.local.key
  prepareDB()
  registerPeopleAi()
  await pictures(root)
  add('0')
  add('1')
  saveFaceService(mock.mt)
  await startPeople([root])
  await settled()
  await assignFaces([photoFaces('0').faces[0].ref], { name: '甲' })
  const history = listHistory()
  const checkOld = (id: unknown) => {
    assert.equal(photoFaces('0').analysed, true)
    assert.equal(faceId('0'), id)
    assert.equal(photoFaces('0').faces[0].name, '甲')
    assert.deepEqual(listHistory(), history)
  }

  const old = faceId('0')
  const second = faceId('1')
  readable(false)
  readable(false, '1')
  await analyseAgain()
  await settled()
  assert.equal(listTasks().find(task => task.kind === 'faces')?.status, 'failed')
  assert.equal(getSetting('mtFaceRebuild'), '')
  assert.equal(recognitionStatus().failed, 2)
  assert.equal(faceId('1'), second)
  checkOld(old)

  readable(true, '1')
  await analyseAgain()
  await settled()
  assert.notEqual(faceId('1'), second)
  assert.equal(recognitionStatus().analysed, 1)
  assert.equal(recognitionStatus().failed, 1)
  assert.equal(getSetting('mtFaceRebuild'), '')
  checkOld(old)
  const calls = mock.state.mtCalls
  closeDB()
  forgetVectors()
  prepareDB()
  add('2')
  await resumeFaceTask()
  await settled()
  assert.equal(mock.state.mtCalls, calls + 1)
  assert.equal(photoFaces('2').analysed, true)
  assert.equal(recognitionStatus().analysed, 2)
  assert.equal(recognitionStatus().failed, 1)
  checkOld(old)
  readable(true)
  await startPeople(undefined)
  await settled()
  assert.equal(mock.state.mtCalls, calls + 2)
  assert.equal(recognitionStatus().failed, 0)
  const retried = faceId('0')
  assert.notEqual(retried, old)

  // 提交时已覆盖全部 MT 结果，在后台开始前移出一张，不能报存储失败或切换模型。
  ai.configure(plan)
  getDB().exec("UPDATE photos SET scanRoot=NULL WHERE id='0'")
  await settled()
  assert.equal(ai.status().tasks.find(j => j.task === model.task)?.error, 'cancelled')
  checkOld(retried)
  getDB().prepare("UPDATE photos SET scanRoot=? WHERE id='0'").run(root)

  readable(false)
  ai.configure(plan)
  await settled()
  assert.equal(recognitionStatus().provider, 'mt')
  checkOld(retried)
  readable(true)
  ai.action(model.task, 'retry')
  await settled()
  assert.equal(recognitionStatus().provider, 'ai')
  assert.equal(photoFaces('0').faces[0].name, '甲')

  const active = faceId('0')
  const previous = faceId('2')
  readable(false)
  ai.rebuildFaces()
  await settled()
  assert.equal(recognitionStatus().failed, 1)
  assert.notEqual(faceId('2'), previous)
  checkOld(active)
  add('3')
  resumeAi()
  await settled()
  assert.equal(photoFaces('3').analysed, true)
  checkOld(active)
  const before = mock.state.calls
  readable(true)
  ai.action(model.task, 'retry')
  await settled()
  assert.equal(mock.state.calls, before + 1)
  assert.equal(recognitionStatus().failed, 0)
  assert.notEqual(faceId('0'), active)
  assert.equal(photoFaces('0').faces[0].name, '甲')
  assert.deepEqual(listHistory(), history)
})
