// 筛选条件的命令行参数：照片查询、统计、相册的创建 / 修改 / 选择照片共用
import { usageError } from './errors.mjs'

export const FILTER_OPTIONS = {
  from: { type: 'string', valueName: 'YYYY-MM-DD', description: '起始日期（含当天），按拍摄地当地日期' },
  to: { type: 'string', valueName: 'YYYY-MM-DD', description: '结束日期（含当天）' },
  'date-range': { type: 'string', valueName: '起..止', multiple: true, description: '多段日期区间（单天写 YYYY-MM-DD，区间写 YYYY-MM-DD..YYYY-MM-DD）；可重复' },
  country: { type: 'string', valueName: '国家', multiple: true, description: '国家，完全匹配；可重复（地点层级之间是“或者”）' },
  city: { type: 'string', valueName: '城市', multiple: true, description: '城市，完全匹配；可重复（地点层级之间是“或者”）' },
  'place-name': { type: 'string', valueName: '地名', multiple: true, description: '最终地名，完全匹配；可重复（地点层级之间是“或者”）' },
  'place-group': { type: 'string', valueName: '地点组id', multiple: true, description: '地点组 id（正整数）；可重复，也可用逗号分隔（地点层级之间是“或者”）' },
  'camera-brand': { type: 'string', valueName: '品牌', multiple: true, description: '相机品牌（EXIF Make 归一化后的名称，如 Sony、Apple、Nikon），该品牌的所有相机；可重复（器材各项之间是“或者”）' },
  camera: { type: 'string', valueName: '型号', multiple: true, description: 'EXIF 相机型号（Model），完全匹配，这台相机的所有照片；可重复（器材各项之间是“或者”）' },
  'camera-lens': { type: 'string', valueName: '型号::镜头', multiple: true, description: '相机配镜头的组合：“相机型号::镜头型号”（EXIF Model 与 LensModel）；镜头部分留空表示这台相机没有镜头信息的照片；同一台相机可重复多次；可重复' },
  lens: { type: 'string', valueName: '型号', multiple: true, description: 'EXIF 镜头型号（LensModel），完全匹配，不限相机；与上面的器材条件是“并且”' },
  'focal-band': { type: 'string', valueName: '区间', multiple: true, description: '焦段区间（ultra/wide/standard/mid-tele/tele），可重复，不能与焦距范围混用' },
  'focal-min': { type: 'string', valueName: 'mm', description: '最小焦距（mm，四舍五入整数比较，含）' },
  'focal-max': { type: 'string', valueName: 'mm', description: '最大焦距（mm，四舍五入整数比较，含）' },
  'focal-range': { type: 'string', valueName: '最小..最大', multiple: true, description: '焦距范围（整数 mm），可重复，含两端，可省略一端，如 200..250、600..。与 --focal-band、--focal-min/max 互斥' },
  'time-slot': { type: 'string', valueName: '时段', multiple: true, description: '光线时段（dawn/morning/afternoon/dusk/night）；可重复' },
  orientation: { type: 'string', valueName: '构图', multiple: true, description: '构图（landscape/portrait/square，按转正后宽高比）；可重复' },
  edited: { type: 'boolean', description: '只要成片' },
  'not-edited': { type: 'boolean', description: '只要非成片' },
  rating: { type: 'string', valueName: '0-5', description: '星级：1 到 5 表示这么多星及以上，0 表示没打星' },
  tag: { type: 'string', valueName: '标签', multiple: true, description: '自己加的标签，完全匹配；可重复（有其中任意一个就算）' },
  folder: { type: 'string', valueName: '路径', multiple: true, description: '文件夹路径（包含子文件夹，按目录边界匹配）；可重复（多个文件夹之间是“或者”）' },
  raw: { type: 'boolean', description: '只要有 RAW 文件的照片（同时有 JPG 的也算，不分哪种 RAW 格式）' },
  'file-name': { type: 'string', valueName: '文字', multiple: true, description: '文件名里包含这段文字（含扩展名，不分大小写，按普通字符匹配）；可重复（几段要同时包含，先后顺序不限）' },
  'path-name': { type: 'string', valueName: '文字', multiple: true, description: '文件名或所在文件夹的名字里包含这段文字（文件夹从图库自己的那一层算起，其余同 --file-name）；可重复（几段要同时包含）' },
  'filter-json': { type: 'string', valueName: 'JSON', description: '用 JSON 对象一次给出全部筛选条件（字段：dateFrom dateTo dateRanges countries placeGroupIds placeGroupScopes placeNames cities edited rating tags cameraBrands cameras cameraLenses lenses focalBands focalMin focalMax focalRanges timeSlots orientations folders hasRaw fileNames pathNames）；不能与上面的单项参数混用' },
}

