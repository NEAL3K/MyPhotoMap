import { onMounted, onUnmounted, watch } from 'vue'
import { mutate } from '../utils/albumsApi'
import { allowAi } from './ai'

let sent = false

/** 等路由的内容绘制一帧。切页时让新页面接手，后台窗口由服务端超时兜底。 */
export function useFirstPage(ready: () => boolean) {
  if (sent) return
  let frame = 0
  onMounted(() => {
    const stop = watch(ready, () => {
      cancelAnimationFrame(frame)
      if (!ready()) return
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          stop()
          if (sent) return
          sent = true
          void mutate('POST', '/api/first-page', {}).catch(() => {})
          allowAi()
        })
      })
    }, { immediate: true, flush: 'post' })
  })
  onUnmounted(() => cancelAnimationFrame(frame))
}
