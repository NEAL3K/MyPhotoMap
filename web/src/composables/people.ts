import type { NoticeAction } from './useNotice'
import type { RecordNotice } from '../components/gallery/viewerHistory'
import { computed, onUnmounted, ref, watch } from 'vue'
import { fetchStatus, redoOp, returnToOp, undoOp, type OpResult, type PeopleStatus, type TravelResult } from '../utils/peopleApi'
import { aiState } from './ai'
import { subscribeAppEvents, subscribePeopleEvents } from './appEvents'
import { ui } from './uiText'

/** 人物识别的状态和变化通知：人物窗口、大图和设置共用同一份 */
export const peopleStatus = ref<PeopleStatus | null>(null)
export const peopleError = ref('')
/** 人物数据每变一次加一，各处据此重新读自己的清单 */
export const peopleRev = ref(0)

let users = 0
let stops: (() => void)[] = []
let seq = 0
let timer: number | undefined

export async function refreshStatus(): Promise<void> {
  clearTimeout(timer)
  timer = undefined
  const mine = ++seq
  try {
    const next = await fetchStatus()
    if (mine !== seq) return
    peopleStatus.value = next
    peopleError.value = ''
  } catch (e) {
    if (mine === seq) peopleError.value = (e as Error).message
  }
}

function changed() {
  peopleRev.value++
  timer ??= window.setTimeout(() => {
    timer = undefined
    void refreshStatus()
  }, 500)
}

/** 大图关闭期间不订阅人物状态。识别进度、开关和可用性跟随共用的 AI 状态。 */
export function usePeople(active: () => boolean = () => true) {
  watch(active, (open, _, cleanup) => {
    if (!open) return
    if (users++ === 0) {
      stops = [subscribePeopleEvents(changed), subscribeAppEvents(e => { if (e.type === 'photos-changed') changed() }), watchPresses()]
      void refreshStatus()
    }
    cleanup(() => {
      if (--users) return
      for (const stop of stops) stop()
      stops = []
      clearTimeout(timer)
      timer = undefined
    })
  }, { immediate: true })
  const status = computed(() => peopleStatus.value && { ...peopleStatus.value, ...aiState.value?.people })
  return { status, rev: peopleRev, error: peopleError }
}

/** 读一份跟着人物变化更新的清单；连续变化时只用最后一次的结果，读取失败时保留上次的内容 */
export function usePeopleList<T>(read: () => Promise<T> | null, onLoad?: (value: T) => void) {
  const data = ref<T | null>(null)
  const error = ref('')
  let mine = 0
  async function load() {
    const id = ++mine
    const pending = read()
    if (!pending) {
      data.value = null
      return
    }
    try {
      const value = await pending
      if (id !== mine) return
      error.value = ''
      onLoad?.(value)
      data.value = value as typeof data.value
    } catch (e) {
      if (id === mine) error.value = ui('读取失败：{0}', (e as Error).message)
    }
  }
  watch(peopleRev, load)
  onUnmounted(() => mine++)
  return { data, error, load }
}

// ---- 一次只做一件 ----

/** 人物窗口和大图共用：有一处在提交，别处的整理和撤销都等它结束 */
export const peopleBusy = ref(false)

/** 连点停下这么久，才接下一次操作 */
const QUIET_MS = 400
let press = { x: -1e4, y: -1e4, at: -1e4 }

/** 记下在同一处连点、按住不放的最后一下；换了地方点不算连点 */
function watchPresses() {
  const onPointer = (e: PointerEvent) => {
    const now = performance.now()
    const again = Math.hypot(e.clientX - press.x, e.clientY - press.y) < 12 && now - press.at < QUIET_MS
    if (again || !peopleBusy.value) press = { x: e.clientX, y: e.clientY, at: now }
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat) press.at = performance.now()
  }
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('keydown', onKey, true)
  return () => {
    window.removeEventListener('pointerdown', onPointer, true)
    window.removeEventListener('keydown', onKey, true)
  }
}

/**
 * 提交结束：读到新状态、连点停下后才放开。
 * 撤销之后同一个按钮马上变成撤销上一步，整理之后同一位置换成别的按钮，连点的第二下不能落到它们上面
 */
