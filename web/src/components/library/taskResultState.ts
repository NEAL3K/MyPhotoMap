/**
 * 图库窗口内后台任务结果的纯状态逻辑（不含 Vue 依赖，便于单元测试直接校验）。
 * 规则对照 Issue #130：
 * - 窗口关着或任务没有 target：不在这里处理，交给齿轮旁的 toast；
 * - 窗口开着且正在看该图库：详情顶部显示原文（不加图库名）；
 * - 窗口开着且正在看「全部图库」：顶部显示「<图库名> <原文>」；
 * - 窗口开着但正在看别的图库 / 添加 / 重定位：左侧列表该图库名字后亮小圆点，切过去时显示并消点；
 * - 正常结果：用户看到后 6 秒淡出（不因来回切换重新计时）；
 * - 警告结果：一直留着，直到点 ✕ 或这个图库开始下一个任务；
 * - 同一图库有新结果：新的替换旧的。
 */

export const WINDOW_RESULT_AUTO_HIDE_MS = 6000

export interface TaskResultEntry {
  /** 单调递增序号，供 Transition :key 使用 */
  id: number
  /** 任务 id */
  taskId: string
  /** 归一化后的图库键（与 LibraryDialog 的 normRoot 同规则） */
  key: string
  /** 原始 target */
  target: string
  /** finishText 返回的原文（不带图库名） */
  text: string
  /** finishText 返回的 warn */
  warn: boolean
  /** 尚未被用户看到：左侧图库列表显示小圆点 */
  unread: boolean
  /** 正常结果的 6 秒消失定时器是否已启动 */
  timerStarted: boolean
}

export interface LibraryViewState {
  open: boolean
  batchOpen: boolean
  adding: boolean
  relocating: boolean
  selKey: string | null
}

export interface TaskResultInput {
  taskId: string
  target: string
  text: string
  warn: boolean
}

export interface TaskResultStoreDeps {
  /** 复用 LibraryDialog 现有的 normRoot，避免另写一套路径比较 */
  normRoot: (r: string | null) => string
  /** 调度定时器的实现（测试可注入假时钟） */
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
  /** 状态变化回调（用于驱动 Vue 响应式更新） */
  onChange?: (items: TaskResultEntry[]) => void
}

export function createTaskResultStore(deps: TaskResultStoreDeps) {
  const norm = deps.normRoot
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h))
  const items = new Map<string, TaskResultEntry>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let seq = 0

  function emit() {
    if (!deps.onChange) return
    deps.onChange([...items.values()].map((it) => ({ ...it })))
  }

  function stopTimer(key: string) {
    const t = timers.get(key)
    if (t !== undefined) {
      clearTimer(t)
      timers.delete(key)
    }
  }

  function isEntryVisible(entry: TaskResultEntry, view: LibraryViewState): boolean {
    if (!view.open) return false
    if (view.batchOpen) return true
    if (view.adding || view.relocating) return false
    return view.selKey !== null && norm(view.selKey) === entry.key
  }

  function startAutoHide(entry: TaskResultEntry) {
    if (entry.warn || entry.timerStarted) return
    entry.timerStarted = true
    stopTimer(entry.key)
    const id = entry.id
    const key = entry.key
    const handle = setTimer(() => {
      const cur = items.get(key)
      if (!cur || cur.id !== id) return
      timers.delete(key)
      items.delete(key)
      emit()
    }, WINDOW_RESULT_AUTO_HIDE_MS)
    timers.set(key, handle)
  }

  /**
   * 记录一条已完成（或已取消）的任务结果。
   * 返回 true 表示窗口已接管，不再弹齿轮旁 toast。
   */
  function record(input: TaskResultInput, view: LibraryViewState): boolean {
    if (!view.open || !input.target) return false
    const key = norm(input.target)
    stopTimer(key)
    const entry: TaskResultEntry = {
      id: ++seq,
      taskId: input.taskId,
      key,
      target: input.target,
      text: input.text,
      warn: input.warn,
      unread: true,
      timerStarted: false,
    }
    items.set(key, entry)
    if (isEntryVisible(entry, view)) {
      entry.unread = false
      startAutoHide(entry)
    }
    emit()
    return true
  }

  /** 视图状态变化后调用：当前可见的未读结果消点，正常结果开始 6 秒倒计时 */
  function markVisibleSeen(view: LibraryViewState): boolean {
    if (!view.open) return false
    let changed = false
    for (const entry of items.values()) {
      if (!isEntryVisible(entry, view)) continue
      if (entry.unread) {
        entry.unread = false
        changed = true
      }
      if (!entry.warn && !entry.timerStarted) {
        startAutoHide(entry)
        changed = true
      }
    }
    if (changed) emit()
    return changed
  }

  /** 手动点击 ✕ 关闭指定图库的结果 */
  function dismissByKey(key: string): boolean {
    const k = norm(key)
    if (!items.has(k)) return false
    stopTimer(k)
    items.delete(k)
    emit()
    return true
  }

  /** 某个图库开始了新任务：清除它之前的提示（含常驻警告） */
  function clearForTarget(target: string | null): boolean {
    if (!target) return false
    return dismissByKey(target)
  }

  /** 窗口关闭或卸载时清空所有窗口内结果和定时器 */
  function clearAll(): void {
    if (!items.size && !timers.size) return
    for (const t of timers.values()) clearTimer(t)
    timers.clear()
    items.clear()
    emit()
  }

  function list(): TaskResultEntry[] {
    return [...items.values()].map((it) => ({ ...it }))
  }

  function getForRoot(root: string | null): TaskResultEntry | null {
    if (root === null) return null
    const hit = items.get(norm(root))
    return hit ? { ...hit } : null
  }

  function hasUnread(root: string | null): boolean {
    if (root === null) return false
    return !!items.get(norm(root))?.unread
  }

  return {
    record,
    markVisibleSeen,
    dismissByKey,
    clearForTarget,
    clearAll,
    list,
    getForRoot,
    hasUnread,
  }
}
