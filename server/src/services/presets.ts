import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { builtinPreset, mergePresetParams, validatePresetParams, type PresetParams } from './presetParams'

/**
 * 自动建议的预设：增删改查、复制、恢复默认。
 * - 内置预设（trip / event）可以直接改参数、启用或停用，不能改名、不能删除；「恢复默认」把参数换回代码里的默认值；
 * - 想要另一套参数又不想动内置的，可以「复制一份」成为自定义预设；
 * - 自定义预设可以任意修改和删除，删除时它的忽略记录一起删掉。
 */

const MAX_NAME = 50
const MAX_DESCRIPTION = 500
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/

type PresetRow = {
  id: string
  name: string
  description: string | null
  builtin: number
  enabled: number
  params: string
  createdAt: string
  updatedAt: string
}

export type Preset = {
  id: string
  name: string
  description: string | null
  builtin: boolean
  enabled: boolean
  params: PresetParams
  defaultParams: PresetParams | null // 内置预设的默认参数（恢复默认会回到它）；自定义为 null
  modified: boolean // 内置预设的参数是否改过
  createdAt: string
  updatedAt: string
}

function toPreset(r: PresetRow): Preset {
  let params: PresetParams
  try {
    params = validatePresetParams(JSON.parse(r.params))
  } catch (e) {
    throw new Error(`预设 ${r.id} 保存的参数已损坏：${(e as Error).message}`)
  }
  const def = r.builtin ? builtinPreset(r.id)?.params ?? null : null
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    builtin: !!r.builtin,
    enabled: !!r.enabled,
    params,
    defaultParams: def,
    modified: def ? JSON.stringify(def) !== JSON.stringify(params) : false,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }
}

function getRow(id: string): PresetRow {
  const row = getDB().prepare('SELECT * FROM album_presets WHERE id = ?').get(id) as PresetRow | undefined
  if (!row) throw new ApiError(404, `预设不存在：${id}`)
  return row
}

/** 内置的在前（trip、event 的顺序），其余按创建时间 */
export function listPresets(): Preset[] {
  const rows = getDB().prepare('SELECT * FROM album_presets ORDER BY builtin DESC, createdAt ASC, id ASC').all() as PresetRow[]
  const order = (r: PresetRow) => (r.builtin ? ['trip', 'event'].indexOf(r.id) : 99)
  return rows.sort((a, b) => order(a) - order(b)).map(toPreset)
}

export function getPreset(id: string): Preset {
  return toPreset(getRow(id))
}

function asBody(v: unknown): Record<string, unknown> {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) throw new ApiError(400, '请求体必须是 JSON 对象')
  return v as Record<string, unknown>
}

function assertKeys(body: Record<string, unknown>, allowed: string[]) {
  for (const k of Object.keys(body)) if (!allowed.includes(k)) throw new ApiError(400, `不认识的字段：${k}（可用：${allowed.join('、')}）`)
}

function checkName(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new ApiError(400, '预设名称不能为空')
  const t = v.trim()
  if (t.length > MAX_NAME) throw new ApiError(400, `预设名称不能超过 ${MAX_NAME} 个字符`)
  return t
}

function checkDescription(v: unknown): string | null {
  if (v == null) return null
  if (typeof v !== 'string') throw new ApiError(400, '说明必须是字符串或 null')
  const t = v.trim()
  if (t.length > MAX_DESCRIPTION) throw new ApiError(400, `说明不能超过 ${MAX_DESCRIPTION} 个字符`)
  return t || null
}

function checkEnabled(v: unknown): boolean {
  if (typeof v !== 'boolean') throw new ApiError(400, 'enabled 必须是 true 或 false')
  return v
}

/** 用户指定的 id：小写字母、数字和连字符，2–40 个字符以内，不能与已有预设重复 */
function checkNewId(v: unknown): string {
  if (typeof v !== 'string' || !SLUG_RE.test(v)) throw new ApiError(400, 'id 只能由小写字母、数字和连字符组成，以字母或数字开头，最长 40 个字符')
  if (getDB().prepare('SELECT 1 FROM album_presets WHERE id = ?').get(v)) throw new ApiError(409, `预设 id 已被占用：${v}`)
  return v
}

