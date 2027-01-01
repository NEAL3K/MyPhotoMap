import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { nextRange, type CardRange } from './cardWindow'
import { EMPTY_LAYOUT, partRows, rowTarget, type Part, type RowsLayout } from './galleryRows'
import { findPhotoCard, peekItems, type PeekItem } from './photoPeek'

/**
 * 在一个框里滚动的等高行照片（某个人的照片、选片夹、地点、换封面）。排法和画廊一样，结果交给 PhotoRows。
 * 只在宽度变化时重排：框的高度变了只多放或少放几行。
 */
export function useScrollRows(source: {
    /** 滚动的框 */
    scroller: Ref<HTMLElement | null | undefined>
    parts: Ref<Part[]>
    /** 行高 */
    target: number
    /** 每段标题的高度，0 是没有标题 */
    head: number
}) {
    /** 照片区的元素，由 PhotoRows 填入 */
    const host = shallowRef<HTMLElement | null>(null)
    const width = ref(0)
    const viewport = ref(window.innerWidth)
    const layout = computed<RowsLayout>(() => width.value
        ? partRows(source.parts.value, { width: width.value, target: rowTarget(source.target, viewport.value), head: source.head })
        : EMPTY_LAYOUT)

    const range = shallowRef<CardRange>([0, 0])
    function updateRange() {
        const box = source.scroller.value
        if (!box || !host.value) return
        const top = host.value.getBoundingClientRect().top - box.getBoundingClientRect().top
        range.value = nextRange(range.value, top, box.clientHeight, layout.value.height)
    }
    watch(layout, updateRange, { flush: 'post' })

    let observer: ResizeObserver | null = null
    function measure() {
        viewport.value = window.innerWidth
        const w = host.value?.clientWidth ?? 0
        if (w && w !== width.value) width.value = w
        updateRange()
    }
    function stop() {
        observer?.disconnect()
        observer = null
    }
    function start(box: HTMLElement | null | undefined, _: unknown, onCleanup: (fn: () => void) => void) {
        stop()
        if (!box || !host.value) return
        box.addEventListener('scroll', updateRange, { passive: true })
        onCleanup(() => box.removeEventListener('scroll', updateRange))
        observer = new ResizeObserver(measure)
        observer.observe(box)
        observer.observe(host.value)
        measure()
    }
    onMounted(() => void nextTick(measure))
    watch([source.scroller, host], ([box], prev, onCleanup) => start(box, prev, onCleanup), { flush: 'post' })
    onBeforeUnmount(stop)

    /** 从头看：换了一批照片时用 */
    function toTop() {
        source.scroller.value?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    }
    /** 滚到能看见这张照片为止，返回它在不在；照片放好以后才返回 */
    async function reveal(id: string, options?: { part?: string; center?: boolean }) {
        const box = source.scroller.value
        const cell = layout.value.rows.flatMap((row) => row.cells).find((c) =>
            c.card.photo.id === id && (options?.part === undefined || c.part === options.part))
        if (!box || !cell) return false
        if (options?.center && host.value) {
            // 收回到屏幕外的照片时，按照片区的实际起点算，包含滚动框的内边距。
            const top = host.value.getBoundingClientRect().top - box.getBoundingClientRect().top + cell.top
            if (top < 0 || top + cell.height > box.clientHeight) box.scrollTop += top + (cell.height - box.clientHeight) / 2
        } else if (cell.top < box.scrollTop) box.scrollTop = cell.top
        else if (cell.top + cell.height > box.scrollTop + box.clientHeight) box.scrollTop = cell.top + cell.height - box.clientHeight
        updateRange()
        await nextTick()
        return true
    }
    const peek = {
        items: () => peekItems(layout.value),
        async reveal({ photo, part }: PeekItem) {
            return await reveal(photo.id, { part, center: true }) ? findPhotoCard(host.value, photo.id, part) : null
        },
    }
    return { host, layout, range, toTop, reveal, peek }
}
