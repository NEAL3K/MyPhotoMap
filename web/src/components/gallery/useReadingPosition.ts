import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { lastAtOrAbove, monthOfDay, pinnedAt, type Mark, type Pinned } from './readingPosition'

/** 月份侧栏的阅读线在固定行下沿之下这么多：跳转落点（固定行下沿 + 4px）也算到了目标月份 */
const BROWSING_GAP = 8

function markOf(el: HTMLElement): Mark {
    if (!el.id) return { kind: 'row', key: el.dataset.month ?? '' }
    const cut = el.id.indexOf('-')
    return { kind: el.id.slice(0, cut) as Mark['kind'], key: el.id.slice(cut + 1) }
}

/**
 * 画廊当前读到的位置：固定行的月 / 日与推走距离（pinned），以及宽屏侧栏的「当前月份」（browsingMonth）。
 * 固定行的位置与高度以它元素的实际样式为准（el 由固定行组件填入）。
 * 滚动按 rAF 节流，内容没变时不改动响应式状态。
 */
export function useReadingPosition(groups: Ref<YearGroup[]>, deps: Ref<unknown>[]) {
    const el = shallowRef<HTMLElement | null>(null)
    const browsingMonth = ref<string | null>(null)
    const pinned = shallowRef<Pinned>({ month: null, day: null, push: 0, pushAll: false })
    let marks: HTMLElement[] | null = null
    let raf = 0

    /** 固定行顶端与下沿在视口里的位置（px） */
    const pinTop = () => el.value?.offsetTop ?? 0
    const pinBottom = () => (el.value ? el.value.offsetTop + el.value.offsetHeight : 0)

    function update() {
        raf = 0
        const bar = el.value
        if (!bar) return
        marks ??= [...document.querySelectorAll<HTMLElement>('.gallery-content .date-group-header, .gallery-content .packed-labels')]
        const list = marks
        const markAt = (i: number) => markOf(list[i])
        const topOf = (i: number) => list[i].getBoundingClientRect().top

        const next = pinnedAt(list.length, markAt, topOf, bar.offsetTop, bar.offsetHeight)
        const cur = pinned.value
        if (next.month !== cur.month || next.day !== cur.day || next.push !== cur.push || next.pushAll !== cur.pushAll) {
            pinned.value = next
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
    watch([groups, ...deps], () => {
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
    })

    return { el, pinned, browsingMonth, pinTop, pinBottom }
}

export type ReadingPosition = ReturnType<typeof useReadingPosition>
