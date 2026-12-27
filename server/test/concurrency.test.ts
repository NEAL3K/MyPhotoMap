import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createLimiter, mapInOrder } from '../src/utils/concurrency'

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const range = (n: number) => Array.from({ length: n }, (_, i) => i)

describe('同时处理多张', () => {
  it('同时运行的不超过上限、能达到上限，做完一个补一个，结果按原顺序交出', async () => {
    let active = 0
    let peak = 0
    let startedWhileFirstRuns = 0
    let firstDone = false
    const out: number[] = []
    const work = async (i: number) => {
      peak = Math.max(peak, ++active)
      if (!firstDone) startedWhileFirstRuns++
      await wait(i === 0 ? 120 : 5)
      if (i === 0) firstDone = true
      active--
      return i
    }
    for await (const r of mapInOrder(range(30), 4, work)) out.push(r)
    assert.deepEqual(out, range(30))
    assert.equal(peak, 4)
    // 第一个很慢时，后面的不等它；但最多超前 16 个
    assert.equal(startedWhileFirstRuns, 16)
  })

  it('停止后不开始新的；提前退出会等已开始的做完', async () => {
    let started = 0
    let finished = 0
    const work = async (i: number) => { started++; await wait(10); finished++; return i }
    let stop = false
    for await (const r of mapInOrder(range(50), 3, work, { stop: () => stop })) if (r === 4) stop = true
    assert.ok(started < 12, String(started))
    assert.equal(finished, started)

    started = finished = 0
    for await (const r of mapInOrder(range(50), 3, work)) if (r === 2) break
    assert.ok(started < 20)
    assert.equal(finished, started)
  })

  it('某一个出错时抛出，其余已开始的做完，不留下未处理的错误', async () => {
    let active = 0
    const work = async (i: number) => { active++; await wait(5); active--; if (i >= 2) throw new Error('boom'); return i }
    await assert.rejects(async () => { for await (const _ of mapInOrder(range(10), 4, work)) { /* 只取结果 */ } }, /boom/)
    assert.equal(active, 0)
  })

  it('限制器：同时最多几个，出错也归还名额', async () => {
    const limit = createLimiter(2)
    let active = 0
    let peak = 0
    const r = await Promise.allSettled(range(8).map((i) => limit(async () => { peak = Math.max(peak, ++active); await wait(3); active--; if (i % 3 === 0) throw new Error('x'); return i })))
    assert.equal(peak, 2)
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 5)
  })
})
