/**
 * 画廊的等高行排版（纯函数，不碰 DOM）：照片保持原比例，每行一样高、左右撑满，按时间从左到右、从上到下排。
 * 照片放哪里、日期标签放哪里、顶部栏读到哪一天、跳转停在哪里，都取自这里的结果。
 */
import { UNKNOWN_YEAR, type DayGroup, type MonthGroup, type PhotoCard, type YearGroup } from '../../utils/groupPhotosByDate'
import { photoRatio } from './groupMetrics'
import { dayPlaceLabel } from '../../utils/dayPlaceLabel'
import type { Mark, Reading } from './readingPosition'

export type PhotoSize = 's' | 'm' | 'l'
/** 三档行高（px），窗口窄于 NARROW 时按 NARROW_SCALE 缩小 */
const ROW_HEIGHT: Record<PhotoSize, number> = { s: 160, m: 235, l: 320 }
const NARROW = 850
const NARROW_SCALE = 0.47
/** 照片间距（px） */
const GAP = 3
/** 共用的一行和下一行标签的间距（px） */
const ROW_GAP = 2
/** 日期标签那一行的高度（px） */
const HEAD_HEIGHT = 44
/** 日期标签前面多出月份按钮时要加的宽度（px） */
const MONTH_PREFIX = 88
/** 一天最多占到一行的几成，才和相邻的几天共用一行 */
const SHARED_WIDTH = 0.66
/** 共用的一行可以比页面宽出多少、比所选行高高出多少，来让左右撑满 */
const OVERFULL = 1.04
const STRETCH = 1.2

export interface RowMetrics {
    /** 照片区的宽度 */
    width: number
    /** 这一档的行高，实际行高在它上下浮动 */
    target: number
    /** 一天的「日期 · 地点 张数」要多宽 */
    labelWidth: (day: DayGroup) => number
}

/** 中文按整字、其他按半字估算 */
const textWidth = (text: string, size: number) =>
    [...text].reduce((w, c) => w + (c > '\u2e7f' ? size : size * 0.55), 0)

/** 日期标签的宽度。english 时日期写成「Nov 24」，张数写成「3 photos」 */
export function dayLabelWidth(day: DayGroup, english = false) {
    const [, month, date] = day.fullDate.split('-').map(Number)
    const place = dayPlaceLabel(day.photos)
    const digits = String(day.photos.length).length
    return 42 + 14 * (english ? `Nov ${date}` : `${month}月${date}日`).length + (place ? 12 + textWidth(place, 16) : 0)
        + (english ? 80 : 38) + 9 * digits
}

export function rowMetrics(width: number, viewport: number, size: PhotoSize, labelWidth: RowMetrics['labelWidth'] = dayLabelWidth): RowMetrics {
    return { width, target: ROW_HEIGHT[size] * (viewport < NARROW ? NARROW_SCALE : 1), labelWidth }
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
}

/** 日期标签那一行。月只在换月时出现。年只在折叠后出现，平时写在顶部栏；没有拍摄时间的照片写在年的位置 */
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
    /** 最前面的年、月、日。单独起行的一天由顶部栏的日期代替，列表里不写 */
    lead: Reading | null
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

/** 共用一行的几天：每天从 left 开始，照片接着排，标签比照片宽时按标签的宽度让开 */
function placeShared(batch: { day: DayGroup; label: number; folded: boolean }[], m: RowMetrics, top: number) {
    const open = batch.filter((b) => !b.folded)
    const ratios = open.map((b) => sum(ratiosOf(b.day.cards)))
    const fit = fitHeight(sum(ratios), open.reduce((n, b) => n + b.day.cards.length, 0), m.width)
    // 每天的照片都比标签宽时才左右撑满，否则按所选的行高
    const full = open.length === batch.length && batch.every((b, i) => ratios[i] * m.target >= b.label)
    const height = full && fit < m.target * STRETCH ? fit : m.target
    let left = 0
    const days: PlacedDay[] = []
    const cells: Cell[] = []
    for (const { day, label, folded } of batch) {
        days.push({ day, left })
        let at = left
        if (!folded) {
            for (const card of day.cards) {
                const width = photoRatio(card.photo) * height
                cells.push({ card, left: at, top, width, height })
                at += width + GAP
            }
        }
        left = Math.max(left + label, at)
    }
    return { days, row: cells.length ? { top, height, cells } : null }
}

