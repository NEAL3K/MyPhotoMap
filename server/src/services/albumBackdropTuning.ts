import { getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'

/**
 * 相册墙背景走马灯的参数：日间、夜间各一套，存在照片库数据库里，所有浏览器和设备共用。
 * 字段和范围与界面（web 的 AlbumWallBackdrop.vue）保持一致；界面没有保存过时用界面自带的出厂默认值，这里不放默认值。
 */

const SETTING_KEY = 'albumBackdropTuning' // JSON：{ dark?: Tuning, light?: Tuning }；没有这条设置 = 都用出厂默认值

export type BackdropMode = 'dark' | 'light'

export type BackdropTuning = {
  offsetX: number
  areaWidth: number
  cols: number
  colWidth: number
  heightScale: number
  blur: number
  opacity: number
  brightness: number
  midDensity: number
  topFade: number
  edgeFade: number
}

export type SavedBackdropTuning = Partial<Record<BackdropMode, BackdropTuning>>

const BOUNDS: Record<keyof BackdropTuning, { min: number; max: number; int?: boolean }> = {
  offsetX: { min: -80, max: 80 },
  areaWidth: { min: 15, max: 160 },
  cols: { min: 2, max: 48, int: true },
  colWidth: { min: 28, max: 420 },
  heightScale: { min: 0.3, max: 3.5 },
  blur: { min: 0, max: 30 },
  opacity: { min: 0, max: 1 },
  brightness: { min: 0.4, max: 1.8 },
  midDensity: { min: 0, max: 1 },
  topFade: { min: 0, max: 60 },
  edgeFade: { min: 0, max: 1 },
}

const FIELDS = Object.keys(BOUNDS) as (keyof BackdropTuning)[]

/** 一套参数：每个字段都必须是有限数字，超出范围的夹到边界；缺字段或类型不对返回 null */
function normalize(raw: unknown): BackdropTuning | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const src = raw as Record<string, unknown>
  const out = {} as BackdropTuning
  for (const k of FIELDS) {
    const v = src[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    const b = BOUNDS[k]
    const clamped = Math.min(b.max, Math.max(b.min, v))
    out[k] = b.int ? Math.round(clamped) : clamped
  }
  return out
}

/** 已保存的参数；没保存过（或设置损坏）返回 null。只含保存过的那个模式 */
export function getBackdropTuning(): SavedBackdropTuning | null {
  const raw = getSetting(SETTING_KEY)
  if (!raw) return null
  try {
    const p = JSON.parse(raw)
    const out: SavedBackdropTuning = {}
    const dark = normalize(p?.dark)
    const light = normalize(p?.light)
    if (dark) out.dark = dark
    if (light) out.light = light
    return out.dark || out.light ? out : null
  } catch {
    return null // 设置损坏时当作没保存过
  }
}

/** 只更新一个模式的参数，另一个模式保留；返回保存后的全部 */
export function saveBackdropTuning(mode: unknown, tuning: unknown): SavedBackdropTuning {
  if (mode !== 'dark' && mode !== 'light') throw new ApiError(400, "mode 必须是 'dark' 或 'light'")
  const t = normalize(tuning)
  if (!t) throw new ApiError(400, `tuning 必须包含全部字段且都是数字：${FIELDS.join('、')}`)
  const next: SavedBackdropTuning = { ...(getBackdropTuning() ?? {}), [mode]: t }
  setSetting(SETTING_KEY, JSON.stringify(next))
  return next
}
