/**
 * 拍摄热力图的分档：五档亮度，看起来每档亮得一样多；超过 500 张的日子会呼吸，张数越多越快。颜色在 heatCells.css
 */
const TOPS = [20, 50, 100, 200, 500]
/** 从几张起、一个来回几秒 */
const PACES = [[1500, 2.2], [1000, 3.6], [501, 6]] as const

/** 0 是没有照片，1 到 5 是五档亮度，6 是会呼吸的 */
export function heatLevel(count: number): number {
  if (count <= 0) return 0
  const i = TOPS.findIndex((top) => count <= top)
  return i < 0 ? 6 : i + 1
}

/** 呼吸一个来回的秒数，不呼吸的为 undefined */
export const breathSeconds = (count: number): number | undefined => PACES.find(([from]) => count >= from)?.[1]

/** 图例：每档一格，count 是用来取颜色和快慢的张数 */
export const HEAT_LEGEND = [
  ...TOPS.map((top, i) => ({ count: top, text: `${(TOPS[i - 1] ?? 0) + 1}–${top}` })),
  { count: 501, text: '500+' },
  { count: 1000, text: '1,000+' },
  { count: 1500, text: '1,500+' },
]
