import { onUnmounted, ref } from 'vue'

export type NoticeAction = { label: string; run: () => void }
export type Notice = { id: number; text: string; error: boolean; action?: NoticeAction }

/** 一条会自动消失的短提示（加入 / 移出相册后的反馈）；配合 AlbumToast 显示 */
export function useNotice(ms = 3200) {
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
    // 错误多留一会儿，能撤销的留 10 秒
    timer = window.setTimeout(clear, action ? 10_000 : error ? ms * 2 : ms)
  }

  onUnmounted(() => {
    if (timer != null) clearTimeout(timer)
  })

  return { notice, notify, clear }
}
