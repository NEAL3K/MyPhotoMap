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
    /** 并排行里的第一天（fullDate） */
    day?: string
}

/** 固定行上显示的内容 */
export interface PinContent {
    /** 月份（fullMonth）；null 表示不显示固定行 */
    month: string | null
    /** 日期（fullDate）；null 表示只显示年月 */
    day: string | null
}

export interface Pinned extends PinContent {
    /** 下一个标题进入固定行后，换过去的内容；还没进入时为 null */
    next: PinContent | null
    /** 换到下一个内容的进度（0..1），按下一个标题进入固定行的距离算 */
    progress: number
    /** true：整行一起换（下一个是月或年标题，或固定行原来没显示）；false：只换日期与张数 */
    whole: boolean
}

const NONE: PinContent = { month: null, day: null }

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

/** 下一个标题顶边进入固定行多少了（0..1） */
export function enterProgress(nextTop: number, pinTop: number, barHeight: number): number {
    const d = pinTop + barHeight - nextTop
    if (d <= SLACK) return 0
    return Math.min(1, d / barHeight)
}

/** 停在某个标记上时固定行的内容；停在年标题上（年份折叠，或还没到它的第一个月）时不显示 */
function contentOf(mark: Mark): PinContent {
    if (mark.kind === 'year') return NONE
    if (mark.kind === 'day') return { month: monthOfDay(mark.key), day: mark.key }
    return { month: mark.key, day: null }
}

/** 固定行的内容：取顶边已到固定行顶端（pinTop）的最后一个标记 */
export function pinnedAt(
    count: number,
    markAt: (i: number) => Mark,
    topOf: (i: number) => number,
    pinTop: number,
    barHeight: number,
): Pinned {
    const i = lastAtOrAbove(count, topOf, pinTop)
    const current = i < 0 ? NONE : contentOf(markAt(i))
    const progress = i + 1 < count ? enterProgress(topOf(i + 1), pinTop, barHeight) : 0
    if (!progress) return { ...current, next: null, progress: 0, whole: false }
    const mark = markAt(i + 1)
    const whole = mark.kind === 'month' || mark.kind === 'year' || !current.month
    return { ...current, next: contentOf(mark), progress, whole }
}

/*
 * 换内容时旧文字前 45% 淡出，新文字在后 55% 淡入，两者不会同时看得清
 */
export const leaveFade = (p: number) => Math.max(0, 1 - p / 0.45)
export const enterFade = (p: number) => Math.max(0, (p - 0.45) / 0.55)

/**
 * 固定行背后的背景盖层有多不透明：0 = 没有固定行（导航下面是原来的样子），1 = 照片在固定行下沿收住。
 * 固定行出现、消失时按换内容的进度过渡
 */
export function coverAmount(p: Pinned): number {
    const from = p.month ? 1 : 0
    const to = p.next ? (p.next.month ? 1 : 0) : from
    return from + (to - from) * p.progress
}

/** 标题上方的内距：被盖层切掉这么多还看不出缺字 */
const HEADER_INSET = 6

/** 滑进固定行的原标题的不透明度：在收住线及以下完全可见，文字被切到之前已经消失 */
export function headerOpacity(top: number, line: number): number {
    return Math.min(1, Math.max(0, (top - line + HEADER_INSET) / HEADER_INSET))
}
