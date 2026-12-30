import { onBeforeUnmount, onMounted } from 'vue'
import { monthOfDay } from './readingPosition'

/** 并排日期的标签也有 day-id。分组折叠时，停在仍可见的上级标题。 */
function targetTop(date: string) {
    const month = monthOfDay(date)
    const el = document.getElementById('day-' + date)
        ?? document.getElementById('month-' + month)
        ?? document.getElementById('year-' + month.split('-')[0])
    if (!el) return null
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
    const max = document.documentElement.scrollHeight - window.innerHeight
    return Math.max(0, Math.min(max, window.scrollY + el.getBoundingClientRect().top - margin))
}

/** 时间轴和热力图共用。分组懒加载会改变高度，跳转后待标题位置稳定再停止校正。 */
export function useDateJump() {
    let frame = 0
    function cancel() {
        cancelAnimationFrame(frame)
        frame = 0
    }
    const interrupts = ['wheel', 'pointerdown', 'keydown']
    onMounted(() => {
        for (const type of interrupts) window.addEventListener(type, cancel, { capture: true, passive: true })
    })
    onBeforeUnmount(() => {
        for (const type of interrupts) window.removeEventListener(type, cancel, true)
        cancel()
    })
    return function jump(date: string) {
        cancel()
        const start = performance.now()
        let stable = 0
        function align() {
            const top = targetTop(date)
            if (top === null) return
            if (Math.abs(top - window.scrollY) <= 1.5) stable++
            else {
                stable = 0
                window.scrollTo({ top, behavior: 'instant' })
            }
            if (stable < 2 && performance.now() - start < 300) frame = requestAnimationFrame(align)
        }
        align()
    }
}
