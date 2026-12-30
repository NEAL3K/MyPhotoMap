import { onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import type { RowsLayout } from './galleryRows'
import { headerOpacity, lastAtOrAbove, monthOfDay, pinnedAt, type Pinned } from './readingPosition'
import { useMotion } from '../../composables/motion'

/** 时间轴的阅读线在固定行下沿之下这么多：跳转后标签停在固定行下沿，也算到了目标月份、目标日期 */
const BROWSING_GAP = 8

/**
 * 画廊当前读到的位置：日期行的月 / 日与换到下一个的进度（pinned），以及时间轴用的当前月份（browsingMonth）
 * 和正在看的那一天（browsingDay：几天共用一行时是第一天，停在折叠起来的年、月上为 null）。
 * 日期标签的位置取自排版（layout），host 是照片区的元素，不在网页里的标签也算在内。
 * 日期行的位置与高度以它元素的实际样式为准（el 由日期行组件填入，第一个子元素是日期那一行，下面可能展开着热力图）。
 * 照片从它的下沿露出来，读到哪里也按下沿算；正滑进这条线的原标题在这里调淡，直接改样式，不经过画廊页的重新渲染。
 * below 是日期行下面还固定着的内容（筛选条件）的高度，照片从它的下沿露出来。
 * 滚动按 rAF 节流，内容没变时不改动响应式状态。
 */
export function useReadingPosition(groups: Ref<YearGroup[]>, layout: Ref<RowsLayout>, host: Ref<HTMLElement | null>, below: Ref<number>) {
    const el = shallowRef<HTMLElement | null>(null)
    /** 日期行连同展开的热力图的高度，画廊页按它让出位置 */
    const height = ref(36)
    const browsingMonth = ref<string | null>(null)
    const browsingDay = ref<string | null>(null)
    const pinned = shallowRef<Pinned>({ month: null, day: null, next: null, progress: 0 })
    const { isLow } = useMotion()
    let faded: HTMLElement[] = []
    let raf = 0

    /** 换日期的那一段在视口里的上下沿（px）：下沿是照片露出来的地方，高度等于日期那一行 */
    const rowHeight = () => (el.value?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0
    const pinBottom = () => (el.value ? el.value.offsetTop + el.value.offsetHeight + below.value : 0)
    const pinTop = () => pinBottom() - rowHeight()

    /** 调淡原标题；看不见时也不接受点击。键盘正聚焦着的保持可见 */
    function fade(next: [HTMLElement, number][]) {
        for (const node of faded) {
            node.style.opacity = ''
            node.style.pointerEvents = ''
        }
        faded = []
        for (const [node, opacity] of next) {
            if (opacity >= 1 || node.querySelector(':focus-visible')) continue
            node.style.opacity = String(opacity)
            if (!opacity) node.style.pointerEvents = 'none'
            faded.push(node)
        }
    }

    function update() {
        raf = 0
        const bar = el.value
        if (!bar || !host.value) return
        const { heads, marks } = layout.value
        const hostTop = host.value.getBoundingClientRect().top
        const markAt = (i: number) => marks[i]
        const topOf = (i: number) => hostTop + heads[i].top

        const top = pinTop()
        const line = pinBottom()
        let state = pinnedAt(heads.length, markAt, topOf, top, line - top)
        // 低动效：下一个标题一进固定行就直接换过去，不做位移和淡入淡出
        const swapped = isLow.value && state.next
        if (swapped) state = { ...state.next!, next: null, progress: 0 }

        const at = lastAtOrAbove(heads.length, topOf, top)
        const dimmed: [HTMLElement, number][] = []
        const dim = (i: number, opacity: number) => {
            const node = host.value?.querySelector<HTMLElement>(`[data-head="${i}"]`)
            if (node) dimmed.push([node, opacity])
        }
        if (at >= 0) dim(at, 0)
        for (let j = at + 1; j < heads.length; j++) {
            const y = topOf(j)
            if (y >= line) break
            dim(j, swapped && j === at + 1 ? 0 : headerOpacity(y, line))
        }
        fade(dimmed)

        const cur = pinned.value
        if (state.month !== cur.month || state.day !== cur.day || state.progress !== cur.progress
            || state.year !== cur.year || state.next?.year !== cur.next?.year
            || state.next?.month !== cur.next?.month || state.next?.day !== cur.next?.day) {
            pinned.value = state
        }

        const i = lastAtOrAbove(heads.length, topOf, line + BROWSING_GAP)
        let month: string | null = null
        let day: string | null = null
        if (i >= 0) {
            const mark = markAt(i)
            day = mark.kind === 'day' ? mark.key : (mark.day ?? null)
            if (mark.kind === 'day') month = monthOfDay(mark.key)
            else if (mark.kind === 'year') month = groups.value.find((y) => y.year === mark.key)?.months[0]?.fullMonth ?? null
            else month = mark.key
        }
        month ??= groups.value[0]?.months[0]?.fullMonth ?? null
        if (month !== browsingMonth.value) browsingMonth.value = month
        if (day !== browsingDay.value) browsingDay.value = day
    }

    function schedule() {
        if (!raf) raf = requestAnimationFrame(update)
    }

    // 数据、折叠、宽度、照片大小变化后重新判定
    watch([layout, isLow, below], schedule, { flush: 'post' })

    // 展开热力图后重新判定阅读位置
    let resized: ResizeObserver | null = null
    watch(el, (bar) => {
        resized?.disconnect()
        if (!bar?.parentElement) return
        resized = new ResizeObserver(() => {
            height.value = bar.offsetHeight
            schedule()
        })
        resized.observe(bar)
        resized.observe(bar.parentElement)
    }, { flush: 'post' })
    onMounted(() => {
        window.addEventListener('scroll', schedule, { passive: true })
        window.addEventListener('resize', schedule, { passive: true })
        schedule()
    })
    onBeforeUnmount(() => {
        window.removeEventListener('scroll', schedule)
        window.removeEventListener('resize', schedule)
        if (raf) cancelAnimationFrame(raf)
        raf = 0
        resized?.disconnect()
        fade([])
    })

    return { el, height, pinned, browsingMonth, browsingDay, pinTop, pinBottom }
}

export type ReadingPosition = ReturnType<typeof useReadingPosition>
