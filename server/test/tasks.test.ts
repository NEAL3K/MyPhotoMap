import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { yieldToLibraryWork, cancelTask, enqueueTask, getTask, hasActiveTask, listTasks, onTaskChange, type TaskContext, type TaskInfo } from '../src/services/tasks'

// 手动放行的任务：测试里用它控制任务什么时候结束
function gate() {
  let open!: () => void
  const wait = new Promise<void>((r) => (open = r))
  return { wait, open }
}
const tick = () => new Promise((r) => setTimeout(r, 10))
const statusOf = (id: string) => getTask(id)!.status

describe('任务状态流转', () => {
  it('排队 → 运行 → 完成，结果摘要和进度都记下', async () => {
    const g = gate()
    const seen: string[] = []
    const off = onTaskChange((t) => seen.push(t.status))
    const { task } = enqueueTask({
      kind: 'scan',
      target: '/t/flow',
      run: async (ctx) => {
        ctx.report(3, 10)
        await g.wait
        return { added: 3 }
      },
    })
    await tick()
    assert.equal(statusOf(task.id), 'running')
    assert.equal(getTask(task.id)!.processed, 3)
    assert.equal(getTask(task.id)!.total, 10)
    assert.ok(getTask(task.id)!.startedAt)
    g.open()
    await tick()
    const done = getTask(task.id)!
    assert.equal(done.status, 'done')
    assert.deepEqual(done.result, { added: 3 })
    assert.ok(done.finishedAt)
    off()
    assert.equal(seen[0], 'queued')
    assert.ok(seen.includes('running'))
    assert.equal(seen.at(-1), 'done')
  })

  it('任务抛错 → failed，带错误信息，不影响后面的任务', async () => {
    const { task } = enqueueTask({ kind: 'scan', target: '/t/fail', run: async () => { throw new Error('读不了') } })
    await tick()
    assert.equal(statusOf(task.id), 'failed')
    assert.equal(getTask(task.id)!.error, '读不了')
    const next = enqueueTask({ kind: 'scan', target: '/t/after-fail', run: async () => ({ ok: 1 }) })
    await tick()
    assert.equal(statusOf(next.task.id), 'done')
  })

  it('运行中取消：只置标记，任务收尾后变 cancelled，已完成的部分结果保留', async () => {
    const g = gate()
    let sawFlag = false
    const { task } = enqueueTask({
      kind: 'scan',
      target: '/t/cancel-run',
      run: async (ctx: TaskContext) => {
        await g.wait
        sawFlag = ctx.cancelled()
        return { added: 2, cancelled: true }
      },
    })
    await tick()
    assert.equal(cancelTask(task.id), 'ok')
    let t = getTask(task.id)!
    assert.equal(t.status, 'running')
    assert.equal(t.cancelling, true)
    g.open()
    await tick()
    t = getTask(task.id)!
    assert.equal(sawFlag, true)
    assert.equal(t.status, 'cancelled')
    assert.equal(t.cancelling, false)
    assert.deepEqual(t.result, { added: 2, cancelled: true })
    assert.equal(cancelTask(task.id), 'finished')
  })

  it('取消时任务其实已全部做完（cancelled: false）算完成', async () => {
    const g = gate()
    const { task } = enqueueTask({ kind: 'scan', target: '/t/late-cancel', run: async () => { await g.wait; return { cancelled: false } } })
    await tick()
    cancelTask(task.id)
    g.open()
    await tick()
    assert.equal(statusOf(task.id), 'done')
  })

  it('取消不存在的任务', () => {
    assert.equal(cancelTask('nope'), 'not-found')
  })
})

