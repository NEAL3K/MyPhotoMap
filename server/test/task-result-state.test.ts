import { loadConfirms, restoreConfirms, submittedId } from '../../web/src/composables/confirmSkip'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adoptTask, cancelCopy, startTaskSync, trackConfirmedTasks, type TaskInfo } from '../../web/src/composables/tasks'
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
  trackConfirmedTasks(['fill'], submittedId('rebuild-cache', true, true))
  adoptTask(task('fill'))
  t.mock.timers.tick(1)
  assert.deepEqual(texts(), [])

  adoptTask(task('failed', { status: 'failed', error: '文件不可读' }))
  trackConfirmedTasks(['partial'], submittedId('batch-op', true, true))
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
  trackConfirmedTasks(['partial', ...ids], submittedId('batch-op', true, true))
  assert.equal(requests.mock.callCount(), before)
  trackConfirmedTasks(ids, submittedId('batch-op', true, true))
  assert.equal(requests.mock.callCount(), before + 1)
})

test('五种缓存任务有缺失时提示保留，整批不保存；恢复后旧任务不再保存', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let generation = 'first'
  const saved: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
    if (init?.body) {
      const { id } = JSON.parse(String(init.body))
      if (id === null) { generation = 'second'; saved.length = 0 }
      else saved.push(id)
    }
    return Response.json(saved, { headers: { 'X-Confirm-Generation': generation } })
  })
  await loadConfirms()
  for (const kind of ['thumb', 'heic', 'mini-thumb', 'thumbhash', 'preview'] as const) {
    const field = kind === 'mini-thumb' || kind === 'thumbhash' ? 'missing' : 'missingSource'
    const id = 'missing-' + kind
    trackConfirmedTasks([id], submittedId('batch-op', true, true))
    adoptTask(task(id, { kind, result: { generated: 2, [field]: 3 } }))
    t.mock.timers.tick(7000)
    const last = results.value.at(-1)!
    assert.ok(last.error && last.action)
    assert.match(last.text, field === 'missing' ? /3 张缺少缩略图/ : /3 张缺少原图/)
    last.action.run()
  }
  assert.deepEqual(saved, [])
  trackConfirmedTasks(['waiting'], submittedId('batch-op', true, true))
  await restoreConfirms()
  adoptTask(task('waiting'))
  assert.deepEqual(saved, [])
  trackConfirmedTasks(['other'], submittedId('batch-op', true, true))
  await loadConfirms()
  adoptTask(task('other'))
  assert.deepEqual(saved, ['batch-op'])
  trackConfirmedTasks(['before-reset'], submittedId('rebuild-cache', true, true))
  generation = 'reset'
  await loadConfirms()
  adoptTask(task('before-reset'))
  assert.deepEqual(saved, ['batch-op'])
})

test('取消删除任务说明保留哪些照片', () => {
  assert.match(cancelCopy(task('del', { kind: 'delete', status: 'running' })).body, /留在垃圾桶.*Windows 回收站.*不会自动恢复/)
  assert.equal(cancelCopy(task('del', { kind: 'delete', status: 'queued' })).title, '取消排队的删除？')
})

test('删除异常停批、部分失败和空间不足都保留提示，不记住勾选', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json([], {
    headers: { 'X-Confirm-Generation': 'deletion' },
  }))
  await loadConfirms()
  const stopped = '删除已停止，已放入回收站 1 个文件。无法确认「b.jpg」是否已放入 Windows 回收站。请先查看回收站，再重新扫描图库。后续文件未删除。'
  const cases = [
    task('abort', { kind: 'delete', target: null, status: 'failed', error: stopped, result: undefined }),
    task('partial-delete', { kind: 'delete', target: null, result: { jpg: 1, deleted: 1, failed: 2 } }),
    task('no-space', { kind: 'delete', target: null, result: { jpg: 0, deleted: 0, failed: 1 } }),
  ]
  results.value = []
  for (const item of cases) {
    const choice = submittedId('trash.delete', true, true)
    if (item.id === 'no-space') {
      // 小批次可能在启动请求返回前就已完成。
      adoptTask(item)
      trackConfirmedTasks([item.id], choice)
    } else {
      trackConfirmedTasks([item.id], choice)
      adoptTask(item)
    }
  }
  t.mock.timers.tick(60000)
  assert.equal(requests.mock.callCount(), 1, '只读取，不保存')
  assert.deepEqual(results.value.map((n) => n.text), [stopped, '1 个 JPG 已放入 Windows 回收站，2 张删除失败', '1 张删除失败'])
  for (const notice of results.value) {
    assert.ok(notice.error)
    notice.action!.run()
  }
  assert.equal(results.value.length, 0)
})
