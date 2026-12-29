import { shallowRef } from 'vue'

export type CompareTarget = { mode: 'browse' | 'ignored' } | { mode: 'single'; photo?: string; search?: boolean }

/** 旧地址只展示已有结果，刷新或后退不能发起查找。 */
export function compareFromLink(query: { view?: unknown; photo?: unknown }): CompareTarget {
  if (query.view === 'ignored') return { mode: 'ignored' }
  if (typeof query.photo === 'string' && query.photo) return { mode: 'single', photo: query.photo }
  return { mode: query.view === 'single' ? 'single' : 'browse' }
}

type Position = { top: number; focus?: string }
type Visit = { target: CompareTarget; restore?: Position }

/** 弹窗内的历史。返回只取已有结果，不能再次触发「以此查找」。 */
export function useCompareNavigation(initial: CompareTarget, position: () => Position, close: () => void) {
  const visit = shallowRef<Visit>({ target: initial })
  const trail: Visit[] = initial.mode === 'ignored'
    ? [{ target: { mode: 'browse' }, restore: { top: 0, focus: 'ignored' } }]
    : []

  function enter(target: CompareTarget) {
    const from = visit.value.target
    trail.push({
      target: from.mode === 'single' ? { mode: 'single', photo: from.photo } : from,
      restore: position(),
    })
    visit.value = { target }
  }
  function back() {
    const previous = trail.pop()
    if (previous) visit.value = previous
    else close()
  }
  function switchMode(mode: CompareTarget['mode']) {
    if (mode === visit.value.target.mode) return
    trail.length = 0
    visit.value = { target: { mode } }
  }
  function chooseAnother() {
    const previous = trail[trail.length - 1]?.target
    if (previous?.mode === 'single' && !previous.photo) back()
    else enter({ mode: 'single' })
  }
  return { visit, enter, back, switchMode, chooseAnother }
}
