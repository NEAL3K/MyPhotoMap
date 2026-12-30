import type { Photo } from '../../stores/photos'
import type { PhotoCard } from '../../utils/groupPhotosByDate'

/** 选片夹窗口的瀑布流参数：渲染与骨架占位共用同一套布局。画廊的等高行见 galleryRows.ts */
export const COLUMN_WIDTH = 250
/** 卡片间距（px，列间距与列内上下间距） */
export const GAP = 18
/** .photo-grid 的上、下边距（px） */
export const GRID_PADDING_TOP = 8
export const GRID_PADDING_BOTTOM = GAP
/** .photo-grid 上下 padding 之和 */
export const GRID_PADDING_Y = GRID_PADDING_TOP + GRID_PADDING_BOTTOM

/** 传给 PhotoGroup 根节点的 CSS 变量，让样式与上面的布局常量保持一致 */
export const LAYOUT_CSS_VARS = {
    '--grid-gap': `${GAP}px`,
    '--grid-pad-top': `${GRID_PADDING_TOP}px`,
    '--grid-pad-bottom': `${GRID_PADDING_BOTTOM}px`,
}
/** 卡片最小宽高比：过长的图片只显示开头部分 */
export const MIN_DISPLAY_RATIO = 1 / 3
/** 高度差在此范围内（px）的列视为一样高，取靠左的列，避免宽高比的细微差异打乱排列 */
export const TIE_TOLERANCE = 1

/**
 * 给定内容宽度下的瀑布流列数：满足 n*250 + (n-1)*gap <= 宽度 的最大 n（至少 1）；宽度未测量（<=0）时为 0。
 */
export function columnCountFor(width: number): number {
    if (width <= 0) return 0
    let n = 1
    while ((n + 1) * COLUMN_WIDTH + n * GAP <= width) n++
    return n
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
 * 瀑布流布局（渲染与骨架占位共用）：
 * 列数 = 满足 n*250 + (n-1)*gap <= 宽度 的最大 n（至少 1）；
 * 列宽 = (宽度 - (n-1)*gap) / n（flex-grow 均分）；
 * 照片按顺序依次放入当前最矮的列（高度含项间 gap，高度差在 1px 内视为并列，取靠前的列）。
 */
export function estimateMasonry(cards: PhotoCard[], width: number, n = columnCountFor(width)): MasonryEstimate | null {
    if (width <= 0 || cards.length === 0) return null
    const colW = (width - (n - 1) * GAP) / n
    const columns: number[][] = Array.from({ length: n }, () => [])
    const items: number[][] = Array.from({ length: n }, () => [])
    const heights = new Array<number>(n).fill(0)
    for (let i = 0; i < cards.length; i++) {
        const minH = Math.min(...heights)
        let t = 0
        while (heights[t] > minH + TIE_TOLERANCE) t++
        const h = colW / photoRatio(cards[i].photo)
        heights[t] += (columns[t].length ? GAP : 0) + h
        columns[t].push(h)
        items[t].push(i)
    }
    return { height: Math.max(...heights) + GRID_PADDING_Y, columnCount: n, columnWidth: colW, columns, items }
}
