export type DaySummary = {
  date: string // YYYY-MM-DD
  count: number
}

/**
 * 从 EXIF（JSON 字符串或已解析对象）取拍摄时区偏移，形如 "+09:00"：OffsetTimeOriginal，回退 OffsetTime。
 * 取不到或格式不对返回 null（表示没有记录时区）。
 * 与 web/src/utils/localDay.ts 的 exifOffset 互为镜像，改动时两边同步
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

/**
 * 照片所属的“天”（YYYY-MM-DD）：按拍摄地的当地时间。
 * - 记录了时区偏移：UTC 时刻 + 偏移，取其日期；
 * - 没有记录：按本机时区（这类照片的 dateTaken 是把 EXIF 墙上时间当作本机时间换算出来的，本机时区的日期恰好还原拍摄当时的日期）。
 * 与 web/src/utils/localDay.ts 的 localDayKey 互为镜像，改动时两边同步。缺失或无效的日期返回 null
 */
export function dayKey(dateTaken: string | null | undefined, offset?: string | null): string | null {
  if (!dateTaken) return null
  const d = new Date(dateTaken)
  if (isNaN(d.getTime())) return null
  const min = parseOffsetMinutes(offset)
  if (min != null) {
    const t = new Date(d.getTime() + min * 60_000)
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
  }
  const y = String(d.getFullYear())
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 按“一天”规则从行里算出日期：行带 EXIF（JSON）时用其中的时区偏移 */
export function rowDayKey(row: { dateTaken?: string | null; exif?: string | null }): string | null {
  return dayKey(row.dateTaken, exifOffset(row.exif))
}

/** 纯函数：按天汇总照片数 */
export function aggregateDays(rows: { dateTaken?: string | null; exif?: string | null }[], year?: string): DaySummary[] {
  const byDay = new Map<string, number>()
  for (const r of rows) {
    const key = rowDayKey(r)
    if (!key) continue
    if (year && !key.startsWith(year + '-')) continue
    byDay.set(key, (byDay.get(key) ?? 0) + 1)
  }
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, count]) => ({ date, count }))
}
