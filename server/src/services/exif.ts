import crypto from 'node:crypto'
import path from 'node:path'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import sharp, { type Metadata } from 'sharp'
import { exiftool } from 'exiftool-vendored'
import { PATHS } from '../config'

export interface NeededExif {
  DateTimeOriginal?: string
  DateTimeDigitized?: string
  CreateDate?: string
  DateCreated?: string
  CreationTime?: string
  OffsetTime?: string
  OffsetTimeOriginal?: string
  OffsetTimeDigitized?: string
  ImageWidth?: number
  ImageHeight?: number
  GPSLatitude?: number
  GPSLongitude?: number
  Orientation?: number
  Make?: string
  Model?: string
  LensMake?: string
  LensModel?: string
  ColorSpace?: string
  ExposureTime?: number
  FNumber?: number
  ISO?: number
  FocalLength?: number
  // 对焦点：归一化 0..1，左上角为原点，按显示方向（已应用 Orientation）
  FocusPoint?: { x: number; y: number }
  // 拍摄参数（语言无关，界面再翻译）：见 parseShootingInfo
  ExposureCompensation?: number // EV
  ExposureProgram?: string // exiftool 英文原文，如 "Aperture-priority AE"
  MeteringMode?: string
  Flash?: string // exiftool 英文原文，如 "Off, Did not fire"
  WhiteBalance?: string
  ColorTemperature?: number // 开尔文
  FocusDistance?: number | 'inf' // 米；'inf' = 无穷远
  Stabilization?: boolean // 机身 / 镜头防抖是否开启
  CreativeStyle?: string // 相机风格名：Sony Creative Look/Style、Canon Picture Style、Nikon Picture Control、Fuji 胶片模拟
}

// 安全格式化日期：支持 ExifDateTime / ExifDate / string，无效时返回 undefined 而不是抛错
const formatDate = (d?: unknown): string | undefined => {
  if (!d) return undefined
  try {
    const anyD = d as any
    const raw = typeof d === 'string' ? d : (anyD.toISOString?.() ?? anyD.toString?.())
    if (!raw) return undefined
    const t = new Date(raw)
    return Number.isNaN(t.getTime()) ? undefined : t.toISOString()
  } catch {
    return undefined
  }
}

function inferColorSpace(metadata: Metadata): string | undefined {
  if (metadata.space) {
    const sp = String(metadata.space)
    switch (sp) {
      case 'srgb':
        return 'sRGB'
      case 'rgb16':
        return 'RGB'
      case 'cmyk':
        return 'CMYK'
      case 'lab':
        return 'Lab'
      case 'xyz':
        return 'XYZ'
      case 'b-w':
      case 'grey16':
        return 'Grayscale'
    }
  }
  if (metadata.format) {
    const fmt = metadata.format.toLowerCase()
    if (['jpeg', 'jpg', 'png', 'webp', 'bmp', 'gif'].includes(fmt)) return 'sRGB'
    if (['heic', 'heif'].includes(fmt)) return 'Display P3'
  }
  return undefined
}

/**
 * 按 sharp 读到的真实内容判断 MIME 类型（不看扩展名）
 * heif 容器需再看 compression：hevc => HEIC，av1 => AVIF
 */
export function detectMimeType(metadata: Metadata): string | undefined {
  const fmt = metadata.format
  if (!fmt) return undefined
  if (fmt === 'heif') {
    if (metadata.compression === 'av1') return 'image/avif'
    if (metadata.compression === 'hevc') return 'image/heic'
    return 'image/heif'
  }
  const map: Record<string, string> = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    tiff: 'image/tiff',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
  }
  return map[fmt]
}

/**
 * 解析对焦点（Sony 的 FocusLocation: "W H X Y"，坐标基于未旋转的存储像素）
 * 返回按 EXIF Orientation 旋转后、以显示方向为准的归一化坐标（左上角为原点，0..1）
 */