export async function releasePeople(): Promise<void> {
  const done = performance.now()
  await refreshStatus()
  for (let left = QUIET_MS; left > 0; left = Math.max(done, press.at) + QUIET_MS - performance.now()) {
    await new Promise((resolve) => setTimeout(resolve, left))
  }
  peopleBusy.value = false
}

export type Notify = (text: string, error?: boolean, action?: { label: string; run: () => void }) => void

/** 同一时间只做一件。showUndo 只控制提示里的按钮，所有操作照常记入历史。 */
export function usePeopleActions(notify: Notify, recordNotice?: RecordNotice) {
  const busy = peopleBusy
  let released = Promise.resolve()
  let viewerHead = 0

  // 每次撤销本身也会产生新编号。下一步仍核对最新回执，不能跳过别处做的修改。
  async function undoInViewer({ opId }: Pick<OpResult, 'opId'>, again: RecordNotice, feedback: Notify): Promise<NoticeAction> {
    await released
    if (busy.value) throw new Error(ui('正在处理…'))
    busy.value = true
    try {
      const result = await undoOp(opId, viewerHead)
      viewerHead = result.opId
      return {
        label: ui('重做'),
        run: async () => {
          const saving = redoInViewer(result.opId)
          again(saving, undoInViewer)
          try {
            await saving
            feedback(ui('已重做'))
          } catch (e) {
            feedback(ui('重做失败：{0}', (e as Error).message), true)
          }
        },
      }
    } finally {
      released = releasePeople()
    }
  }

  async function redoInViewer(actId: number) {
    await released
    if (busy.value) throw new Error(ui('正在处理…'))
    busy.value = true
    try {
      const result = await redoOp(actId, viewerHead)
      viewerHead = result.opId
      // 重做新增的是历史回执，下一次撤销的目标仍是原操作。
      return { opId: result.ops[0] }
    } finally {
      released = releasePeople()
    }
  }

  /** onError：失败时自己显示原因（如写在打开的窗口里），不写就用提示 */
  async function run(
    work: () => Promise<OpResult>, done: string | ((result: OpResult) => string),
    { onError, showUndo = true }: { onError?: (text: string) => void; showUndo?: boolean } = {},
  ): Promise<OpResult | null> {
    if (busy.value) return null
    busy.value = true
    try {
      const saving = work()
      const back = recordNotice?.(saving, undoInViewer)
      const result = await saving
      viewerHead = result.opId
      const text = typeof done === 'string' ? done : done(result)
      const runUndo = back ? () => back().catch(e => notify(ui('撤销失败：{0}', e.message), true)) : () => undo(result.opId)
      notify(text, false, showUndo ? { label: ui('撤销'), run: runUndo } : undefined)
      return result
    } catch (e) {
      const text = (e as Error).message
      if (onError) onError(text)
      else notify(text, true)
      return null
    } finally {
      released = releasePeople()
    }
  }

  async function travel(work: () => Promise<TravelResult>, done: (r: TravelResult) => void, onError: (text: string) => void): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    try {
      done(await work())
      return true
    } catch (e) {
      onError((e as Error).message)
      return false
    } finally {
      void releasePeople()
    }
  }
  const undone = ({ opId, ops }: TravelResult) =>
    notify(ops.length > 1 ? ui('已撤销 {0} 步', ops.length) : ui('已撤销'), false, { label: ui('重做'), run: () => void redo(opId) })

  /** head：点的时候看到的最新一条记录；刚做完就撤销、重做的，最新的就是它自己 */
  const undo = (opId: number, head = opId) => travel(() => undoOp(opId, head), undone, (text) => notify(ui('撤销失败：{0}', text), true))
  const redo = (actId: number, head = actId): Promise<boolean> =>
    travel(() => redoOp(actId, head), ({ ops }) => notify(ops.length > 1 ? ui('已重做 {0} 步', ops.length) : ui('已重做')), (text) => notify(ui('重做失败：{0}', text), true))
  /** 撤销这一条之后的全部操作 */
  const returnTo = (opId: number, head: number, onError: (text: string) => void) => travel(() => returnToOp(opId, head), undone, onError)

  return { busy, run, undo, redo, returnTo }
}

/** 移动的结果：同一张照片里已经有这个人的那几张没有动，写明张数 */
export const withSkipped = (done: string) => (r: OpResult) => (r.skipped ? ui('{0}；{1} 张未移动，照片里已有此人', done, r.skipped) : done)
