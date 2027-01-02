import { takenMs } from './days'
import { getDB, getSetting, setSetting } from '../db'
import { pathSegments, isAncestorPath } from '../utils/scanRoot'

/**
 * 判定“是不是修过的作品”并配对原片。
 * 只依赖 photos 表里已有的列（不读文件），所以修改成片文件夹设置后可以廉价重算。
 */

const SETTING_KEY = 'editedFolders'
const DEFAULT_FOLDERS = ['outputs']

// 弱信号至少命中几个才算修过
export const WEAK_THRESHOLD = 2
// 同机型至少多少张才建立“原生尺寸”基准
const NATIVE_SIZE_MIN_PHOTOS = 5
// 修改时间晚于拍摄时间多久算“后期过”（毫秒）
const MODIFY_LATE_MS = 60 * 60 * 1000

// 修图软件白名单（不能用“Software 非空”：相机固件 / iOS 版本号都会有值）
export const EDITING_SOFTWARE_RE =
  /lightroom|photoshop|camera\s*raw|capture\s*one|\bdxo\b|photolab|luminar|affinity|\bgimp\b|darktable|rawtherapee|snapseed|vsco|pixelmator|醒图|hypic|美图|meitu|picsart|polarr|facetune|lensa|photoroom|topaz|skylum|nik\s*collection/i

// 导出/后期常见的文件名后缀（不含 -2 之类的数字后缀，太容易误判）
const EDITED_NAME_RE = /[-_ ](edit|edited|enhanced|hdr|pano|panorama|dxo|copy)(?=[-_ .)]|$)|[-_ ]编辑|副本/i

// xmpMM:History 里表示“产生了新文件”的动作
const HISTORY_ACTIONS = new Set(['saved', 'derived', 'converted'])

export type EditSummary = {
  total: number
  edited: number
  paired: number
  byReason: Record<string, number>
}

export type DetectionRow = {
  id: string
  title?: string | null
  dateTaken?: string | null
  tzOffset?: string | null
  storageKey?: string | null
  scanRoot?: string | null
  cameraInfo?: { Model?: string; ImageWidth?: number; ImageHeight?: number }
  exif?: string | null
  software?: string | null
  creatorTool?: string | null
  modifyDate?: string | null
  subSecTimeOriginal?: string | null
  crsProcessVersion?: string | null
  crsHasSettings?: number | null
  xmpHistory?: string | null
  derivedFrom?: string | null
  documentId?: string | null
  originalDocumentId?: string | null
  preservedFileName?: string | null
}

export type DetectionResult = { isEdited: number; editReasons: string[]; originalPhotoId: string | null }

// ---------- 设置 ----------

export function getEditedFolders(): string[] {
  const raw = getSetting(SETTING_KEY)
  if (!raw) return [...DEFAULT_FOLDERS]
  try {
    const arr = JSON.parse(raw)
    if (Array.isArray(arr)) return arr.map(String)
  } catch {
    // 回退默认值
  }
  return [...DEFAULT_FOLDERS]
}

export function setEditedFolders(folders: string[]) {
  setSetting(SETTING_KEY, JSON.stringify(folders))
}

// ---------- 小工具 ----------

