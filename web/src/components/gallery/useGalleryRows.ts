import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { PhotoCard, YearGroup } from '../../utils/groupPhotosByDate'
import { nextRange, type CardRange } from './cardWindow'
import { dateRows, EMPTY_LAYOUT, firstBelow, flatRows, partRows, rowMetrics, type Cell, type Part, type PhotoSize, type RowsLayout } from './galleryRows'
import { monthOfDay, type Mark } from './readingPosition'

const SIZE_KEY = 'gallery.photo-size'
function savedSize(): PhotoSize {
    try {
        const v = localStorage.getItem(SIZE_KEY)
        if (v === 's' || v === 'm' || v === 'l') return v
    } catch { /* 本地存储不可用时用默认值 */ }
    return 'm'
}
/** 照片大小，记住上次选的 */
const size = ref(savedSize())
watch(size, (v) => {
    try { localStorage.setItem(SIZE_KEY, v) } catch { /* 只在本次浏览生效 */ }
})

/** 照片区的宽度（px），0 表示还没量过。离开画廊再回来时，第一次渲染就能排好 */
const width = ref(0)

/** 在屏幕上的位置 */
export interface ScreenBox {
    top: number
    height: number
}

/**
 * 画廊照片区的排版和滚动：算出每张照片的位置，决定哪些放进网页，并在排版变化时保持正在看的照片不动。
 * 位置全部来自算好的排版，不在网页里的照片和日期也能定位。
 */
export function useGalleryRows(source: {
    /** 按日期分组。按相似程度排列时用 cards，综合搜索用 parts */
    groups: Ref<YearGroup[]>
    cards: Ref<PhotoCard[] | null>
    parts: Ref<Part[] | null>
    isCollapsed: (id: string) => boolean
    /** 照片从屏幕上的哪条线开始露出来（顶部栏或条件行的下沿） */
    line: () => number
}) {
    /** 照片区的元素，由 PhotoRows 填入 */
    const host = shallowRef<HTMLElement | null>(null)
    const viewport = ref(window.innerWidth)

    const layout = computed<RowsLayout>(() => {
        if (!width.value) return EMPTY_LAYOUT
        const m = rowMetrics(width.value, viewport.value, size.value)
        if (source.parts.value) return partRows(source.parts.value, m)
        return source.cards.value ? flatRows(source.cards.value, m) : dateRows(source.groups.value, m, source.isCollapsed)
    })
    const cells = computed(() => {
        const map = new Map<string, Cell[]>()
        for (const row of layout.value.rows) for (const cell of row.cells) {
            const same = map.get(cell.card.photo.id)
            if (same) same.push(cell)
            else map.set(cell.card.photo.id, [cell])
        }
        return map
    })

    const hostTop = () => host.value?.getBoundingClientRect().top ?? 0

    /** 放进网页的范围。滚动当帧更新，跳到远处时不会晚一帧 */
    const range = shallowRef<CardRange>([0, 0])
    function updateRange() {
        if (host.value) range.value = nextRange(range.value, hostTop(), window.innerHeight, layout.value.height)
    }

    const scrollBy = (top: number) => window.scrollBy({ top, behavior: 'instant' as ScrollBehavior })

    // ---- 排版变化时停在哪里 ----
    let settle: (() => void) | null = null
    /** 下一次排版变化后由 fn 决定滚到哪里。不设时保持屏幕上第一行照片不动 */
    function settleWith(fn: () => void) {
        settle = fn
    }
    /** 屏幕上第一行照片：露出来的那条线落在它的哪个位置 */
    let held: { id: string; part?: string; offset: number } | null = null
    watch(layout, (_, prev) => {
        held = null
        if (settle || window.scrollY <= 1) return
        const y = source.line() - hostTop()
        const row = prev.rows[firstBelow(prev.rows, y)]
        // 线在这一行里时按比例算，行高变了也还停在照片的同一处
        if (row) held = { id: row.cells[0].card.photo.id, part: row.cells[0].part, offset: y > row.top ? (y - row.top) / row.height : y - row.top }
    }, { flush: 'pre' })
    watch(layout, () => {
        const cell = held && cells.value.get(held.id)?.find((c) => c.part === held!.part)
        if (settle) settle()
        else if (held && cell) {
            const y = cell.top + (held.offset > 0 ? held.offset * cell.height : held.offset)
            const delta = hostTop() + y - source.line()
            if (Math.abs(delta) > 0.5) scrollBy(delta)
        }
        settle = held = null
        updateRange()
    }, { flush: 'post' })

    // ---- 定位 ----
    /** 这一天的标签。所在的月或年折叠了，就用月或年的 */
    function dateMark(date: string): Mark | null {
        const month = monthOfDay(date)
        const marks: Mark[] = [{ kind: 'day', key: date }, { kind: 'month', key: month }, { kind: 'year', key: monthOfDay(month) }]
        return marks.find((m) => layout.value.tops.has(`${m.kind}-${m.key}`)) ?? null
    }
    /** 这一天的标签在屏幕上的顶端 */
    function dateTop(date: string): number | null {
        const mark = dateMark(date)
        return mark && idTop(`${mark.kind}-${mark.key}`)
    }
    function idTop(id: string): number | null {
        const top = layout.value.tops.get(id)
        return top === undefined ? null : hostTop() + top
    }
    /** 照片在屏幕上的位置，不在网页里也能算。折叠了则为 null */
    function cardBox(id: string, part?: string): ScreenBox | null {
        const same = cells.value.get(id)
        const cell = same?.find((c) => c.part === part) ?? same?.[0]
        return cell ? { top: hostTop() + cell.top, height: cell.height } : null
    }

    function measure() {
        viewport.value = window.innerWidth
        const w = host.value?.getBoundingClientRect().width ?? 0
        if (w > 0 && Math.abs(w - width.value) > 0.01) width.value = w
    }
    let observer: ResizeObserver | null = null
    onMounted(() => {
        measure()
        window.addEventListener('scroll', updateRange, { passive: true })
        window.addEventListener('resize', updateRange, { passive: true })
        // 首次渲染已经用了上次的宽度时，排版不会再变，这里补一次
        void nextTick(updateRange)
        if (!host.value) return
        observer = new ResizeObserver(measure)
        observer.observe(host.value)
    })
    onBeforeUnmount(() => {
        window.removeEventListener('scroll', updateRange)
        window.removeEventListener('resize', updateRange)
        observer?.disconnect()
    })

    return { host, layout, range, size, settleWith, dateMark, dateTop, cardBox, scrollBy }
}

export type GalleryRows = ReturnType<typeof useGalleryRows>
