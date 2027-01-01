import { hourOf } from './days'

/** 标签写入、筛选和合并共用。界面即时筛选见 web/src/utils/photoTags.ts，两端由 tags.test.ts 比对。 */
export const tagKey = (tag: string) => tag.normalize('NFC').replace(/\s+/g, '').toLowerCase()

/** 按原顺序保留第一次出现的写法。 */
export function uniqueTags(tags: string[]) {
  const seen = new Set<string>()
  return tags.filter(tag => {
    const key = tagKey(tag)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/**
 * 照片分类与名称的唯一规则：焦段区间、光线时段、构图、相机/镜头显示名。
 * 界面读接口给出的结果（photoLabels、分面）；区间的中文名称另有两份：web/src/utils/albumFilter.ts、server/cli/lib/format.mjs。
 */

// ---------- 焦段 ----------

export type FocalBandKey = 'ultra' | 'wide' | 'standard' | 'mid-tele' | 'tele'

export type FocalBandDef = {
  key: FocalBandKey
  label: string
  range: string
}

/** 常用摄影焦段，由短到长；判断时先把焦距四舍五入到整数 mm，与区间写法一致 */
export const FOCAL_BANDS: FocalBandDef[] = [
  { key: 'ultra', label: '超广', range: '<24mm' },
  { key: 'wide', label: '广角', range: '24–35mm' },
  { key: 'standard', label: '标准', range: '36–70mm' },
  { key: 'mid-tele', label: '中长焦', range: '71–135mm' },
  { key: 'tele', label: '长焦', range: '>135mm' },
]

export const FOCAL_BAND_KEYS: FocalBandKey[] = FOCAL_BANDS.map((b) => b.key)

// 仅用于筛选快捷范围，长焦分组仍包含全部 >135mm。相册内页本地计数镜像见 focalRanges.ts。
export const SUPER_TELE_STARTS = [200, 300, 400, 600]

/** 解析焦距（mm）：EXIF 里可能是数字，也可能是 "31.0 mm" 这样的字符串；小于 0.5mm（四舍五入为 0，如异常值 "0.1 mm" / "0.0 mm"）视作无效返回 null */
export function parseFocalMmFromValue(v: unknown): number | null {
  if (v == null) return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'))
  return Number.isFinite(n) && n >= 0.5 ? n : null
}

export function parseExifObject(exif: string | Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!exif) return null
  if (typeof exif === 'object') return exif
  try {
    const obj = JSON.parse(exif)
    return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function focalBandKeyOf(mm: number): FocalBandKey {
  const r = Math.round(mm)
  return r < 24 ? 'ultra' : r <= 35 ? 'wide' : r <= 70 ? 'standard' : r <= 135 ? 'mid-tele' : 'tele'
}

// ---------- 光线时段 ----------

export type LightSlotKey = 'dawn' | 'morning' | 'afternoon' | 'dusk' | 'night'

export type LightSlotDef = {
  key: LightSlotKey
  label: string
  range: string
}

export const LIGHT_SLOTS: LightSlotDef[] = [
  { key: 'dawn', label: '清晨', range: '05–08' },
  { key: 'morning', label: '上午', range: '08–12' },
  { key: 'afternoon', label: '午后', range: '12–17' },
  { key: 'dusk', label: '黄昏', range: '17–20' },
  { key: 'night', label: '夜晚', range: '20–05' },
]

export const LIGHT_SLOT_KEYS: LightSlotKey[] = LIGHT_SLOTS.map((s) => s.key)

export function lightSlotKeyOfHour(h: number): LightSlotKey {
  return h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 20 ? 'dusk' : 'night'
}

export function lightSlotOf(dateTaken: string | null | undefined): LightSlotKey | null {
  const h = hourOf(dateTaken)
  return h == null ? null : lightSlotKeyOfHour(h)
}

// ---------- 构图 ----------

export type OrientationKey = 'landscape' | 'portrait' | 'square'

export type OrientationDef = {
  key: OrientationKey
  label: string
}

/** 构图比例阈值（按 EXIF 转正后的宽高比）：> 1.05 为横、< 0.95 为竖，其余 [0.95, 1.05] 为方 */
export const ORIENTATION_LANDSCAPE_MIN = 1.05
export const ORIENTATION_PORTRAIT_MAX = 0.95

export const ORIENTATIONS: OrientationDef[] = [
  { key: 'landscape', label: '横构图' },
  { key: 'portrait', label: '竖构图' },
  { key: 'square', label: '方构图' },
]

export const ORIENTATION_KEYS: OrientationKey[] = ORIENTATIONS.map((o) => o.key)

/** 根据已转正的宽、高（或宽高比）判定构图；缺失或无效返回 null */
export function orientationOf(width: number | null | undefined, height: number | null | undefined, aspectRatio?: number | null): OrientationKey | null {
  let ratio: number | null = null
  if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
    ratio = width / height
  } else if (typeof aspectRatio === 'number' && Number.isFinite(aspectRatio) && aspectRatio > 0) {
    ratio = aspectRatio
  }
  if (ratio == null) return null
  if (ratio > ORIENTATION_LANDSCAPE_MIN) return 'landscape'
  if (ratio < ORIENTATION_PORTRAIT_MAX) return 'portrait'
  return 'square'
}

// ---------- 相机 / 镜头显示名 ----------

/**
 * 相机型号、镜头型号（以及拼显示名用的厂商）读出来一律先过这里：去掉首尾空格（有的镜头会在型号后面补一串空格），
 * 中间的不动；全是空格等于没有记录，返回 null。不是文字的值原样返回。数据库里的 EXIF 不改。
 * 显示名直接调它；SQL 里是 gear_text（photoFilter.ts 的 CAMERA_SQL、LENS_SQL），筛选、分面、统计、查询结果都经它取值
 */
export function gearText(v: unknown): unknown {
  return typeof v === 'string' ? v.trim() || null : v
}

/**
 * 相机显示名：Make + Model；部分厂商的 Model 已包含品牌名（比较时忽略大小写），
 * 此时只用 Model，避免品牌重复。缺一项时用另一项；都没有返回 null
 */
export function cameraDisplayName(make: unknown, model: unknown): string | null {
  const mk = String(gearText(make) || '')
  const m = String(gearText(model) || '')
  if (m && mk && !m.toLowerCase().startsWith(mk.toLowerCase())) return `${mk} ${m}`
  return m || mk || null
}

/** 镜头显示名：LensModel，缺失时用 LensMake；都没有返回 null */
export function lensDisplayName(lensMake: unknown, lensModel: unknown): string | null {
  return String(gearText(lensModel) || gearText(lensMake) || '') || null
}

// ---------- 单张照片的分类和名称 ----------

export type PhotoLabels = {
  focalMm: number | null
  focalBand: FocalBandKey | null
  lightSlot: LightSlotKey | null
  orientation: OrientationKey | null
  cameraName: string | null
  lensName: string | null
}

/** 照片接口随每张照片给出的分类和名称，界面只显示，不再从 EXIF 和拍摄时间自己推 */
export function photoLabels(row: {
  exif?: string | null; dateTaken?: string | null; width?: number | null; height?: number | null; aspectRatio?: number | null
}): PhotoLabels {
  const exif = parseExifObject(row.exif)
  const focalMm = exif ? parseFocalMmFromValue(exif.FocalLength) : null
  return {
    focalMm,
    focalBand: focalMm == null ? null : focalBandKeyOf(focalMm),
    lightSlot: lightSlotOf(row.dateTaken),
    orientation: orientationOf(row.width, row.height, row.aspectRatio),
    cameraName: exif ? cameraDisplayName(exif.Make, exif.Model) : null,
    lensName: exif ? lensDisplayName(exif.LensMake, exif.LensModel) : null,
  }
}

// ---------- 相机品牌归一化（唯一规则：筛选、分面、SQL 函数都用这里） ----------

/** 没有 Make 的相机归到这里 */
export const OTHER_BRAND = '其他品牌'

// 键：Make 去掉标点、转小写后的第一个词（或整串）；值：统一显示名
const BRAND_ALIASES: Record<string, string> = {
  sony: 'Sony',
  apple: 'Apple',
  nikon: 'Nikon',
  canon: 'Canon',
  fujifilm: 'Fujifilm',
  fuji: 'Fujifilm',
  huawei: 'Huawei',
  honor: 'Honor',
  oppo: 'OPPO',
  oneplus: 'OnePlus',
  vivo: 'vivo',
  xiaomi: 'Xiaomi',
  samsung: 'Samsung',
  google: 'Google',
  panasonic: 'Panasonic',
  leica: 'Leica',
  olympus: 'Olympus',
  'om digital solutions': 'OM System',
  'om system': 'OM System',
  ricoh: 'Ricoh',
  pentax: 'Pentax',
  hasselblad: 'Hasselblad',
  dji: 'DJI',
  gopro: 'GoPro',
  insta360: 'Insta360',
  sigma: 'Sigma',
  zeiss: 'Zeiss',
  motorola: 'Motorola',
  lg: 'LG',
  htc: 'HTC',
  nokia: 'Nokia',
  kodak: 'Kodak',
  casio: 'Casio',
  realme: 'realme',
  meizu: 'Meizu',
  zte: 'ZTE',
}

// 公司后缀（整词匹配）：归一化时去掉
const BRAND_SUFFIX = new Set(['corporation', 'corp', 'co', 'ltd', 'limited', 'inc', 'company', 'imaging', 'gmbh', 'ag', 'electronics', 'camera'])

/** 把 EXIF Make（如 SONY、NIKON CORPORATION、OLYMPUS IMAGING CORP.）归一为统一的品牌显示名；没有 Make 返回「其他品牌」 */
export function normalizeCameraBrand(make: string | null | undefined): string {
  const raw = typeof make === 'string' ? make.trim() : ''
  if (!raw) return OTHER_BRAND
  const words = raw
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const whole = words.join(' ')
  if (BRAND_ALIASES[whole]) return BRAND_ALIASES[whole]
  for (const key of Object.keys(BRAND_ALIASES)) {
    if (key.includes(' ') && whole.startsWith(key)) return BRAND_ALIASES[key]
  }
  if (BRAND_ALIASES[words[0]]) return BRAND_ALIASES[words[0]]
  // 没有登记的品牌：去掉公司后缀；全大写的改成首字母大写
  const kept = raw
    .replace(/[.,]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !BRAND_SUFFIX.has(w.toLowerCase()))
  const name = (kept.length ? kept : [raw]).join(' ')
  return name === name.toUpperCase() && name.length > 4 ? name.charAt(0) + name.slice(1).toLowerCase() : name
}

/** SQL 函数 camera_brand 的实现：既没有 Make 也没有 Model 的照片返回 null（不属于任何相机） */
export function cameraBrandOfExif(exif: string | Record<string, unknown> | null | undefined): string | null {
  const obj = parseExifObject(exif)
  if (!obj) return null
  const make = typeof obj.Make === 'string' ? obj.Make.trim() : ''
  const model = typeof obj.Model === 'string' ? obj.Model.trim() : ''
  if (!make && !model) return null
  return normalizeCameraBrand(make)
}

/** 品牌下的相机显示名：型号开头重复了品牌（如 Canon EOS R、NIKON Z f）就去掉品牌词 */
export function cameraModelLabel(make: string | null | undefined, brand: string, model: string): string {
  const m = model.trim()
  const lower = m.toLowerCase()
  const heads = [brand, (make ?? '').trim().split(/\s+/)[0] ?? ''].map((x) => x.toLowerCase()).filter(Boolean)
  for (const h of heads) {
    if (lower.startsWith(h + ' ') && m.length > h.length + 1) return m.slice(h.length + 1).trim()
  }
  return m
}

// ---------- 焦距直方图分桶（对数/常用摄影焦段感知，14 桶紧凑可读） ----------

export type FocalBin = { label: string; min: number; max: number | null }

export const FOCAL_HIST_BINS: FocalBin[] = [
  { label: '<16', min: 1, max: 15 },
  { label: '16–19', min: 16, max: 19 },
  { label: '20–23', min: 20, max: 23 },
  { label: '24–27', min: 24, max: 27 },
  { label: '28–34', min: 28, max: 34 },
  { label: '35', min: 35, max: 35 },
  { label: '36–49', min: 36, max: 49 },
  { label: '50', min: 50, max: 50 },
  { label: '51–69', min: 51, max: 69 },
  { label: '70–84', min: 70, max: 84 },
  { label: '85–104', min: 85, max: 104 },
  { label: '105–134', min: 105, max: 134 },
  { label: '135–199', min: 135, max: 199 },
  { label: '200+', min: 200, max: null },
]

export function focalHistBinIndex(mm: number): number {
  const r = Math.round(mm)
  for (let i = 0; i < FOCAL_HIST_BINS.length; i++) {
    const b = FOCAL_HIST_BINS[i]
    if (r >= b.min && (b.max == null || r <= b.max)) return i
  }
  return FOCAL_HIST_BINS.length - 1
}
