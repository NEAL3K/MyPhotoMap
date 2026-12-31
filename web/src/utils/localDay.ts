import type { Photo } from '../stores/photos'

/**
 * 拍摄时间：photo.dateTaken 是照片里记录的钟点（YYYY-MM-DDTHH:mm:ss.sss，不带时区），时区另存在 photo.tzOffset。
 * 显示、分天直接读钟点，不做任何换算（时段由服务端按钟点算好）；只有比较先后时才用 takenMs。
 * 与服务端 server/src/services/days.ts 互为镜像（界面要当场排序、分组），改动时两边同步。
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

/**
 * 比较先后用的时刻（毫秒）：有时区按时区，不知道时区按本机时区。缺失或无效返回 null。
 * 按时间排序一律用它，不直接对 dateTaken 做 new Date
 */
export function takenMs(photo: { dateTaken?: string | null; tzOffset?: string | null }): number | null {
    if (!photo.dateTaken) return null
    const min = parseOffsetMinutes(photo.tzOffset)
    const t = min == null ? Date.parse(photo.dateTaken) : Date.parse(photo.dateTaken + 'Z') - min * 60_000
    return Number.isNaN(t) ? null : t
}

/**
 * 拍摄时的钟点。返回的 Date 把年月日时分秒放在 UTC 字段里，显示时只能用 getUTC* 或带 timeZone: 'UTC' 的格式化。
 * dateTaken 缺失或无效返回 null。界面上显示拍摄时间一律经过这里
 */
export function localWallTime(dateTaken: string | null | undefined): Date | null {
    if (!dateTaken) return null
    const d = new Date(dateTaken + 'Z')
    return Number.isNaN(d.getTime()) ? null : d
}

/**
 * 一个时刻（UTC 时间串，如操作时间、导出时间）的钟点，返回值的用法同 localWallTime。
 * 传了时区按时区，没传按本机时区
 */
export function instantWallTime(iso: string | null | undefined, offset?: string | null): Date | null {
    if (!iso) return null
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return null
    const min = parseOffsetMinutes(offset)
    if (min != null) return new Date(d.getTime() + min * 60_000)
    const t = new Date(0)
    t.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate())
    t.setUTCHours(d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
    return t
}

/** 一张照片所属的天（YYYY-MM-DD）；没有有效拍摄时间返回 null */
export function photoDayKey(photo: Pick<Photo, 'dateTaken'>): string | null {
    return photo.dateTaken && /^\d{4}-\d\d-\d\d/.test(photo.dateTaken) ? photo.dateTaken.slice(0, 10) : null
}

/** 完整的日期和钟点。t 是上面两个函数给出的；认不出时显示原文 */
export function formatDateTime(t: Date | null, raw?: string | null): string {
    if (!t) return raw ?? ''
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`
}
