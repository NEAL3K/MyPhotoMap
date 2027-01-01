import { ui } from './uiText'
import { computed, ref, shallowRef, onBeforeUnmount } from 'vue'
import { subscribeCompareEvents, subscribeLibraryEvents } from './appEvents'
import { aiState } from './ai'
import { gapReason } from '../components/ai/status'
import { percentOf, progressText, adoptTask, onTaskFinished, useTasks, type TaskInfo } from './tasks'
import { mutate } from '../utils/albumsApi'
import { showResult } from './useNotice'
import { nameOf, type LibraryInfo } from '../components/library/types'

type Kind = 'exact' | 'similar'
const KINDS: Kind[] = ['exact', 'similar']
type Lib = Pick<LibraryInfo, 'root' | 'name'>
export const KIND_NAME = computed(() => ({ exact: ui('文件完全相同'), similar: ui('画面相似') }))
export const DUP_TIP = computed(() => [
  ui('找出文件完全相同的照片，以及裁切、调色后画面相似的照片。'),
  ui('照片会和所有核对过的图库比较，不同图库里的同一张也能找到。'),
  ui('更新时保留现有分组，一个图库核对完后整体换上新的分组。'),
  ui('文件核对不需要智能识别。画面相似使用已有的搜图结果，缺少的部分在搜图完成后才能核对。'),
])
export const AUTO_TIP = computed(() => [
  ui('开启：每次扫描完成后，自动核对新照片并更新分组。'),
  ui('关闭：扫描只添加照片，点「更新」后才核对。'),
])
const n = (x: number) => x.toLocaleString()

type Status = { root: string | null; auto: boolean; total: number; exact: number; similar: number; available: number; model: boolean }
const data = shallowRef<{ database: string; libraries: Status[] }>()
let seq = 0
async function refresh() {
  const id = ++seq
  try {
    const res = await fetch('/api/compare/libraries')
    if (!res.ok) throw Error()
    const next = await res.json()
    if (id === seq) data.value = next
  } catch { if (id === seq) showResult(ui('读取核对进度失败'), true) }
}
export function useDuplicates() {
  onBeforeUnmount(subscribeCompareEvents(refresh))
  onBeforeUnmount(subscribeLibraryEvents(refresh))
  onBeforeUnmount(onTaskFinished(t => { if (t.kind === 'scan' || (t.kind === 'compare' && t.status !== 'done')) void refresh() }))
  return refresh
}
export type DupView = ReturnType<typeof dupView>
export function dupView(lib: Lib) {
  const l = data.value?.libraries.find(x => x.root === lib.root)
  return l ? duplicateStatus(lib, l, useTasks().activeTasks.value) : null
}

export function duplicateStatus(lib: Lib, l: Status, tasks: TaskInfo[]) {
  const task = tasks.find(t => t.kind === 'compare' && (t.target === null || t.target === l.root))
  const { total } = l
  const running = task?.status === 'running'
  const pct = running ? percentOf(task) : null
  const progress = pct == null ? null : pct / 100
  const reason = gapReason(aiState.value, 'clip', l)
  const items = KINDS.map((kind) => {
    const checked = l[kind]
    const waiting = kind === 'similar' && checked < total && l.available <= checked
    const finished = checked >= total
    const state = finished ? 'done' : running ? 'running' : task ? 'queued' : 'gap'
    const count = [n(checked), n(total)]
    return {
      kind, name: KIND_NAME.value[kind], checked, state,
      text: waiting ? reason || (l.model ? ui('等待搜图 · 已核对 {0} / {1} 张', ...count) : ui('需要搜图结果'))
        : state === 'done' ? ui('已完成（{0} 张）', n(total))
        : running ? progressText(task, null)
        : task ? ui('排队中 · 已核对 {0} / {1} 张', ...count)
        : checked ? ui('已核对 {0} / {1} 张', ...count) : ui('未核对（{0} 张）', n(total)),
      progress: !waiting && !finished ? progress : null,
      /** 手动更新的图库有没核对的照片是用户自己的选择，不标黄 */
      tone: state === 'done' ? 'ok' : l.auto && !waiting && state === 'gap' ? 'warn' : '',
    }
  })
  const left = Math.max(...items.map((x) => total - x.checked))
  const actionable = l.exact < total || l.available > l.similar
  const state = task ? (task.status as 'queued' | 'running') : left ? 'gap' : 'done'
  return {
    root: l.root, name: nameOf(lib), auto: l.auto, state, task: task as TaskInfo | undefined, total, left, items, actionable, progress,
    /** 表格、关系图里一行写完时用的 */
    short: task ? progressText(task, null) : left && !actionable ? reason || ui('等待搜图') : left === total && !l.exact ? ui('未核对') : left ? ui('{0} 张未核对', n(left)) : '',
    tip: left || task ? items.map((x) => ui('{0}：{1}', x.name, x.text)).join('\n') : '',
    tone: state === 'done' ? 'ok' : l.auto && actionable && state === 'gap' ? 'warn' : '',
  }
}
export const dupViews = (libs: Lib[]) => libs.flatMap((l) => dupView(l) ?? [])

async function change(libs: Lib[], options: { full?: Kind }) {
  if (!libs.length || !data.value) return false
  try {
    const { tasks } = await mutate<{ tasks: TaskInfo[] }>('POST', '/api/compare/libraries',
      { database: data.value.database, roots: libs.map(l => l.root), ...options })
    tasks.forEach(adoptTask)
    await refresh()
    return true
  } catch (e) { showResult((e as Error).message, true); return false }
}
export async function setDupAuto(libs: Lib[], auto: boolean) {
  if (!libs.length || !data.value) return false
  try {
    await mutate('PUT', '/api/libraries/feature-state', { roots: libs.map(l => l.root), feature: 'compare', disabled: !auto })
    await refresh()
    return true
  } catch (e) { showResult((e as Error).message, true); return false }
}
export function updateDup(libs: Lib[], full?: Kind) {
  return change(dupViews(libs).filter(v => !v.task && (full || v.actionable)), { full })
}
/** 正在确认要不要全部重新核对的那一项 */
export const recheckAsk = ref<{ view: NonNullable<DupView>; kind: Kind } | null>(null)
/** 每一项三个点里的操作 */
export const recheckMenu = (view: NonNullable<DupView>, kind: Kind) => [{
  label: ui('全部重新核对…'), disabled: !!view.task || !view.items.find(x => x.kind === kind)?.checked, disabledTip: view.task ? ui('正在核对') : ui('还没有核对过'),
  action: () => { recheckAsk.value = { view, kind } },
}]
