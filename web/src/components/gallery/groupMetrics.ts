import { ref, computed } from 'vue'
import type { Photo } from '../../stores/photos'
import type { DayGroup, PhotoCard } from '../../utils/groupPhotosByDate'

/** 画廊自有瀑布流的参数：渲染与骨架占位共用同一套布局 */
export const COLUMN_WIDTH = 250
/**
 * 卡片间距（px，列间距与列内上下间距）：画廊瀑布流间距的唯一定义处，想调间距只改这里。
 * PhotoGroup 通过 CSS 变量 --grid-gap 取用它
 */
export const GAP = 18

/**
 * 连拍叠层的错开量（px），可直接改成具体数字，如 STACK_STEP = 5。
 * - STACK_STEP：静止时每一层比前一层向右下多错开多少（三层时最后一层伸出 2 × STACK_STEP）
 * - STACK_SPREAD：悬浮时整叠回到格子正中，三张组向左上、右下各伸出多少，也就是悬浮时的层间距；
 *   两张组层间距相同，但只有两层，各伸出 STACK_SPREAD / 2
 * 叠层画在卡片间距里，须满足 2 × STACK_STEP + STACK_SPREAD < GAP，否则悬浮的那叠会碰到旁边卡片静止的叠层
 */
export const STACK_STEP = GAP / 4
export const STACK_SPREAD = GAP / 3

if (import.meta.env.DEV && 2 * STACK_STEP + STACK_SPREAD >= GAP) {
    console.warn(`[gallery] 叠层错开量过大：2 × STACK_STEP + STACK_SPREAD = ${2 * STACK_STEP + STACK_SPREAD}，应小于 GAP = ${GAP}`)
}
/** .photo-grid 的上边距（px） */
export const GRID_PADDING_TOP = 8
/** .photo-grid 的下边距（px）：与间距相同，容下最后一行连拍卡片的叠层 */
export const GRID_PADDING_BOTTOM = GAP
/** .photo-grid 上下 padding 之和 */
export const GRID_PADDING_Y = GRID_PADDING_TOP + GRID_PADDING_BOTTOM

/** 传给 PhotoGroup 根节点的 CSS 变量，让样式与上面的布局常量保持一致 */
export const LAYOUT_CSS_VARS = {
    '--grid-gap': `${GAP}px`,
    '--grid-pad-top': `${GRID_PADDING_TOP}px`,
    '--grid-pad-bottom': `${GRID_PADDING_BOTTOM}px`,
    '--stack-step': `${STACK_STEP}px`,
    '--stack-spread': `${STACK_SPREAD}px`,
}
/** 卡片最小宽高比：过长的图片只显示开头部分 */
export const MIN_DISPLAY_RATIO = 1 / 3
/** 高度差在此范围内（px）的列视为一样高，取靠左的列，避免宽高比的细微差异打乱排列 */
export const TIE_TOLERANCE = 1

/** 并排行顶部日期标签条的高度（px，含 2px 上边距）：须与 PhotoGroup 中 .packed-labels 的高度一致 */
export const PACKED_LABEL_HEIGHT = 34

/** 所有分组共享的瀑布流内容宽度（px），0 表示尚未测量 */
export const gridWidth = ref(0)

/**
 * 给定内容宽度下的瀑布流列数：满足 n*250 + (n-1)*gap <= 宽度 的最大 n（至少 1）；宽度未测量（<=0）时为 0。
 */
export function columnCountFor(width: number): number {
    if (width <= 0) return 0
    let n = 1
    while ((n + 1) * COLUMN_WIDTH + n * GAP <= width) n++
    return n
}

/** 当前列数；computed 在数值不变时不会通知依赖方，所以宽度的细小变化不会触发并排布局重算 */
export const columnCount = computed(() => columnCountFor(gridWidth.value))

// 只用一个 ResizeObserver 观察其中一个分组容器，所有分组宽度相同
const elements = new Set<HTMLElement>()
let observed: HTMLElement | null = null
let ro: ResizeObserver | null = null

function measure(el: HTMLElement) {
    const cs = getComputedStyle(el)
    const w = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)
    if (w > 0 && Math.abs(w - gridWidth.value) > 0.01) gridWidth.value = w
}

function observeFirst() {
    if (observed && elements.has(observed)) return
    if (observed) ro?.unobserve(observed)
    observed = elements.values().next().value ?? null
    if (observed) {
        measure(observed)
        ro?.observe(observed)
    }
}

export function registerGroupEl(el: HTMLElement) {
    if (!ro && typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
            if (observed) measure(observed)
        })
    }
    elements.add(el)
    observeFirst()
}

export function unregisterGroupEl(el: HTMLElement) {
    elements.delete(el)
    if (observed === el) {
        ro?.unobserve(el)
        observed = null
        observeFirst()
    }
}