export function parseFocusPoint(focusLocation: unknown, orientation?: number): { x: number; y: number } | undefined {
  if (focusLocation == null) return undefined
  const parts: unknown[] = Array.isArray(focusLocation)
    ? focusLocation
    : typeof focusLocation === 'string'
      ? focusLocation.trim().split(/\s+/)
      : []
  if (parts.length !== 4) return undefined
  const nums = parts.map((p) => (typeof p === 'number' ? p : typeof p === 'string' && p !== '' ? Number(p) : NaN))
  if (!nums.every(Number.isFinite)) return undefined
  const [w, h, fx, fy] = nums
  if (w <= 0 || h <= 0 || fx < 0 || fx > w || fy < 0 || fy > h) return undefined
  const u = fx / w
  const v = fy / h
  let x: number
  let y: number
  switch (orientation) {
    case 2: [x, y] = [1 - u, v]; break
    case 3: [x, y] = [1 - u, 1 - v]; break
    case 4: [x, y] = [u, 1 - v]; break
    case 5: [x, y] = [v, u]; break
    case 6: [x, y] = [1 - v, u]; break
    case 7: [x, y] = [1 - v, 1 - u]; break
    case 8: [x, y] = [v, 1 - u]; break
    default: [x, y] = [u, v]
  }
  const r = (n: number) => Math.round(n * 10000) / 10000
  return { x: r(x), y: r(y) }
}

export type ShootingInfo = Pick<
  NeededExif,
  | 'ExposureCompensation'
  | 'ExposureProgram'
  | 'MeteringMode'
  | 'Flash'
  | 'WhiteBalance'
  | 'ColorTemperature'
  | 'FocusDistance'
  | 'Stabilization'
  | 'CreativeStyle'
>

// 非空字符串，去首尾空白；"Unknown" / "n/a" 之类等同于没有
const infoStr = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  return s === '' || /^(unknown|n\/a|not defined|undefined|none)$/i.test(s) ? undefined : s
}

// 数字或数字字符串（含 "+0.3"），否则 undefined
const infoNum = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim())
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

// 距离："1.25 m" / "inf" / 数字（米）；无法解析返回 undefined，无穷远返回 Infinity
function infoMeters(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (/^(inf|infinity|∞)/i.test(s)) return Infinity
  const m = s.match(/^(\d+(?:\.\d+)?)\s*m?$/i)
  return m ? Number(m[1]) : undefined
}

// 防抖开关：文本里有 on 即开、只有 off 即关；"Sensor-shift; On (mode 1...)" "Dual2 IS" "On, Body-only" 都算开
function infoStabilization(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (typeof v !== 'string') return undefined
  const on = /\bon\b|^(sensor-shift|dual|body|lens|optical)/i.test(v)
  const off = /\boff\b/i.test(v)
  if (on) return true
  if (off) return false
  return undefined
}

// 无穷远判定：超过 100 米的对焦距离（Sony 远景时会给出几十到几百米的估计值）都按无穷远
const FOCUS_INFINITY_M = 100

function infoFocusDistance(tags: any): number | 'inf' | undefined {
  let m: number | undefined
  // Nikon FocusDistance、Sony FocusDistance2
  for (const v of [tags.FocusDistance, tags.FocusDistance2]) {
    const d = infoMeters(v)
    if (d !== undefined && d > 0) { m = d; break }
  }
  // Canon 只给景深的近 / 远界（Lower / Upper）：对焦距离 s 满足 2/s = 1/近 + 1/远（调和平均）；远界为无穷远时 s = 2 × 近
  if (m === undefined) {
    const near = infoMeters(tags.FocusDistanceLower)
    let far = infoMeters(tags.FocusDistanceUpper)
    if (near !== undefined && near > 0 && far !== undefined && far >= near) {
      if (far >= 600) far = Infinity // Canon 用 655.35 表示无穷远
      m = Number.isFinite(far) ? (2 * near * far) / (near + far) : 2 * near
    }
  }
  // 通用 EXIF SubjectDistance（0 = 未知）
  if (m === undefined) {
    const d = infoMeters(tags.SubjectDistance)
    if (d !== undefined && d > 0) m = d
  }
  if (m === undefined) return undefined
  if (m >= FOCUS_INFINITY_M) return 'inf'
  return Math.round(m * 100) / 100
}

