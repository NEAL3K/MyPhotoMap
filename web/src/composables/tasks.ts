import { displayError } from '../locales/errors'
import { ui, isEnglish } from './uiText'
/**
 * 后台任务（扫描、查询地名、预览补生成）的全局状态：齿轮按钮、图库管理共用同一份。
 * 任务列表由服务器维护，界面启动时读一次，之后靠 /ws/events 的 task 事件实时更新；断线重连后重新读一次。
 */
import { rememberConfirm, type ConfirmChoice } from './confirmSkip'
import { showResult } from './useNotice'
import { computed, ref } from 'vue'
import { subscribeTaskEvents } from './appEvents'
import { libraryName, toDisplayPath } from '../utils/libraryName'
import { fileCounts, filesText, totalFiles } from '../utils/trashFiles'
import { formatSize } from '../utils/fileSize'

export type TaskKind = 'scan' | 'geocode' | 'preview' | 'thumbhash' | 'mini-thumb' | 'thumb' | 'heic' | 'delete' | 'faces' | 'compare'
export type TaskStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface TaskInfo {
  comparePhase?: 'files' | 'duplicates' | 'digests' | 'vectors' | 'similar'
  id: string
  kind: TaskKind
  /** 图库路径（与图库的 scanRoot 同写法），没有对象为 null */
  target: string | null
  status: TaskStatus
  /** 已请求取消，正在收尾 */
  cancelling: boolean
  processed: number
  total: number
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  result?: Record<string, any>
  error?: string
}

export const isActive = (t: TaskInfo) => t.status === 'queued' || t.status === 'running'

const KEEP_FINISHED = 8

const tasks = ref<TaskInfo[]>([])
let loaded = false
let started = false

// 进度样本（按任务 id）：用来按最近的处理速度估算剩余时间
const samples = new Map<string, { t: number; n: number }[]>()
const etaSec = ref<Record<string, number | null>>({})

// 已经提示过结果的任务，避免重复提示；界面启动时就已结束的任务算已提示
// 批量请求发完前，已结束的任务可能已从最近八条中移除。去重时同时记下是否成功。
const notified = new Map<string, boolean>()
const finishedHandlers = new Set<(t: TaskInfo) => void>()

/** 底部提示带上图库名，切换视图后也能认出是哪次任务。 */
function toastTextForTask(t: Pick<TaskInfo, 'target'>, text: string): string {
  return t.target ? `${libraryName(t.target)} ${text}` : text
}

// 完成的对勾：任务全部结束且至少有一个成功时，停留约 2 秒
const showCheck = ref(false)
let checkTimer: ReturnType<typeof setTimeout> | null = null

// 失败的任务：在菜单里看过之后红点消失（记在本机，刷新页面后不再冒出来）
const SEEN_KEY = 'mpm:seenFailedTasks'
function loadSeen(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')
    return new Set(Array.isArray(v) ? v.map(String) : [])
  } catch {
    return new Set()
  }
}
const seenFailed = loadSeen()
const seenTick = ref(0)

function sortTasks(list: TaskInfo[]): TaskInfo[] {
  const active = list.filter(isActive).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const finished = list
    .filter((t) => !isActive(t))
    .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))
    .slice(0, KEEP_FINISHED)
  return [...active, ...finished]
}

function updateEta(t: TaskInfo) {
  // 分组各阶段的工作量要到执行时才知道，当前阶段速度无法估算整项剩余时间。
  if (t.kind === 'compare' || t.status !== 'running' || t.total <= 0) {
    samples.delete(t.id)
    if (etaSec.value[t.id] != null) etaSec.value = { ...etaSec.value, [t.id]: null }
    return
  }
  const now = Date.now()
  const list = samples.get(t.id) ?? []
  list.push({ t: now, n: t.processed })
  // 只看最近 20 秒
  while (list.length > 2 && now - list[0].t > 20_000) list.shift()
  samples.set(t.id, list)
  const first = list[0]
  const last = list[list.length - 1]
  const dt = (last.t - first.t) / 1000
  const dn = last.n - first.n
  let eta: number | null = null
  // 样本太少、进度几乎没动时估不准，不显示
  if (dt >= 4 && dn >= 3) {
    const left = t.total - t.processed
    const e = left / (dn / dt)
    if (left > 0 && Number.isFinite(e) && e < 24 * 3600) eta = e
  }
  if (etaSec.value[t.id] !== eta) etaSec.value = { ...etaSec.value, [t.id]: eta }
}

