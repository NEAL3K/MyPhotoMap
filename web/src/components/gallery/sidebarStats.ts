import type { DayGroup } from '../../utils/groupPhotosByDate'
import type { SidebarRange } from '../../composables/sidebarRange'
import type { MonthItem } from './groupMetrics'

/*
 * 画廊宽屏侧栏按日 / 按月算哪几天、数字和文字怎么写（纯函数，不碰 DOM 与地图）
 */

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
export function dayLabel(days: DayGroup[]): string {
    if (!days.length) return ''
    if (isUnknown(days)) return '未知日期'
    return `${parseInt(days[0].fullDate.split('-')[1])}月${days.map((d) => `${d.date}日`).join('、')}`
}

/** 一个位置都没有时的说明 */
export function noPointsText(days: DayGroup[], range: SidebarRange): string {
    if (isUnknown(days)) return '这些照片没有位置信息'
    if (range === 'month') return '这个月的照片没有位置信息'
    return days.length > 1 ? '这几天的照片没有位置信息' : '这一天的照片没有位置信息'
}

/** 天数与张数。按日只看一天、或没有拍摄时间时，不写天数 */
export function summaryText(days: DayGroup[], range: SidebarRange): string {
    const count = days.reduce((n, d) => n + d.photos.length, 0)
    if (isUnknown(days) || (range === 'day' && days.length === 1)) return `共 ${count} 张`
    return `拍摄 ${days.length} 天 · ${count} 张`
}

export interface Gear { name: string; count: number }

const TOP_N = 3

// 前 N 名，次数相同时保持首次出现的先后（sort 是稳定的）
function top(counts: Map<string, number>): Gear[] {
    return [...counts]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, TOP_N)
}

/** 常用的相机与镜头。没有器材信息的照片不计入 */
export function gearOf(days: DayGroup[]): { cameras: Gear[]; lenses: Gear[] } {
    const cameras = new Map<string, number>()
    const lenses = new Map<string, number>()
    for (const d of days) {
        for (const p of d.photos) {
            const cam = p.cameraName
            if (cam) cameras.set(cam, (cameras.get(cam) ?? 0) + 1)
            const lens = p.lensName
            if (lens) lenses.set(lens, (lenses.get(lens) ?? 0) + 1)
        }
    }
    return { cameras: top(cameras), lenses: top(lenses) }
}
