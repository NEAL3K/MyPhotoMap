/**
 * 画廊的等高行排版（纯函数，不碰 DOM）：照片保持原比例，每行一样高、左右撑满，按时间从左到右、从上到下排。
 * 照片放哪里、日期标签放哪里、顶部栏读到哪一天、跳转停在哪里，都取自这里的结果。
 */
import { UNKNOWN_YEAR, type DayGroup, type MonthGroup, type PhotoCard, type YearGroup } from '../../utils/groupPhotosByDate'
import { photoRatio } from './groupMetrics'
import type { Mark, Reading } from './readingPosition'

export type PhotoSize = 's' | 'm' | 'l'
/** 三档行高（px），窗口窄于 NARROW 时按 NARROW_SCALE 缩小 */
const ROW_HEIGHT: Record<PhotoSize, number> = { s: 160, m: 235, l: 320 }
const NARROW = 850
const NARROW_SCALE = 0.47
/** 照片间距（px） */
const GAP = 3
/** 日期标签那一行的高度（px） */
const HEAD_HEIGHT = 44
/** 每段的标题、「显示全部」那一行的高度（px） */
const PART_HEIGHT = 50
const MORE_HEIGHT = 46
/** 综合搜索里每段先显示几行 */
const BRIEF_ROWS = 2
export interface RowMetrics {
    /** 照片区的宽度 */
    width: number
    /** 这一档的行高，实际行高在它上下浮动 */
    target: number
    /** 每段标题的高度，不写用综合搜索的 */
    head?: number
}

export function rowMetrics(width: number, viewport: number, size: PhotoSize): RowMetrics {
    return { width, target: rowTarget(ROW_HEIGHT[size], viewport) }
}

/** 按宽窗口定的行高换成这个窗口的 */
export const rowTarget = (height: number, viewport: number) => height * (viewport < NARROW ? NARROW_SCALE : 1)

/** 一张卡片的位置：left 从照片区左边算，top 从照片区顶端算 */
export interface Cell {
    card: PhotoCard
    left: number
    top: number
    width: number
    height: number
    /** 在哪一段。同一张照片可能两段都有 */
    part?: string
}

export interface Row {
    top: number
    height: number
    cells: Cell[]
}

/** 日期标签那一行。月只在换月时出现。年只在折叠后出现，平时写在顶部栏；没有拍摄时间的照片写在年的位置 */
export interface Head {
    top: number
    height: number
    year: YearGroup | null
    month: MonthGroup | null
    /** 折叠起来的年、月没有 */
    day: DayGroup | null
}

/** 分段排的一段：综合搜索的一种结果，或选片夹里的一个文件夹、一个月的照片 */
export interface Part {
    key: string
    cards: PhotoCard[]
    /** 收起来了，只留标题 */
    folded?: boolean
    /** 只显示前两行，下面写「显示全部」 */
    brief?: boolean
}

/** 一段的标题或「显示全部」 */
export interface PartRow {
    kind: 'title' | 'more'
    part: Part
    top: number
    height: number
}

export interface RowsLayout {
    height: number
    rows: Row[]
    heads: Head[]
    /** 与 heads 一一对应 */
    marks: Mark[]
    /** 最前面的年、月、日。最前面这一天由顶部栏的日期代替，列表里不写 */
    lead: Reading | null
    /** year- / month- / day- 加日期键 → 它的标签那一行的顶端。折叠起来的不在里面 */
    tops: Map<string, number>
    /** 分段排才有 */
    parts: PartRow[]
}

export const EMPTY_LAYOUT: RowsLayout = { height: 0, rows: [], heads: [], marks: [], lead: null, tops: new Map(), parts: [] }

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

/** 从 top 开始排这些卡片，返回各行 */
function placeRows(cards: PhotoCard[], m: RowMetrics, top: number): Row[] {
    const ratios = ratiosOf(cards)
    const rows: Row[] = []
    let start = 0
    for (const end of rowBreaks(ratios, m)) {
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

/** 一段接一段，每段前面是标题 */
export function partRows(list: Part[], m: RowMetrics): RowsLayout {
    const rows: Row[] = []
    const parts: PartRow[] = []
    let y = 0
    function add(kind: PartRow['kind'], part: Part, height: number) {
        parts.push({ kind, part, top: y, height })
        y += height
    }
    for (const part of list) {
        const head = m.head ?? PART_HEIGHT
        if (head) add('title', part, head)
        if (part.folded || !part.cards.length) continue
        const placed = placeRows(part.cards, m, y)
        const shown = part.brief ? placed.slice(0, BRIEF_ROWS) : placed
        for (const row of shown) for (const cell of row.cells) cell.part = part.key
        rows.push(...shown)
        y = bottomOf(shown) + GAP
        if (shown.length < placed.length) add('more', part, MORE_HEIGHT)
    }
    return { ...EMPTY_LAYOUT, height: y, rows, parts }
}

/** 按日期排：每天从新的一行开始，前面有日期标签 */
export function dateRows(groups: YearGroup[], m: RowMetrics, folded: (id: string) => boolean): RowsLayout {
    if (!groups.length) return EMPTY_LAYOUT
    const rows: Row[] = []
    const heads: Head[] = []
    const marks: Mark[] = []
    const tops = new Map<string, number>()
    const lead: Reading = { year: groups[0].year, month: null, day: null }
    let y = 0

    function addHead(mark: Mark, head: Pick<Head, 'year' | 'month' | 'day'>) {
        heads.push({ top: y, height: HEAD_HEIGHT, ...head })
        marks.push(mark)
        y += HEAD_HEIGHT
    }

    for (const year of groups) {
        tops.set(`year-${year.year}`, y)
        if (folded(`year-${year.year}`)) {
            addHead({ kind: 'year', key: year.year }, { year, month: null, day: null })
            continue
        }
        for (const month of year.months) {
            const leading = month === groups[0].months[0]
            if (leading) lead.month = month.fullMonth
            // 没有拍摄时间的照片没有月和日，写「未知日期」
            const label = year.year === UNKNOWN_YEAR ? { year, month: null } : { year: null, month }
            tops.set(`month-${month.fullMonth}`, y)
            if (folded(`month-${month.fullMonth}`)) {
                addHead({ kind: 'month', key: month.fullMonth }, { ...label, day: null })
                continue
            }
            for (const day of month.days) {
                const first = day === month.days[0]
                // 一组连拍跨了零点时，后一天可能没有卡片，只写标签
                const empty = folded(`day-${day.fullDate}`) || !day.cards.length
                tops.set(`day-${day.fullDate}`, y)
                if (leading && first && !empty) lead.day = day.fullDate
                else addHead({ kind: 'day', key: day.fullDate }, { ...(first ? label : { year: null, month: null }), day })
                if (empty) continue
                const placed = placeRows(day.cards, m, y)
                rows.push(...placed)
                y = bottomOf(placed) + GAP
            }
        }
    }
    return { height: y, rows, heads, marks, lead, tops, parts: [] }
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