function geocodeSummary(r: Record<string, any>): string {
  let text = ui('已查询 {0} 个地点', Number(r.done ?? 0))
  if (Number(r.failed ?? 0) > 0) text += ui('，{0} 个失败', Number(r.failed))
  if (r.reason) text += (isEnglish.value ? '. ' : '。') + displayError(r.reason)
  return text
}

/** 任务失败或只完成一部分时，底部提示保留到手动关闭。 */
export function finishText(t: TaskInfo): { text: string; warn: boolean } | null {
  if (t.kind === 'delete' && t.status === 'failed' && t.error) return { text: displayError(t.error), warn: true }
  if (t.status === 'failed') return { text: kindName(t.kind) + ui('失败：') + displayError(t.error || ui('未知错误')), warn: true }
  const r = t.result ?? {}
  const n = (k: string) => Number(r[k] ?? 0)
  if (t.kind === 'scan') {
    if (t.status === 'cancelled') return { text: n('added') > 0 ? ui('扫描已停止：已新增 {0} 张', n('added')) : ui('扫描已停止'), warn: false }
    if (t.status !== 'done') return null
    const parts: string[] = []
    if (n('added') > 0) parts.push(ui('新增 {0} 张', n('added')))
    if (n('moved') > 0) parts.push(ui('移动 {0} 张', n('moved')))
    if (n('updated') > 0) parts.push(ui('更新 {0} 张', n('updated')))
    if (n('cleaned') > 0) parts.push(ui('清理 {0} 张', n('cleaned')))
    let text = ui('扫描完成：{0}', parts.length ? parts.join(isEnglish.value ? ', ' : '，') : ui('没有新照片'))
    if (n('errors') > 0) text += ui('，{0} 个文件出错', n('errors'))
    const unreadableDirs: string[] = Array.isArray(r.unreadableDirs) ? r.unreadableDirs : []
    const cleanupSkipped = !!r.cleanupSkipped
    if (cleanupSkipped) {
      text += ui('。图库文件夹在扫描中途断开，这次没有清理已删除的照片')
    } else if (unreadableDirs.length === 1) {
      text += ui('，文件夹「{0}」读不到，里面的照片这次没有清理', libraryName(unreadableDirs[0]))
    } else if (unreadableDirs.length > 1) {
      text += ui('，有 {0} 个文件夹读不到，里面的照片这次没有清理', unreadableDirs.length)
    }
    return { text, warn: n('errors') > 0 || cleanupSkipped || unreadableDirs.length > 0 }
  }
  if (t.kind === 'geocode') {
    if (t.status === 'cancelled') return { text: ui('地名查询已停止：已查询 {0} 个地点', n('done')), warn: false }
    if (t.status !== 'done') return null
    return { text: ui('地名查询完成：{0}', geocodeSummary(r)), warn: n('failed') > 0 || !!r.reason }
  }
  if (t.kind === 'compare') return null
  const problems: string[] = []
  if (n('failed') > 0) problems.push(ui('，{0} 张失败', n('failed')))
  if (n('missingSource') > 0) problems.push(ui('，{0} 张缺少原图', n('missingSource')))
  if (n('missing') > 0) problems.push(ui('，{0} 张缺少缩略图文件', n('missing')))
  if (t.kind === 'thumb') {
    const verb = r.mode === 'rebuild' ? isEnglish.value ? 'rebuild' : '重新生成' : isEnglish.value ? 'generation' : '补齐'
    if (t.status === 'cancelled') return { text: ui('缩略图{0}已停止：已处理 {1} 张，可从中断处继续', verb, n('generated')), warn: false }
    if (t.status !== 'done') return null
    let text = ui('缩略图{0}完成：已处理 {1} 张', verb, n('generated'))
    text += problems.join('')
    return { text, warn: problems.length > 0 }
  }
  if (t.kind === 'heic') {
    const verb = r.mode === 'rebuild' ? isEnglish.value ? 'reconversion' : '重新转换' : isEnglish.value ? 'conversion' : '补齐'
    if (t.status === 'cancelled') return { text: ui('HEIC {0}已停止：已转换 {1} 张，可从中断处继续', verb, n('generated')), warn: false }
    if (t.status !== 'done') return null
    let text = ui('HEIC {0}完成：已转换 {1} 张', verb, n('generated'))
    text += problems.join('')
    return { text, warn: problems.length > 0 }
  }
  if (t.kind === 'mini-thumb') {
    const verb = r.mode === 'rebuild' ? isEnglish.value ? 'rebuild' : '重新生成' : isEnglish.value ? 'generation' : '生成'
    if (t.status === 'cancelled') return { text: ui('迷你缩略图{0}已停止：已生成 {1} 张，可从中断处继续', verb, n('generated')), warn: false }
    if (t.status !== 'done') return null
    let text = ui('迷你缩略图{0}完成：已生成 {1} 张', verb, n('generated'))
    text += problems.join('')
    if (n('bytes') > 0) text += ui('，共占用 {0}', formatSize(n('bytes')))
    return { text, warn: problems.length > 0 }
  }
  if (t.kind === 'thumbhash') {
    const verb = r.mode === 'rebuild' ? isEnglish.value ? 'rebuild' : '重新生成' : isEnglish.value ? 'generation' : '补算'
    if (t.status === 'cancelled') return { text: ui('占位图{0}已停止：已处理 {1} 张，可从中断处继续', verb, n('generated')), warn: false }
    if (t.status !== 'done') return null
    let text = ui('占位图{0}完成：已处理 {1} 张', verb, n('generated'))
    text += problems.join('')
    return { text, warn: problems.length > 0 }
  }
  if (t.kind === 'faces') {
    // 暂停、继续都在人物窗口里操作，停下来时不另外提示；新照片里没有脸时也不提示
    if (t.status !== 'done' || (!n('faces') && !n('failed'))) return null
    return { text: ui('人物识别完成：找到 {0} 张人脸', n('faces')) + problems.join(''), warn: problems.length > 0 }
  }
  if (t.kind === 'delete') {
    if (t.status !== 'done' && t.status !== 'cancelled') return null
    const parts: string[] = []
    const counts = fileCounts(n)
    if (totalFiles(counts)) parts.push(filesText(counts, '已'))
    if (n('failed') > 0) parts.push(ui('{0} 张删除失败', n('failed')))
    const text = parts.join(isEnglish.value ? ', ' : '，')
    if (t.status === 'cancelled') return { text: text ? ui('删除已停止：{0}', text) : ui('删除已停止'), warn: n('failed') > 0 }
    return text ? { text, warn: n('failed') > 0 } : null
  }
  const verb = r.mode === 'rebuild' ? isEnglish.value ? 'rebuild' : '重新生成' : isEnglish.value ? 'generation' : '生成'
  if (t.status === 'cancelled') return { text: ui('预览{0}已停止：已生成 {1} 张，可从中断处继续', verb, n('generated')), warn: false }
  if (t.status !== 'done') return null
  let text = ui('预览{0}完成：新生成 {1} 张', verb, n('generated'))
  text += problems.join('')
  if (n('bytes') > 0) text += ui('，预览共占用 {0}', formatSize(n('bytes')))
  return { text, warn: problems.length > 0 }
}

