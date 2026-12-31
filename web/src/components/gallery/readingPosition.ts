/**
 * 画廊「现在读到哪」的判断（纯函数，不碰 DOM）。顶部栏的日期与时间轴都从这里取。
 *
 * 标记是照片列表里按显示顺序排列的日期标签：一天，或折叠起来的年、月。
 * 它们的顶边随顺序递增，所以用二分查找。
 */
export interface Mark {
    kind: 'year' | 'month' | 'day'
    /** 年是年份；月是 fullMonth；日是 fullDate */
    key: string
}

/** 顶部栏的日期写什么 */
export interface Reading {
    /** 停在折叠起来的年上时的年份 */
    year?: string
    /** 月份（fullMonth）；null 表示停在折叠起来的年上 */
    month: string | null
    /** 日期（fullDate）；null 表示只写年月 */
    day: string | null
}

/** 亚像素误差：滚到整数位置时标题顶边可能差零点几像素 */
const SLACK = 0.5

/** 顶边在 line 及以上的最后一个标记的下标；没有则 -1 */
export function lastAtOrAbove(count: number, topOf: (i: number) => number, line: number): number {
    let lo = 0
    let hi = count
    while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (topOf(mid) <= line + SLACK) lo = mid + 1
        else hi = mid
    }
    return lo - 1
}

/** 照片区里 top 处对应时间轴上的 at（0 是最上面，1 是最下面） */
export interface DotStop {
    top: number
    at: number
}

/** 照片区里 y 处对应时间轴的哪里：相邻两个标签之间按距离算，滚动时连续移动 */
function dotAlong(stops: DotStop[], y: number): number {
    const i = lastAtOrAbove(stops.length, (k) => stops[k].top, y)
    const from = stops[Math.max(0, i)]
    const to = stops[i + 1]
    if (i < 0 || !to) return from.at
    return from.at + (to.at - from.at) * Math.max(0, (y - from.top) / (to.top - from.top))
}

/**
 * 时间轴的圆点在哪里。y 是照片区里露出来的第一处，left 是还能往下滚多远，range 是一共能滚多远，screen 是一屏高。
 * 滚到最底时，最后几天还在屏幕中间，圆点到不了头。差的这一段从离底部一屏起补，越往下补得越快，到底正好是 1。
 */
export function timelineDot(stops: DotStop[], y: number, left: number, range: number, screen: number): number {
    const at = dotAlong(stops, y)
    const span = Math.min(screen, range)
    if (left >= span) return at
    return at + (1 - dotAlong(stops, y + left)) * (1 - left / span) ** 2
}

/** 日期键所在的月份："2026-11-01" → "2026-11" */
export function monthOfDay(fullDate: string): string {
    return fullDate.slice(0, fullDate.lastIndexOf('-'))
}

/** 正在看的标记写成什么。一天的标签还看得见时只写年月，滚过它才写那一天 */
export function readingAt(mark: Mark, passed: boolean): Reading {
    if (mark.kind === 'year') return { year: mark.key, month: null, day: null }
    if (mark.kind === 'day') return { month: monthOfDay(mark.key), day: passed ? mark.key : null }
    return { month: mark.key, day: null }
}
