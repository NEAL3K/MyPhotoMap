/**
 * 画廊的等高行排版（纯函数，不碰 DOM）：照片保持原比例，每行一样高、左右撑满，按时间从左到右、从上到下排。
 * 照片放哪里、日期标签放哪里、日期行读到哪一天、跳转停在哪里，都取自这里的结果。
 */
import type { DayGroup, MonthGroup, PhotoCard, YearGroup } from '../../utils/groupPhotosByDate'
import { photoRatio } from './groupMetrics'
import type { Mark, PinContent } from './readingPosition'

export type PhotoSize = 's' | 'm' | 'l'
/** 三档行高（px），窗口窄于 NARROW 时按 NARROW_SCALE 缩小 */
const ROW_HEIGHT: Record<PhotoSize, number> = { s: 160, m: 235, l: 320 }
const NARROW = 850
const NARROW_SCALE = 110 / 235
/** 照片间距（px） */
const GAP = 3
/** 日期标签前面多出年、月按钮时要加的宽度（px）。有了月按钮，后面的日期不用再写月份 */
const YEAR_PREFIX = 100
const MONTH_PREFIX = 46

export interface RowMetrics {
    /** 照片区的宽度 */
    width: number
    /** 这一档的行高，实际行高在它上下浮动 */
    target: number
    /** 日期标签那一行的高度 */
    headHeight: number
    /** 几天共用一行时，日期标签放得下「日期」「日期和张数」「日期、地点和张数」各要多宽 */
    label: { date: number; count: number; place: number }
}

export function rowMetrics(width: number, viewport: number, size: PhotoSize): RowMetrics {
    // 日期标签与固定的日期行一样高，在同一个宽度换档（见 Gallery.vue 的 --pin-h）
    const compact = viewport <= 800
    return {
        width,
        target: ROW_HEIGHT[size] * (viewport < NARROW ? NARROW_SCALE : 1),
        headHeight: compact ? 34 : 36,
        label: compact ? { date: 86, count: 112, place: 117 } : { date: 100, count: 134, place: 186 },
    }
}

/** 一张卡片的位置：left 从照片区左边算，top 从照片区顶端算 */
export interface Cell {
    card: PhotoCard
    left: number
    top: number
    width: number
    height: number
}

export interface Row {
    top: number
    height: number
    cells: Cell[]
}

export interface PlacedDay {
    day: DayGroup
    left: number
    width: number
    /** 放不下时不写张数，照片就在下面 */
    count: boolean
}

/** 日期标签那一行。年、月只在换年、换月时出现，折叠后只剩它自己 */
export interface Head {
    top: number
    height: number
    year: YearGroup | null
    month: MonthGroup | null
    days: PlacedDay[]
}

export interface RowsLayout {
    height: number
    rows: Row[]
    heads: Head[]
    /** 与 heads 一一对应 */
    marks: Mark[]
    /** 最前面的年、月、日，由固定的日期行代替，列表里不再写 */
    lead: PinContent | null
    /** year- / month- / day- 加日期键 → 它的标签那一行的顶端。折叠起来的不在里面 */
    tops: Map<string, number>
}

export const EMPTY_LAYOUT: RowsLayout = { height: 0, rows: [], heads: [], marks: [], lead: null, tops: new Map() }

const ratiosOf = (cards: PhotoCard[]) => cards.map((c) => photoRatio(c.photo))
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/** 这些照片放在一行里左右撑满时的行高 */
function fitHeight(ratioSum: number, count: number, width: number) {
    return (width - GAP * (count - 1)) / ratioSum
}

/**
 * 给一天的照片选换行的位置，返回每行最后一张之后的下标。
 * 让各行行高都接近 target，并减少末行只剩一两张的空白。末行不拉伸，偏离的代价按空出多少算。
 */
export function rowBreaks(ratios: number[], { width, target }: Pick<RowMetrics, 'width' | 'target'>): number[] {
    const n = ratios.length
    const cost = new Array<number>(n + 1).fill(Infinity)
    const next = new Array<number>(n).fill(n)
    cost[n] = 0
    for (let i = n - 1; i >= 0; i--) {
        let ratioSum = 0
        for (let j = i + 1; j <= n; j++) {
            ratioSum += ratios[j - 1]
            const h = fitHeight(ratioSum, j - i, width)
            const own = j === n && h > target ? 0.55 * (1 - target / h) ** 2 : (h / target - 1) ** 2
            if (own + cost[j] < cost[i]) {
                cost[i] = own + cost[j]
                next[i] = j
            }
            if (h < target * 0.62) break
        }
    }
    const ends: number[] = []
    for (let i = 0; i < n; i = next[i]) ends.push(next[i])
    return ends
}

/** 从 top 开始排这些卡片，返回各行。oneLine 表示已经确定放得进一行 */
function placeRows(cards: PhotoCard[], m: RowMetrics, top: number, oneLine = false): Row[] {
    const ratios = ratiosOf(cards)
    const rows: Row[] = []
    let start = 0
    for (const end of oneLine ? [cards.length] : rowBreaks(ratios, m)) {
        const fit = fitHeight(sum(ratios.slice(start, end)), end - start, m.width)
        const height = end === cards.length ? Math.min(m.target, fit) : fit
        const cells: Cell[] = []
        let left = 0
        for (let i = start; i < end; i++) {
            const width = ratios[i] * height
            cells.push({ card: cards[i], left, top, width, height })
            left += width + GAP
        }
        rows.push({ top, height, cells })
        top += height + GAP
        start = end
    }
    return rows
}

