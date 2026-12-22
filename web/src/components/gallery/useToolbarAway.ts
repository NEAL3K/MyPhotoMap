import { onMounted, onUnmounted, ref, type Ref } from 'vue'

/** 顶栏高度：工具栏滚到它下面就算看不见了（与 RulerNav / FilmStripNav 的高度一致） */
const NAV_HEIGHT = 76

/**
 * 画廊滚下去以后的两个状态：
 * - toolbarAway：工具栏整条滚出屏幕（到了顶栏下面），改用固定图标
 * - scrolled：页面离开了顶部，照片开始从导航下面经过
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
        toolbarAway.value = !e.isIntersecting && e.boundingClientRect.top < NAV_HEIGHT
      },
      { rootMargin: `-${NAV_HEIGHT}px 0px 0px 0px` },
    )
    observer.observe(toolbar.value)
  })

  onUnmounted(() => {
    window.removeEventListener('scroll', onScroll)
    observer?.disconnect()
  })

  return { toolbarAway, scrolled }
}
