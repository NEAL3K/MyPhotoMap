import { ui } from './uiText'
import { onUnmounted, ref } from 'vue'

export type NoticeAction = { label: string; run: () => void }
export type Notice = { id: number; text: string; error: boolean; action?: NoticeAction }

/** 一条会自动消失的短提示（加入 / 移出相册后的反馈）；配合 AlbumToast 显示 */
export function useNotice(ms = 3200, actionMs = ms * 2) {
  const notice = ref<Notice | null>(null)
  let seq = 0
  let timer: number | null = null

  function clear() {
    if (timer != null) clearTimeout(timer)
    timer = null
    notice.value = null
  }

  function notify(text: string, error = false, action?: NoticeAction) {
    if (timer != null) clearTimeout(timer)
    notice.value = { id: ++seq, text, error, action }
    // 错误、带按钮的多留一会儿，方便读完、来得及点
    timer = window.setTimeout(clear, action ? actionMs : error ? ms * 2 : ms)
  }

  onUnmounted(() => {
    if (timer != null) clearTimeout(timer)
  })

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