const FLAG_KEYS = Object.keys(FILTER_OPTIONS)

/** 有没有给出任何筛选参数 */
export const hasFilterFlags = (values) => FLAG_KEYS.some((k) => values[k] !== undefined)

/** 把命令行参数转成筛选条件对象；没有给任何筛选参数返回 null。取值的细致校验交给服务端 */
export function buildFilter(values) {
  if (!hasFilterFlags(values)) return null
  if (values['filter-json'] !== undefined) {
    const mixed = FLAG_KEYS.filter((k) => k !== 'filter-json' && values[k] !== undefined)
    if (mixed.length) throw usageError(`--filter-json 不能与 ${mixed.map((k) => '--' + k).join('、')} 混用`)
    let parsed
    try {
      parsed = JSON.parse(values['filter-json'])
    } catch (e) {
      throw usageError(`--filter-json 不是合法的 JSON：${e.message}`)
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw usageError('--filter-json 必须是 JSON 对象')
    return parsed
  }
  if (values.edited && values['not-edited']) throw usageError('--edited 与 --not-edited 不能同时使用')
  const f = {}
  if (values.from !== undefined) f.dateFrom = values.from
  if (values.to !== undefined) f.dateTo = values.to
  if (values['date-range']) {
    f.dateRanges = values['date-range'].map((raw) => {
      const s = raw.trim()
      if (s.includes('..')) {
        const parts = s.split('..')
        if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) throw usageError(`--date-range 格式应为 YYYY-MM-DD 或 YYYY-MM-DD..YYYY-MM-DD：${raw}`)
        return { from: parts[0].trim(), to: parts[1].trim() }
      }
      return { from: s, to: s }
    })
  }
  if (values.country) f.countries = values.country
  if (values.city) f.cities = values.city
  if (values['place-name']) f.placeNames = values['place-name']
  if (values['place-group']) {
    f.placeGroupIds = values['place-group']
      .flatMap((s) => s.split(','))
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        if (!/^\d+$/.test(s)) throw usageError(`--place-group 必须是正整数：${s}`)
        return Number(s)
      })
  }
  if (values['camera-brand']) f.cameraBrands = values['camera-brand']
  if (values.camera) f.cameras = values.camera
  if (values['camera-lens']) {
    f.cameraLenses = values['camera-lens'].map((raw) => {
      const i = raw.indexOf('::')
      if (i < 0) throw usageError(`--camera-lens 格式应为 相机型号::镜头型号（镜头留空表示没有镜头信息）：${raw}`)
      const camera = raw.slice(0, i).trim()
      const lens = raw.slice(i + 2).trim()
      if (!camera) throw usageError(`--camera-lens 缺少相机型号：${raw}`)
      return lens ? { camera, lenses: [lens] } : { camera, noLens: true }
    })
  }
  if (values.lens) f.lenses = values.lens
  if (values['focal-band']) f.focalBands = values['focal-band']
  if (values['focal-range']) {
    if (f.focalBands || values['focal-min'] !== undefined || values['focal-max'] !== undefined) throw usageError('--focal-range 不能与其他焦段参数混用')
    f.focalRanges = values['focal-range'].map(raw => {
      const match = /^(\d*)\.\.(\d*)$/.exec(raw.trim())
      if (!match || (!match[1] && !match[2]) || match.slice(1).some(n => Number(n) > 10000)) {
        throw usageError('--focal-range 请用 0 到 10000 的整数，例如 200..250 或 600..')
      }
      return { ...(match[1] && { min: Number(match[1]) }), ...(match[2] && { max: Number(match[2]) }) }
    })
  }
  if (values['focal-min'] !== undefined) {
    const n = Number(values['focal-min'])
    if (!Number.isFinite(n) || n < 0) throw usageError(`--focal-min 必须是非负数字：${values['focal-min']}`)
    f.focalMin = n
  }
  if (values['focal-max'] !== undefined) {
    const n = Number(values['focal-max'])
    if (!Number.isFinite(n) || n < 0) throw usageError(`--focal-max 必须是非负数字：${values['focal-max']}`)
    f.focalMax = n
  }
  if (values['time-slot']) f.timeSlots = values['time-slot']
  if (values.orientation) f.orientations = values.orientation
  if (values.edited) f.edited = true
  if (values['not-edited']) f.edited = false
  if (values.rating !== undefined) {
    if (!/^[0-5]$/.test(values.rating.trim())) throw usageError(`--rating 必须是 0 到 5 的整数：${values.rating}`)
    f.rating = Number(values.rating)
  }
  if (values.tag) f.tags = values.tag
  if (values.folder) f.folders = values.folder
  if (values.raw) f.hasRaw = true
  if (values['file-name']) f.fileNames = values['file-name']
  if (values['path-name']) f.pathNames = values['path-name']
  return f
}
