/** 封面的三种排法，所有图库共用一种 */
export type CoverLayout = 'mix' | 'eight' | 'four'

/** 「一大几小」里，大的那张按 3:2，小的那几列至少这么宽 */
const SMALL_MIN = 170
const GAP = 4

export type CoverGrid = {
  /** 露出来几格 */
  shown: number
  /** 小图有几列；「四张」只有一排 */
  cols: number
  rows: 1 | 2
}

/** 这么多照片在这么大的地方怎么排。照片不够时有几张放几张 */
export function coverGrid(layout: CoverLayout, count: number, width: number, height: number): CoverGrid {
  if (layout === 'mix') {
    const room = width - height * 1.5 - GAP
    const fit = Math.max(1, Math.min(4, Math.floor((room + GAP) / (SMALL_MIN + GAP))))
    const small = Math.max(0, Math.min(count - 1, fit * 2))
    return { shown: Math.min(count, 1 + small), cols: Math.ceil(small / 2), rows: 2 }
  }
  const shown = Math.min(count, layout === 'eight' ? 8 : 4)
  // 不够两排就放一排
  if (shown <= 4) return { shown, cols: shown, rows: 1 }
  return { shown, cols: Math.ceil(shown / 2), rows: 2 }
}