/**
 * 拍摄参数（曝光补偿、曝光 / 测光模式、白平衡、闪光灯、对焦距离、防抖、相机风格）
 * 文字类字段保留 exiftool 的英文原文，界面按原文翻译；数值类字段统一单位。读不到的字段不输出
 */
export function parseShootingInfo(tags: any): ShootingInfo {
  const out: ShootingInfo = {}

  // 曝光补偿：iPhone 会给 -0.705 这类值，取两位小数
  const ec = infoNum(tags.ExposureCompensation)
  if (ec !== undefined && Math.abs(ec) <= 20) out.ExposureCompensation = Math.round(ec * 100) / 100

  // 曝光模式：优先 ExposureProgram；没有时才用 ExposureMode 的 Manual / Auto
  const prog = infoStr(tags.ExposureProgram)
  if (prog) out.ExposureProgram = prog
  else {
    const mode = infoStr(tags.ExposureMode)
    if (mode === 'Manual' || mode === 'Auto') out.ExposureProgram = mode
  }

  // 测光：Sony 的 MeteringMode2 比标准 MeteringMode 多出点测光大小、高光重点
  const metering = infoStr(tags.MeteringMode2) ?? infoStr(tags.MeteringMode)
  if (metering && !/^other$/i.test(metering)) out.MeteringMode = metering

  const flash = infoStr(tags.Flash)
  if (flash && !/^no flash function$/i.test(flash)) out.Flash = flash

  // 白平衡：exiftool 读到的是机型厂商信息优先（Sony 为 Auto / Daylight / Color Temperature/Color Filter 等）
  const wb = infoStr(tags.WhiteBalance)
  if (wb) out.WhiteBalance = wb

  // 色温：只收数值（Sony 自动白平衡时是文字 "Auto"，没有可靠色温）
  const kelvin = infoNum(tags.ColorTemperature) ?? infoNum(tags.ColorTempKelvin)
  if (kelvin !== undefined && kelvin >= 1500 && kelvin <= 20000) out.ColorTemperature = Math.round(kelvin)

  const focus = infoFocusDistance(tags)
  if (focus !== undefined) out.FocusDistance = focus

  for (const v of [tags.ImageStabilization, tags.VibrationReduction, tags.ShakeReduction, tags.SteadyShot]) {
    const st = infoStabilization(v)
    if (st !== undefined) { out.Stabilization = st; break }
  }

  // 相机风格：Sony CreativeStyle、Canon PictureStyle、Nikon PictureControlName、Fuji FilmMode、Panasonic PhotoStyle
  for (const v of [tags.CreativeStyle, tags.PictureStyle, tags.PictureControlName, tags.FilmMode, tags.PhotoStyle]) {
    const st = infoStr(v)
    if (st) { out.CreativeStyle = st; break }
  }

  return out
}

// 标准 EXIF 字段：优先取 ExifIFD / IFD0，避免 MakerNote 同名标签覆盖
const EXIF_IFD_PREFERRED_TAGS = [
  'FocalLength',
  'FocalLengthIn35mmFormat',
  'ExposureTime',
  'FNumber',
  'ISO',
  'ExposureProgram',
  'ExposureMode',
  'ExposureCompensation',
  'MeteringMode',
  'Flash',
  'ExifImageWidth',
  'ExifImageHeight',
  'LensMake',
  'LensModel',
  'OffsetTime',
  'OffsetTimeOriginal',
  'OffsetTimeDigitized',
  'SubSecTimeOriginal',
  'SubSecTime',
] as const

