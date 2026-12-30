import { calendarDay } from '../components/gallery/timeline'
import type { DayGroup, YearGroup } from './groupPhotosByDate'

/** 一年的四个统计：张数、拍摄天数、最长连续天数、张数最多的一天（一样多时取画廊里靠前的） */
export function yearStats(year: YearGroup) {
  const days = year.months.flatMap((m) => m.days).filter((d) => d.photos.length)
  let streak = 0
  let run = 0
  let last = NaN
  let top: DayGroup | null = null
  for (const d of days) {
    const at = calendarDay(d.fullDate)
    run = Math.abs(at - last) === 1 ? run + 1 : 1
    streak = Math.max(streak, run)
    last = at
    if (!top || d.photos.length > top.photos.length) top = d
  }
  return { photos: year.photoCount, days: days.length, streak, top }
}
