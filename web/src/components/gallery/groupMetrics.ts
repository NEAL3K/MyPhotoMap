import { ref } from 'vue'
import type { Photo } from '../../stores/photos'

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
