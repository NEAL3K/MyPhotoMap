import { ref, watch, nextTick, onBeforeUnmount, type Ref } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'

/** 阅读线：距视口顶部的距离（px），位于固定顶栏下方一点 */
const READING_LINE = 120

/**
 * 当前正在浏览的月份（fullMonth，如 "2026-09"）。
 *
 * 取「顶边在阅读线及以上的最后一个年/月标题」：
 * - 是月标题 → 该月；
 * - 是年标题（该年已折叠，或正处在年标题与其第一个月标题之间）→ 该年第一个显示的月；
 * - 还没有标题越过阅读线 → 第一个月。
 * 只在 active 为真时监听滚动；滚动按 rAF 节流，月份没变时不改动响应式状态。
 */
export function useBrowsingMonth(groups: Ref<YearGroup[]>, active: Ref<boolean>, deps: Ref<unknown>[]) {
    const month = ref<string | null>(null)
    let raf = 0

    function firstMonthOfYear(year: string): string | null {
        return groups.value.find((y) => y.year === year)?.months[0]?.fullMonth ?? null
    }

    function compute(): string | null {
        const first = groups.value[0]?.months[0]?.fullMonth ?? null
        // 标题在文档中按显示顺序排列，顶边单调递增：越过阅读线就可以停
        const headers = document.querySelectorAll<HTMLElement>('[id^="year-"], [id^="month-"]')
        let hit: HTMLElement | null = null
        for (const el of headers) {
            if (el.getBoundingClientRect().top > READING_LINE) break
            hit = el
        }
        if (!hit) return first
        if (hit.id.startsWith('month-')) return hit.id.slice('month-'.length)
        return firstMonthOfYear(hit.id.slice('year-'.length)) ?? first
    }

    function update() {
        raf = 0
        if (!active.value) return
        const next = compute()
        if (next !== month.value) month.value = next
    }

    function schedule() {
        if (raf || !active.value) return
        raf = requestAnimationFrame(update)
    }

    function attach() {
        window.addEventListener('scroll', schedule, { passive: true })
        window.addEventListener('resize', schedule, { passive: true })
    }

    function detach() {
        window.removeEventListener('scroll', schedule)
        window.removeEventListener('resize', schedule)
        if (raf) cancelAnimationFrame(raf)
        raf = 0
    }

    // 开关：打开时立即算一次（等 DOM 渲染出标题）
    watch(active, (on) => {
        if (on) {
            attach()
            nextTick(schedule)
        } else {
            detach()
        }
    }, { immediate: true })

    // 数据、折叠、排序等变化会改变标题的有无与位置：渲染完成后重新判定
    watch([groups, ...deps], () => nextTick(schedule))

    onBeforeUnmount(detach)

    return month
}
