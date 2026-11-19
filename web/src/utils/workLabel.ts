import type { Photo } from '../stores/photos'

export const pad = (n: number, len: number) => String(n).padStart(len, '0')

// 有拍摄时区（如 "+08:00"）时按照片当地时间取日期，否则按本机时区
export function formatDate(d?: string, offset?: string) {
  if (!d) return ''
  const date = new Date(d)
  if (isNaN(date.getTime())) return ''
  const m = offset?.match(/^([+-])(\d{2}):?(\d{2})$/)
  if (m) {
    const minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
    const t = new Date(date.getTime() + minutes * 60_000)
    return `${t.getUTCFullYear()}.${pad(t.getUTCMonth() + 1, 2)}.${pad(t.getUTCDate(), 2)}`
  }
  return `${date.getFullYear()}.${pad(date.getMonth() + 1, 2)}.${pad(date.getDate(), 2)}`
}

function formatShutter(v?: number | string) {
  if (v == null || v === '') return ''
  if (typeof v === 'string') return `${v}s`
  return v >= 1 ? `${v}s` : `1/${Math.round(1 / v)}s`
}

// 把一张照片整理成展签所需的文字
export function describe(photo: Photo, catNo: string) {
  const exif = photo.exif
  const title = photo.locationName || photo.city || '无题'
  const place = photo.city && photo.city !== title ? photo.city : null
  const date = formatDate(photo.dateTaken, exif?.OffsetTimeOriginal || exif?.OffsetTime)
  const meta = [place, date].filter(Boolean).join(' · ')

  // 拍摄参数：缺失的字段直接跳过
  const params: string[] = []
  if (exif) {
    const focal = parseFloat(String(exif.FocalLength ?? ''))
    const line1 = [
      Number.isFinite(focal) ? `${Math.round(focal)}mm` : '',
      exif.FNumber ? `f/${exif.FNumber}` : '',
      formatShutter(exif.ExposureTime),
      exif.ISO ? `ISO ${exif.ISO}` : '',
    ].filter(Boolean).join(' · ')
    if (line1) params.push(line1)
    if (exif.Model) params.push(exif.Model)
    const lens = exif.LensModel || exif.LensMake
    if (lens) params.push(lens)
  }

  return { photo, catNo, title, meta, params }
}

export type Work = ReturnType<typeof describe>
