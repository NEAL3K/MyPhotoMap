import crypto from 'node:crypto'
import { getDB } from '../db'
import { takenMs } from './days'

/**
 * 识别“连拍 / 曝光包围 / 对焦包围”，把属于同一串的照片归成一组。
 * 只依赖 photos 表里已有的列（不读文件），可随时廉价重算。
 *
 * 只认相机自己写入的标记，不做“时间相近就合并”的猜测：
 * - Sony：机身快门计数与序列号在一串里同步前进，据此判定（见 detectSonyLike）
 * - Apple：同一个 BurstUUID 就是同一串连拍
 * - Canon：包围曝光模式（AEB）开着，且包围序号递增
 * 没有这些标记的照片（如 DxO 等软件导出的成品）一律保持单张。
 */

export type SequenceKind = 'burst' | 'exposure-bracket' | 'focus-bracket'

// 相邻两张拍摄时间的上限（毫秒）：用来排除“同一机身连续、快门计数恰好连号，但其实隔了很久”的巧合
const MAX_NEIGHBOUR_GAP_MS = 60 * 1000

export type SequenceRow = {
  id: string
  title?: string | null
  dateTaken?: string | null
  tzOffset?: string | null
  fileSize?: number | null
  cameraInfo?: { Make?: string; Model?: string }
  exif?: string | null
  isEdited?: number | null
  subSecTimeOriginal?: string | null
  releaseMode?: string | null
  releaseMode2?: string | null
  seqNumber?: number | null
  shutterCount?: number | null
  bodySerial?: string | null
  burstUuid?: string | null
  bracketMode?: string | null
  bracketShot?: number | null
  focusPosition?: number | null
}

export type SequenceAssignment = { groupId: string; kind: SequenceKind; index: number }

export type SequenceSummary = {
  total: number
  groups: number
  photos: number
  byKind: Record<string, number> // 每种类型的组数
  skippedDuplicates: number // 因“与另一张是同一次快门的重复文件”而不参与分组的张数
}

// ---------- 小工具 ----------

function parseExif(s: string | null | undefined): { Make?: string; Model?: string } {
  if (!s) return {}
  try {
    return JSON.parse(s) || {}
  } catch {
    return {}
  }
}

function timeMs(row: SequenceRow): number | null {
  return takenMs(row.dateTaken, row.tzOffset)
}

// 亚秒（"971" → 0.971），只用来给同一秒内的照片排先后
function subSec(row: SequenceRow): number {
  const s = row.subSecTimeOriginal
  if (!s || !/^\d+$/.test(s)) return 0
  return Number('0.' + s)
}

// 拍摄先后：时间 → 亚秒 → 标题
function byCaptureOrder(a: SequenceRow, b: SequenceRow): number {
  const ta = timeMs(a) ?? 0
  const tb = timeMs(b) ?? 0
  if (ta !== tb) return ta - tb
  const sa = subSec(a)
  const sb = subSec(b)
  if (sa !== sb) return sa - sb
  return (a.title ?? '').localeCompare(b.title ?? '') || a.id.localeCompare(b.id)
}

// 同一次快门的多份文件（复制出的 “xxx (1).JPG”、带原机信息的导出等）只留一张参与分组：
// 优先留未被判为“修过”的，其次留标题靠前的
function pickRepresentative(rows: SequenceRow[]): SequenceRow {
  return [...rows].sort((a, b) => (a.isEdited ?? 0) - (b.isEdited ?? 0) || (a.title ?? '').localeCompare(b.title ?? '') || a.id.localeCompare(b.id))[0]
}

function shortHash(s: string): string {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 12)
}

// Sony 的 ReleaseMode / ReleaseMode2 → 类型；非连拍 / 包围返回 null
function sonyKind(row: SequenceRow): SequenceKind | null {
  const modes = [row.releaseMode, row.releaseMode2].filter((m): m is string => !!m)
  if (modes.some((m) => /bracket/i.test(m))) {
    return modes.some((m) => /focus/i.test(m)) ? 'focus-bracket' : 'exposure-bracket'
  }
  if (modes.some((m) => /continuous/i.test(m))) return 'burst'
  return null
}

// 整串每张都有对焦位置，逐张不减，且最后一张比第一张更远：对焦在被一步步推远
function isFocusSweep(chain: SequenceRow[]): boolean {
  const fp = chain.map((r) => r.focusPosition)
  if (fp.some((v) => v == null)) return false
  const v = fp as number[]
  for (let i = 1; i < v.length; i++) if (v[i] < v[i - 1]) return false
  return v[v.length - 1] > v[0]
}

// ---------- 判定 ----------

