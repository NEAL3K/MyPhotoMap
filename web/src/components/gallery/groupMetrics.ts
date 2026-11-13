import { ref } from 'vue'
import type { Photo } from '../../stores/photos'
import type { GalleryLayout } from '../../composables/galleryLayout'

// 横向排列（等高行）的参数
/** 目标行高（px）：行内尽量接近此高度，再略微缩放以恰好排满整行 */
export const JUSTIFIED_ROW_HEIGHT = 240
/** 横向排列的宽高比下限：更窄的长图只显示开头部分，不至于变成细条 */
export const JUSTIFIED_MIN_RATIO = 1 / 2
/** 横向排列的宽高比上限：过宽的全景图被左右裁剪 */
export const JUSTIFIED_MAX_RATIO = 3
/** 行高相对目标行高的最大放大倍数：不允许为排满整行而把行拉得过高 */
export const JUSTIFIED_MAX_STRETCH = 1.5

/** 画廊自有瀑布流的参数：渲染与骨架占位共用同一套布局 */
export const COLUMN_WIDTH = 250
export const GAP = 12
/** .photo-grid 上下 padding 之和 */
export const GRID_PADDING_Y = 16
/** 卡片最小宽高比：过长的图片只显示开头部分 */
export const MIN_DISPLAY_RATIO = 1 / 3
/** 高度差在此范围内（px）的列视为一样高，取靠左的列，避免宽高比的细微差异打乱排列 */
export const TIE_TOLERANCE = 1

/** 所有分组共享的瀑布流内容宽度（px），0 表示尚未测量 */
export const gridWidth = ref(0)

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

/** 显示时被裁剪的长图（裁剪阈值随布局而异：横向排列的下限更高） */
export function isLongPhoto(p: Photo, layout: GalleryLayout = 'masonry'): boolean {
    return rawRatio(p) < (layout === 'justified' ? JUSTIFIED_MIN_RATIO : MIN_DISPLAY_RATIO)
}

/**
 * 画廊自有的瀑布流布局（渲染与骨架占位共用）：
 * 列数 = 满足 n*250 + (n-1)*gap <= 宽度 的最大 n（至少 1）；
 * 列宽 = (宽度 - (n-1)*gap) / n（flex-grow 均分）；
 * 照片按顺序依次放入当前最矮的列（高度含项间 gap，高度差在 1px 内视为并列，取靠前的列）。
 */
export function estimateMasonry(photos: Photo[], width: number): MasonryEstimate | null {
    if (width <= 0 || photos.length === 0) return null
    let n = 1
    while ((n + 1) * COLUMN_WIDTH + n * GAP <= width) n++
    const colW = (width - (n - 1) * GAP) / n
    const columns: number[][] = Array.from({ length: n }, () => [])
    const items: number[][] = Array.from({ length: n }, () => [])
    const heights = new Array<number>(n).fill(0)
    for (let i = 0; i < photos.length; i++) {
        const p = photos[i]
        const minH = Math.min(...heights)
        let t = 0
        while (heights[t] > minH + TIE_TOLERANCE) t++
        const h = colW / photoRatio(p)
        heights[t] += (columns[t].length ? GAP : 0) + h
        columns[t].push(h)
        items[t].push(i)
    }
    return { height: Math.max(...heights) + GRID_PADDING_Y, columnCount: n, columnWidth: colW, columns, items }
}

export interface JustifiedRow {
    height: number
    items: { index: number; width: number }[]  // index 为照片在 photos 里的下标，width 为卡片宽度
}

export interface JustifiedEstimate {
    height: number       // 含 .photo-grid 上下 padding 的总高度
    rows: JustifiedRow[]
}

/** 横向排列使用的宽高比：夹在 [下限, 上限] 之间 */
export function justifiedRatio(p: Photo): number {
    return Math.min(JUSTIFIED_MAX_RATIO, Math.max(JUSTIFIED_MIN_RATIO, rawRatio(p)))
}

/**
 * 横向排列（等高行）布局，渲染与骨架占位共用：
 * 按时间顺序逐张放入当前行，行内各图宽 = 宽高比 * 行高，图间 gap；
 * 放入某张后若按目标行高排出的总宽已不小于容器宽度，则该行收尾，并缩放行高使其恰好排满：
 *   行高 = (宽度 - (行内张数-1)*gap) / 行内宽高比之和；
 * 收尾时在“含这一张（行高 <= 目标，缩小）”与“不含这一张（行高 >= 目标，放大）”之间
 * 选偏离目标行高更少的一种；放大后若超过目标的 1.5 倍则不采用，仍然含这一张。
 * 最后一行不拉伸：保持目标行高，靠左排列。
 */
export function estimateJustified(photos: Photo[], width: number): JustifiedEstimate | null {
    if (width <= 0 || photos.length === 0) return null
    const T = JUSTIFIED_ROW_HEIGHT
    const maxH = T * JUSTIFIED_MAX_STRETCH
    const rows: JustifiedRow[] = []
    let row: { index: number; ratio: number }[] = []
    let sum = 0

    const fitHeight = (count: number, ratioSum: number) => (width - (count - 1) * GAP) / ratioSum
    const closeRow = (h: number) => {
        rows.push({ height: h, items: row.map(c => ({ index: c.index, width: c.ratio * h })) })
        row = []
        sum = 0
    }

    for (let i = 0; i < photos.length; i++) {
        const r = justifiedRatio(photos[i])
        const count = row.length + 1
        const nextSum = sum + r
        if (nextSum * T + (count - 1) * GAP < width) {
            row.push({ index: i, ratio: r })
            sum = nextSum
            continue
        }
        // 加入这一张后已排满：比较含/不含两种方案
        if (row.length > 0) {
            const hWith = fitHeight(count, nextSum)
            const hWithout = fitHeight(row.length, sum)
            if (hWithout <= maxH && hWithout / T < T / hWith) {
                closeRow(hWithout)
                // 这一张成为新行的第一张；它自己就能排满一行时（宽图/窄容器）单独成行
                row.push({ index: i, ratio: r })
                sum = r
                if (r * T >= width) closeRow(fitHeight(1, r))
                continue
            }
        }
        row.push({ index: i, ratio: r })
        sum = nextSum
        closeRow(fitHeight(row.length, sum))
    }
    if (row.length > 0) closeRow(T)

    const height = rows.reduce((s, x) => s + x.height, 0) + (rows.length - 1) * GAP + GRID_PADDING_Y
    return { height, rows }
}