const IFD0_PREFERRED_TAGS = ['Make', 'Model', 'Orientation', 'Software'] as const

// 时间字段：保留 MWG / Composite:SubSec* 以免丢失亚秒和时区偏移，缺失时再回退到 ExifIFD / IFD0
const DATE_PRIORITY: Array<[string, string[]]> = [
  ['DateTimeOriginal', ['MWG:DateTimeOriginal', 'Composite:SubSecDateTimeOriginal', 'ExifIFD:DateTimeOriginal']],
  ['DateTimeDigitized', ['MWG:DateTimeDigitized', 'Composite:SubSecDateTimeDigitized', 'ExifIFD:DateTimeDigitized']],
  ['CreateDate', ['MWG:CreateDate', 'Composite:SubSecCreateDate', 'ExifIFD:CreateDate']],
  ['ModifyDate', ['MWG:ModifyDate', 'Composite:SubSecModifyDate', 'IFD0:ModifyDate']],
]

const GPS_PREFERRED_TAGS = ['GPSLatitude', 'GPSLongitude'] as const

const isUsableWhiteBalance = (v: unknown): boolean => {
  if (typeof v !== 'string') return false
  const s = v.trim()
  return s !== '' && !/^(unknown|n\/a|not defined|undefined|none)\b/i.test(s)
}

/**
 * 将 exiftool `-G1` 读取的带组前缀对象归一化为扁平标签对象：
 * - 先按原始顺序展开 `Group:TagName` -> `TagName`，保持 Composite / MWG / XMP / MakerNote 独有字段可用
 * - 标准 EXIF 字段强制以 ExifIFD / IFD0 为准，不被 MakerNote 同名标签覆盖
 * - 时间字段优先 MWG / Composite:SubSec*（保留亚秒和时区），GPS 优先 Composite（保留正负号）
 * - WhiteBalance：ExifIFD 规范仅有 Auto/Manual，当 ExifIFD 为 Manual 且厂商字段给出具体预设（如 Daylight）时保留厂商值
 */
export function normalizeGroupedTags(raw: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {}
  const makerWhiteBalances: unknown[] = []

  for (const [key, value] of Object.entries(raw)) {
    const colon = key.indexOf(':')
    if (colon < 0) {
      out[key] = value
      continue
    }
    const group = key.slice(0, colon)
    const name = key.slice(colon + 1)
    out[name] = value
    if (name === 'WhiteBalance' && group !== 'ExifIFD' && group !== 'IFD0' && group !== 'IFD1' && isUsableWhiteBalance(value)) {
      makerWhiteBalances.push(value)
    }
  }

  for (const tag of EXIF_IFD_PREFERRED_TAGS) {
    const key = `ExifIFD:${tag}`
    if (raw[key] !== undefined) out[tag] = raw[key]
  }
  for (const tag of IFD0_PREFERRED_TAGS) {
    const key = `IFD0:${tag}`
    if (raw[key] !== undefined) out[tag] = raw[key]
  }
  for (const [tag, candidates] of DATE_PRIORITY) {
    for (const c of candidates) {
      if (raw[c] !== undefined) {
        out[tag] = raw[c]
        break
      }
    }
  }
  for (const tag of GPS_PREFERRED_TAGS) {
    const key = `Composite:${tag}`
    if (raw[key] !== undefined) out[tag] = raw[key]
  }

  const exifWb = raw['ExifIFD:WhiteBalance']
  if (exifWb !== undefined) {
    const isManual = typeof exifWb === 'string' && /^manual$/i.test(exifWb.trim())
    const specificMakerWb = makerWhiteBalances.find((v) => typeof v === 'string' && !/^(auto|manual)$/i.test(v.trim()))
    if (isManual && specificMakerWb !== undefined) out.WhiteBalance = specificMakerWb
    else out.WhiteBalance = exifWb
  } else if (out.WhiteBalance !== undefined && !isUsableWhiteBalance(out.WhiteBalance)) {
    delete out.WhiteBalance
  }

  return out
}

