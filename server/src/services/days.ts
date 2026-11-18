export type DaySummary = {
  date: string // YYYY-MM-DD
  count: number
}

/**
 * 照片所属的“天”（YYYY-MM-DD）
 * 必须与 web/src/utils/groupPhotosByDate.ts 保持一致：new Date(dateTaken) + 本地时间 getter
 * （服务端与浏览器在同一台机器上，本地时区一致）。缺失或无效的日期返回 null
 */
export function dayKey(dateTaken: string | null | undefined): string | null {
  if (!dateTaken) return null
  const d = new Date(dateTaken)
  if (isNaN(d.getTime())) return null
  const y = String(d.getFullYear())
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 纯函数：按天汇总照片数 */
export function aggregateDays(rows: { dateTaken?: string | null }[], year?: string): DaySummary[] {
  const byDay = new Map<string, number>()
  for (const r of rows) {
    const key = dayKey(r.dateTaken)
    if (!key) continue
    if (year && !key.startsWith(year + '-')) continue
    byDay.set(key, (byDay.get(key) ?? 0) + 1)
  }
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, count]) => ({ date, count }))
}
