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

/** 不超过这么多天时按天画刻度，指针旁写到日 */
const SHORT = 62

/** 输入按画廊显示顺序排列的已知日期。从第一天画到最后一天，每天一样长，中间没有照片的年份不压缩。 */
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
    const direction = span > 0 ? 1 : -1
    const byDay = Math.abs(span) <= SHORT
    // 只有一天时都在最上面
    const fraction = (day: number) => (day === start ? 0 : span ? (day - start) / span : Infinity)
    const positions = days.map(fraction)

    function at(f: number) {
        const point = Math.min(1, Math.max(0, f))
        const day = Math.round(start + point * span)
        // 没有照片的日子算到最近的拍摄日，等距时选较新的。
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
        return { date: dates[lo], index: lo }
    }

    function ticks(height: number): TimelineTick[] {
        const result: TimelineTick[] = []
        const cursor = new Date(start * DAY)
        let lastTick = -Infinity
        let lastLabel = -Infinity
        const yearHeight = (365 * height) / Math.abs(span)
        // 每月在进入该月的第一天画线，范围很短时每天画一条。极长时间跨度只取部分年份，避免密集刻度糊成一片。
        const yearStep = Math.max(1, Math.ceil(Math.abs(span) * 4 / (365 * Math.max(height, 1))))
        while (Number.isFinite(cursor.getTime())) {
            const f = fraction(cursor.getTime() / DAY)
            if (f > 1) break
            const year = cursor.getUTCFullYear()
            const month = cursor.getUTCMonth() + 1
            const major = f === 0 || year !== result[result.length - 1].year
            const y = f * height
            if (major || y - lastTick >= 4) {
                // 第一年只剩一小段、放不下两个年份时，写后面完整的那一年
                if (major && f > 0 && lastLabel === 0 && y < 26 && yearHeight >= 26) {
                    result[0].label = false
                    lastLabel = -Infinity
                }
                const label = major && y - lastLabel >= 26
                result.push({ fraction: f, year, month, major, label })
                if (label) lastLabel = y
                lastTick = y
            }
            if (byDay) cursor.setUTCDate(cursor.getUTCDate() + direction)
            else if (yearStep > 1) cursor.setUTCFullYear(year + direction * yearStep, direction > 0 ? 0 : 11, direction > 0 ? 1 : 31)
            else if (direction > 0) cursor.setUTCMonth(month, 1)
            else cursor.setUTCDate(0)
        }
        return result
    }

    return { dates, positions, byDay, at, ticks }
}
