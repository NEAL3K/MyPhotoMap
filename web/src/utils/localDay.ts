import type { Photo } from '../stores/photos'

/**
 * 照片所属的“一天”：按拍摄地的当地时间。
 * 与服务端 server/src/services/days.ts 的 exifOffset / dayKey 互为镜像，改动时两边同步。
 *
 * - 记录了时区偏移（OffsetTimeOriginal，回退 OffsetTime）：UTC 时刻 + 偏移，取其日期；
 * - 没有记录：按本机时区（这类照片的 dateTaken 是把 EXIF 墙上时间当作本机时间换算出来的，
 *   本机时区的日期恰好还原拍摄当时的日期）。
 */

/** "+09:00" / "-0330" → 分钟数；不合法返回 null */
export function parseOffsetMinutes(offset: string | null | undefined): number | null {
    const m = offset?.trim().match(/^([+-])(\d{2}):?(\d{2})$/)
    if (!m) return null
    const h = Number(m[2])
    const min = Number(m[3])
    if (h > 14 || min > 59) return null
    return (m[1] === '-' ? -1 : 1) * (h * 60 + min)
}

/** 照片 EXIF 里的拍摄时区偏移（OffsetTimeOriginal，回退 OffsetTime）；取不到返回 null */
export function exifOffset(exif: Photo['exif'] | null | undefined): string | null {
    if (!exif) return null
    for (const v of [exif.OffsetTimeOriginal, exif.OffsetTime]) {
        if (typeof v === 'string' && parseOffsetMinutes(v) != null) return v.trim()
    }
    return null
}

/** 拍摄时刻 + 偏移 → 当地日期的 [年, 月, 日]（月 1 起）；dateTaken 缺失或无效返回 null */
export function localDayParts(dateTaken: string | null | undefined, offset?: string | null): [number, number, number] | null {
    if (!dateTaken) return null
    const d = new Date(dateTaken)
    if (isNaN(d.getTime())) return null
    const min = parseOffsetMinutes(offset)
    if (min != null) {
        const t = new Date(d.getTime() + min * 60_000)
        return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]
    }
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
}

/** 一张照片所属的天（YYYY-MM-DD）；没有有效拍摄时间返回 null */
export function photoDayKey(photo: Pick<Photo, 'dateTaken' | 'exif'>): string | null {
    const p = localDayParts(photo.dateTaken, exifOffset(photo.exif))
    if (!p) return null
    return `${p[0]}-${String(p[1]).padStart(2, '0')}-${String(p[2]).padStart(2, '0')}`
}