/** 统一 EXIF 读取入口：保留 `-fast` 并加 `-G1` 区分组名，防止 MakerNote 同名标签覆盖标准 EXIF */
export async function readExifTags(filePath: string): Promise<Record<string, any>> {
  const raw = (await exiftool.read(filePath, { readArgs: ['-fast', '-G1'] })) as Record<string, any>
  return normalizeGroupedTags(raw)
}

/** 提取拍摄与基础参数，供扫描与回填脚本复用 */
export function buildExif(tags: any, metadata: Metadata): NeededExif {
  return {
    DateTimeOriginal: formatDate(tags.DateTimeOriginal),
    DateTimeDigitized: formatDate(tags.DateTimeDigitized),
    CreateDate: formatDate(tags.CreateDate),
    DateCreated: formatDate(tags.DateCreated),
    CreationTime: formatDate(tags.CreationTime),
    OffsetTime: tags.OffsetTime,
    OffsetTimeOriginal: tags.OffsetTimeOriginal,
    OffsetTimeDigitized: tags.OffsetTimeDigitized,
    ImageWidth: tags.ExifImageWidth || metadata.width,
    ImageHeight: tags.ExifImageHeight || metadata.height,
    GPSLatitude: tags.GPSLatitude,
    GPSLongitude: tags.GPSLongitude,
    Orientation: tags.Orientation,
    Make: tags.Make,
    Model: tags.Model,
    LensMake: tags.LensMake,
    LensModel: tags.LensModel,
    ColorSpace: inferColorSpace(metadata),
    ExposureTime: tags.ExposureTime,
    FNumber: tags.FNumber,
    ISO: tags.ISO,
    FocalLength: tags.FocalLength,
    FocusPoint: parseFocusPoint(tags.FocusLocation, tags.Orientation),
    ...parseShootingInfo(tags),
  }
}

/**
 * “照片被编辑过”的原始线索，直接落库为 photos 表的列（不进 exif JSON）
 * 只记录原始值，不做任何判断；缺失为 null
 */
export interface EditSignals {
  software: string | null
  creatorTool: string | null
  modifyDate: string | null
  subSecTimeOriginal: string | null
  crsProcessVersion: string | null
  crsHasSettings: number | null
  xmpHistory: string | null
  derivedFrom: string | null
  documentId: string | null
  originalDocumentId: string | null
  preservedFileName: string | null
  rawFileName: string | null // Camera Raw（crs:RawFileName）实际处理的文件名
  hasDxoXmp: number | null // XMP 里是否有 DxO 命名空间字段（1/0）
}

export function emptyEditSignals(): EditSignals {
  return {
    software: null,
    creatorTool: null,
    modifyDate: null,
    subSecTimeOriginal: null,
    crsProcessVersion: null,
    crsHasSettings: null,
    xmpHistory: null,
    derivedFrom: null,
    documentId: null,
    originalDocumentId: null,
    preservedFileName: null,
    rawFileName: null,
    hasDxoXmp: null,
  }
}

// 转为去首尾空白的字符串，空值返回 null（number 如 Software=14.4 也能处理）
const toStr = (v: unknown): string | null => {
  if (v == null || typeof v === 'object') return null
  const s = String(v).trim()
  return s === '' ? null : s
}

// xmpMM:History 摘要：只留 action / softwareAgent，去连续重复，最多保留最后 20 条
function summarizeHistory(h: unknown): string | null {
  const list: unknown[] = Array.isArray(h) ? h : h && typeof h === 'object' ? [h] : []
  const out: { action: string; softwareAgent?: string }[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const action = toStr((item as any).Action)
    if (!action) continue
    const softwareAgent = toStr((item as any).SoftwareAgent)
    const entry = softwareAgent ? { action, softwareAgent } : { action }
    const last = out[out.length - 1]
    if (last && last.action === entry.action && last.softwareAgent === (entry as any).softwareAgent) continue
    out.push(entry)
  }
  return out.length ? JSON.stringify(out.slice(-20)) : null
}

