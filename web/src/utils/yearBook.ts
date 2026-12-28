import { isEnglish, monthName } from '../composables/uiText'

/** 年度画册的数据，全部由服务端算好（server/src/services/yearBook.ts，各字段的口径见那里），照片只给编号 */
export interface YearTally { photos: number; finals: number; days: number; once: number }
export interface YearGear extends YearTally { name: string; pick: string | null }
export interface YearBookData extends YearTally {
  year: number
  firstDay: string
  lastDay: string
  cover: string | null
  ends: string[]
  all: string[]
  months: (YearTally & { month: number; picks: string[] })[]
  calendar: (YearTally & { day: string; picks: string[]; places: string[]; from: string | null; to: string | null })[]
  peak: { days: string[]; photos: number }
  peakOnce: { days: string[]; photos: number } | null
  gap: { from: string; to: string; days: number } | null
  places: { count: number; cities: number; top: (YearGear & { city: string | null })[] }
  revisits: { name: string; city: string | null; days: number; span: number; shots: { id: string; day: string }[] }[]
  cameras: YearGear[]
  lenses: YearGear[]
  focal: { known: number; counts: { mm: number; photos: number; once: number }[]; short: string | null; long: string | null; most: string | null }
  hours: { known: number; fileTime: number; days: number[]; early: string | null; late: string | null }
  sunset: { known: number; after: number; near: { id: string; minutes: number } | null }
  bursts: { groups: number; photos: number; longest: { ids: string[]; seconds: number } | null }
  finalPicks: string[]
}

// 入口展开时先读一次，紧接着打开画册不用再等；照片数据变过（version）就重读
let last: { key: string; data: Promise<YearBookData> } | null = null
export function loadYearBook(year: string, version: number): Promise<YearBookData> {
  const key = `${year}@${version}`
  if (last?.key !== key) {
    const data = fetch(`/api/photos/year/${year}`).then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return (await res.json()) as YearBookData
    })
    last = { key, data }
    data.catch(() => { if (last?.data === data) last = null })
  }
  return last.data
}

/** 唯一的第一名；并列时为 null，界面就不说谁最多 */
export function leader<T>(list: T[], valueOf: (x: T) => number): T | null {
  const top = Math.max(...list.map(valueOf))
  const first = list.filter((x) => valueOf(x) === top)
  return first.length === 1 ? first[0] : null
}

export const count = (n: number) => n.toLocaleString('en-US')
export const monthText = (month: number) => (isEnglish.value ? monthName(String(month)) : `${month}月`)
export const dayText = (day: string) => {
  const d = Number(day.slice(8, 10))
  return isEnglish.value ? `${monthText(Number(day.slice(5, 7)))} ${d}` : `${Number(day.slice(5, 7))}月${d}日`
}