// 整批成功才记住。结束事件可能早于启动请求返回，需同时检查现有快照。
function taskSucceeded(t: TaskInfo) {
  return t.status === 'done' && !finishText(t)?.warn
}
const confirmedTasks = new Map<string, (ok: boolean) => void>()
export function trackConfirmedTasks(ids: string[], remember?: ConfirmChoice) {
  if (!remember) return
  const pending = new Set(ids)
  let success = true
  for (const id of pending) {
    const settle = (ok: boolean) => {
      confirmedTasks.delete(id)
      pending.delete(id)
      if (!ok) success = false
      if (!pending.size && success) void rememberConfirm(remember)
    }
    const task = tasks.value.find((t) => t.id === id)
    const result = notified.get(id)
    if (result !== undefined) settle(result)
    else if (task && !isActive(task)) settle(taskSucceeded(task))
    else confirmedTasks.set(id, settle)
  }
}

function onFinished(t: TaskInfo) {
  if (notified.has(t.id)) return
  const ft = finishText(t)
  const success = t.status === 'done' && !ft?.warn
  notified.set(t.id, success)
  if (ft) showResult(toastTextForTask(t, ft.text), ft.warn)
  confirmedTasks.get(t.id)?.(success)
  for (const h of [...finishedHandlers]) h(t)
}

