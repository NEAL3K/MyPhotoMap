import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { UNKNOWN_YEAR, type YearGroup } from '../../utils/groupPhotosByDate'
import type { RowsLayout } from './galleryRows'
import { lastAtOrAbove, readingAt, timelineDot, type DotStop, type Mark, type Reading } from './readingPosition'
import { timelineScale } from './timeline'

/** 标签离照片露出来的那条线这么近，就算已经读到它 */
const NEAR = 6

/**
 * 画廊当前读到的位置：顶部栏的日期写什么（reading），以及正在看的那一天（day，时间轴和热力图用。
 * 停在折叠起来的年、月上时是它的第一天），时间轴的换算（scale）和圆点的位置（dot，0 到 1）。
 * 日期标签的位置取自排版（layout），host 是照片区的元素，不在网页里的标签也算在内。
 * line 是照片在屏幕上露出来的那条线：顶部栏，有条件行时是条件行的下沿。
 * 滚动按 rAF 节流，内容没变时不改动响应式状态。
 */
export function useReadingPosition(groups: Ref<YearGroup[]>, layout: Ref<RowsLayout>, host: Ref<HTMLElement | null>, line: () => number) {
    const reading = shallowRef<Reading | null>(null)
    const day = ref<string | null>(null)
    const scale = computed(() => timelineScale(groups.value
        .filter((y) => y.year !== UNKNOWN_YEAR)
        .flatMap((y) => y.months.flatMap((m) => m.days.map((d) => d.fullDate)))))
    const dot = ref(0)
    /** 刚跳到的标签，和它当时在屏幕上的顶端。还停在原地时就算读到它，后面的照片不够一屏、滚不到顶部栏下面时也是 */
    let landed: { mark: Mark; top: number; named: boolean } | null = null
    /** 停在刚跳到的标签上，但下面的照片太少，它没能滚到顶部栏下面。换条件的当时排版已经是新的，所以提前记下 */
    let low = false
    let raf = 0

    function firstDay(at: Reading) {
        const year = groups.value.find((y) => at.month ? y.months.some((m) => m.fullMonth === at.month) : y.year === at.year)
        return (year?.months.find((m) => m.fullMonth === at.month) ?? year?.months[0])?.days[0]?.fullDate ?? null
    }

    /** 日期 → 在时间轴上的位置 */
    const places = computed(() => new Map(scale.value?.dates.map((date, i) => [date, scale.value!.positions[i]])))
    // 没有拍摄日期的照片排在最后，不在时间轴上，按最下面算
    const placeOf = (mark: Mark) =>
        places.value.get((mark.kind === 'day' ? mark.key : firstDay(mark.kind === 'month' ? { month: mark.key, day: null } : { year: mark.key, month: null, day: null })) ?? '') ?? 1
    const stops = computed<DotStop[]>(() => {
        const { heads, marks, height } = layout.value
        return [{ top: 0, at: 0 }, ...heads.map((head, i) => ({ top: head.top, at: placeOf(marks[i]) })), { top: height, at: 1 }]
    })

    function update() {
        raf = 0
        if (!host.value) return
        const { heads, marks, lead } = layout.value
        const shown = line() - host.value.getBoundingClientRect().top
        const top = -shown - NEAR
        const i = lastAtOrAbove(heads.length, (k) => top + heads[k].top, 0)
        let mark: Mark | null = i >= 0 ? marks[i] : lead?.day ? { kind: 'day', key: lead.day } : null
        let next = i >= 0 ? readingAt(marks[i], top + heads[i].top + heads[i].height <= 0) : lead
        const range = document.documentElement.scrollHeight - window.innerHeight
        let place = timelineDot(stops.value, shown, Math.max(0, range - window.scrollY), range, window.innerHeight)
        if (!staying()) landed = null
        else if (landed && (landed.named || landed.mark.key !== mark?.key)) {
            mark = landed.mark
            next = readingAt(mark, true)
            place = placeOf(mark)
        }
        dot.value = place
        low = !!landed && landed.top > line() + NEAR
        const at = mark?.kind === 'day' ? mark.key : null
        const cur = reading.value
        if (next?.year !== cur?.year || next?.month !== cur?.month || next?.day !== cur?.day) reading.value = next
        day.value = at ?? (next && firstDay(next))
    }

    function schedule() {
        if (!raf) raf = requestAnimationFrame(update)
    }

    /** 标签在屏幕上的顶端 */
    function screenTop(mark: Mark) {
        const top = layout.value.tops.get(`${mark.kind}-${mark.key}`)
        return top === undefined || !host.value ? null : host.value.getBoundingClientRect().top + top
    }
    /** 刚跳到的标签还停在原地 */
    function staying() {
        const top = landed && screenTop(landed.mark)
        return top !== null && Math.abs(top - landed!.top) < 2
    }

    /** 已经跳到这个标签。named：写出这一天，哪怕它的标签还看得见 */
    function land(mark: Mark, named: boolean) {
        const top = screenTop(mark)
        if (top === null) return
        landed = { mark, top, named }
        schedule()
    }
    /** 不再停在刚跳到的标签上，按页面位置算 */
    function leave() {
        landed = null
        schedule()
    }

    // 数据、折叠、宽度、照片大小变化后重新判定
    watch(layout, schedule, { flush: 'post' })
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
    })

    return { reading, day, scale, dot, land, leave, landedLow: () => low }
}

export type ReadingPosition = ReturnType<typeof useReadingPosition>
