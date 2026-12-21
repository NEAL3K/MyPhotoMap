import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  createTaskResultStore,
  WINDOW_RESULT_AUTO_HIDE_MS,
  type LibraryViewState,
} from '../../web/src/components/library/taskResultState'
import { libraryName } from '../../web/src/utils/libraryName'

// 与 LibraryDialog.vue 的 normRoot 保持同一套规则
function normRoot(r: string | null): string {
  const s = (r ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[a-zA-Z]:(\/|$)/.test(s) ? s.toLowerCase() : s
}

function createFakeClock() {
  let now = 0
  let seq = 0
  const jobs = new Map<number, { at: number; fn: () => void }>()
  return {
    setTimer(fn: () => void, ms: number) {
      const id = ++seq
      jobs.set(id, { at: now + ms, fn })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer(handle: ReturnType<typeof setTimeout>) {
      jobs.delete(handle as unknown as number)
    },
    advance(ms: number) {
      const target = now + ms
      while (true) {
        let nextId: number | null = null
        let nextAt = Infinity
        for (const [id, job] of jobs) {
          if (job.at <= target && job.at < nextAt) {
            nextId = id
            nextAt = job.at
          }
        }
        if (nextId === null) break
        const job = jobs.get(nextId)!
        jobs.delete(nextId)
        now = job.at
        job.fn()
      }
      now = target
    },
    pendingCount() {
      return jobs.size
    },
  }
}

const baseView = (patch: Partial<LibraryViewState> = {}): LibraryViewState => ({
  open: true,
  batchOpen: false,
  adding: false,
  relocating: false,
  selKey: 'C:/Photos/A',
  ...patch,
})

describe('createTaskResultStore（图库窗口任务结果状态）', () => {
  it('窗口关闭或任务没有 target 时不接管，返回 false', () => {
    const clock = createFakeClock()
    const store = createTaskResultStore({ normRoot, setTimer: clock.setTimer, clearTimer: clock.clearTimer })

    assert.equal(
      store.record({ taskId: 't1', target: 'C:/Photos/A', text: '扫描完成：没有新照片', warn: false }, baseView({ open: false })),
      false,
    )
    assert.equal(
      store.record({ taskId: 't2', target: '', text: '预览生成完成：新生成 1 张', warn: false }, baseView()),
      false,
    )
    assert.equal(store.list().length, 0)
    assert.equal(clock.pendingCount(), 0)
  })

  it('正在看当前图库时立即显示（无圆点），正常结果 6 秒后消失', () => {
    const clock = createFakeClock()
    const store = createTaskResultStore({ normRoot, setTimer: clock.setTimer, clearTimer: clock.clearTimer })

    const handled = store.record(
      { taskId: 't1', target: 'c:\\Photos\\A\\', text: '扫描完成：新增 3 张，清理 1 张', warn: false },
      baseView({ selKey: 'C:/Photos/A' }),
    )
    assert.equal(handled, true)
    assert.equal(store.hasUnread('C:/Photos/A'), false)
    assert.equal(store.getForRoot('C:/Photos/A')?.text, '扫描完成：新增 3 张，清理 1 张')

    clock.advance(WINDOW_RESULT_AUTO_HIDE_MS - 1)
    assert.equal(store.list().length, 1)

    clock.advance(1)
    assert.equal(store.list().length, 0)
  })

  it('警告结果在当前图库常驻，手动关闭或同图库开始新任务才消失', () => {
    const clock = createFakeClock()
    const store = createTaskResultStore({ normRoot, setTimer: clock.setTimer, clearTimer: clock.clearTimer })

    store.record(
      { taskId: 't1', target: 'C:/Photos/A', text: '扫描完成：新增 3 张，文件夹「锁住」读不到，里面的照片这次没有清理', warn: true },
      baseView(),
    )
    clock.advance(60_000)
    assert.equal(store.list().length, 1)
    assert.equal(store.getForRoot('C:/Photos/A')?.warn, true)
    assert.equal(clock.pendingCount(), 0)

    // 别的图库开始新任务不影响当前图库警告
    assert.equal(store.clearForTarget('C:/Photos/B'), false)
    assert.equal(store.list().length, 1)

    // 同图库开始新任务后清除警告（支持路径大小写/斜杠差异）
    assert.equal(store.clearForTarget('c:\\photos\\a'), true)
    assert.equal(store.list().length, 0)

    // 手动点击 ✕ 关闭
    store.record({ taskId: 't2', target: 'C:/Photos/A', text: '地名查询完成：已查询 1 个地点，1 个失败', warn: true }, baseView())
    assert.equal(store.dismissByKey('C:/Photos/A'), true)
    assert.equal(store.list().length, 0)
  })

  it('正在看别的图库 / 添加 / 重定位时亮小圆点，切过去后消点并从此时起 6 秒消失', () => {
    const clock = createFakeClock()
    const store = createTaskResultStore({ normRoot, setTimer: clock.setTimer, clearTimer: clock.clearTimer })

    store.record(
      { taskId: 't1', target: 'C:/Photos/B', text: '缩略图补齐完成：已处理 5 张', warn: false },
      baseView({ selKey: 'C:/Photos/A' }),
    )
    assert.equal(store.hasUnread('C:/Photos/B'), true)
    assert.equal(clock.pendingCount(), 0)

    // 等待很久仍然保留未读圆点
    clock.advance(30_000)
    assert.equal(store.hasUnread('C:/Photos/B'), true)

    // 在添加页/重定位页仍未看到
    assert.equal(store.markVisibleSeen(baseView({ selKey: 'C:/Photos/B', adding: true })), false)
    assert.equal(store.hasUnread('C:/Photos/B'), true)
    assert.equal(store.markVisibleSeen(baseView({ selKey: 'C:/Photos/B', relocating: true })), false)
    assert.equal(store.hasUnread('C:/Photos/B'), true)

    // 真正切到 B：消点并开始 6 秒倒计时
    assert.equal(store.markVisibleSeen(baseView({ selKey: 'C:/Photos/B' })), true)
    assert.equal(store.hasUnread('C:/Photos/B'), false)
    assert.equal(clock.pendingCount(), 1)

    // 2 秒后切走再切回，不重置计时
    clock.advance(2000)
    assert.equal(store.markVisibleSeen(baseView({ selKey: 'C:/Photos/A' })), false)
    assert.equal(store.markVisibleSeen(baseView({ selKey: 'C:/Photos/B' })), false)

    clock.advance(3999)
    assert.equal(store.list().length, 1)
    clock.advance(1)
    assert.equal(store.list().length, 0)
  })

  it('同一个图库的新结果替换旧结果（包括警告替换正常、正常替换警告）', () => {
    const clock = createFakeClock()
    const store = createTaskResultStore({ normRoot, setTimer: clock.setTimer, clearTimer: clock.clearTimer })

    store.record({ taskId: 't1', target: 'C:/Photos/A', text: '旧警告', warn: true }, baseView())
    const oldId = store.getForRoot('C:/Photos/A')!.id

    store.record({ taskId: 't2', target: 'C:/Photos/A', text: '新正常', warn: false }, baseView())
    const cur = store.getForRoot('C:/Photos/A')!
    assert.ok(cur.id > oldId)
    assert.equal(cur.text, '新正常')
    assert.equal(cur.warn, false)
    assert.equal(store.list().length, 1)

    clock.advance(3000)
    // 再来一条警告，取消之前正常结果的定时器并常驻
    store.record({ taskId: 't3', target: 'C:/Photos/A', text: '新警告', warn: true }, baseView())
    clock.advance(10_000)
    assert.equal(store.list().length, 1)
    assert.equal(store.getForRoot('C:/Photos/A')?.text, '新警告')
  })

  it('全部图库视图下多个图库的结果并存，进入时未读消点且各自独立消失', () => {
    const clock = createFakeClock()
    const store = createTaskResultStore({ normRoot, setTimer: clock.setTimer, clearTimer: clock.clearTimer })

    const allView = baseView({ batchOpen: true, selKey: 'C:/Photos/A' })
    store.record({ taskId: 't1', target: 'C:/Photos/RandomPick', text: '扫描完成：新增 3 张', warn: false }, allView)
    clock.advance(2000)
    store.record({ taskId: 't2', target: 'C:/Photos/Trip', text: '扫描完成：新增 1 张，1 张读取出错', warn: true }, allView)

    assert.equal(store.list().length, 2)
    assert.equal(store.hasUnread('C:/Photos/RandomPick'), false)
    assert.equal(store.hasUnread('C:/Photos/Trip'), false)

    // 第一个在 6 秒后消失（此时距第二个完成 4 秒）
    clock.advance(4000)
    assert.equal(store.list().length, 1)
    assert.equal(store.getForRoot('C:/Photos/Trip')?.warn, true)

    // 拼接图库名格式符合预期
    const t = store.getForRoot('C:/Photos/Trip')!
    assert.equal(`${libraryName(t.target)} ${t.text}`, 'Trip 扫描完成：新增 1 张，1 张读取出错')

    // 未读结果在切换到全部图库时也会消点
    store.record(
      { taskId: 't3', target: 'C:/Photos/C', text: '占位图补算完成：已处理 2 张', warn: false },
      baseView({ batchOpen: false, selKey: 'C:/Photos/A' }),
    )
    assert.equal(store.hasUnread('C:/Photos/C'), true)
    assert.equal(store.markVisibleSeen(allView), true)
    assert.equal(store.hasUnread('C:/Photos/C'), false)
    clock.advance(WINDOW_RESULT_AUTO_HIDE_MS)
    assert.equal(store.getForRoot('C:/Photos/C'), null)
    assert.equal(store.getForRoot('C:/Photos/Trip')?.warn, true)
  })

  it('关闭图库窗口时清空所有结果并取消定时器', () => {
    const clock = createFakeClock()
    let emits = 0
    const store = createTaskResultStore({
      normRoot,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => emits++,
    })

    store.record({ taskId: 't1', target: 'C:/Photos/A', text: '完成', warn: false }, baseView())
    store.record({ taskId: 't2', target: 'C:/Photos/B', text: '警告', warn: true }, baseView())
    assert.equal(store.list().length, 2)
    assert.equal(clock.pendingCount(), 1)

    store.clearAll()
    assert.equal(store.list().length, 0)
    assert.equal(clock.pendingCount(), 0)
    const emitsAfter = emits
    clock.advance(10_000)
    assert.equal(emits, emitsAfter)
  })
})
