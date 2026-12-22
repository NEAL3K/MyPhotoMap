import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { reloadGate } from '../../web/src/utils/reloadGate'

/** 每次读取都先挂起，测试里决定它们什么时候返回 */
function setup() {
  const pending: ((v: string) => void)[] = []
  const applied: string[] = []
  const gate = reloadGate(() => new Promise<string>((r) => pending.push(r)), (v) => applied.push(v))
  const tick = () => new Promise((r) => setImmediate(r))
  return { pending, applied, gate, tick }
}

describe('本窗口正在改设置时的重新读取', () => {
  it('改的过程中收到通知先不读，改完只读一次', async () => {
    const { pending, applied, gate, tick } = setup()
    let finish!: () => void
    const writing = gate.hold(() => new Promise<void>((r) => (finish = r)))
    void gate.run()
    void gate.run()
    assert.equal(pending.length, 0)
    finish()
    await writing
    assert.equal(pending.length, 1)
    pending[0]('改完')
    await tick()
    assert.deepEqual(applied, ['改完'])
  })

  it('改之前发出、改之后才回来的旧结果丢掉', async () => {
    const { pending, applied, gate, tick } = setup()
    void gate.run()
    await gate.hold(async () => {})
    pending[1]('新')
    pending[0]('旧')
    await tick()
    assert.deepEqual(applied, ['新'])
  })

  it('改失败也照样放开并重读；两项改动叠在一起，全部结束才读', async () => {
    const { pending, gate } = setup()
    let finish!: () => void
    const first = gate.hold(() => new Promise<void>((r) => (finish = r)))
    await assert.rejects(gate.hold(async () => { throw new Error('失败') }))
    assert.equal(pending.length, 0)
    finish()
    await first
    assert.equal(pending.length, 1)
  })

  it('读取失败不套用', async () => {
    const applied: string[] = []
    const gate = reloadGate<string>(async () => { throw new Error('x') }, (v) => applied.push(v))
    await gate.run()
    assert.deepEqual(applied, [])
  })
})
