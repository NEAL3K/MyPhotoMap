import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { headerFade, lastAtOrAbove, monthOfDay, pinnedAt, type Mark, type Pinned } from './readingPosition'
import { useMotion } from '../../composables/motion'

/** 月份侧栏的阅读线在固定行下沿之下这么多：跳转落点（固定行下沿 + 4px）也算到了目标月份 */
const BROWSING_GAP = 8

function markOf(el: HTMLElement): Mark {
    if (!el.id) return { kind: 'row', key: el.dataset.month ?? '' }
    const cut = el.id.indexOf('-')
    return { kind: el.id.slice(0, cut) as Mark['kind'], key: el.id.slice(cut + 1) }
}

/**
 * 画廊当前读到的位置：固定行的月 / 日与换到下一个的进度（pinned），以及宽屏侧栏的「当前月份」（browsingMonth）。
 * 固定行的位置与高度以它元素的实际样式为准（el 由固定行组件填入）。
 * 固定行没有实色底，所以正在由固定行代表、或正滑进固定行的原标题在这里调淡，避免重影。
 * 滚动按 rAF 节流，内容没变时不改动响应式状态。
 */
export function useReadingPosition(groups: Ref<YearGroup[]>, deps: Ref<unknown>[]) {
    const el = shallowRef<HTMLElement | null>(null)
    const browsingMonth = ref<string | null>(null)
    const pinned = shallowRef<Pinned>({ month: null, day: null, next: null, progress: 0, whole: false })
    const { isLow } = useMotion()
    let faded: HTMLElement[] = []
    let marks: HTMLElement[] | null = null
    let raf = 0

    /** 固定行顶端与下沿在视口里的位置（px） */
    const pinTop = () => el.value?.offsetTop ?? 0
    const pinBottom = () => (el.value ? el.value.offsetTop + el.value.offsetHeight : 0)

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

        let state = pinnedAt(list.length, markAt, topOf, bar.offsetTop, bar.offsetHeight)
        // 低动效：下一个标题一进固定行就直接换过去，不做位移和淡入淡出
        const swapped = isLow.value && state.next
        if (swapped) state = { ...state.next!, next: null, progress: 0, whole: false }

        const at = lastAtOrAbove(list.length, topOf, bar.offsetTop)
        const dimmed: [HTMLElement, number][] = []
        if (at >= 0 && markAt(at).kind !== 'year') dimmed.push([list[at], 0])
        const coming = list[at + 1]
        if (coming && markAt(at + 1).kind !== 'year') {
            if (swapped) dimmed.push([coming, 0])
            else if (state.progress) dimmed.push([coming, headerFade(state.progress)])
        }
        fade(dimmed)

        const cur = pinned.value
        if (state.month !== cur.month || state.day !== cur.day || state.progress !== cur.progress
            || state.whole !== cur.whole || state.next?.month !== cur.next?.month || state.next?.day !== cur.next?.day) {
            pinned.value = state
        }

        const i = lastAtOrAbove(list.length, topOf, pinBottom() + BROWSING_GAP)
        let month: string | null = null
        if (i >= 0) {
            const mark = markAt(i)
            if (mark.kind === 'day') month = monthOfDay(mark.key)
            else if (mark.kind === 'year') month = groups.value.find((y) => y.year === mark.key)?.months[0]?.fullMonth ?? null
            else month = mark.key
        }
        month ??= groups.value[0]?.months[0]?.fullMonth ?? null
        if (month !== browsingMonth.value) browsingMonth.value = month
    }

    function schedule() {
        if (!raf) raf = requestAnimationFrame(update)
    }

    // 数据、折叠、并排布局等变化会增删标题：渲染完成后重新收集
    watch([groups, isLow, ...deps], () => {
        marks = null
        void nextTick(schedule)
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
        fade([])
    })

    return { el, pinned, browsingMonth, pinTop, pinBottom }
}

export type ReadingPosition = ReturnType<typeof useReadingPosition>