/** 按日期排：每天前面有日期标签，照片少的相邻几天共用一行，一天超过一行时单独起行 */
export function dateRows(groups: YearGroup[], m: RowMetrics, folded: (id: string) => boolean): RowsLayout {
    if (!groups.length) return EMPTY_LAYOUT
    const rows: Row[] = []
    const heads: Head[] = []
    const marks: Mark[] = []
    const tops = new Map<string, number>()
    const lead: Reading = { year: groups[0].year, month: null, day: null }
    let y = 0

    function addHead(mark: Mark, head: Pick<Head, 'year' | 'month' | 'days'>) {
        heads.push({ top: y, height: HEAD_HEIGHT, ...head })
        marks.push(mark)
        y += HEAD_HEIGHT
    }

    for (const year of groups) {
        tops.set(`year-${year.year}`, y)
        if (folded(`year-${year.year}`)) {
            addHead({ kind: 'year', key: year.year }, { year, month: null, days: [] })
            continue
        }
        for (const month of year.months) {
            const leading = month === groups[0].months[0]
            if (leading) lead.month = month.fullMonth
            // 没有拍摄时间的照片没有月和日，写「未知日期」
            const label = year.year === UNKNOWN_YEAR ? { year, month: null } : { year: null, month }
            tops.set(`month-${month.fullMonth}`, y)
            if (folded(`month-${month.fullMonth}`)) {
                addHead({ kind: 'month', key: month.fullMonth }, { ...label, days: [] })
                continue
            }
            let first = true
            let batch: Parameters<typeof placeShared>[0] = []
            let used = 0
            const headLabel = () => {
                const own = first ? label : { year: null, month: null }
                first = false
                return own
            }
            const flush = () => {
                if (!batch.length) return
                const { day, folded: closed } = batch[0]
                const alone = batch.length === 1
                for (const b of batch) tops.set(`day-${b.day.fullDate}`, y)
                if (leading && first && alone && !closed) {
                    lead.day = day.fullDate
                    first = false
                    const placed = placeShared(batch, m, y)
                    if (placed.row) rows.push(placed.row)
                } else {
                    const { days, row } = placeShared(batch, m, y + HEAD_HEIGHT)
                    addHead(alone ? { kind: 'day', key: day.fullDate } : { kind: 'row', key: month.fullMonth, day: day.fullDate },
                        { ...headLabel(), days })
                    if (row) rows.push(row)
                }
                const last = rows[rows.length - 1]
                if (last?.top === y) y += last.height + ROW_GAP
                batch = []
                used = 0
            }
            for (const day of month.days) {
                const closed = folded(`day-${day.fullDate}`)
                // 一组连拍跨了零点时，后一天可能没有卡片，只写标签
                const tight = closed || !day.cards.length
                const own = m.labelWidth(day) + (first && !batch.length ? MONTH_PREFIX : 0)
                const wide = tight ? own : Math.max(own, sum(ratiosOf(day.cards)) * m.target + GAP * (day.cards.length - 1))
                if (tight || wide <= m.width * SHARED_WIDTH) {
                    if (used && used + GAP + wide > m.width * OVERFULL) flush()
                    batch.push({ day, label: own, folded: tight })
                    used += (used ? GAP : 0) + wide
                    continue
                }
                flush()
                tops.set(`day-${day.fullDate}`, y)
                if (leading && first) {
                    lead.day = day.fullDate
                    first = false
                } else addHead({ kind: 'day', key: day.fullDate }, { ...headLabel(), days: [{ day, left: 0 }] })
                const placed = placeRows(day.cards, m, y)
                rows.push(...placed)
                y = bottomOf(placed) + GAP
            }
            flush()
        }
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
