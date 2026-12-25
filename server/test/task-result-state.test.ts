import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adoptTask, startTaskSync, trackConfirmedTasks, type TaskInfo } from '../../web/src/composables/tasks'
import { results } from '../../web/src/composables/useNotice'

const task = (id: string, patch: Partial<TaskInfo> = {}): TaskInfo => ({
  id, target: '图库/旅行', kind: 'mini-thumb', status: 'done', cancelling: false,
  processed: 5, total: 5, createdAt: '', startedAt: null, finishedAt: '',
  result: { generated: 5 }, ...patch,
})

test('后台任务共用底部提示；成功显示六秒，失败和警告手动关闭', async (t) => {
  // 只模拟首次读取和事件连接，后续走与页面相同的任务更新、去重和提示分发。
  const originalSocket = globalThis.WebSocket
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
    globalThis.WebSocket = originalSocket
    results.value = []
  })
  Object.assign(globalThis, { window: { location: { protocol: 'http:', host: 'localhost' } }, WebSocket: class {} })
  const requests = t.mock.method(globalThis, 'fetch', async (url: string) => Response.json(
    url === '/api/tasks' ? { tasks: [task('old')] } : ['rebuild-cache'],
  ))
  startTaskSync()
  await new Promise((resolve) => setImmediate(resolve))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const texts = () => results.value.map((item) => item.text)
  adoptTask(task('old'))
  adoptTask(task('fill', { status: 'running' }))
  assert.deepEqual(texts(), [])

  adoptTask(task('fill'))
  assert.deepEqual(texts(), ['旅行 迷你缩略图生成完成：已生成 5 张'])
  t.mock.timers.tick(5999)
  assert.equal(results.value.length, 1)
  // 完成事件先于请求返回时，不能再弹一次或重新计时。
  trackConfirmedTasks(['fill'], 'rebuild-cache')
  adoptTask(task('fill'))
  t.mock.timers.tick(1)
  assert.deepEqual(texts(), [])

  adoptTask(task('failed', { status: 'failed', error: '文件不可读' }))
  trackConfirmedTasks(['partial'], 'batch-op')
  adoptTask(task('partial', { result: { generated: 4, failed: 1 } }))
  const failures = ['旅行 生成迷你缩略图失败：文件不可读', '旅行 迷你缩略图生成完成：已生成 4 张，1 张失败']
  assert.deepEqual(texts(), failures)
  adoptTask(task('scan', { kind: 'scan', target: '图库/空目录', result: { added: 0 } }))
  assert.deepEqual(texts(), [...failures, '空目录 扫描完成：没有新照片'])
  t.mock.timers.tick(60000)
  assert.deepEqual(texts(), failures)
  for (const item of results.value) {
    assert.ok(item.error)
    item.action!.run()
  }
  assert.deepEqual(texts(), [])

  adoptTask(task('cancel', { kind: 'scan', status: 'cancelled', result: {} }))
  assert.deepEqual(texts(), ['旅行 扫描已停止'])
  t.mock.timers.tick(6000)
  adoptTask(task('missing', { kind: 'scan', status: 'failed', error: '文件夹读不了' }))
  assert.deepEqual(texts(), ['旅行 扫描失败：文件夹读不了'])
  adoptTask(task('geo', { kind: 'geocode', result: { done: 2, failed: 1 } }))
  t.mock.timers.tick(6000)
  assert.deepEqual(texts(), ['旅行 扫描失败：文件夹读不了', '旅行 地名查询完成：已查询 2 个地点，1 个失败'])
  // 一次提交的任务多于最近列表的容量，先完成的任务也要计入整批结果。
  const ids = Array.from({ length: 12 }, (_, i) => 'fast-' + i)
  ids.forEach((id, i) => adoptTask(task(id, { finishedAt: String(100 + i) })))
  const before = requests.mock.callCount()
  trackConfirmedTasks(['partial', ...ids], 'batch-op')
  assert.equal(requests.mock.callCount(), before)
  trackConfirmedTasks(ids, 'batch-op')
  assert.equal(requests.mock.callCount(), before + 1)
})
