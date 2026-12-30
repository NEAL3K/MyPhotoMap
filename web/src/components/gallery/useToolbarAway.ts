import { onMounted, onUnmounted, ref, type Ref } from 'vue'

/**
 * 滚下去以后的两个状态：
 * - toolbarAway：元素的顶边已经滚到 line（视口里的 y）上面，画廊的筛选栏据此改在日期行下面就地展开
 * - scrolled：页面离开了顶部
 */
export function useToolbarAway(target: Ref<HTMLElement | null>, line = () => 0) {
  const toolbarAway = ref(false)
  const scrolled = ref(false)
  const check = () => {
    scrolled.value = window.scrollY > 24
    if (target.value) toolbarAway.value = target.value.getBoundingClientRect().top < line() - 4
  }
  onMounted(() => {
    check()
    window.addEventListener('scroll', check, { passive: true })
  })
  onUnmounted(() => window.removeEventListener('scroll', check))
  return { toolbarAway, scrolled }
}
