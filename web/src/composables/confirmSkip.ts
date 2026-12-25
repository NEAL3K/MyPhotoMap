import { computed, ref } from 'vue'

/**
 * 确认弹窗的「以后不再显示」：全软件共用这一份，每个弹窗一个 id，分别记住。
 * 用法：打开弹窗前先问 isSkipped(id)，是就直接执行；弹窗用 ConfirmDialog 并传 skip-id，勾选和记住由它处理。
 * 设置里的「全部恢复」（ConfirmRestoreRow.vue）一次重新打开所有关掉的弹窗。新增弹窗时在 IDS 里登记
 */
const IDS = ['trash.put', 'trash.delete'] as const
export type ConfirmId = (typeof IDS)[number]

const STORAGE_KEY = 'skipped-confirms'

function read(): ConfirmId[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    return Array.isArray(v) ? IDS.filter((id) => v.includes(id)) : []
  } catch {
    return [] // 本地存储不可用或内容损坏：全部照常显示
  }
}

const skipped = ref<ConfirmId[]>(read())

function save(next: ConfirmId[]) {
  skipped.value = next
  try {
    if (next.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    else localStorage.removeItem(STORAGE_KEY)
  } catch { /* 忽略 */ }
}

export const isSkipped = (id: ConfirmId): boolean => skipped.value.includes(id)
export function skipConfirm(id: ConfirmId): void {
  if (!isSkipped(id)) save([...skipped.value, id])
}
export const restoreConfirms = (): void => save([])
export const anySkipped = computed(() => skipped.value.length > 0)
