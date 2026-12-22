import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
// 前端的纯函数：操作进行中到新张数到达之前，各处显示什么
import { cacheBytesOf, generatedCount, kindPlanOf, libKindStatus } from '../../web/src/components/library/libraryCachePlan'
import {
  attachTask,
  beginOps,
  doneOps,
  dropOps,
  followTasks,
  releaseFresh,
  SETTLE_TIMEOUT_MS,
  withBusy,
  type PendingOps,
} from '../../web/src/components/library/cachePending'
import { cacheSkipOf } from '../src/services/cacheSkip'

type Lib = Parameters<typeof libKindStatus>[1]
type Sum = NonNullable<Parameters<typeof libKindStatus>[2]>

const lib = { root: '/a', previewMode: 'eager', disabledFeatures: {}, cacheSkip: cacheSkipOf('eager', {} as never) } as unknown as Lib
const KEY = '/a'
const sum = (heicDone: number) =>
  ({
    photoCount: 10, thumbhashBytes: 0, heicEligible: 1, previewEligible: 0, previewBytes: 0,
    thumbDone: 10, miniDone: 10, thumbhashDone: 10, heicDone, previewDone: 0,
    thumbBlocked: 0, miniBlocked: 0, thumbhashBlocked: 0, heicBlocked: 0, previewBlocked: 0,
  }) as unknown as Sum

const T0 = '2026-12-22T00:00:00.000Z'
const T1 = '2026-12-22T00:00:01.000Z'
const T2 = '2026-12-22T00:00:02.000Z'
const task = (status: string, finishedAt: string | null = null) => ({ id: 't1', kind: 'heic' as const, target: '/a', status, finishedAt })
const keyOfTarget = (t: string | null) => t ?? ''

/** 这一刻节点 / 卡片会显示的文字 */
const text = (pending: PendingOps, s: Sum) => libKindStatus('heic', lib, withBusy({ [KEY]: s }, pending)[KEY]).text

describe('操作进行中到新张数到达前，不出现操作前的旧画面', () => {
  it('清理：点下去就是「清理中」，接口返回后旧统计仍是「清理中」，新统计到了一次换成结果', () => {
    const old = sum(1)
    let p = beginOps({}, [KEY], 'heic', 'delete')
    assert.equal(text(p, old), '清理中')
    p = doneOps(p, [KEY], 'heic', T1, 0)
    p = releaseFresh(p, T0, 10) // 重读到的还是清理前的统计
    assert.equal(text(p, old), '清理中')
    p = releaseFresh(p, T2, 20)
    assert.equal(text(p, sum(0)), '差 1 张')
  })

  it('补齐：任务结束时统计还是旧的，保持「生成中」，不退回「差 N 张」', () => {
    const old = sum(0)
    let p = beginOps({}, [KEY], 'heic', 'build')
    assert.equal(text(p, old), '生成中')
    p = attachTask(p, KEY, 'heic', 't1')
    p = followTasks(p, [task('running')], keyOfTarget, T0, 0)
    assert.equal(text(p, old), '生成中')
    p = releaseFresh(p, T2, 5) // 任务没结束，再新的统计也不撤
    assert.equal(text(p, old), '生成中')
    p = followTasks(p, [task('done', T1)], keyOfTarget, T1, 10)
    assert.equal(text(p, old), '生成中')
    p = releaseFresh(p, T0, 20)
    assert.equal(text(p, old), '生成中')
    p = releaseFresh(p, T2, 30)
    assert.equal(text(p, sum(1)), '已完成')
  })

  it('进行中时不能再点：补齐、重新生成、清理的张数和大小都是 0', () => {
    const view = withBusy({ [KEY]: sum(0) }, beginOps({}, [KEY], 'heic', 'build'))
    const plan = kindPlanOf('heic', [lib], view)
    assert.deepEqual([plan.fill, plan.rebuild, plan.fillLibs.length, plan.rebuildLibs.length, plan.busy], [0, 0, 0, 0, '生成中'])
    assert.equal(generatedCount('heic', [lib], view), 0)
    assert.equal(cacheBytesOf('heic', lib, view, { [KEY]: { previews: { bytes: 999 } } }), 0)
    // 别的类型不受影响
    assert.equal(libKindStatus('thumb', lib, view[KEY]).text, '已完成')
  })

  it('排队中的任务写「排队中」；别处发起的任务同样接上', () => {
    const p = followTasks({}, [task('queued')], keyOfTarget, T0, 0)
    assert.equal(text(p, sum(0)), '排队中')
  })

  it('失败、取消、请求出错、任务从列表里消失、推送一直不来，进行中状态都能结束', () => {
    for (const status of ['failed', 'cancelled']) {
      let p = followTasks({}, [task('running')], keyOfTarget, T0, 0)
      p = followTasks(p, [task(status, T1)], keyOfTarget, T1, 0)
      assert.equal(text(releaseFresh(p, T2, 1), sum(0)), '差 1 张', status)
    }
    assert.deepEqual(dropOps(beginOps({}, [KEY], 'heic', 'build'), [KEY], 'heic'), {})

    // 服务器重启：任务没了，之后读到的统计就算数
    let gone = followTasks({}, [task('running')], keyOfTarget, T0, 0)
    gone = followTasks(gone, [], keyOfTarget, T1, 0)
    assert.deepEqual(releaseFresh(gone, T2, 1), {})

    const stuck = doneOps(beginOps({}, [KEY], 'heic', 'delete'), [KEY], 'heic', T1, 100)
    assert.equal(Object.keys(releaseFresh(stuck, T0, 100 + SETTLE_TIMEOUT_MS - 1)).length, 1)
    assert.deepEqual(releaseFresh(stuck, T0, 100 + SETTLE_TIMEOUT_MS), {})
  })
})