/**
 * 带机身快门计数 + 序号的相机（目前是 Sony）。
 *
 * 为什么不能只看连拍模式：照片库是筛选过的，机身的驱动模式常年停在“连拍”，
 * 单按一次快门的照片也标着“连拍”、序号 1。两张都标连拍、序号 1 和 2 的照片可能隔了几分钟，并不是一串。
 *
 * 判据：同机身、同类型的相邻两张（按快门计数排序），快门计数之差等于序号之差且大于 0，
 * 说明机身在这两张之间没有拍过别的东西——它们来自同一次按住快门。中间被删掉的帧不影响判定（差值照样相等）。
 * 另加拍摄时间相距不超过一分钟作为兜底。
 *
 * 曝光包围 vs 对焦包围：Sony 对两者写入同样的标记（ReleaseMode = "Exposure Bracketing"，
 * ReleaseMode2 = "Single-frame - Exposure Bracketing"），ExifTool 没有单独的对焦包围值，
 * 所以相机标签本身分不出来。对焦包围时相机逐张把对焦推远，曝光包围则对焦不动，
 * 因此改看对焦位置（FocusPosition2，0–255，255 为无穷远）：模式含 exposure 的包围链收尾时，
 * 若每张都有对焦位置、逐张不减且最后一张大于第一张，改判为对焦包围；
 * 对焦位置不变、倒退或缺任何一张，保守地保持曝光包围。不看曝光三要素——对焦包围里快门、ISO 也会有小波动。
 * 白平衡 / DRO 包围不受影响。分组 id 仍按分桶键计算，不随改判变化。
 */
function detectSonyLike(rows: SequenceRow[], out: Map<string, SequenceAssignment>, stats: { skipped: number }) {
  // 按机身 + 类型分桶
  const buckets = new Map<string, SequenceRow[]>()
  for (const r of rows) {
    if (r.shutterCount == null || r.seqNumber == null || !r.bodySerial) continue
    const kind = sonyKind(r)
    if (!kind) continue
    const ex = r.cameraInfo ?? parseExif(r.exif)
    const body = `${ex.Make ?? ''}|${ex.Model ?? ''}|${r.bodySerial}`
    const key = `${body}|${kind}`
    const list = buckets.get(key)
    if (list) list.push(r)
    else buckets.set(key, [r])
  }

  for (const [key, list] of buckets) {
    const kind = key.slice(key.lastIndexOf('|') + 1) as SequenceKind
    const body = key.slice(0, key.lastIndexOf('|'))

    // 同一次快门的多份文件（快门计数、拍摄时间含亚秒都相同）只留一张。
    // 只比快门计数不够：个别机型的计数会停在同一个值上，那是不同的照片，不能当重复处理
    const byShutter = new Map<string, SequenceRow[]>()
    for (const r of list) {
      const k = `${r.shutterCount}|${timeMs(r)}|${r.subSecTimeOriginal ?? ''}`
      const l = byShutter.get(k)
      if (l) l.push(r)
      else byShutter.set(k, [r])
    }
    const uniq: SequenceRow[] = []
    for (const g of byShutter.values()) {
      uniq.push(pickRepresentative(g))
      stats.skipped += g.length - 1
    }
    uniq.sort((a, b) => a.shutterCount! - b.shutterCount! || byCaptureOrder(a, b))

    let chain: SequenceRow[] = []
    const flush = () => {
      if (chain.length >= 2) {
        const groupId = 's_' + shortHash(`${body}|${kind}|${chain[0].shutterCount}`)
        let finalKind = kind
        if (kind === 'exposure-bracket' && chain.every((r) => /exposure/i.test(`${r.releaseMode ?? ''} ${r.releaseMode2 ?? ''}`)) && isFocusSweep(chain)) {
          finalKind = 'focus-bracket'
        }
        chain.forEach((r, i) => out.set(r.id, { groupId, kind: finalKind, index: i + 1 }))
      }
      chain = []
    }
    for (const r of uniq) {
      const prev = chain[chain.length - 1]
      if (prev) {
        const dShutter = r.shutterCount! - prev.shutterCount!
        const dSeq = r.seqNumber! - prev.seqNumber!
        const ta = timeMs(prev)
        const tb = timeMs(r)
        const closeInTime = ta != null && tb != null && Math.abs(tb - ta) <= MAX_NEIGHBOUR_GAP_MS
        if (!(dShutter > 0 && dShutter === dSeq && closeInTime)) flush()
      }
      chain.push(r)
    }
    flush()
  }
}

