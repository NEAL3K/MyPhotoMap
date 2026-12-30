import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

/** 元素在屏幕上、页面也没有切到后台时为 true。看不见时用它停下动画 */
export function useOnScreen(target: Ref<Element | null>) {
  const onScreen = ref(false)
  let inside = false
  const update = () => { onScreen.value = inside && !document.hidden }
  let observer: IntersectionObserver | null = null
  onMounted(() => {
    document.addEventListener('visibilitychange', update)
    if (!target.value) return
    observer = new IntersectionObserver((entries) => {
      inside = entries[entries.length - 1].isIntersecting
      update()
    })
    observer.observe(target.value)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', update)
    observer?.disconnect()
  })
  return onScreen
}
