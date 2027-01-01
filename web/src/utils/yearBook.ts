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
  all: string[] | null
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
  bursts: { groups: number; photos: number; longest: { photos: number; ids: string[]; seconds: number } | null }
  finalPicks: string[]
}

type Covers = Record<string, string | null>
let covers: { key: string; data: Promise<Covers> } | undefined

export function loadYearBookCovers(years: string, version: number, trashRev: string, signal?: AbortSignal) {
  const key = `${years}@${version}@${trashRev}`
  if (covers?.key === key) return covers.data

  const url = `/api/photos/year-covers?years=${years}`
  let retryable = true
  async function read(): Promise<Covers> {
    const res = await fetch(url, { signal })
    if (!res.ok) {
      retryable = res.status >= 500 || res.status === 408 || res.status === 429
      throw new Error(`HTTP ${res.status}`)
    }
    return res.json()
  }

  // 网络中断和服务端临时失败只重试一次。切走或换版本后不再补发旧请求。
  const data: Promise<Covers> = read().catch(async (error) => {
    if (signal?.aborted || !retryable) throw error
    await new Promise((resolve) => setTimeout(resolve, 400))
    if (signal?.aborted || covers?.data !== data) throw error
    return read()
  })
  covers = { key, data }
  const discard = () => { if (covers?.data === data) covers = undefined }
  signal?.addEventListener('abort', discard, { once: true })
  data.then(() => signal?.removeEventListener('abort', discard), discard)
  return data
}

// 只缓存打开过的画册。
// 放进垃圾桶和恢复只改变清单版本，不改变照片版本。重开画册时也要核对两者。
const loaded = new Map<string, { key: string; data: Promise<YearBookData> }>()
export function loadYearBook(year: string, version: number, trashRev: string): Promise<YearBookData> {
  const key = `${version}@${trashRev}`
  const last = loaded.get(year)
  if (last?.key === key) return last.data
  const data = fetch(`/api/photos/year/${year}`).then(async (res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as YearBookData
  })
  loaded.set(year, { key, data })
  data.catch(() => { if (loaded.get(year)?.data === data) loaded.delete(year) })
  return data
}

/** 唯一的第一名；并列或一张都没有时不说谁最多 */
export function leader<T>(list: T[], valueOf: (x: T) => number): T | null {
  const top = Math.max(...list.map(valueOf))
  if (top <= 0) return null
  const first = list.filter((x) => valueOf(x) === top)
  return first.length === 1 ? first[0] : null
}

/** 重选连拍后尽量停在同一张；它已移出时先找后面的，再往前找。换组从头开始。 */
export function burstIndex(ids: string[], previous: string[], at: number): number {
  const available = new Set(ids)
  const id = previous.slice(at).find((x) => available.has(x))
    ?? previous.slice(0, at).reverse().find((x) => available.has(x))
  return id === undefined ? 0 : ids.indexOf(id)
}

export const count = (n: number) => n.toLocaleString('en-US')
export const monthText = (month: number) => (isEnglish.value ? monthName(String(month)) : `${month}月`)
export const dayText = (day: string) => {
  const d = Number(day.slice(8, 10))
  return isEnglish.value ? `${monthText(Number(day.slice(5, 7)))} ${d}` : `${Number(day.slice(5, 7))}月${d}日`
}
