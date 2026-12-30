import { onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import type { RowsLayout } from './galleryRows'
import { lastAtOrAbove, monthOfDay, readingAt, type Reading } from './readingPosition'

/** 标签离照片露出来的那条线这么近，就算已经读到它 */
const NEAR = 6

/**
 * 画廊当前读到的位置：顶部栏的日期写什么（reading），以及正在看的那一天（day，时间轴和热力图用。
 * 几天共用一行时是第一天，停在折叠起来的年、月上时是它的第一天）。
 * 日期标签的位置取自排版（layout），host 是照片区的元素，不在网页里的标签也算在内。
 * line 是照片在屏幕上露出来的那条线：顶部栏，有条件行时是条件行的下沿。
 * 滚动按 rAF 节流，内容没变时不改动响应式状态。
 */
export function useReadingPosition(groups: Ref<YearGroup[]>, layout: Ref<RowsLayout>, host: Ref<HTMLElement | null>, line: () => number) {
    const reading = shallowRef<Reading | null>(null)
    const day = ref<string | null>(null)
    /** 刚跳到的那一天。还停在原地时就写它，哪怕它的标签还看得见，或和别的几天共用一行 */
    let landed: { day: string; y: number } | null = null
    let raf = 0

    function firstDay(at: Reading) {
        const year = groups.value.find((y) => at.month ? y.months.some((m) => m.fullMonth === at.month) : y.year === at.year)
        return (year?.months.find((m) => m.fullMonth === at.month) ?? year?.months[0])?.days[0]?.fullDate ?? null
    }

    function update() {
        raf = 0
        if (!host.value) return
        const { heads, marks, lead } = layout.value
        const top = host.value.getBoundingClientRect().top - line() - NEAR
        let next = lead
        let at = lead?.day ?? null
        if (landed && Math.abs(window.scrollY - landed.y) < 2) {
            next = { month: monthOfDay(landed.day), day: landed.day }
            at = landed.day
        } else {
            landed = null
            const i = lastAtOrAbove(heads.length, (k) => top + heads[k].top, 0)
            if (i >= 0) {
                const mark = marks[i]
                next = readingAt(mark, top + heads[i].top + heads[i].height <= 0)
                at = mark.kind === 'day' ? mark.key : (mark.day ?? null)
            }
        }
        const cur = reading.value
        if (next?.year !== cur?.year || next?.month !== cur?.month || next?.day !== cur?.day) reading.value = next
        day.value = at ?? (next && firstDay(next))
    }

    function schedule() {
        if (!raf) raf = requestAnimationFrame(update)
    }

    /** 已经滚到这一天 */
    function land(date: string) {
        landed = { day: date, y: window.scrollY }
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

    return { reading, day, land }
}

export type ReadingPosition = ReturnType<typeof useReadingPosition>
