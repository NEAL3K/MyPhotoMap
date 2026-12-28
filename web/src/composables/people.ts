import { onUnmounted, ref, watch } from 'vue'
import { fetchStatus, undoOp, type OpResult, type PeopleStatus } from '../utils/peopleApi'
import { subscribeAppEvents, subscribePeopleEvents } from './appEvents'
import { ui } from './uiText'

/** 人物识别的状态和变化通知：人物页、单个人物、大图和设置共用同一份 */
export const peopleStatus = ref<PeopleStatus | null>(null)
export const peopleError = ref('')
/** 人物数据每变一次加一，各处据此重新读自己的清单 */
export const peopleRev = ref(0)

let users = 0
let stops: (() => void)[] = []
let seq = 0

export async function refreshStatus(): Promise<void> {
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
  void refreshStatus()
}

/** 组件挂载期间跟踪人物的变化；照片增减也会影响人物 */
export function usePeople() {
  if (users++ === 0) {
    stops = [subscribePeopleEvents(changed), subscribeAppEvents((e) => { if (e.type === 'photos-changed') changed() })]
    void refreshStatus()
  }
  onUnmounted(() => {
    if (--users) return
    for (const stop of stops) stop()
    stops = []
  })
  return { status: peopleStatus, rev: peopleRev, error: peopleError }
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

type Notify = (text: string, error?: boolean, action?: { label: string; run: () => void }) => void

/** 确认、更正这类操作：同一时间只做一件；成功后给「撤销」，失败写明原因 */
export function usePeopleActions(notify: Notify) {
  const busy = ref(false)

  /** onError：失败时自己显示原因（如写在打开的窗口里），不写就用提示 */
  async function run(work: () => Promise<OpResult>, done: string, onError?: (text: string) => void): Promise<OpResult | null> {
    if (busy.value) return null
    busy.value = true
    try {
      const result = await work()
      notify(done, false, { label: ui('撤销'), run: () => void undo(result.opId) })
      return result
    } catch (e) {
      const text = (e as Error).message
      if (onError) onError(text)
      else notify(text, true)
      return null
    } finally {
      busy.value = false
    }
  }

  async function undo(opId: number): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    try {
      await undoOp(opId)
      notify(ui('已撤销'))
      return true
    } catch (e) {
      notify(ui('撤销失败：{0}', (e as Error).message), true)
      return false
    } finally {
      busy.value = false
    }
  }

  return { busy, run, undo }
}