function apply(t: TaskInfo) {
  const prev = tasks.value.find((x) => x.id === t.id)
  // 任务不会从结束回到进行中：很快做完的任务，推送里的“已完成”可能比请求的返回（adoptTask）先到，
  // 后到的“运行中”快照是旧的，不能盖掉已完成的状态
  if (prev && !isActive(prev) && isActive(t)) return
  const list = prev ? tasks.value.map((x) => (x.id === t.id ? t : x)) : [...tasks.value, t]
  tasks.value = sortTasks(list)
  updateEta(t)
  if (!isActive(t)) {
    onFinished(t)
    if (t.status === 'done' && !tasks.value.some(isActive)) flashCheck()
  }
}

function flashCheck() {
  showCheck.value = true
  if (checkTimer) clearTimeout(checkTimer)
  checkTimer = setTimeout(() => (showCheck.value = false), 2000)
}

async function reload() {
  try {
    const res = await fetch('/api/tasks')
    if (!res.ok) return
    const data = (await res.json()) as { tasks: TaskInfo[] }
    const first = !loaded
    const incoming = data.tasks ?? []
    // 重连期间结束的任务也要提示；首次读取时已结束的任务不提示
    if (first) for (const t of incoming) if (!isActive(t) && !confirmedTasks.has(t.id)) notified.set(t.id, taskSucceeded(t))
    const known = new Set(incoming.map((t) => t.id))
    // 服务器已不再列出的旧任务（被挤出最近列表）本地也丢掉
    tasks.value = sortTasks(incoming)
    for (const id of [...samples.keys()]) if (!known.has(id)) samples.delete(id)
    for (const t of incoming) updateEta(t)
    loaded = true
    for (const t of incoming) if (!isActive(t)) onFinished(t)
  } catch {
    /* 服务器暂时连不上：保持旧状态，重连后会再读 */
  }
}

/** 启动任务状态同步（幂等）：读一次列表，并订阅实时推送 */
export function startTaskSync() {
  if (started) return
  started = true
  subscribeTaskEvents((e) => {
    if (e.type === 'reconnected') void reload()
    else apply(e.task as TaskInfo)
  })
  void reload()
}

/** 任务结束（完成、失败、取消）时回调，用于刷新数据；返回取消函数 */
export function onTaskFinished(fn: (t: TaskInfo) => void): () => void {
  finishedHandlers.add(fn)
  return () => finishedHandlers.delete(fn)
}

/** 发起请求后立即把返回的任务并入本地列表，不等推送 */
export function adoptTask(t: TaskInfo) {
  apply(t)
}

