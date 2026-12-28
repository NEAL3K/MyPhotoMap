import { nextTick, onActivated, watch, type Ref } from 'vue'

/** 记住每一份内容滚到哪里：换一份再换回来、切到别的人物再回来，停在原来的位置 */
export function useKeptScroll(el: Ref<HTMLElement | null>, key: () => string) {
  const kept = new Map<string, number>()
  const restore = () => void nextTick(() => {
    if (el.value) el.value.scrollTop = kept.get(key()) ?? 0
  })
  watch(key, restore, { flush: 'post' })
  onActivated(restore)
  return () => {
    if (el.value) kept.set(key(), el.value.scrollTop)
  }
}