/** 自动生成 id：custom-1、custom-2…，取第一个没被占用的 */
function nextId(): string {
  const taken = new Set((getDB().prepare('SELECT id FROM album_presets').all() as { id: string }[]).map((r) => r.id))
  for (let i = 1; ; i++) if (!taken.has(`custom-${i}`)) return `custom-${i}`
}

function insert(id: string, name: string, description: string | null, enabled: boolean, params: PresetParams): Preset {
  const now = new Date().toISOString()
  getDB()
    .prepare('INSERT INTO album_presets (id, name, description, builtin, enabled, params, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?, ?, ?)')
    .run(id, name, description, enabled ? 1 : 0, JSON.stringify(params), now, now)
  return getPreset(id)
}

/** 新建自定义预设：{ id?, name, description?, enabled?, params（必须给全） } */
export function createPreset(input: unknown): Preset {
  const body = asBody(input)
  assertKeys(body, ['id', 'name', 'description', 'enabled', 'params'])
  const name = checkName(body.name)
  const params = validatePresetParams(body.params)
  const id = body.id == null ? nextId() : checkNewId(body.id)
  return insert(id, name, checkDescription(body.description), body.enabled == null ? true : checkEnabled(body.enabled), params)
}

/** 复制一份成为自定义预设：{ id?, name? }，名称默认「原名（副本）」；参数、说明照抄当前值 */
export function duplicatePreset(sourceId: string, input: unknown): Preset {
  const src = getPreset(sourceId)
  const body = input == null ? {} : asBody(input)
  assertKeys(body, ['id', 'name'])
  const name = body.name == null ? `${src.name}（副本）`.slice(0, MAX_NAME) : checkName(body.name)
  const id = body.id == null ? nextId() : checkNewId(body.id)
  return insert(id, name, src.description, true, src.params)
}

/**
 * 修改：{ name?, description?, enabled?, params? }。params 可以只给要改的几项，叠加在当前参数上后整体校验。
 * 内置预设只能改参数和启用状态
 */
export function updatePreset(id: string, input: unknown): Preset {
  const row = getRow(id)
  const body = asBody(input)
  assertKeys(body, ['name', 'description', 'enabled', 'params'])
  if (row.builtin && ('name' in body || 'description' in body)) {
    throw new ApiError(400, '内置预设不能改名或改说明；可以复制一份再改')
  }
  const sets: string[] = []
  const vals: unknown[] = []
  const set = (col: string, v: unknown) => {
    sets.push(`${col} = ?`)
    vals.push(v)
  }
  if ('name' in body) set('name', checkName(body.name))
  if ('description' in body) set('description', checkDescription(body.description))
  if ('enabled' in body) set('enabled', checkEnabled(body.enabled) ? 1 : 0)
  if ('params' in body) set('params', JSON.stringify(mergePresetParams(toPreset(row).params, body.params)))
  if (!sets.length) throw new ApiError(400, '没有要修改的内容（可改：name、description、enabled、params）')
  set('updatedAt', new Date().toISOString())
  getDB()
    .prepare(`UPDATE album_presets SET ${sets.join(', ')} WHERE id = ?`)
    .run(...vals, id)
  return getPreset(id)
}

/** 恢复默认：内置预设的参数回到代码里的默认值（名称、说明本来就不能改；启用状态保持不变） */
export function resetPreset(id: string): Preset {
  const row = getRow(id)
  const def = row.builtin ? builtinPreset(id) : undefined
  if (!def) throw new ApiError(400, '只有内置预设可以恢复默认')
  getDB()
    .prepare('UPDATE album_presets SET params = ?, name = ?, description = ?, updatedAt = ? WHERE id = ?')
    .run(JSON.stringify(def.params), def.name, def.description, new Date().toISOString(), id)
  return getPreset(id)
}

/** 删除自定义预设，连同它的忽略记录；内置预设不能删除（可以停用） */
export function deletePreset(id: string): { deleted: true; dismissedRemoved: number } {
  const row = getRow(id)
  if (row.builtin) throw new ApiError(400, '内置预设不能删除；不想用可以停用（enabled: false）')
  const db = getDB()
  return db.transaction(() => {
    const n = db.prepare('DELETE FROM dismissed_suggestions WHERE presetId = ?').run(id).changes
    db.prepare('DELETE FROM album_presets WHERE id = ?').run(id)
    return { deleted: true as const, dismissedRemoved: n }
  })()
}