/** 请求取消；失败时抛出错误 */
export async function cancelTask(id: string): Promise<void> {
  const res = await fetch(`/api/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
  if (!res.ok) {
    let msg = ''
    try {
      msg = (await res.json()).error
    } catch { /* 非 JSON */ }
    throw new Error(msg || ui('取消失败（{0}）', res.status))
  }
}

const activeTasks = computed(() => tasks.value.filter(isActive))
const compareTask = computed(() => activeTasks.value.find((t) => t.kind === 'compare'))

/** 整体进度 0–1：把正在进行、已知总数的任务合起来算；没有已知总数时为 null（显示不定进度） */
const overall = computed<number | null>(() => {
  let p = 0
  let n = 0
  for (const t of activeTasks.value) {
    if (t.total > 0) {
      p += Math.min(t.processed, t.total)
      n += t.total
    }
  }
  return n > 0 ? p / n : null
})

const failedUnseen = computed(() => {
  void seenTick.value
  return tasks.value.filter((t) => t.status === 'failed' && !seenFailed.has(t.id))
})

/** 菜单打开：失败的任务算看过了，红点消失 */
export function markFailedSeen() {
  for (const t of tasks.value) if (t.status === 'failed') seenFailed.add(t.id)
  seenTick.value++
  // 只留还在列表里的任务 id，避免越攒越多
  const alive = new Set(tasks.value.map((t) => t.id))
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seenFailed].filter((id) => alive.has(id))))
  } catch { /* 存储不可用时忽略 */ }
}

export function useTasks() {
  return {
    tasks,
    activeTasks,
    compareTask,
    overall,
    etaSec,
    showCheck,
    failedUnseen,
  }
}

// ---------- 显示用的文字 ----------

export const kindName = (k: TaskKind) =>
  k === 'scan'
    ? ui('扫描')
    : k === 'geocode'
      ? ui('查询地名')
      : k === 'thumb'
        ? ui('生成缩略图')
        : k === 'heic'
          ? ui('转换 HEIC')
          : k === 'thumbhash'
            ? ui('补算占位图')
            : k === 'mini-thumb'
              ? ui('生成迷你缩略图')
              : k === 'delete'
                ? ui('删除照片')
                : k === 'compare'
                  ? ui('更新重复与相似分组')
                  : k === 'faces'
                    ? ui('识别人物')
                    : ui('生成预览')

/** 路径太长时在中间省略：保留盘符（或最前面一段）和尽量多的末尾几级，同名文件夹也分得清 */
export function shortenPath(display: string, max = 26): string {
  if (display.length <= max) return display
  const sep = display.includes('\\') ? '\\' : '/'
  const parts = display.split(sep).filter((s, i) => s !== '' || i === 0)
  if (parts.length <= 2) return display
  const head = parts[0]
  const tail: string[] = []
  let len = head.length + sep.length + 1 + sep.length
  for (let i = parts.length - 1; i > 0; i--) {
    if (tail.length && len + parts[i].length + sep.length > max) break
    tail.unshift(parts[i])
    len += parts[i].length + sep.length
  }
  return `${head}${sep}…${sep}${tail.join(sep)}`
}

/** 任务对象的完整路径（按系统习惯显示）；没有对象时为空 */
export function targetPath(t: TaskInfo): string {
  return t.target ? toDisplayPath(t.target) : ''
}

/** 完整标题：「扫描 F:\Photos」，用于悬浮提示和读屏 */
export function taskTitle(t: TaskInfo): string {
  const p = targetPath(t)
  const kind = kindName(t.kind) + (t.status === 'failed' ? ui('失败') : '')
  return p ? `${kind} ${p}` : kind
}

/** 菜单里的一行标题：路径太长时中间省略 */
export function taskTitleShort(t: TaskInfo): string {
  const p = targetPath(t)
  const kind = kindName(t.kind) + (t.status === 'failed' ? ui('失败') : '')
  return p ? `${kind} ${shortenPath(p)}` : kind
}

export function percentOf(t: TaskInfo): number | null {
  return t.total > 0 ? Math.min(100, Math.floor((Math.min(t.processed, t.total) / t.total) * 100)) : null
}

/** 剩余时间的文字；估不准时为空 */
export function etaText(sec: number | null | undefined): string {
  if (sec == null) return ''
  if (sec < 15) return ui('马上完成')
  if (sec < 60) return ui('不到 1 分钟')
  const min = Math.round(sec / 60)
  if (min < 60) return ui('约 {0} 分钟', min)
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? ui('约 {0} 小时 {1} 分钟', h, m) : ui('约 {0} 小时', h)
}

/** 进度文字：排队 / 统计中 / 42% · 约 3 分钟 */
export function progressText(t: TaskInfo, eta: number | null | undefined): string {
  if (t.status === 'queued') return ui('排队中')
  if (t.cancelling) return ui('正在停止…')
  const pct = percentOf(t)
  if (t.kind === 'compare' && t.comparePhase) {
    const stage = {
      files: ui('检查文件'), duplicates: ui('查找重复文件'), digests: ui('核对文件内容'),
      vectors: ui('准备画面比较'), similar: ui('比较画面'),
    }[t.comparePhase]
    return pct === null ? stage : `${stage} ${pct}%`
  }
  if (pct === null) return t.kind === 'scan' ? ui('正在统计文件…') : ui('准备中…')
  const e = etaText(eta)
  return e ? `${pct}% · ${e}` : `${pct}%`
}

// ---------- 取消前的确认 ----------

/** 等待用户确认取消的任务；由全局的 TaskCancelConfirm 显示，齿轮菜单和图库管理共用 */
export const cancelAsk = ref<TaskInfo | null>(null)
export function askCancel(t: TaskInfo) {
  if (!cancelAsk.value && !t.cancelling) cancelAsk.value = t
}

/** 确认框文案：按任务种类、是否已开始区分 */
export function cancelCopy(t: TaskInfo): { title: string; body: string; confirm: string } {
  const queued = t.status === 'queued'
  if (t.kind === 'delete')
    return queued
      ? { title: ui('取消排队的删除？'), body: ui('照片会留在垃圾桶里。'), confirm: ui('移出队列') }
      : { title: ui('停止删除照片？'), body: ui('处理完当前照片后停止。未处理的照片会留在垃圾桶里，已放进 Windows 回收站的文件不会自动恢复。'), confirm: ui('停止删除') }
  if (t.kind === 'compare')
    return queued
      ? { title: ui('取消排队的更新？'), body: ui('分组保持不变。'), confirm: ui('移出队列') }
      : { title: ui('停止更新分组？'), body: ui('分组保持不变，下次扫描后再更新。'), confirm: ui('停止更新') }
  if (t.kind === 'scan')
    return queued
      ? { title: ui('取消排队的扫描？'), body: ui('尚未开始扫描，不会产生任何改动。'), confirm: ui('移出队列') }
      : { title: ui('停止扫描？'), body: ui('已扫入的照片会保留。'), confirm: ui('停止扫描') }
  if (t.kind === 'geocode')
    return queued
      ? { title: ui('取消排队的地名查询？'), body: ui('尚未开始查询，不会消耗额度。'), confirm: ui('移出队列') }
      : { title: ui('停止查询地名？'), body: ui('已查到的地名会保留。'), confirm: ui('停止查询') }
  if (t.kind === 'thumb')
    return queued
      ? { title: ui('取消排队的缩略图生成？'), body: ui('尚未开始处理，移出后可随时重新发起。'), confirm: ui('移出队列') }
      : { title: ui('停止生成缩略图？'), body: ui('已生成的缩略图会保留，可从中断处继续。'), confirm: ui('停止生成') }
  if (t.kind === 'heic')
    return queued
      ? { title: ui('取消排队的 HEIC 转换？'), body: ui('尚未开始转换，移出后可随时重新发起。'), confirm: ui('移出队列') }
      : { title: ui('停止转换 HEIC？'), body: ui('已转换的文件会保留，可从中断处继续。'), confirm: ui('停止转换') }
  if (t.kind === 'mini-thumb')
    return queued
      ? { title: ui('取消排队的迷你缩略图生成？'), body: ui('尚未开始生成，移出后可随时重新发起。'), confirm: ui('移出队列') }
      : { title: ui('停止生成迷你缩略图？'), body: ui('已生成的迷你缩略图会保留，可从中断处继续。'), confirm: ui('停止生成') }
  if (t.kind === 'thumbhash')
    return queued
      ? { title: ui('取消排队的占位图补算？'), body: ui('尚未开始补算，移出后可随时重新发起。'), confirm: ui('移出队列') }
      : { title: ui('停止补算占位图？'), body: ui('已算出的占位图会保留，可从中断处继续。'), confirm: ui('停止补算') }
  if (t.kind === 'faces')
    return { title: ui('暂停识别人物？'), body: ui('已识别的照片会保留，可从中断处继续。'), confirm: ui('暂停') }
  return queued
    ? { title: ui('取消排队的预览生成？'), body: ui('尚未开始生成，移出后可随时重新发起。'), confirm: ui('移出队列') }
    : { title: ui('停止生成预览？'), body: ui('已生成的预览会保留，可从中断处继续。'), confirm: ui('停止生成') }
}
