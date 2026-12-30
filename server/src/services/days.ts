/**
 * 从 EXIF（JSON 字符串或已解析对象）取照片里记录的时区偏移，形如 "+09:00"：OffsetTimeOriginal，回退 OffsetTime。
 * 取不到或格式不对返回 null（表示没有记录时区）。
 * 只在读原图和升级旧数据时用；其余地方读 photos.tzOffset
 */
export function exifOffset(exif: string | Record<string, unknown> | null | undefined): string | null {
  if (!exif) return null
  let obj: Record<string, unknown> | null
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
  for (const k of ['OffsetTimeOriginal', 'OffsetTime']) {
    const v = obj[k]
    if (typeof v === 'string' && parseOffsetMinutes(v) != null) return v.trim()
  }
  return null
}

/** "+09:00" / "-0330" → 分钟数；不合法返回 null */
export function parseOffsetMinutes(offset: string | null | undefined): number | null {
  const m = offset?.trim().match(/^([+-])(\d{2}):?(\d{2})$/)
  if (!m) return null
  const h = Number(m[2])
  const min = Number(m[3])
  if (h > 14 || min > 59) return null
  return (m[1] === '-' ? -1 : 1) * (h * 60 + min)
}

/** 分钟数 → "+09:00" */
export function formatOffset(minutes: number): string {
  const a = Math.abs(minutes)
  return `${minutes < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`
}

/*
 * photos.dateTaken 存的是照片里记录的钟点（YYYY-MM-DDTHH:mm:ss.sss，不带时区），时区另存在 tzOffset。
 * 显示、分天、时段、日期范围直接读钟点，不做任何换算；只有比较先后时才用 takenMs。
 */

/** 年月日时分秒 → 钟点文字；不是存在的日期时间返回 undefined（不经过任何时区） */
export function wallText(y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0, ms = 0): string | undefined {
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59) return undefined
  const t = new Date(0)
  t.setUTCFullYear(y, mo - 1, d)
  t.setUTCHours(h, mi, s, ms)
  return t.getUTCDate() === d ? t.toISOString().slice(0, -1) : undefined
}

/** 一个时刻在本机时区里的钟点（文件修改时间、认不出写法的日期用） */
export function wallFromDate(d: Date): string {
  return wallText(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())!
}

/**
 * 比较先后用的时刻（毫秒）：有时区按时区，不知道时区按本机时区。缺失或无效返回 null。
 * SQL 里是 taken_ms；与 web/src/utils/localDay.ts 的 takenMs 互为镜像，改动时两边同步
 */
export function takenMs(dateTaken: string | null | undefined, tzOffset?: string | null): number | null {
  if (!dateTaken) return null
  const min = parseOffsetMinutes(tzOffset)
  const t = min == null ? Date.parse(dateTaken) : Date.parse(dateTaken + 'Z') - min * 60_000
  return Number.isNaN(t) ? null : t
}

/** 照片所属的“天”（YYYY-MM-DD），就是钟点的日期部分；SQL 里是 local_day */
export function dayKey(dateTaken: string | null | undefined): string | null {
  return dateTaken && /^\d{4}-\d\d-\d\d/.test(dateTaken) ? dateTaken.slice(0, 10) : null
}

/** 钟点的小时（0–23） */
export function hourOf(dateTaken: string | null | undefined): number | null {
  const m = dateTaken?.match(/^\d{4}-\d\d-\d\dT(\d\d)/)
  return m ? Number(m[1]) : null
}

/** 钟点从当天零点起的分钟数，秒算成小数 */
export function minuteOf(dateTaken: string | null | undefined): number | null {
  const m = dateTaken?.match(/^\d{4}-\d\d-\d\dT(\d\d):(\d\d):(\d\d)/)
  return m ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 60 : null
}
