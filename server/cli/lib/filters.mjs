// 筛选条件的命令行参数：照片查询、统计、相册的创建 / 修改 / 选择照片共用
import { usageError } from './errors.mjs'

export const FILTER_OPTIONS = {
  from: { type: 'string', valueName: 'YYYY-MM-DD', description: '起始日期（含当天），按拍摄地当地日期' },
  to: { type: 'string', valueName: 'YYYY-MM-DD', description: '结束日期（含当天）' },
  city: { type: 'string', valueName: '城市', multiple: true, description: '城市，完全匹配；可重复，多个之间是“或者”' },
  'place-name': { type: 'string', valueName: '地名', multiple: true, description: '最终地名，完全匹配；可重复' },
  'place-group': { type: 'string', valueName: '地点组id', multiple: true, description: '地点组 id（正整数）；可重复，也可用逗号分隔' },
  camera: { type: 'string', valueName: '型号', multiple: true, description: 'EXIF 相机型号，完全匹配；可重复' },
  lens: { type: 'string', valueName: '型号', multiple: true, description: 'EXIF 镜头型号，完全匹配；可重复' },
  edited: { type: 'boolean', description: '只要成片' },
  'not-edited': { type: 'boolean', description: '只要非成片' },
  'filter-json': { type: 'string', valueName: 'JSON', description: '用 JSON 对象一次给出全部筛选条件（字段：dateFrom dateTo placeGroupIds placeNames cities edited cameras lenses）；不能与上面的单项参数混用' },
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
  if (values.camera) f.cameras = values.camera
  if (values.lens) f.lenses = values.lens
  if (values.edited) f.edited = true
  if (values['not-edited']) f.edited = false
  return f
}
