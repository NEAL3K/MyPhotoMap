import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate, setTimeout } from 'node:timers/promises'
import { afterFirstPage } from '../src/services/startup'

test('首屏通知只启动一次，各个任务互不阻塞，关停时取消兜底', async t => {
  const calls: string[] = []
  const error = t.mock.method(console, 'error', () => {})
  const first = afterFirstPage([
    async () => { throw new Error('fixture') },
    () => { calls.push('ready') },
  ], 50)
  first.start()
  first.start()
  assert.deepEqual(calls, [])
  await setImmediate()
  assert.deepEqual(calls, ['ready'])
  assert.equal(error.mock.callCount(), 1)
  const closed = afterFirstPage([() => { calls.push('closed') }], 1)
  closed.cancel()
  closed.start()
  const fallback = afterFirstPage([() => { calls.push('fallback') }], 1)
  await setTimeout(20)
  await setImmediate()
  fallback.start()
  await setImmediate()
  assert.deepEqual(calls, ['ready', 'fallback'])
})

test('重置期间不启动推迟任务，重置结束后只执行一次', async () => {
  let busy = true
  let calls = 0
  const first = afterFirstPage([() => { calls++ }], 1, () => busy)
  first.start()
  await setImmediate()
  assert.equal(calls, 0)
  busy = false
  await setTimeout(130)
  first.start()
  assert.equal(calls, 1)
})

test('首屏通知前已配置的识别服务显示正在连接', async t => {
  const { useTempHome } = await import('./helpers')
  const home = useTempHome()
  t.after(home.cleanup)
  process.env.PHOTOMAP_AI_TOKEN = 'fixture'
  const { prepareDB } = await import('../src/db')
  const { aiLibrary, watchAi } = await import('../src/services/ai')
  prepareDB()
  const stop = watchAi(true)
  try {
    assert.equal(aiLibrary.state().connected, false)
    assert.equal(aiLibrary.state().connecting, true)
  } finally {
    stop()
    delete process.env.PHOTOMAP_AI_TOKEN
  }
})
