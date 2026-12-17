import { ApiError } from '../utils/apiError'

/**
 * 预设参数：一个预设描述一种事件的“形状”，只能调整下面这组固定参数，不支持任意条件表达式。
 * 这里是参数的唯一定义与校验处（validatePresetParams），也存放两个内置预设的默认值。
 * 不依赖数据库，db.ts 写入内置预设时直接引用。
 */
export type PresetParams = {
  minDays: number // 至少几天（日期跨度，首尾都算）
  maxDays: number | null // 至多几天；null = 不限
  maxGapDays: number // 相邻两个符合条件的日子之间最多空几天
  awayOnly: boolean // 是否要求在常驻地以外
  maxSpreadMeters: number | null // 照片的空间集中程度：都在多少米范围内；null = 不限制（按天聚合）
  denseWindowHours: number | null // 时间密集度：在多少小时内…
  denseMinPhotos: number | null // …至少拍了多少张；与 denseWindowHours 同时给出或同时为 null
  minPhotos: number // 最少张数
  editedOnly: boolean // 只统计成片
  naming: 'city_ym' | 'venue_date' // 命名方式：城市 + 年月 / 场馆 + 日期
}

export const PARAM_KEYS = [
  'minDays',
  'maxDays',
  'maxGapDays',
  'awayOnly',
  'maxSpreadMeters',
  'denseWindowHours',
  'denseMinPhotos',
  'minPhotos',
  'editedOnly',
  'naming',
] as const

export const NAMINGS = ['city_ym', 'venue_date'] as const

// 取值上限：防止误传离谱的数，不代表推荐范围
const LIMITS = {
  days: 366,
  gap: 30,
  spread: 100_000, // 米
  hours: 72,
  photos: 100_000,
}

export type BuiltinPreset = { id: string; name: string; description: string; params: PresetParams }

/** 内置预设与它们的默认参数（「恢复默认」回到这里）。阈值按真实照片库跑过后确定，依据见 docs/albums.md */
export const BUILTIN_PRESETS: BuiltinPreset[] = [
  {
    id: 'trip',
    name: '多日旅行',
    description: '在常驻地以外连续 2 天以上，允许中间空一天，达到最少张数',
    params: {
      minDays: 2,
      maxDays: null,
      maxGapDays: 1,
      awayOnly: true,
      maxSpreadMeters: null,
      denseWindowHours: null,
      denseMinPhotos: null,
      minPhotos: 15,
      editedOnly: false,
      naming: 'city_ym',
    },
  },
  {
    id: 'event',
    name: '展会活动',
    description: '1–3 天，照片集中在一个场馆范围内，短时间内拍得很密；本地活动也能识别',
    params: {
      minDays: 1,
      maxDays: 3,
      maxGapDays: 0,
      awayOnly: false,
      maxSpreadMeters: 800,
      denseWindowHours: 3,
      denseMinPhotos: 30,
      minPhotos: 30,
      editedOnly: false,
      naming: 'venue_date',
    },
  },
]

export function builtinPreset(id: string): BuiltinPreset | undefined {
  return BUILTIN_PRESETS.find((p) => p.id === id)
}

const bad = (msg: string): never => {
  throw new ApiError(400, msg)
}

function int(raw: Record<string, unknown>, k: string, min: number, max: number, nullable: boolean): number | null {
  const v = raw[k]
  if (v === null && nullable) return null
  if (typeof v !== 'number' || !Number.isInteger(v)) return bad(`${k} 必须是整数${nullable ? '或 null' : ''}`)
  if (v < min || v > max) return bad(`${k} 必须在 ${min} 到 ${max} 之间：${v}`)
  return v
}

function num(raw: Record<string, unknown>, k: string, max: number): number | null {
  const v = raw[k]
  if (v === null) return null
  if (typeof v !== 'number' || !Number.isFinite(v)) return bad(`${k} 必须是数字或 null`)
  if (v <= 0 || v > max) return bad(`${k} 必须大于 0、不超过 ${max}：${v}`)
  return v
}

function bool(raw: Record<string, unknown>, k: string): boolean {
  const v = raw[k]
  if (typeof v !== 'boolean') return bad(`${k} 必须是 true 或 false`)
  return v
}

/**
 * 严格校验一整组预设参数：必须给全每一项，不认识的字段、类型或范围不对都拒绝（400）。
 * 输出字段顺序固定，可直接存库
 */
export function validatePresetParams(input: unknown): PresetParams {
  if (input == null || typeof input !== 'object' || Array.isArray(input)) return bad('预设参数必须是一个对象')
  const raw = input as Record<string, unknown>
  for (const k of Object.keys(raw)) {
    if (!(PARAM_KEYS as readonly string[]).includes(k)) bad(`预设参数里有不认识的字段：${k}（可用：${PARAM_KEYS.join('、')}）`)
  }
  const missing = PARAM_KEYS.filter((k) => !(k in raw) || raw[k] === undefined)
  if (missing.length) bad(`预设参数缺少：${missing.join('、')}`)

  const minDays = int(raw, 'minDays', 1, LIMITS.days, false) as number
  const maxDays = int(raw, 'maxDays', 1, LIMITS.days, true)
  if (maxDays != null && maxDays < minDays) bad(`maxDays（${maxDays}）不能小于 minDays（${minDays}）`)
  const maxGapDays = int(raw, 'maxGapDays', 0, LIMITS.gap, false) as number
  const awayOnly = bool(raw, 'awayOnly')
  const maxSpreadMeters = num(raw, 'maxSpreadMeters', LIMITS.spread)
  const denseWindowHours = num(raw, 'denseWindowHours', LIMITS.hours)
  const denseMinPhotos = int(raw, 'denseMinPhotos', 1, LIMITS.photos, true)
  if ((denseWindowHours == null) !== (denseMinPhotos == null)) bad('denseWindowHours 与 denseMinPhotos 必须同时给出，或同时为 null（不检查时间密集度）')
  const minPhotos = int(raw, 'minPhotos', 1, LIMITS.photos, false) as number
  const editedOnly = bool(raw, 'editedOnly')
  const naming = raw.naming
  if (typeof naming !== 'string' || !(NAMINGS as readonly string[]).includes(naming)) bad(`naming 必须是 ${NAMINGS.join(' 或 ')}`)

  return {
    minDays,
    maxDays,
    maxGapDays,
    awayOnly,
    maxSpreadMeters,
    denseWindowHours,
    denseMinPhotos,
    minPhotos,
    editedOnly,
    naming: naming as PresetParams['naming'],
  }
}

/** 在一组完整参数上叠加部分参数（临时覆盖或 PATCH），结果整体重新校验 */
export function mergePresetParams(base: PresetParams, overrides: unknown): PresetParams {
  if (overrides == null) return base
  if (typeof overrides !== 'object' || Array.isArray(overrides)) return bad('参数覆盖必须是一个对象')
  for (const k of Object.keys(overrides)) {
    if (!(PARAM_KEYS as readonly string[]).includes(k)) bad(`预设参数里有不认识的字段：${k}（可用：${PARAM_KEYS.join('、')}）`)
  }
  return validatePresetParams({ ...base, ...(overrides as Record<string, unknown>) })
}
