/**
 * 某天某地的日落钟点（从当天零点起的分钟数，按给定时区），误差约一两分钟。
 * 算法：美国国家海洋和大气管理局（NOAA）的 General Solar Position Calculations，
 * https://gml.noaa.gov/grad/solcalc/solareqns.PDF（天顶角取 90.833°，已含大气折射和日轮半径）。本机计算，不联网。
 * 极昼、极夜、高纬度，或时区和经度明显对不上（相机时区没调）时返回 null
 */
export function sunsetMinute(day: string, offsetMinutes: number, lat: number, lng: number): number | null {
  if (Math.abs(lat) > 66 || Math.abs(lng) > 180) return null
  const year = Number(day.slice(0, 4))
  const start = Date.UTC(year, 0, 1)
  const index = (Date.parse(`${day}T00:00:00Z`) - start) / 86_400_000
  if (!Number.isFinite(index)) return null
  const length = (Date.UTC(year + 1, 0, 1) - start) / 86_400_000
  const rad = Math.PI / 180

  let minute = 18 * 60
  // 太阳赤纬和时差随时刻缓慢变化，用上一轮的结果再算一次就够准
  for (let i = 0; i < 2; i++) {
    const g = ((2 * Math.PI) / length) * (index + (minute - offsetMinutes) / 1440 - 0.5)
    const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g))
    const decl =
      0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g)
    const cosHour = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl)
    if (cosHour <= -1 || cosHour >= 1) return null
    const noon = 720 - 4 * lng - eqTime + offsetMinutes
    if (Math.abs(noon - 720) > 180) return null
    minute = noon + (4 * Math.acos(cosHour)) / rad
  }
  return minute > 0 && minute < 1440 ? minute : null
}