function summarizeDerivedFrom(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() ? JSON.stringify({ raw: v }) : null
  if (!v || typeof v !== 'object') return null
  const o: Record<string, string> = {}
  for (const k of ['DocumentID', 'InstanceID', 'OriginalDocumentID']) {
    const s = toStr((v as any)[k])
    if (s) o[k] = s
  }
  return Object.keys(o).length ? JSON.stringify(o) : null
}

export function buildEditSignals(tags: any): EditSignals {
  return {
    software: toStr(tags.Software),
    creatorTool: toStr(tags.CreatorTool),
    modifyDate: formatDate(tags.ModifyDate) ?? null,
    subSecTimeOriginal: toStr(tags.SubSecTimeOriginal) ?? toStr(tags.SubSecTime),
    crsProcessVersion: toStr(tags.ProcessVersion),
    crsHasSettings: typeof tags.HasSettings === 'boolean' ? (tags.HasSettings ? 1 : 0) : null,
    xmpHistory: summarizeHistory(tags.History),
    derivedFrom: summarizeDerivedFrom(tags.DerivedFrom),
    documentId: toStr(tags.DocumentID),
    originalDocumentId: toStr(tags.OriginalDocumentID),
    preservedFileName: toStr(tags.PreservedFileName),
    rawFileName: toStr(tags.RawFileName),
    // DxO 命名空间字段（exiftool 归入 XMP-DxO 组，如 AdobeWhiteLevel）；没有对应字段即记 0
    hasDxoXmp: tags.AdobeWhiteLevel != null ? 1 : 0,
  }
}

/**
 * 连拍 / 包围曝光的原始线索，直接落库为 photos 表的列（不进 exif JSON）
 * 只记录相机写入的原始值，不做任何判断（判断见 sequenceGroups）；缺失为 null
 */
export interface SequenceSignals {
  releaseMode: string | null
  releaseMode2: string | null
  seqNumber: number | null
  shutterCount: number | null
  bodySerial: string | null
  burstUuid: string | null
  bracketMode: string | null
  bracketShot: number | null
  focusPosition: number | null
}

export function emptySequenceSignals(): SequenceSignals {
  return {
    releaseMode: null,
    releaseMode2: null,
    seqNumber: null,
    shutterCount: null,
    bodySerial: null,
    burstUuid: null,
    bracketMode: null,
    bracketShot: null,
    focusPosition: null,
  }
}

// 只接受有限整数（含数字字符串）；Sony 单拍时 SequenceNumber 是文字 "Single"，记为 null
const toInt = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : null
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim())
  return null
}

export function buildSequenceSignals(tags: any): SequenceSignals {
  return {
    releaseMode: toStr(tags.ReleaseMode),
    releaseMode2: toStr(tags.ReleaseMode2),
    seqNumber: toInt(tags.SequenceNumber),
    shutterCount: toInt(tags.ShutterCount),
    bodySerial: toStr(tags.SerialNumber) ?? toStr(tags.InternalSerialNumber),
    burstUuid: toStr(tags.BurstUUID),
    bracketMode: toStr(tags.BracketMode),
    bracketShot: toInt(tags.BracketShotNumber),
    focusPosition: toInt(tags.FocusPosition2),
  }
}

/**
 * 提取EXIF数据和元数据
 * @param input - 可以是Buffer或文件路径
 * - 文件路径模式：直接读取，无需临时文件（性能优化）
 * - Buffer模式：向后兼容，使用临时文件
 */
