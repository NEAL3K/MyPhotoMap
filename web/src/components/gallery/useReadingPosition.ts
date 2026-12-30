import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { headerOpacity, lastAtOrAbove, monthOfDay, pinnedAt, type Mark, type Pinned } from './readingPosition'
import { useMotion } from '../../composables/motion'

/** 侧栏（月份与地图上的日期）的阅读线在固定行下沿之下这么多：跳转落点（固定行下沿 + 4px）也算到了目标月份、目标日期 */
const BROWSING_GAP = 8

function markOf(el: HTMLElement): Mark {
    if (!el.id) return { kind: 'row', key: el.dataset.month ?? '', day: el.dataset.day }
    const cut = el.id.indexOf('-')
    return { kind: el.id.slice(0, cut) as Mark['kind'], key: el.id.slice(cut + 1) }
}

/**
 * 画廊当前读到的位置：日期行的月 / 日与换到下一个的进度（pinned），以及宽屏侧栏的「当前月份」（browsingMonth）
 * 和正在看的那一天（browsingDay：并排行是行里第一天，停在年 / 月标题上为 null）。
 * 日期行的位置与高度以它元素的实际样式为准（el 由日期行组件填入，第一个子元素是日期那一行，下面可能展开着热力图）。
 * 照片从它的下沿露出来，读到哪里也按下沿算；正滑进这条线的原标题在这里调淡，直接改样式，不经过画廊页的重新渲染。
 * 滚动按 rAF 节流，内容没变时不改动响应式状态。
 */
export function useReadingPosition(groups: Ref<YearGroup[]>, deps: Ref<unknown>[]) {
    const el = shallowRef<HTMLElement | null>(null)
    /** 日期行连同展开的热力图的高度，画廊页按它让出位置 */
    const height = ref(36)
    const browsingMonth = ref<string | null>(null)
    const browsingDay = ref<string | null>(null)
    const pinned = shallowRef<Pinned>({ month: null, day: null, next: null, progress: 0 })
    const { isLow } = useMotion()
    let faded: HTMLElement[] = []
    let marks: HTMLElement[] | null = null
    let raf = 0

    /** 换日期的那一段在视口里的上下沿（px）：下沿是照片露出来的地方，高度等于日期那一行 */
    const rowHeight = () => (el.value?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0
    const pinBottom = () => (el.value ? el.value.offsetTop + el.value.offsetHeight : 0)
    const pinTop = () => pinBottom() - rowHeight()

    /** 调淡原标题；看不见时也不接受点击。键盘正聚焦着的保持可见 */
    function fade(next: [HTMLElement, number][]) {
        for (const node of faded) {
            node.style.opacity = ''
            node.style.pointerEvents = ''
        }
        faded = []
        for (const [node, opacity] of next) {
            if (opacity >= 1 || node.matches(':focus-visible')) continue
            node.style.opacity = String(opacity)
            if (!opacity) node.style.pointerEvents = 'none'
            faded.push(node)
        }
    }

    function update() {
        raf = 0
        const bar = el.value
        if (!bar) return
        marks ??= [...document.querySelectorAll<HTMLElement>('.gallery-content .date-group-header, .gallery-content .packed-labels')]
        const list = marks
        const markAt = (i: number) => markOf(list[i])
        const topOf = (i: number) => list[i].getBoundingClientRect().top

        const top = pinTop()
        const line = pinBottom()
        let state = pinnedAt(list.length, markAt, topOf, top, line - top)
        // 低动效：下一个标题一进固定行就直接换过去，不做位移和淡入淡出
        const swapped = isLow.value && state.next
        if (swapped) state = { ...state.next!, next: null, progress: 0 }

        const at = lastAtOrAbove(list.length, topOf, top)
        const dimmed: [HTMLElement, number][] = []
        if (at >= 0) dimmed.push([list[at], 0])
        for (let j = at + 1; j < list.length; j++) {
            const y = topOf(j)
            if (y >= line) break
            dimmed.push([list[j], swapped && j === at + 1 ? 0 : headerOpacity(y, line)])
        }
        fade(dimmed)

        const cur = pinned.value
        if (state.month !== cur.month || state.day !== cur.day || state.progress !== cur.progress
            || state.year !== cur.year || state.next?.year !== cur.next?.year
            || state.next?.month !== cur.next?.month || state.next?.day !== cur.next?.day) {
            pinned.value = state
        }

        const i = lastAtOrAbove(list.length, topOf, line + BROWSING_GAP)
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

    // 数据、折叠、并排布局等变化会增删标题：渲染完成后重新收集
    watch([groups, isLow, ...deps], () => {
        marks = null
        void nextTick(schedule)
    }, { flush: 'post' })

    // 展开筛选条或热力图后重新判定阅读位置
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
        marks = null
        void nextTick(schedule)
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
