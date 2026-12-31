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

/**
 * 读到哪里的那条线（屏幕上的 y）。平时在 line。剩下的滚动距离不够让最后一排滚到 line 时，
 * 随剩余距离往下移，滚到最底正好落在照片区末尾，最后几天也都读得到。
 * end 是照片区末尾现在的位置，scrolled 是已经滚了多远，left 是还能滚多远。页面不能滚动时不移。
 */
export function readingLine(line: number, end: number, scrolled: number, left: number): number {
    const drop = end - left - line
    const span = Math.min(drop, scrolled + left)
    if (span <= 0 || left >= span) return line
    return line + drop * (1 - left / span)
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
