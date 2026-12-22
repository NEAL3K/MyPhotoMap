/**
 * 画廊「现在读到哪」的判断（纯函数，不碰 DOM）。固定行与宽屏月份侧栏都从这里取。
 *
 * 标记是页面上按显示顺序排列的分组标题：年 / 月 / 日标题，以及并排行的日期标签条。
 * 它们的顶边随顺序递增，所以用二分查找，滚动时只需要量十来个元素。
 */
export interface Mark {
    kind: 'year' | 'month' | 'day' | 'row'
    /** 年标题是年份；月标题、并排行是 fullMonth；日标题是 fullDate */
    key: string
}

export interface Pinned {
    /** 固定行显示的月份（fullMonth）；null 表示不显示固定行 */
    month: string | null
    /** 固定行显示的日期（fullDate）；null 表示只显示年月 */
    day: string | null
    /** 被下一个标题推走的距离（px，≤ 0） */
    push: number
    /** true：整行一起推走（下一个是月或年标题）；false：只推走日期与张数 */
    pushAll: boolean
}

const NONE: Pinned = { month: null, day: null, push: 0, pushAll: false }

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

/** 日期键所在的月份："2026-11-01" → "2026-11" */
export function monthOfDay(fullDate: string): string {
    return fullDate.slice(0, fullDate.lastIndexOf('-'))
}

/** 下一个标题顶边进入固定行时，旧内容要上移多少（≤ 0，最多整行高） */
export function pushOffset(nextTop: number, pinTop: number, barHeight: number): number {
    const d = nextTop - pinTop - barHeight
    if (d >= -SLACK) return 0
    return Math.max(-barHeight, d)
}

/**
 * 固定行的内容：取顶边已到固定行顶端（pinTop）的最后一个标记。
 * 停在年标题上（年份折叠，或还没到它的第一个月）时不显示。
 */
export function pinnedAt(
    count: number,
    markAt: (i: number) => Mark,
    topOf: (i: number) => number,
    pinTop: number,
    barHeight: number,
): Pinned {
    const i = lastAtOrAbove(count, topOf, pinTop)
    if (i < 0) return NONE
    const mark = markAt(i)
    if (mark.kind === 'year') return NONE
    const day = mark.kind === 'day' ? mark.key : null
    const month = mark.kind === 'day' ? monthOfDay(mark.key) : mark.key

    if (i + 1 >= count) return { month, day, push: 0, pushAll: false }
    const next = markAt(i + 1)
    const pushAll = next.kind === 'month' || next.kind === 'year'
    // 只显示年月时，下一个日期标题没有可推走的东西
    const push = pushAll || day ? pushOffset(topOf(i + 1), pinTop, barHeight) : 0
    return { month, day, push, pushAll }
}
