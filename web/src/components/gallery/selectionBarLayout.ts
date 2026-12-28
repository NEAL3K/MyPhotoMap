import { ref, shallowRef, watch, type Ref } from 'vue'

// 画廊和垃圾桶共用一条选择栏。齿轮在路由视图外，只在栏显示期间需要知道它的位置。
export const selectionBar = shallowRef<HTMLElement>()

export function selectionClearance(
  bar: Pick<DOMRect, 'left' | 'height'>,
  gear: Pick<DOMRect, 'right' | 'height'>,
  barBottom: number,
) {
  // 按实际横向交集判断，避免把按钮数、文案长度和换行断点再算一遍。
  if (bar.left >= gear.right) return null
  // 用 CSS bottom 和整条栏的高度，避免把进出动画的 translateY 算进去。
  const gearBottom = Math.ceil(barBottom + bar.height) + 12
  return { gearBottom, pageBottom: gearBottom + gear.height + 16 }
}

export function useGearBottom(settings: Ref<HTMLElement | undefined>) {
  const bottom = ref<number | null>(null)
  watch([selectionBar, settings], ([bar, gear], _, onCleanup) => {
    const page = bar?.parentElement
    if (!bar || !page || !gear) return

    const measure = () => {
      const gap = selectionClearance(
        bar.getBoundingClientRect(), gear.getBoundingClientRect(), parseFloat(getComputedStyle(bar).bottom),
      )
      bottom.value = gap?.gearBottom ?? null
      // 让最后一排照片能滚过上移后的齿轮，离开选择模式时恢复页面原有的留白。
      if (gap) page.style.setProperty('--selection-clearance', gap.pageBottom + 'px')
      else page.style.removeProperty('--selection-clearance')
    }
    const observer = new ResizeObserver(measure)
    observer.observe(bar, { box: 'border-box' })
    // 横竖屏切换时，即使操作条尺寸不变，居中后与齿轮的横向距离也可能改变。
    observer.observe(document.documentElement)
    measure()
    onCleanup(() => {
      observer.disconnect()
      bottom.value = null
      page.style.removeProperty('--selection-clearance')
    })
  }, { flush: 'post' })
  return bottom
}
