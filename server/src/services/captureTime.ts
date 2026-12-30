/**
 * 从原图读“拍摄时间”：原样取文件里写的钟点，时区另存（照片里没有记录时按 GPS 等推断，并标明是推断）。
 * 扫描和升级后的补读共用这一处；钟点的换算（比较先后）见 days.ts 的 takenMs。
 */
import { exiftool } from 'exiftool-vendored'
import { exifOffset, formatOffset, parseOffsetMinutes, wallFromDate, wallText } from './days'

export type CaptureTime = {
  dateTaken: string // 钟点 YYYY-MM-DDTHH:mm:ss.sss，不带时区
  tzOffset: string | null // "+08:00"；不知道为 null
  tzInferred: 0 | 1 // 1 = tzOffset 是推断出来的，不是照片里记录的
  timeFromFile: 0 | 1 // 1 = 照片和文件名里都没有时间，用的是文件修改时间
}

// 拍摄时间的回退顺序：照片里的日期标签 → 文件名 → 文件修改时间；不用文件创建时间（复制文件时会变）
export const CAPTURE_DATE_TAGS = ['DateTimeOriginal', 'CreateDate', 'DateTimeDigitized', 'DateCreated', 'CreationTime'] as const

type TagDate = { wall: string; offsetMinutes: number | null }

/** 一个日期标签 → 文件里写的钟点与它自带的时区（推断出来的时区不算）；认不出返回 undefined */
export function tagDate(value: unknown): TagDate | undefined {
  if (!value) return undefined
  if (typeof value === 'object') {
    const d = value as { year?: number; month?: number; day?: number; hour?: number; minute?: number; second?: number; millisecond?: number; tzoffsetMinutes?: number; inferredZone?: boolean }
    const wall = wallText(d.year, d.month, d.day, d.hour ?? 0, d.minute ?? 0, d.second ?? 0, d.millisecond ?? 0)
    return wall ? { wall, offsetMinutes: !d.inferredZone && typeof d.tzoffsetMinutes === 'number' ? d.tzoffsetMinutes : null } : undefined
  }
  const s = String(value).trim()
  const m = s.match(/^(\d{4})[-:](\d\d)[-:](\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?)?\s*(Z|[+-]\d\d:?\d\d)?$/i)
  if (m) {
    const wall = wallText(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), Math.floor(Number('0.' + (m[7] ?? '0')) * 1000))
    const zone = m[8]
    return wall ? { wall, offsetMinutes: !zone ? null : /^z$/i.test(zone) ? 0 : parseOffsetMinutes(zone) } : undefined
  }
  // 其他写法（如英文日期）：只能按本机时间解释
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? undefined : { wall: wallFromDate(d), offsetMinutes: null }
}

/** 从文件名解析钟点，失败返回 undefined */
export function parseDateFromFileName(fileName: string): string | undefined {
  const base = fileName.split(/[\\/]/).pop()!
  const n = (s?: string) => (s ? Number(s) : 0)
  const build = (m: RegExpMatchArray) => {
    const y = n(m[1])
    if (y < 1990 || y > new Date().getFullYear() + 1) return undefined
    return wallText(y, n(m[2]), n(m[3]), n(m[4]), n(m[5]), n(m[6]), 0)
  }
  for (const re of [
    // 2025_04_15_00_36(_ss)
    /(?<!\d)(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})(?:_(\d{2}))?(?!\d)/,
    // 20230105_205200 / 20230105-205200
    /(?<!\d)(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})(?!\d)/,
    // 2024-03-13 (可带 HH.mm.ss / HH-mm-ss / HH:mm:ss)
    /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?:[ _T](\d{2})[.\-:](\d{2})(?:[.\-:](\d{2}))?)?(?!\d)/,
  ]) {
    const m = base.match(re)
    const wall = m && build(m)
    if (wall) return wall
  }
  return undefined
}

/**
 * 没有时区，拍摄时间又和文件名里的时间完全相同：可能只是从文件名推出来的（也可能是相机按时间命名），
 * 库里分不出来。要拿时间去定位置时按不可靠处理
 */
export const timeMayBeFromName = (r: { dateTaken?: string | null; tzOffset?: string | null; storageKey?: string | null }) =>
  !r.tzOffset && !!r.dateTaken && parseDateFromFileName(r.storageKey ?? '') === r.dateTaken

/**
 * tags 是 readExifTags 的结果（读不到传 null）。只有照片里没记时区时才另读一次做推断：
 * 按组读标签（-G1）时 ExifTool 不做时区推断，要不带 -G1 读
 */
export async function readCaptureTime(filePath: string, tags: Record<string, any> | null, mtime: Date): Promise<CaptureTime> {
  const key = tags ? CAPTURE_DATE_TAGS.find((k) => tagDate(tags[k])) : undefined
  if (!key) {
    const named = parseDateFromFileName(filePath)
    return { dateTaken: named ?? wallFromDate(Number.isNaN(mtime.getTime()) ? new Date() : mtime), tzOffset: null, tzInferred: 0, timeFromFile: named ? 0 : 1 }
  }
  const { wall, offsetMinutes } = tagDate(tags![key])!
  const recorded = exifOffset(tags as Record<string, unknown>) ?? (offsetMinutes == null ? null : formatOffset(offsetMinutes))
  if (recorded) return { dateTaken: wall, tzOffset: recorded, tzInferred: 0, timeFromFile: 0 }
  const guess = ((await exiftool.read(filePath, { readArgs: ['-fast'] })) as unknown as Record<string, any>)[key]
  const min = typeof guess === 'object' && guess ? guess.tzoffsetMinutes : undefined
  return typeof min === 'number' ? { dateTaken: wall, tzOffset: formatOffset(min), tzInferred: 1, timeFromFile: 0 } : { dateTaken: wall, tzOffset: null, tzInferred: 0, timeFromFile: 0 }
}
