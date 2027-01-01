import { englishLabel, ui } from './uiText'
import { ignoreViewerKey, matchesUndo, shortcutOverlayOpen } from './shortcuts'
import { onScopeDispose, ref, watch } from 'vue'

export type NoticeAction = { label: string; run: () => void | Promise<unknown> }
export type Notice = { id: number; text: string; error: boolean; action?: NoticeAction }

/** 提示按钮的点击和按键共用一次执行。提示替换或消失时，旧按钮随组件卸载。 */
export function noticeButton(props: { action: NoticeAction; disabled?: boolean }) {
  let busy = false
  async function run() {
    if (busy || props.disabled) return
    busy = true
    try { await props.action.run() } finally { busy = false }
  }
  function onKey(e: KeyboardEvent) {
    if (e.repeat || ignoreViewerKey(e) || !matchesUndo(e) || props.disabled) return
    // 提示保留出现时的语言。中途切换语言也按按钮上的字判断。
    if (props.action.label !== '撤销' && props.action.label !== englishLabel('撤销')) return
    // 整页对照和垃圾桶的文件选项没有 dialog / menu 角色。
    if (shortcutOverlayOpen() || document.querySelector('.cv.tool-page, .file-menu .drop, .mode-picker .panel, .help-tip-bubble')) return
    e.preventDefault()
    e.stopImmediatePropagation()
    void run()
  }
  return { run, onKey }
}

/** 一条会自动消失的短提示（加入 / 移出相册后的反馈）；配合 AlbumToast 显示 */
export function useNotice(ms = 3200, actionMs = ms * 2, paused?: () => boolean) {
  const notice = ref<Notice | null>(null)
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let remaining = 0
  let started = 0

  // 重读期间按钮不可用，保留剩余时间；已过期或被替换的操作不能再执行。
  function resume() {
    if (timer !== null || !notice.value) return
    if (remaining <= 0) return clear()
    started = performance.now()
    timer = setTimeout(clear, remaining)
  }
  if (paused) watch(paused, (hold) => {
    if (!notice.value?.action) return
    if (!hold) return resume()
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
      remaining -= performance.now() - started
    }
  }, { flush: 'sync' })

  function clear() {
    if (timer != null) clearTimeout(timer)
    timer = null
    notice.value = null
  }

  function notify(text: string, error = false, action?: NoticeAction) {
    clear()
    const id = ++seq
    const button = action && { label: action.label, run: () => {
      if (notice.value?.id === id && !paused?.()) return action.run()
    } }
    notice.value = { id, text, error, action: button }
    // 错误、带按钮的多留一会儿，方便读完、来得及点
    remaining = action ? actionMs : error ? ms * 2 : ms
    if (!action || !paused?.()) resume()
  }

  onScopeDispose(clear)

  return { notice, notify, clear }
}

// 操作可能在图库窗口关闭或切换页面后才结束。失败保留到手动关闭。
export const results = ref<Notice[]>([])
let resultId = 0
export function showResult(text: string, error = false) {
  const id = ++resultId
  const run = () => { results.value = results.value.filter((item) => item.id !== id) }
  results.value = results.value.filter((item) => item.error && item.text !== text)
  results.value.push({ id, text, error, action: error ? { get label() { return ui('关闭') }, run } : undefined })
  if (!error) setTimeout(run, 6000)
}
