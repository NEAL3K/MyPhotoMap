import { getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { DAY_SQL } from './photoFilter'

/**
 * 常驻地：只用来判断一张照片 / 一段行程“是否在外地”（预设里的“要求在常驻地以外”）。
 * - 没有手动设置时自动推断：拍照天数（按“一天”规则数不同的日期）最多的城市，只取一个；
 * - 手动设置后用手动的城市列表（可以有多个），自动推断不再生效，直到恢复自动。
 * 城市与筛选条件的 cities 是同一个取值（照片所属地点组的城市名），完全匹配。
 */

const SETTING_KEY = 'residenceCities' // JSON 字符串数组；没有这条设置 = 自动
const MAX_CITIES = 20
const MAX_TEXT = 200

export type CityDays = { city: string; days: number; photos: number }

export type Residence = {
  mode: 'auto' | 'manual'
  cities: string[] // 当前生效的常驻地；自动模式下最多一个，图库里没有带城市和日期的照片时为空
  inferred: CityDays | null // 自动推断的结果（手动模式下也给出，供对照）
  candidates: CityDays[] // 图库里每个城市的拍照天数，天数多的在前；界面据此给出选择
}

/** 每个城市的拍照天数与张数：天数多的在前，其次张数多，其次按名称 */
export function cityDays(): CityDays[] {
  const rows = getDB()
    .prepare(
      `SELECT p.city AS city, COUNT(DISTINCT ${DAY_SQL()}) AS days, COUNT(*) AS photos
       FROM photos p WHERE NULLIF(p.city, '') IS NOT NULL AND p.dateTaken IS NOT NULL GROUP BY p.city`,
    )
    .all() as CityDays[]
  return rows
    .filter((r) => r.days > 0)
    .sort((a, b) => b.days - a.days || b.photos - a.photos || a.city.localeCompare(b.city, 'zh-CN'))
}

function manualCities(): string[] | null {
  const raw = getSetting(SETTING_KEY)
  if (!raw) return null
  try {
    const arr = JSON.parse(raw)
    if (Array.isArray(arr) && arr.length && arr.every((x) => typeof x === 'string')) return arr
  } catch {
    // 设置损坏时按自动处理
  }
  return null
}

export function getResidence(): Residence {
  const candidates = cityDays()
  const inferred = candidates[0] ?? null
  const manual = manualCities()
  if (manual) return { mode: 'manual', cities: manual, inferred, candidates }
  return { mode: 'auto', cities: inferred ? [inferred.city] : [], inferred, candidates }
}

/** 当前生效的常驻地城市（给预设等判断“是否在外地”的地方复用） */
export function residenceCities(): string[] {
  return getResidence().cities
}

/**
 * 某个城市是否在常驻地以外。没有城市（无 GPS 或没有地名）返回 null：无法判断，由调用方决定怎么算；
 * 还没有常驻地（图库里没有可推断的照片、也没手动设置）时同样返回 null
 */
export function isAwayCity(city: string | null | undefined, residence: string[] = residenceCities()): boolean | null {
  if (!city || !residence.length) return null
  return !residence.includes(city)
}

/** 手动设置常驻地；null 或空数组 = 恢复自动。返回设置后的状态 */
export function setResidence(input: unknown): Residence {
  if (input == null || (Array.isArray(input) && input.length === 0)) {
    getDB().prepare('DELETE FROM settings WHERE key = ?').run(SETTING_KEY)
    return getResidence()
  }
  if (!Array.isArray(input)) throw new ApiError(400, 'cities 必须是字符串数组，或 null（恢复自动）')
  const cities: string[] = []
  for (const x of input) {
    if (typeof x !== 'string') throw new ApiError(400, 'cities 的每一项都必须是字符串')
    const t = x.trim()
    if (!t) throw new ApiError(400, 'cities 里不能有空字符串')
    if (t.length > MAX_TEXT) throw new ApiError(400, `城市名不能超过 ${MAX_TEXT} 个字符`)
    if (!cities.includes(t)) cities.push(t)
  }
  if (cities.length > MAX_CITIES) throw new ApiError(400, `常驻地最多 ${MAX_CITIES} 个`)
  setSetting(SETTING_KEY, JSON.stringify(cities))
  return getResidence()
}