/** Apple：同一个 BurstUUID 就是同一串连拍 */
function detectApple(rows: SequenceRow[], out: Map<string, SequenceAssignment>, stats: { skipped: number }) {
  const buckets = new Map<string, SequenceRow[]>()
  for (const r of rows) {
    if (!r.burstUuid) continue
    const l = buckets.get(r.burstUuid)
    if (l) l.push(r)
    else buckets.set(r.burstUuid, [r])
  }
  for (const [uuid, list] of buckets) {
    // 同一次快门的重复文件：拍摄时间（含亚秒）与文件大小都相同
    const byShot = new Map<string, SequenceRow[]>()
    for (const r of list) {
      const k = `${timeMs(r)}|${r.subSecTimeOriginal ?? ''}|${r.fileSize ?? ''}`
      const l = byShot.get(k)
      if (l) l.push(r)
      else byShot.set(k, [r])
    }
    const uniq: SequenceRow[] = []
    for (const g of byShot.values()) {
      uniq.push(pickRepresentative(g))
      stats.skipped += g.length - 1
    }
    if (uniq.length < 2) continue
    uniq.sort(byCaptureOrder)
    const groupId = 'b_' + shortHash(uuid)
    uniq.forEach((r, i) => out.set(r.id, { groupId, kind: 'burst', index: i + 1 }))
  }
}

/**
 * Canon：包围模式为曝光包围（AEB），包围序号（第几张）逐张递增。
 * 没有快门计数可以核对中间有没有拍过别的，所以相邻两张要求序号恰好 +1 且时间相距不超过一分钟，
 * 被删掉帧的包围会拆成几段，宁缺毋滥。
 */
function detectCanonBracket(rows: SequenceRow[], out: Map<string, SequenceAssignment>) {
  const buckets = new Map<string, SequenceRow[]>()
  for (const r of rows) {
    if (!r.bodySerial || r.bracketShot == null || r.bracketShot <= 0) continue
    if (!r.bracketMode || !/^(aeb|exposure)/i.test(r.bracketMode)) continue
    const ex = r.cameraInfo ?? parseExif(r.exif)
    const key = `${ex.Make ?? ''}|${ex.Model ?? ''}|${r.bodySerial}`
    const l = buckets.get(key)
    if (l) l.push(r)
    else buckets.set(key, [r])
  }
  for (const [body, list] of buckets) {
    list.sort(byCaptureOrder)
    let chain: SequenceRow[] = []
    const flush = () => {
      if (chain.length >= 2) {
        const groupId = 'c_' + shortHash(`${body}|${new Date(timeMs(chain[0]) ?? 0).toISOString()}|${chain[0].id}`)
        chain.forEach((r, i) => out.set(r.id, { groupId, kind: 'exposure-bracket', index: i + 1 }))
      }
      chain = []
    }
    for (const r of list) {
      const prev = chain[chain.length - 1]
      if (prev) {
        const ta = timeMs(prev)
        const tb = timeMs(r)
        const ok = r.bracketShot === prev.bracketShot! + 1 && ta != null && tb != null && Math.abs(tb - ta) <= MAX_NEIGHBOUR_GAP_MS
        if (!ok) flush()
      }
      chain.push(r)
    }
    flush()
  }
}

/** 纯计算：给定所有行，返回 照片 id → 分组信息（不在任何组里的不出现） */
export function detectSequences(rows: SequenceRow[]): { assignments: Map<string, SequenceAssignment>; skippedDuplicates: number } {
  const out = new Map<string, SequenceAssignment>()
  const stats = { skipped: 0 }
  detectSonyLike(rows, out, stats)
  detectApple(rows, out, stats)
  detectCanonBracket(rows, out)
  return { assignments: out, skippedDuplicates: stats.skipped }
}

/** 加载全部行 → 计算 → 单事务写回 seqGroupId / seqKind / seqIndex */
export function recomputeSequenceGroups(): SequenceSummary {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, title, dateTaken, tzOffset, fileSize, exif, isEdited, subSecTimeOriginal, releaseMode, releaseMode2,
        seqNumber, shutterCount, bodySerial, burstUuid, bracketMode, bracketShot, focusPosition
       FROM photos`,
    )
    .all() as SequenceRow[]

  const { assignments, skippedDuplicates } = detectSequences(rows)
  const update = db.prepare('UPDATE photos SET seqGroupId=?, seqKind=?, seqIndex=? WHERE id=?')
  db.transaction(() => {
    for (const r of rows) {
      const a = assignments.get(r.id)
      update.run(a?.groupId ?? null, a?.kind ?? null, a?.index ?? null, r.id)
    }
  })()

  const groupKinds = new Map<string, string>()
  for (const a of assignments.values()) groupKinds.set(a.groupId, a.kind)
  const byKind: Record<string, number> = {}
  for (const k of groupKinds.values()) byKind[k] = (byKind[k] ?? 0) + 1
  return { total: rows.length, groups: groupKinds.size, photos: assignments.size, byKind, skippedDuplicates }
}
