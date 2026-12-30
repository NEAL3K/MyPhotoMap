// 日历日期直接取自画廊分组。用 UTC 表示整天，避免本机时区和夏令时改变相邻两天的距离。
const DAY = 86_400_000
export function calendarDay(date: string) {
    return Date.parse(date) / DAY
}

export interface TimelineTick {
    fraction: number
    year: number
    month: number
    major: boolean
    label: boolean
}

/** 输入按画廊显示顺序排列的已知日期。正倒序都从画廊第一天开始，空档不压缩。 */
export function timelineScale(input: string[]) {
    const dates: string[] = []
    const days: number[] = []
    for (const date of input) {
        const day = calendarDay(date)
        if (!Number.isFinite(day)) continue
        dates.push(date)
        days.push(day)
    }
    if (!days.length) return null
    const start = days[0]
    const span = days[days.length - 1] - start
    const fraction = (day: number) => day === start ? 0 : (day - start) / span
    const positions = days.map(fraction)

    function at(f: number) {
        const point = Math.min(1, Math.max(0, f))
        const day = Math.round(start + point * span)
        // 悬停读出指针下的真实月份；没有照片的日子跳到最近的拍摄日，等距时选较新的。
        let lo = 0
        let hi = days.length - 1
        while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (positions[mid] < point) lo = mid + 1
            else hi = mid
        }
        if (lo > 0) {
            const diff = Math.abs(day - days[lo - 1]) - Math.abs(day - days[lo])
            if (diff < 0 || (diff === 0 && span < 0)) lo--
        }
        return { date: new Date(day * DAY).toISOString().slice(0, 10), index: lo }
    }

    function ticks(height: number): TimelineTick[] {
        const result: TimelineTick[] = []
        const direction = span < 0 ? -1 : 1
        const cursor = new Date(start * DAY)
        let lastTick = -Infinity
        let lastLabel = -Infinity
        // 每月在进入该月的第一天画线。极长时间跨度只取部分年份，避免密集刻度糊成一片。
        const yearStep = Math.max(1, Math.ceil(Math.abs(span) * 4 / (365 * Math.max(height, 1))))
        while (Number.isFinite(cursor.getTime())) {
            const f = fraction(cursor.getTime() / DAY)
            if (f > 1) break
            const year = cursor.getUTCFullYear()
            const month = cursor.getUTCMonth() + 1
            const major = f === 0 || month === (direction > 0 ? 1 : 12)
            const y = f * height
            if (major || y - lastTick >= 4) {
                const label = major && y - lastLabel >= 26
                result.push({ fraction: f, year, month, major, label })
                if (label) lastLabel = y
                lastTick = y
            }
            if (!span) break
            if (yearStep > 1) cursor.setUTCFullYear(year + direction * yearStep, direction > 0 ? 0 : 11, direction > 0 ? 1 : 31)
            else if (direction > 0) cursor.setUTCMonth(month, 1)
            else cursor.setUTCDate(0)
        }
        return result
    }

    return { dates, positions, at, ticks }
}