describe('排队规则', () => {
  it('同一个图库不会同时有两个扫描：重复提交返回已有的那个，不重复运行', async () => {
    const g = gate()
    let runs = 0
    const spec = { kind: 'scan' as const, target: '/t/dup', run: async () => { runs++; await g.wait } }
    const a = enqueueTask(spec)
    const b = enqueueTask(spec)
    assert.equal(a.duplicate, false)
    assert.equal(b.duplicate, true)
    assert.equal(b.task.id, a.task.id)
    // 排队中的同样算
    assert.equal(enqueueTask({ kind: 'scan', target: '/t/dup', run: async () => {} }).duplicate, true)
    g.open()
    await tick()
    assert.equal(runs, 1)
    // 结束后可以再扫
    assert.equal(enqueueTask({ kind: 'scan', target: '/t/dup', run: async () => {} }).duplicate, false)
    await tick()
  })

  it('扫描和预览补生成共用读盘车道：一次只跑一个，其余排队，先进先出', async () => {
    const g1 = gate()
    const order: string[] = []
    const scan1 = enqueueTask({ kind: 'scan', target: '/t/q1', run: async () => { order.push('scan1'); await g1.wait } })
    const preview = enqueueTask({ kind: 'preview', target: null, run: async () => { order.push('preview') } })
    const scan2 = enqueueTask({ kind: 'scan', target: '/t/q2', run: async () => { order.push('scan2') } })
    await tick()
    assert.equal(statusOf(scan1.task.id), 'running')
    assert.equal(statusOf(preview.task.id), 'queued')
    assert.equal(statusOf(scan2.task.id), 'queued')
    g1.open()
    await tick()
    await tick()
    assert.deepEqual(order, ['scan1', 'preview', 'scan2'])
    assert.equal(statusOf(preview.task.id), 'done')
    assert.equal(statusOf(scan2.task.id), 'done')
  })

  it('查询地名走网络，可以和扫描、预览补生成并行', async () => {
    const g = gate()
    const scan = enqueueTask({ kind: 'scan', target: '/t/par', run: async () => { await g.wait } })
    const preview = enqueueTask({ kind: 'preview', target: null, run: async () => {} })
    const geo = enqueueTask({ kind: 'geocode', target: '/t/par', run: async () => { await g.wait } })
    await tick()
    assert.equal(statusOf(scan.task.id), 'running')
    assert.equal(statusOf(geo.task.id), 'running')
    assert.equal(statusOf(preview.task.id), 'queued')
    // 地名任务之间也一次一个，避免重复消耗额度
    const geo2 = enqueueTask({ kind: 'geocode', target: '/t/par2', run: async () => {} })
    await tick()
    assert.equal(statusOf(geo2.task.id), 'queued')
    g.open()
    await tick()
    await tick()
    assert.equal(statusOf(geo2.task.id), 'done')
    assert.equal(statusOf(preview.task.id), 'done')
  })

  it('取消排队中的任务：立刻 cancelled，不会运行，后面的任务补上', async () => {
    const g = gate()
    let ran = false
    const first = enqueueTask({ kind: 'scan', target: '/t/qc1', run: async () => { await g.wait } })
    const queued = enqueueTask({ kind: 'scan', target: '/t/qc2', run: async () => { ran = true } })
    const third = enqueueTask({ kind: 'scan', target: '/t/qc3', run: async () => {} })
    assert.equal(cancelTask(queued.task.id), 'ok')
    assert.equal(statusOf(queued.task.id), 'cancelled')
    g.open()
    await tick()
    await tick()
    assert.equal(ran, false)
    assert.equal(statusOf(first.task.id), 'done')
    assert.equal(statusOf(third.task.id), 'done')
  })

  it('hasActiveTask 按种类、对象过滤', async () => {
    const g = gate()
    const t = enqueueTask({ kind: 'scan', target: '/t/has', run: async () => { await g.wait } })
    assert.equal(hasActiveTask('scan'), true)
    assert.equal(hasActiveTask(['geocode', 'scan'], '/t/has'), true)
    assert.equal(hasActiveTask('scan', '/t/other'), false)
    assert.equal(hasActiveTask('geocode', '/t/has'), false)
    g.open()
    await tick()
    assert.equal(statusOf(t.task.id), 'done')
  })
})

describe('任务列表', () => {
  it('进行中的在前、最近完成的在后，完成的只保留最近几个', async () => {
    for (let i = 0; i < 12; i++) enqueueTask({ kind: 'geocode', target: `/t/trim${i}`, run: async () => ({ i }) })
    const g = gate()
    const running = enqueueTask({ kind: 'scan', target: '/t/list-active', run: async () => { await g.wait } })
    await new Promise((r) => setTimeout(r, 60))
    const list: TaskInfo[] = listTasks()
    assert.equal(list[0].id, running.task.id)
    const finished = list.filter((t) => t.status !== 'running' && t.status !== 'queued')
    assert.ok(finished.length <= 8, `完成的任务应不超过 8 个，实际 ${finished.length}`)
    g.open()
    await tick()
  })

  it('进度事件被合并：一连串 report 不会每次都推送', async () => {
    const g = gate()
    let n = 0
    const off = onTaskChange(() => n++)
    const { task } = enqueueTask({
      kind: 'scan',
      target: '/t/throttle',
      run: async (ctx) => {
        for (let i = 1; i <= 500; i++) ctx.report(i, 500)
        await g.wait
      },
    })
    await tick()
    off()
    // 排队 + 开始 + 首个进度 + 至多一个合并的进度
    assert.ok(n <= 5, `事件数应很少，实际 ${n}`)
    assert.equal(getTask(task.id)!.processed, 500)
    g.open()
    await tick()
  })
})

for (const kind of ['scan', 'thumb', 'delete', 'compare'] as const) it('人物让路后先做 ' + kind + '，再用原任务继续', async () => {
  const g = gate()
  const order: string[] = []
  const { task } = enqueueTask({ kind: 'faces', target: null, run: async ctx => {
    order.push('faces')
    if (order.length === 1) {
      await g.wait
      assert.equal(ctx.signal.aborted, false)
      return yieldToLibraryWork
    }
  } })
  enqueueTask({ kind, target: '/t/yield', run: async () => { order.push(kind) } })
  g.open()
  await tick()
  assert.deepEqual(order, ['faces', kind, 'faces'])
  assert.equal(statusOf(task.id), 'done')
})
