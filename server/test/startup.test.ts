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