function safeJSON(s: string | null | undefined): any {
  if (!s) return null
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

function baseName(p: string | null | undefined): string {
  const segs = pathSegments(p)
  return segs[segs.length - 1] || ''
}

function stem(name: string): string {
  return name.replace(/\.[^.]+$/, '').toLowerCase()
}

// 成片文件夹规则：目录名命中即算。有扫描根且文件在根下时，只看根“以下”的目录，
// 避免扫描根的上级目录（如 D:/outputs/2025）误伤；没有根或不在根下则回退为整条路径。
function inEditedFolder(row: DetectionRow, folders: Set<string>): boolean {
  let segs = pathSegments(row.storageKey)
  const rootSegs = pathSegments(row.scanRoot)
  if (segs.length > rootSegs.length && isAncestorPath(row.scanRoot, row.storageKey)) {
    segs = segs.slice(rootSegs.length)
  }
  // 最后一段是文件名，不参与目录匹配
  return segs.slice(0, -1).some((s) => folders.has(s.toLowerCase()))
}

function softwareMatch(row: DetectionRow): string | null {
  for (const v of [row.software, row.creatorTool]) {
    if (!v) continue
    if (EDITING_SOFTWARE_RE.test(v)) return v
  }
  return null
}

// 软件名规整成 reason 里的标签：Lightroom / Photoshop / ...
function softwareLabel(raw: string): string {
  const t = raw.toLowerCase().replace(/\s+/g, '')
  if (t.includes('lightroom')) return 'Lightroom'
  if (t.includes('photoshop')) return 'Photoshop'
  if (t.includes('cameraraw')) return 'CameraRaw'
  if (t.includes('captureone')) return 'CaptureOne'
  return (raw.match(EDITING_SOFTWARE_RE)?.[0] ?? raw).replace(/^./, (c) => c.toUpperCase())
}

function hasHistorySignal(row: DetectionRow): boolean {
  const h = safeJSON(row.xmpHistory)
  if (!Array.isArray(h)) return false
  return h.some(
    (e) =>
      e &&
      HISTORY_ACTIONS.has(String(e.action || '').toLowerCase()) &&
      typeof e.softwareAgent === 'string' &&
      EDITING_SOFTWARE_RE.test(e.softwareAgent),
  )
}

type Parsed = {
  row: DetectionRow
  model: string | null
  dims: string | null // 方向无关的 "max x min"
  strong: string[] // 不含 derived 的强信号
  weakBase: string[] // 不含 size-mismatch 的弱信号
}

function parseRow(row: DetectionRow, folders: Set<string>): Parsed {
  const exif = row.cameraInfo ?? safeJSON(row.exif) ?? {}
  const model = exif.Model ? String(exif.Model).trim() : null
  const w = Number(exif.ImageWidth)
  const h = Number(exif.ImageHeight)
  const dims = w > 0 && h > 0 ? `${Math.max(w, h)}x${Math.min(w, h)}` : null

  const strong: string[] = []
  if (inEditedFolder(row, folders)) strong.push('folder')
  if (row.crsHasSettings === 1 || row.crsProcessVersion) strong.push('xmp-crs')
  if (hasHistorySignal(row)) strong.push('xmp-history')
  const sw = softwareMatch(row)
  if (sw) strong.push(`software:${softwareLabel(sw)}`)

  const weakBase: string[] = []
  // 修改时间晚于拍摄时间超过 1 小时
  const taken = takenMs(row.dateTaken, row.tzOffset) ?? NaN
  const modified = Date.parse(row.modifyDate || '')
  if (!isNaN(taken) && !isNaN(modified) && modified - taken > MODIFY_LATE_MS) weakBase.push('modify-late')
  // 文件名 / 标题带导出后缀
  if (EDITED_NAME_RE.test(row.title || '') || EDITED_NAME_RE.test(stem(baseName(row.storageKey)))) {
    weakBase.push('filename')
  }

  return { row, model, dims, strong, weakBase }
}

// ---------- 主流程 ----------

/** 纯函数：给定全部行与成片文件夹，返回每张照片的判定结果 */
export function detectEdits(rows: DetectionRow[], folderList: string[]): Map<string, DetectionResult> {
  const work = editBatches(rows, folderList)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

/** 扫描和手动重算共用同一套顺序和配对规则。 */
export function* editBatches(rows: DetectionRow[], folderList: string[]) {
  let count = 0
  const folders = new Set(folderList.map((f) => f.toLowerCase()))
  const parsed: Parsed[] = []
  for (const row of rows) {
    if (++count % 512 === 0) yield
    parsed.push(parseRow(row, folders))
  }

  // 每个机型的“原生尺寸”：出现最多的 (max,min) 尺寸，且该机型 >= 5 张
  const modelDims = new Map<string, Map<string, number>>()
  for (const p of parsed) {
    if (++count % 512 === 0) yield
    if (!p.model || !p.dims) continue
    const m = modelDims.get(p.model) ?? new Map<string, number>()
    m.set(p.dims, (m.get(p.dims) ?? 0) + 1)
    modelDims.set(p.model, m)
  }
  const nativeDims = new Map<string, string>()
  for (const [model, m] of modelDims) {
    const total = [...m.values()].reduce((a, b) => a + b, 0)
    if (total < NATIVE_SIZE_MIN_PHOTOS) continue
    nativeDims.set(model, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0])
  }

  // 原片候选：没有强信号的照片
  const byTime = new Map<string, Parsed[]>()
  const byDocId = new Map<string, Parsed[]>()
  const push = (m: Map<string, Parsed[]>, k: string | null | undefined, p: Parsed) => {
    if (!k) return
    const a = m.get(k) ?? []
    a.push(p)
    m.set(k, a)
  }
  for (const c of parsed) {
    if (++count % 512 === 0) yield
    if (c.strong.length) continue
    if (c.row.dateTaken && c.row.subSecTimeOriginal && c.model) {
      push(byTime, `${takenMs(c.row.dateTaken, c.row.tzOffset)}|${c.row.subSecTimeOriginal}|${c.model}`, c)
    }
    push(byDocId, c.row.originalDocumentId, c)
    if (c.row.documentId !== c.row.originalDocumentId) push(byDocId, c.row.documentId, c)
  }

  // 候选不唯一则放弃（候选本身没有强信号，所以都不在成片文件夹里）
  const pick = (list: Parsed[] | undefined, self: Parsed): Parsed | null => {
    const cs = (list ?? []).filter((c) => c !== self)
    return cs.length === 1 ? cs[0] : null
  }

  const findOriginal = (p: Parsed): Parsed | null => {
    // 不按导出前文件名配对：相机文件编号满一万会循环，不同时期的同名照片会被错配
    const r = p.row
    if (r.dateTaken && r.subSecTimeOriginal && p.model) {
      const hit = pick(byTime.get(`${takenMs(r.dateTaken, r.tzOffset)}|${r.subSecTimeOriginal}|${p.model}`), p)
      if (hit) return hit
    }
    const df = safeJSON(r.derivedFrom)
    if (df) {
      for (const id of [df.OriginalDocumentID, df.DocumentID]) {
        if (!id) continue
        const hit = pick(byDocId.get(String(id)), p)
        if (hit) return hit
      }
    }
    return null
  }

  const result = new Map<string, DetectionResult>()
  for (const p of parsed) {
    if (++count % 512 === 0) yield
    const reasons = [...p.strong]
    let originalPhotoId: string | null = null

    // 配对成功说明当前照片是衍生图（强信号 derived）；原片没有强信号，所以保持 isEdited=0
    // 仅在能找到“另一张”原片时才成立，自身不会被自己配对
    // 没有任何“自称衍生”的线索时不配对，避免连拍的两张原片互相认作衍生
    const orig = p.strong.length > 0 || p.row.preservedFileName || p.row.derivedFrom ? findOriginal(p) : null
    if (orig) {
      originalPhotoId = orig.row.id
      reasons.push('derived')
    }

    if (reasons.length === 0) {
      const weak = [...p.weakBase]
      const native = p.model ? nativeDims.get(p.model) : undefined
      if (native && p.dims && p.dims !== native) weak.push('size-mismatch')
      if (weak.length >= WEAK_THRESHOLD) {
        reasons.push(...weak)
        const o = findOriginal(p)
        if (o) {
          originalPhotoId = o.row.id
          reasons.push('derived')
        }
      }
    }

    const isEdited = reasons.length > 0
    result.set(p.row.id, {
      isEdited: isEdited ? 1 : 0,
      editReasons: isEdited ? reasons : [],
      originalPhotoId: isEdited ? originalPhotoId : null,
    })
  }
  return result
}

/** 加载全部行 -> 计算 -> 单事务写回 isEdited / editReasons / originalPhotoId */
export function recomputeEditDetection(): EditSummary {
  const db = getDB()
  const rows = db
    .prepare(
      `SELECT id, title, dateTaken, tzOffset, storageKey, scanRoot, exif, software, creatorTool, modifyDate, subSecTimeOriginal,
        crsProcessVersion, crsHasSettings, xmpHistory, derivedFrom, documentId, originalDocumentId, preservedFileName
       FROM photos`,
    )
    .all() as DetectionRow[]

  const results = detectEdits(rows, getEditedFolders())
  const update = db.prepare('UPDATE photos SET isEdited=?, editReasons=?, originalPhotoId=? WHERE id=?')
  db.transaction(() => {
    for (const [id, r] of results) {
      update.run(r.isEdited, r.isEdited ? JSON.stringify(r.editReasons) : null, r.originalPhotoId, id)
    }
  })()

  return editSummary(results)
}

export function editSummary(results: Map<string, DetectionResult>): EditSummary {
  const summary: EditSummary = { total: results.size, edited: 0, paired: 0, byReason: {} }
  for (const r of results.values()) {
    if (!r.isEdited) continue
    summary.edited++
    if (r.originalPhotoId) summary.paired++
    for (const code of r.editReasons) summary.byReason[code] = (summary.byReason[code] ?? 0) + 1
  }
  return summary
}
