import { nextTick, watch, type Ref } from 'vue'

/** 记住每一份内容滚到哪里：换一份再换回来，停在原来的位置 */
export function useKeptScroll(el: Ref<HTMLElement | null>, key: () => string) {
  const kept = new Map<string, number>()
  watch(key, () => void nextTick(() => {
    if (el.value) el.value.scrollTop = kept.get(key()) ?? 0
  }), { flush: 'post' })
  return () => {
    if (el.value) kept.set(key(), el.value.scrollTop)
  }
}
