import assert from 'node:assert/strict'
import test from 'node:test'
import { RecognitionTiming } from '../src/services/ai/timing'
import { recognitionEta } from '../../web/src/components/ai/status'

test('本轮实际完成的间隔决定速度，单库与后台按各自待处理张数估算', () => {
  const timing = new RecognitionTiming()
  const a = { root: 'A', enabled: true, saved: true, state: 'running' as const, total: 500, analysed: 470, usable: 470, failed: 2, pending: 27 }
  const b = { ...a, root: 'B', state: 'queued' as const, pending: 8 }
  const rows = [a, b, { ...b, root: 'C', enabled: false, state: 'off' as const }]
  const progress = () => timing.progress(rows)
  assert.equal(progress().etaSeconds, null)
  for (const at of [1000, 3000, 5000]) timing.record(a.root, at)
  assert.equal(progress().libraries[0].etaSeconds, null)
  timing.record(a.root, 7000)
  assert.equal(progress().libraries[0].etaSeconds, 54)
  assert.equal(progress().libraries[1].etaSeconds, undefined)
  assert.equal(progress().etaSeconds, 70)
  assert.equal(timing.progress([{ ...a, state: 'paused' }]).etaSeconds, undefined)
  assert.equal(new RecognitionTiming().progress(rows).etaSeconds, null)
  assert.equal(timing.progress([{ ...a, state: 'done', pending: 0 }]).etaSeconds, undefined)

  const next = [{ ...b, state: 'running' as const }]
  assert.equal(timing.progress(next).libraries[0].etaSeconds, null)
  assert.equal(timing.progress(next).etaSeconds, 16)
  for (let at = 8000; at <= 32000; at += 1000) timing.record(b.root, at)
  assert.equal(timing.progress(next).etaSeconds, 8)
  assert.equal(timing.progress(next).libraries[0].etaSeconds, 8)
})

test('快速处理要等满四秒，慢速处理保留足够的间隔，独立任务互不借用速度', () => {
  const row = { root: null, enabled: true, saved: true, state: 'running' as const, total: 40, analysed: 30, usable: 30, failed: 0, pending: 10 }
  const fast = new RecognitionTiming()
  const slow = new RecognitionTiming()
  for (let i = 0; i < 8; i++) fast.record(null, i * 500)
  assert.equal(fast.progress([row]).etaSeconds, null)
  fast.record(null, 4000)
  assert.equal(fast.progress([row]).etaSeconds, 5)
  assert.equal(slow.progress([row]).etaSeconds, null)
  for (let i = 0; i < 6; i++) slow.record(null, i * 30_000)
  assert.equal(slow.progress([row]).etaSeconds, 300)
  assert.equal(fast.progress([row]).etaSeconds, 5)
})

test('识别剩余时间分档，暂停和完成时省略', () => {
  assert.deepEqual([undefined, null, 9.9, 10, 35, 720, 3600, 4980].map(recognitionEta),
    ['', '正在估算…', '即将完成', '约剩 10 秒', '约剩 35 秒', '约剩 12 分钟', '约剩 1 小时', '约剩 1 小时 23 分钟'])
})
