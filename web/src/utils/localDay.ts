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

/** 照片 EXIF 里的拍摄时区偏移（OffsetTimeOriginal，回退 OffsetTime）；取不到返回 null。没经过照片 store 的接口数据里 exif 是 JSON 字符串，也接受 */
export function exifOffset(exif: Photo['exif'] | string | null | undefined): string | null {
    if (!exif) return null
    let obj: NonNullable<Photo['exif']> | null
    if (typeof exif === 'string') {
        try {
            obj = JSON.parse(exif)
        } catch {
            return null
        }
    } else {
        obj = exif
    }
    if (!obj || typeof obj !== 'object') return null
    for (const v of [obj.OffsetTimeOriginal, obj.OffsetTime]) {
        if (typeof v === 'string' && parseOffsetMinutes(v) != null) return v.trim()
    }
    return null
}

/**
 * 拍摄地当时的钟表时间。返回的 Date 把年月日时分秒放在 UTC 字段里，显示时只能用 getUTC* 或带 timeZone: 'UTC' 的格式化。
 * offset 可传 "+09:00" 这样的字符串或分钟数；没有时区记录时按本机时区还原。dateTaken 缺失或无效返回 null。
 * 界面上显示拍摄时间一律经过这里，不直接对 dateTaken 取本机时间。
 */
export function localWallTime(dateTaken: string | null | undefined, offset?: string | number | null): Date | null {
    if (!dateTaken) return null
    const d = new Date(dateTaken)
    if (isNaN(d.getTime())) return null
    const min = typeof offset === 'number' ? offset : parseOffsetMinutes(offset)
    if (min != null) return new Date(d.getTime() + min * 60_000)
    const t = new Date(0)
    t.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate())
    t.setUTCHours(d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
    return t
}

/** 拍摄时刻 + 偏移 → 当地日期的 [年, 月, 日]（月 1 起）；dateTaken 缺失或无效返回 null */
export function localDayParts(dateTaken: string | null | undefined, offset?: string | null): [number, number, number] | null {
    const t = localWallTime(dateTaken, offset)
    return t ? [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()] : null
}

/** 一张照片所属的天（YYYY-MM-DD）；没有有效拍摄时间返回 null */
export function photoDayKey(photo: Pick<Photo, 'dateTaken' | 'exif'>): string | null {
    const p = localDayParts(photo.dateTaken, exifOffset(photo.exif))
    if (!p) return null
    return `${p[0]}-${String(p[1]).padStart(2, '0')}-${String(p[2]).padStart(2, '0')}`
}