const bottomOf = (rows: Row[]) => {
    const last = rows[rows.length - 1]
    return last.top + last.height
}

/** 没有日期的结果（按相关性排序）：从头排到尾 */
export function flatRows(cards: PhotoCard[], m: RowMetrics): RowsLayout {
    if (!cards.length) return EMPTY_LAYOUT
    const rows = placeRows(cards, m, 0)
    return { ...EMPTY_LAYOUT, height: bottomOf(rows), rows }
}

/**
 * 从 days[from] 开始，有几天可以共用一行：同一个月里相邻、都没折叠，合起来不超过一行，每天也都放得下自己的标签。
 */
function sharedDays(days: DayGroup[], from: number, prefix: number, m: RowMetrics, folded: (id: string) => boolean): DayGroup[] {
    const batch = [days[from]]
    const open = (d: DayGroup) => d.cards.length > 0 && !folded(`day-${d.fullDate}`)
    if (!open(days[from])) return batch
    const sums = [sum(ratiosOf(days[from].cards))]
    let count = days[from].cards.length
    for (let i = from + 1; i < days.length && open(days[i]); i++) {
        const added = sum(ratiosOf(days[i].cards))
        count += days[i].cards.length
        const h = fitHeight(sum(sums) + added, count, m.width)
        if (h < m.target * 0.8) break
        const rowH = Math.min(h, m.target)
        const roomy = [...batch, days[i]].every((d, k) =>
            (sums[k] ?? added) * rowH + (d.cards.length - 1) * GAP >= (hasPlace(d) ? m.label.place : m.label.date) + (k ? 0 : prefix))
        if (!roomy) break
        batch.push(days[i])
        sums.push(added)
    }
    return batch
}

const hasPlace = (d: DayGroup) => d.photos.some((p) => p.locationName?.trim())

/** 按日期排：每天前面有日期标签，照片少的相邻几天共用一行，一天超过一行时单独起行 */
export function dateRows(groups: YearGroup[], m: RowMetrics, folded: (id: string) => boolean): RowsLayout {
    if (!groups.length) return EMPTY_LAYOUT
    const rows: Row[] = []
    const heads: Head[] = []
    const marks: Mark[] = []
    const tops = new Map<string, number>()
    const first = groups[0]
    const lead: PinContent = { year: first.year, month: null, day: null }
    let y = 0

    function addHead(mark: Mark, head: Pick<Head, 'year' | 'month' | 'days'>) {
        heads.push({ top: y, height: m.headHeight, ...head })
        marks.push(mark)
        y += m.headHeight
    }

    for (const year of groups) {
        tops.set(`year-${year.year}`, y)
        if (folded(`year-${year.year}`)) {
            addHead({ kind: 'year', key: year.year }, { year, month: null, days: [] })
            continue
        }
        year.months.forEach((month, mi) => {
            const leading = year === first && !mi
            if (leading) lead.month = month.fullMonth
            // 换年时先写年，日期行里也是这个顺序
            const labels = { year: mi || leading ? null : year, month: leading ? null : month }
            tops.set(`month-${month.fullMonth}`, y)
            if (folded(`month-${month.fullMonth}`)) {
                if (!leading) addHead({ kind: 'month', key: month.fullMonth }, { ...labels, days: [] })
                return
            }
            for (let di = 0; di < month.days.length;) {
                const own = di ? { year: null, month: null } : labels
                const prefix = (own.year ? YEAR_PREFIX : 0) + (own.month ? MONTH_PREFIX : 0)
                const batch = sharedDays(month.days, di, prefix, m, folded)
                const shared = batch.length > 1
                const day = batch[0]
                for (const d of batch) tops.set(`day-${d.fullDate}`, y)

                const days: Head['days'] = batch.map((d) => ({ day: d, left: 0, width: m.width, count: true }))
                if (leading && !di && !shared) lead.day = day.fullDate
                else {
                    addHead(shared ? { kind: 'row', key: month.fullMonth, day: day.fullDate } : { kind: 'day', key: day.fullDate },
                        { ...own, days })
                }
                const cards = batch.flatMap((d) => d.cards)
                if (cards.length && !folded(`day-${day.fullDate}`)) {
                    const placed = placeRows(cards, m, y, shared)
                    if (shared) {
                        // 每天的标签对齐自己的第一张照片，宽度到下一天为止
                        let at = 0
                        for (const [k, d] of days.entries()) {
                            const last = placed[0].cells[at + d.day.cards.length - 1]
                            d.left = placed[0].cells[at].left
                            d.width = last.left + last.width - d.left
                            d.count = d.width >= m.label.count + (k ? 0 : prefix)
                            at += d.day.cards.length
                        }
                    }
                    rows.push(...placed)
                    y = bottomOf(placed)
                }
                di += batch.length
            }
        })
    }
    return { height: y, rows, heads, marks, lead, tops }
}

/** 按位置从上到下排列的块里，第一个底边低于 y 的下标 */
export function firstBelow(blocks: { top: number; height: number }[], y: number): number {
    let lo = 0
    let hi = blocks.length
    while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (blocks[mid].top + blocks[mid].height <= y) lo = mid + 1
        else hi = mid
    }
    return lo
}

/** 落在 [from, to] 里的块 */
export function blocksWithin<T extends { top: number; height: number }>(blocks: T[], [from, to]: readonly [number, number]): T[] {
    const start = firstBelow(blocks, from)
    let end = start
    while (end < blocks.length && blocks[end].top <= to) end++
    return blocks.slice(start, end)
}