export interface MasonryEstimate {
    height: number       // 含 .photo-grid 上下 padding 的总高度
    columnCount: number
    columnWidth: number
    columns: number[][]  // 每列中各照片的估算高度
    items: number[][]    // 每列中各照片在 photos 里的下标（按放入顺序）
}

function rawRatio(p: Photo): number {
    return p.aspectRatio || (p.width && p.height ? p.width / p.height : 4 / 3)
}

export function photoRatio(p: Photo): number {
    return Math.max(MIN_DISPLAY_RATIO, rawRatio(p))
}

/** 卡片在列宽 colW 下的高度：叠放卡片与单张同样大小，叠层画在卡片间距里 */
export function cardHeight(card: PhotoCard, colW: number): number {
    return colW / photoRatio(card.photo)
}

/** 显示时被裁剪的长图 */
export function isLongPhoto(p: Photo): boolean {
    return rawRatio(p) < MIN_DISPLAY_RATIO
}

/**
 * 画廊自有的瀑布流布局（渲染与骨架占位共用）：
 * 列数 = 满足 n*250 + (n-1)*gap <= 宽度 的最大 n（至少 1）；
 * 列宽 = (宽度 - (n-1)*gap) / n（flex-grow 均分）；
 * 照片按顺序依次放入当前最矮的列（高度含项间 gap，高度差在 1px 内视为并列，取靠前的列）。
 */
export function estimateMasonry(cards: PhotoCard[], width: number): MasonryEstimate | null {
    if (width <= 0 || cards.length === 0) return null
    const n = columnCountFor(width)
    const colW = (width - (n - 1) * GAP) / n
    const columns: number[][] = Array.from({ length: n }, () => [])
    const items: number[][] = Array.from({ length: n }, () => [])
    const heights = new Array<number>(n).fill(0)
    for (let i = 0; i < cards.length; i++) {
        const minH = Math.min(...heights)
        let t = 0
        while (heights[t] > minH + TIE_TOLERANCE) t++
        const h = cardHeight(cards[i], colW)
        heights[t] += (columns[t].length ? GAP : 0) + h
        columns[t].push(h)
        items[t].push(i)
    }
    return { height: Math.max(...heights) + GRID_PADDING_Y, columnCount: n, columnWidth: colW, columns, items }
}

/** 一个月内的显示单元：单独成组的一天，或并排在同一行的若干个小日期 */
export type MonthItem =
    | { kind: 'day'; day: DayGroup }
    | { kind: 'row'; days: DayGroup[] }

/**
 * 小日期并排：卡片数（一组连拍 / 包围算一张）< 列数 n 的日期是"小日期"（一行放得下）。
 * 同一个月内连续的小日期，按显示顺序从左到右贪心装入共用的行，每天占与卡片数相同的列数；
 * 当前行剩余列数放不下下一个小日期时另起一行（剩余的列留空）。
 * 非小日期打断连续序列，仍单独成组；并排不跨月（调用方逐月传入）。
 * n <= 0（宽度尚未测量）时不并排。
 */
export function packSmallDays(days: DayGroup[], n: number): MonthItem[] {
    const out: MonthItem[] = []
    let row: DayGroup[] | null = null
    let used = 0
    const flush = () => {
        if (row) out.push({ kind: 'row', days: row })
        row = null
        used = 0
    }
    for (const day of days) {
        const c = day.cards.length
        if (n <= 0 || c >= n || c === 0) {
            flush()
            out.push({ kind: 'day', day })
            continue
        }
        if (row && used + c > n) flush()
        if (!row) row = []
        row.push(day)
        used += c
    }
    flush()
    return out
}

/**
 * 并排行的瀑布流估算（结构与 estimateMasonry 相同，渲染与骨架共用）：
 * 每天的第 k 张卡片放在该天起始列 + k 列（天与天从左到右依次排开），每列至多一张、顶端对齐；
 * 行高 = 最高的卡片 + 上下 padding。不含顶部日期标签条（PACKED_LABEL_HEIGHT）。
 * items 里的下标指向各天卡片（封面照片）按顺序拼接后的数组。
 */
export function estimatePackedRow(days: DayGroup[], width: number): MasonryEstimate | null {
    if (width <= 0) return null
    const n = columnCountFor(width)
    const colW = (width - (n - 1) * GAP) / n
    const columns: number[][] = Array.from({ length: n }, () => [])
    const items: number[][] = Array.from({ length: n }, () => [])
    let col = 0
    let idx = 0
    let maxH = 0
    for (const day of days) {
        for (const card of day.cards) {
            const c = Math.min(col, n - 1)
            const h = cardHeight(card, colW)
            columns[c].push(h)
            items[c].push(idx++)
            if (h > maxH) maxH = h
            col++
        }
    }
    if (idx === 0) return null
    return { height: maxH + GRID_PADDING_Y, columnCount: n, columnWidth: colW, columns, items }
}
