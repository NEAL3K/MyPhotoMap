import { onMounted, onUnmounted, ref, type Ref } from 'vue'

/**
 * 画廊滚下去以后的两个状态：
 * - toolbarAway：工具栏整条滚出屏幕，改用固定图标
 * - scrolled：页面离开了顶部
 */
export function useToolbarAway(toolbar: Ref<HTMLElement | null>) {
  const toolbarAway = ref(false)
  const scrolled = ref(false)
  let observer: IntersectionObserver | null = null

  const onScroll = () => {
    scrolled.value = window.scrollY > 24
  }

  onMounted(() => {
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    if (!toolbar.value) return
    observer = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1]
        toolbarAway.value = !e.isIntersecting && e.boundingClientRect.top < 0
      },
    )
    observer.observe(toolbar.value)
  })

  onUnmounted(() => {
    window.removeEventListener('scroll', onScroll)
    observer?.disconnect()
  })

  return { toolbarAway, scrolled }
}
