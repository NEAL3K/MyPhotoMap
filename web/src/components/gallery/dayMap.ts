import type { DayGroup } from '../../utils/groupPhotosByDate'
import type { MonthItem } from './groupMetrics'

/*
 * 画廊宽屏侧栏的地图卡片画哪几天、写什么字、什么时候换（纯函数，不碰 DOM 与地图）
 */

/** 停在同一天（或同一行）这么久才换地图（ms） */
export const SETTLE_MS = 180
/** 这段时间里滚动超过视口高度的这个比例，算还在快速滚动，继续等 */
export const FAST_RATIO = 0.2

const daysOf = (item: MonthItem): DayGroup[] => (item.kind === 'row' ? item.days : [item.day])

/**
 * 正在看的几天：day 所在的那一项（单独成组的一天，或并排行里的全部几天）。
 * day 为 null（停在年 / 月标题上）时取这个月的第一项，也就是接下来的第一天
 */
export function readingDays(items: MonthItem[], day: string | null): DayGroup[] {
    const item = items.find((it) => daysOf(it).some((d) => d.fullDate === day)) ?? items[0]
    return item ? daysOf(item) : []
}

/** 几天里不同的拍摄位置 [经度, 纬度]，重合的（精确到约一米）只留一个 */
export function pointsOf(days: DayGroup[]): Array<[number, number]> {
    const points = new Map<string, [number, number]>()
    for (const d of days) {
        for (const p of d.photos) {
            // 与照片查看器的坐标取值一致：优先库里的坐标，缺失时用 EXIF
            const rawLat = p.latitude ?? p.exif?.GPSLatitude
            const rawLng = p.longitude ?? p.exif?.GPSLongitude
            if (rawLat == null || rawLng == null) continue
            const lat = Number(rawLat)
            const lng = Number(rawLng)
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue
            const key = `${lat.toFixed(5)},${lng.toFixed(5)}`
            if (!points.has(key)) points.set(key, [lng, lat])
        }
    }
    return [...points.values()]
}

const isUnknown = (days: DayGroup[]) => days[0]?.fullDate.startsWith('未知日期') ?? false

/** 地图上的日期：「11月3日」，并排的几天「11月9日、7日、6日」（同一行不跨月） */
export function dayMapLabel(days: DayGroup[]): string {
    if (!days.length) return ''
    if (isUnknown(days)) return '未知日期'
    return `${parseInt(days[0].fullDate.split('-')[1])}月${days.map((d) => `${d.date}日`).join('、')}`
}

/** 一个位置都没有时的说明 */
export function noPointsText(days: DayGroup[]): string {
    if (isUnknown(days)) return '这些照片没有位置信息'
    return days.length > 1 ? '这几天的照片没有位置信息' : '这一天的照片没有位置信息'
}

/**
 * 停下来才执行：每次 arm 重新计时，到点时如果这段时间滚动得很快就再等一轮。
 * 只在读到的日期变化时 arm，不监听滚动
 */
export function createSettler(apply: () => void, scrollY: () => number, viewportHeight: () => number) {
    let timer: ReturnType<typeof setTimeout> | undefined
    function cancel() {
        clearTimeout(timer)
        timer = undefined
    }
    function arm() {
        cancel()
        const from = scrollY()
        timer = setTimeout(() => {
            timer = undefined
            if (Math.abs(scrollY() - from) > viewportHeight() * FAST_RATIO) arm()
            else apply()
        }, SETTLE_MS)
    }
    return { arm, cancel }
}