export async function extractExifData(input: Buffer | string): Promise<{
  exif: NeededExif | null
  metadata: Metadata
  editSignals: EditSignals
  sequenceSignals: SequenceSignals
}> {
  // 路径模式：直接从文件读取，避免临时文件I/O
  if (typeof input === 'string') {
    const metadata = await sharp(input).metadata()

    try {
      const tags = await readExifTags(input)
      return { exif: buildExif(tags, metadata), metadata, editSignals: buildEditSignals(tags), sequenceSignals: buildSequenceSignals(tags) }
    } catch {
      // fallback with minimal info
      const exif: NeededExif = {
        ImageWidth: metadata.width,
        ImageHeight: metadata.height,
        ColorSpace: inferColorSpace(metadata),
      }
      return { exif, metadata, editSignals: emptyEditSignals(), sequenceSignals: emptySequenceSignals() }
    }
  }

  // Buffer模式：保持向后兼容，使用临时文件
  const metadata = await sharp(input).metadata()

  let tmp: string | null = null
  try {
    const tempDir = PATHS.EXIF_WORKDIR
    await mkdir(tempDir, { recursive: true })
    tmp = path.resolve(tempDir, `${crypto.randomUUID()}.img`)
    await writeFile(tmp, input)
    const tags = await readExifTags(tmp)
    return { exif: buildExif(tags, metadata), metadata, editSignals: buildEditSignals(tags), sequenceSignals: buildSequenceSignals(tags) }
  } catch {
    // fallback with minimal info
    const exif: NeededExif = {
      ImageWidth: metadata.width,
      ImageHeight: metadata.height,
      ColorSpace: inferColorSpace(metadata),
    }
    return { exif, metadata, editSignals: emptyEditSignals(), sequenceSignals: emptySequenceSignals() }
  } finally {
    if (tmp) await unlink(tmp).catch(() => {})
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

// 按本地时间构造并校验各字段范围，无效返回 undefined
function buildLocalDate(y: number, mo: number, d: number, h = 0, mi = 0, sec = 0): string | undefined {
  if (y < 1990 || y > new Date().getFullYear() + 1) return undefined
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) return undefined
  const dt = new Date(y, mo - 1, d, h, mi, sec)
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return undefined
  return dt.toISOString()
}

/** 从文件名解析时间（按本地时间解释），失败返回 undefined */
export function parseDateFromFileName(fileName: string): string | undefined {
  const base = path.basename(fileName)
  const n = (s?: string) => (s ? Number(s) : 0)
  let m: RegExpMatchArray | null
  // 2025_04_15_00_36(_ss)
  m = base.match(/(?<!\d)(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})(?:_(\d{2}))?(?!\d)/)
  if (m) { const r = buildLocalDate(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6])); if (r) return r }
  // 20230105_205200 / 20230105-205200
  m = base.match(/(?<!\d)(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})(?!\d)/)
  if (m) { const r = buildLocalDate(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6])); if (r) return r }
  // 2024-03-13 (可带 HH.mm.ss / HH-mm-ss / HH:mm:ss)
  m = base.match(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?:[ _T](\d{2})[.\-:](\d{2})(?:[.\-:](\d{2}))?)?(?!\d)/)
  if (m) { const r = buildLocalDate(n(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6])); if (r) return r }
  return undefined
}

// 拍摄时间回退顺序：EXIF/XMP/PNG 日期 → 文件名 → 文件修改时间 → 当前时间
// 不使用文件创建/访问时间（复制文件时会被改掉）
export function extractDateTaken(fileName: string, exif?: NeededExif | null, mtime?: Date): string {
  const tags = ['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized', 'DateCreated', 'CreationTime'] as const
  for (const k of tags) {
    const v = exif?.[k]
    if (v) return v
  }
  const fromName = parseDateFromFileName(fileName)
  if (fromName) return fromName
  if (mtime && !Number.isNaN(mtime.getTime())) return mtime.toISOString()
  return new Date().toISOString()
}
