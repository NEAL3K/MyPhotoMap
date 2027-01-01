import { ui } from './uiText'
import { computed, ref } from 'vue'
import { showResult } from './useNotice'

const IDS = [
  'trash.put', 'trash.delete', 'task.cancel', 'geocode', 'delete-cache', 'rebuild-cache',
  'batch-op', 'batch-del-cache', 'clean-other-cache', 'wire-branch', 'mode',
] as const
export type ConfirmId = (typeof IDS)[number]

const url = '/api/config/skipped-confirms'
// 记录勾选时的版本，普通保存不改变它。恢复后，正在请求或等待后台任务的选择均失效。
let generation = ''
export type ConfirmChoice = { id: ConfirmId; generation: string }
const skipped = ref<ConfirmId[]>([])
export const anySkipped = computed(() => skipped.value.length > 0)
export const isSkipped = (id: ConfirmId): boolean => skipped.value.includes(id)

// 后到的旧响应不能覆盖「全部恢复」或另一个浏览器刚保存的选择。
let version = 0
async function sync(choice?: ConfirmChoice | null) {
  const current = ++version
  if (choice == null) skipped.value = []
  if (choice === null) generation = ''
  try {
    const response = await fetch(url, choice === undefined ? undefined : {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(choice ?? { id: null }),
    })
    if (!response.ok) throw new Error()
    const ids = await response.json()
    if (!Array.isArray(ids)) throw new Error()
    if (current === version) {
      generation = response.headers.get('X-Confirm-Generation') ?? ''
      skipped.value = IDS.filter((key) => ids.includes(key))
    }
  } catch {
    if (current === version) skipped.value = []
    if (choice !== undefined) {
      showResult(ui(choice === null ? '恢复确认弹窗失败' : '保存确认弹窗设置失败'), true)
      await loadConfirms()
    }
  }
}

export function invalidateConfirms() {
  version++
  skipped.value = []
}

export const loadConfirms = (): Promise<void> => sync()
export const restoreConfirms = (): Promise<void> => sync(null)

// 请求很快返回时也挡住双击的第二次点击，尤其是看图时第一张已自动切到下一张。
export function clickGuard() {
  const lastRun = new Map<ConfirmId, number>()
  return (id: ConfirmId, now = Date.now(), keyboard = false) => {
    const previous = lastRun.get(id)
    const repeated = previous !== undefined && now - previous < (keyboard ? 150 : 400)
    // 同一位置的鼠标连点可能跨过多个间隔。键盘从上次接受的按键算起，不因拦截延长。
    if (!repeated || (!keyboard && id === 'trash.put')) lastRun.set(id, now)
    return repeated
  }
}
export const repeatedClick = clickGuard()

// 取消不提交选择，只有确认且勾选时才把 id 交给执行方。
export function submittedId(id: ConfirmId | undefined, checked: boolean, confirmed: boolean) {
  return checked && confirmed && id ? { id, generation } : undefined
}

// 确认框只传回勾选的操作，实际成功后才保存。
export async function rememberConfirm(choice?: ConfirmChoice) {
  if (choice && choice.generation === generation && !isSkipped(choice.id)) await sync(choice)
}
