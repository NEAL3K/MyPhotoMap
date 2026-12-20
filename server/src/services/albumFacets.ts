import { getDB } from '../db'
import { dayKey, parseOffsetMinutes } from './days'
import {
  FOCAL_BANDS,
  FOCAL_HIST_BINS,
  LIGHT_SLOTS,
  ORIENTATIONS,
  cameraDisplayName,
  focalBandKeyOf,
  focalHistBinIndex,
  lensDisplayName,
  lightSlotKeyOfHour,
  orientationOf,
  parseFocalMmFromValue,
  type FocalBandKey,
  type LightSlotKey,
  type OrientationKey,
} from './filterDefs'
import { validateFilter, type DateRange, type PhotoFilter } from './photoFilter'

/**
 * 分面计数与零匹配诊断服务：
 * 一次轻量查询 + 位掩码单次线性扫描，算出每个维度「排除自身条件」后的候选值与张数，
 * 并在 total === 0 时直接得出「去掉哪个维度能恢复最多照片」。
 *
 * 维度掩码共 8 位（不同维度 AND，同一维度内部 OR）：
 * - DATE (dateFrom / dateTo / dateRanges)
 * - PLACE (countries / cities / placeNames / placeGroupIds 互为 OR)
 * - CAMERA (cameras)
 * - LENS (lenses)
 * - FOCAL (focalBands 或 focalMin/focalMax)
 * - SLOT (timeSlots)
 * - ORIENT (orientations)
 * - EDITED (edited)
 */

const BIT_DATE = 1 << 0
const BIT_PLACE = 1 << 1
const BIT_CAMERA = 1 << 2
const BIT_LENS = 1 << 3
const BIT_FOCAL = 1 << 4
const BIT_SLOT = 1 << 5
const BIT_ORIENT = 1 << 6
const BIT_EDITED = 1 << 7

export type FacetDimKey = 'date' | 'place' | 'camera' | 'lens' | 'focal' | 'slot' | 'orientation' | 'edited'

const DIM_META: { bit: number; key: FacetDimKey; label: string }[] = [
  { bit: BIT_DATE, key: 'date', label: '日期' },
  { bit: BIT_PLACE, key: 'place', label: '地点' },
  { bit: BIT_CAMERA, key: 'camera', label: '相机' },
  { bit: BIT_LENS, key: 'lens', label: '镜头' },
  { bit: BIT_FOCAL, key: 'focal', label: '焦段' },
  { bit: BIT_SLOT, key: 'slot', label: '时段' },
  { bit: BIT_ORIENT, key: 'orientation', label: '构图' },
  { bit: BIT_EDITED, key: 'edited', label: '成片' },
]

export type DayFacet = {
  day: string
  count: number
  totalCount: number // 全库这一天的张数（供热力图底色参考）
  topCity: string | null
}

export type PlaceNode = {
  name: string
  count: number
  cities?: {
    name: string
    count: number
    places: { name: string; count: number }[]
  }[]
}

export type PlaceGroupFacet = {
  id: number
  label: string
  country: string | null
  city: string | null
  startTime: string | null // 这组照片的起止时间（供同名地点组区分）
  endTime: string | null
  offsetMinutes: number | null // 拍摄地时区偏移（分钟），取组内第一张带偏移的照片；没有则为 null
  count: number
}

export type ValueLabelFacet = {
  value: string
  label: string
  count: number
}

export type FocalHistBin = {
  label: string
  min: number
  max: number | null
  count: number
}

export type ZeroHint = {
  dim: FacetDimKey
  label: string
  count: number
}

export type AlbumFacetsResult = {
  total: number
  editedCount: number
  dates: DayFacet[]
  countries: PlaceNode[]
  placeGroups: PlaceGroupFacet[]
  cameras: ValueLabelFacet[]
  lenses: ValueLabelFacet[]
  focalBands: { key: FocalBandKey; label: string; range: string; count: number }[]
  focalHistogram: FocalHistBin[]
  focalBounds: { min: number; max: number } | null
  timeSlots: { key: LightSlotKey; label: string; range: string; count: number }[]
  hourHistogram: number[]
  orientations: { key: OrientationKey; label: string; count: number }[]
  edited: { yes: number; no: number }
  zeroHint: ZeroHint | null
}

type RawPhotoRow = {
  dateTaken: string | null
  country: string | null
  city: string | null
  locationName: string | null
  placeGroupId: number | null
  isEdited: number | null
  width: number | null
  height: number | null
  aspectRatio: number | null
  make: string | null
  model: string | null
  lensMake: string | null
  lensModel: string | null
  focal: string | number | null
  offset1: string | null
  offset2: string | null
}

type PlaceGroupRow = {
  id: number
  overrideName: string | null
  autoName: string | null
  city: string | null
  country: string | null
  startTime: string | null
  endTime: string | null
}

function dayMatches(day: string | null, dateFrom?: string, dateTo?: string, dateRanges?: DateRange[]): boolean {
  const hasFromTo = !!(dateFrom || dateTo)
  const hasRanges = !!(dateRanges && dateRanges.length)
  if (!hasFromTo && !hasRanges) return true
  if (!day) return false
  if (dateFrom && day < dateFrom) return false
  if (dateTo && day > dateTo) return false
  if (hasRanges) {
    let ok = false
    for (const r of dateRanges!) {
      if (day >= r.from && day <= r.to) {
        ok = true
        break
      }
    }
    if (!ok) return false
  }
  return true
}

function localHourFromDate(dateTaken: string | null, offset: string | null): number | null {
  if (!dateTaken) return null
  const d = new Date(dateTaken)
  if (isNaN(d.getTime())) return null
  const min = parseOffsetMinutes(offset)
  return min != null ? new Date(d.getTime() + min * 60_000).getUTCHours() : d.getHours()
}

function pickOffset(o1: string | null, o2: string | null): string | null {
  if (o1 && parseOffsetMinutes(o1) != null) return o1.trim()
  if (o2 && parseOffsetMinutes(o2) != null) return o2.trim()
  return null
}

/** 根据当前筛选条件计算全部维度的分面计数（每个维度排除自身条件） */
export function computeAlbumFacets(rawFilter: unknown): AlbumFacetsResult {
  const f: PhotoFilter = validateFilter(rawFilter)
  const db = getDB()

  // 查询 place_groups 元信息（数量通常很少，全读出来映射显示名）
  const groupRows = db
    .prepare('SELECT id, overrideName, autoName, city, country, startTime, endTime FROM place_groups')
    .all() as PlaceGroupRow[]
  const groupMeta = new Map<number, { label: string; country: string | null; city: string | null; startTime: string | null; endTime: string | null }>()
  for (const g of groupRows) {
    const label = g.overrideName?.trim() || g.autoName?.trim() || g.city?.trim() || `地点组 #${g.id}`
    groupMeta.set(g.id, {
      label,
      country: g.country?.trim() || null,
      city: g.city?.trim() || null,
      startTime: g.startTime || null,
      endTime: g.endTime || null,
    })
  }

  // 一次读取全部照片的轻量列；EXIF 字段由 SQLite json_extract 提取为标量，避免搬运整段 JSON
  const rows = db
    .prepare(
      `SELECT
        dateTaken,
        country,
        city,
        locationName,
        placeGroupId,
        isEdited,
        width,
        height,
        aspectRatio,
        CASE WHEN json_valid(exif) THEN json_extract(exif, '$.Make') END AS make,
        CASE WHEN json_valid(exif) THEN json_extract(exif, '$.Model') END AS model,
        CASE WHEN json_valid(exif) THEN json_extract(exif, '$.LensMake') END AS lensMake,
        CASE WHEN json_valid(exif) THEN json_extract(exif, '$.LensModel') END AS lensModel,
        CASE WHEN json_valid(exif) THEN json_extract(exif, '$.FocalLength') END AS focal,
        CASE WHEN json_valid(exif) THEN json_extract(exif, '$.OffsetTimeOriginal') END AS offset1,
        CASE WHEN json_valid(exif) THEN json_extract(exif, '$.OffsetTime') END AS offset2
      FROM photos`,
    )
    .all() as RawPhotoRow[]

  // 预建查找 Set，保证循环内 O(1)
  const countrySet = f.countries?.length ? new Set(f.countries) : null
  const citySet = f.cities?.length ? new Set(f.cities) : null
  const placeNameSet = f.placeNames?.length ? new Set(f.placeNames) : null
  const groupSet = f.placeGroupIds?.length ? new Set(f.placeGroupIds) : null
  const hasPlaceFilter = !!(countrySet || citySet || placeNameSet || groupSet)
  const hasDateFilter = !!(f.dateFrom || f.dateTo || f.dateRanges?.length)
  const cameraSet = f.cameras?.length ? new Set(f.cameras) : null
  const lensSet = f.lenses?.length ? new Set(f.lenses) : null
  const focalBandSet = f.focalBands?.length ? new Set(f.focalBands) : null
  const hasFocalRange = f.focalMin != null || f.focalMax != null
  const hasFocalFilter = !!(focalBandSet || hasFocalRange)
  const slotSet = f.timeSlots?.length ? new Set(f.timeSlots) : null
  const orientSet = f.orientations?.length ? new Set(f.orientations) : null
  const hasEditedFilter = f.edited !== undefined

  // 累加器
  let total = 0
  let editedCount = 0
  const onlyFailed = new Map<number, number>() // bit -> 仅此维度不满足的照片数

  // 日期：记录排除 DATE 条件后的 count 与全库 totalCount，以及主城市
  const dayCount = new Map<string, number>()
  const dayTotal = new Map<string, number>()
  const dayCityCount = new Map<string, Map<string, number>>()

  // 地点分层（国家 -> 城市 -> 地名），记录全库出现过的结构（初始 count=0）与排除 PLACE 后的 count
  type CityAcc = { count: number; places: Map<string, number> }
  type CountryAcc = { count: number; cities: Map<string, CityAcc> }
  const countryMap = new Map<string, CountryAcc>()
  const groupCount = new Map<number, number>()
  const groupSeen = new Set<number>()
  const groupOffset = new Map<number, number | null>()

  const getCountryAcc = (name: string) => {
    let acc = countryMap.get(name)
    if (!acc) {
      acc = { count: 0, cities: new Map() }
      countryMap.set(name, acc)
    }
    return acc
  }
  const getCityAcc = (cAcc: CountryAcc, name: string) => {
    let acc = cAcc.cities.get(name)
    if (!acc) {
      acc = { count: 0, places: new Map() }
      cAcc.cities.set(name, acc)
    }
    return acc
  }

  // 相机 / 镜头：保留全库出现过的值 + 排除自身后的计数
  const cameraMap = new Map<string, { label: string; count: number }>()
  const lensMap = new Map<string, { label: string; count: number }>()

  // 焦段
  const focalBandCount = new Map<FocalBandKey, number>()
  const focalHist = new Array<number>(FOCAL_HIST_BINS.length).fill(0)
  let focalMinSeen = Infinity
  let focalMaxSeen = -Infinity
  let hasAnyFocal = false

  // 时段 & 24 小时直方图
  const slotCount = new Map<LightSlotKey, number>()
  const hourHist = new Array<number>(24).fill(0)

  // 构图
  const orientCount = new Map<OrientationKey, number>()

  // 成片
  let editedYes = 0
  let editedNo = 0

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const offset = pickOffset(r.offset1, r.offset2)
    const day = dayKey(r.dateTaken, offset)
    const hour = localHourFromDate(r.dateTaken, offset)
    const slot = hour == null ? null : lightSlotKeyOfHour(hour)
    const focalMm = parseFocalMmFromValue(r.focal)
    const focalRounded = focalMm == null ? null : Math.round(focalMm)
    const focalBand = focalMm == null ? null : focalBandKeyOf(focalMm)
    const orient = orientationOf(r.width, r.height, r.aspectRatio)
    const isEd = r.isEdited === 1
    const model = typeof r.model === 'string' && r.model.trim() ? r.model : null
    const lensModel = typeof r.lensModel === 'string' && r.lensModel.trim() ? r.lensModel : null
    const country = r.country?.trim() || null
    const city = r.city?.trim() || null
    const locName = r.locationName?.trim() || null
    const gid = r.placeGroupId

    // 算出每个维度是否未通过（位掩码）
    let fail = 0
    if (hasDateFilter && !dayMatches(day, f.dateFrom, f.dateTo, f.dateRanges)) fail |= BIT_DATE
    if (hasPlaceFilter) {
      const ok =
        (countrySet != null && country != null && countrySet.has(country)) ||
        (citySet != null && city != null && citySet.has(city)) ||
        (placeNameSet != null && locName != null && placeNameSet.has(locName)) ||
        (groupSet != null && gid != null && groupSet.has(gid))
      if (!ok) fail |= BIT_PLACE
    }
    if (cameraSet && (!model || !cameraSet.has(model))) fail |= BIT_CAMERA
    if (lensSet && (!lensModel || !lensSet.has(lensModel))) fail |= BIT_LENS
    if (hasFocalFilter) {
      if (focalRounded == null) {
        fail |= BIT_FOCAL
      } else if (focalBandSet) {
        if (!focalBand || !focalBandSet.has(focalBand)) fail |= BIT_FOCAL
      } else {
        if (f.focalMin != null && focalRounded < f.focalMin) fail |= BIT_FOCAL
        if (f.focalMax != null && focalRounded > f.focalMax) fail |= BIT_FOCAL
      }
    }
    if (slotSet && (!slot || !slotSet.has(slot))) fail |= BIT_SLOT
    if (orientSet && (!orient || !orientSet.has(orient))) fail |= BIT_ORIENT
    if (hasEditedFilter && isEd !== f.edited) fail |= BIT_EDITED

    // 全库候选值登记（保证 0 张的候选项也作为灰色不可选项留在浮层里）
    if (day) {
      dayTotal.set(day, (dayTotal.get(day) ?? 0) + 1)
      if (city) {
        let cm = dayCityCount.get(day)
        if (!cm) {
          cm = new Map()
          dayCityCount.set(day, cm)
        }
        cm.set(city, (cm.get(city) ?? 0) + 1)
      }
    }
    if (country) {
      const cAcc = getCountryAcc(country)
      if (city) {
        const ciAcc = getCityAcc(cAcc, city)
        if (locName && !ciAcc.places.has(locName)) ciAcc.places.set(locName, 0)
      }
    } else if (city) {
      const cAcc = getCountryAcc('未知国家')
      const ciAcc = getCityAcc(cAcc, city)
      if (locName && !ciAcc.places.has(locName)) ciAcc.places.set(locName, 0)
    }
    if (gid != null) {
      groupSeen.add(gid)
      if (offset && !groupOffset.has(gid)) groupOffset.set(gid, parseOffsetMinutes(offset))
    }
    if (model && !cameraMap.has(model)) {
      cameraMap.set(model, { label: cameraDisplayName(r.make, model) ?? model, count: 0 })
    }
    if (lensModel && !lensMap.has(lensModel)) {
      lensMap.set(lensModel, { label: lensDisplayName(r.lensMake, lensModel) ?? lensModel, count: 0 })
    }

    // 全部通过
    if (fail === 0) {
      total++
      if (isEd) editedCount++
    } else if ((fail & (fail - 1)) === 0) {
      // 仅有一个维度未通过（fail 是 2 的幂）
      onlyFailed.set(fail, (onlyFailed.get(fail) ?? 0) + 1)
    } else {
      // 两个及以上维度未通过，不计入任何单维度排除后的分面
      continue
    }

    // 只要除本维度外全部通过（fail === 0 || fail === BIT_X），就计入该维度分面
    if (day && (fail === 0 || fail === BIT_DATE)) {
      dayCount.set(day, (dayCount.get(day) ?? 0) + 1)
    }
    if (fail === 0 || fail === BIT_PLACE) {
      if (country) {
        const cAcc = getCountryAcc(country)
        cAcc.count++
        if (city) {
          const ciAcc = getCityAcc(cAcc, city)
          ciAcc.count++
          if (locName) ciAcc.places.set(locName, (ciAcc.places.get(locName) ?? 0) + 1)
        }
      } else if (city) {
        const cAcc = getCountryAcc('未知国家')
        cAcc.count++
        const ciAcc = getCityAcc(cAcc, city)
        ciAcc.count++
        if (locName) ciAcc.places.set(locName, (ciAcc.places.get(locName) ?? 0) + 1)
      }
      if (gid != null) groupCount.set(gid, (groupCount.get(gid) ?? 0) + 1)
    }
    if (model && (fail === 0 || fail === BIT_CAMERA)) {
      cameraMap.get(model)!.count++
    }
    if (lensModel && (fail === 0 || fail === BIT_LENS)) {
      lensMap.get(lensModel)!.count++
    }
    if (focalMm != null && (fail === 0 || fail === BIT_FOCAL)) {
      if (focalBand) focalBandCount.set(focalBand, (focalBandCount.get(focalBand) ?? 0) + 1)
      focalHist[focalHistBinIndex(focalMm)]++
      // 范围与直方图同一份候选（排除焦段自身条件后）
      hasAnyFocal = true
      if (focalMm < focalMinSeen) focalMinSeen = focalMm
      if (focalMm > focalMaxSeen) focalMaxSeen = focalMm
    }
    if (hour != null && (fail === 0 || fail === BIT_SLOT)) {
      hourHist[hour]++
      if (slot) slotCount.set(slot, (slotCount.get(slot) ?? 0) + 1)
    }
    if (orient && (fail === 0 || fail === BIT_ORIENT)) {
      orientCount.set(orient, (orientCount.get(orient) ?? 0) + 1)
    }
    if (fail === 0 || fail === BIT_EDITED) {
      if (isEd) editedYes++
      else editedNo++
    }
  }

  // 组装按天分面
  const dates: DayFacet[] = [...dayTotal.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, t]) => {
      const cm = dayCityCount.get(day)
      let topCity: string | null = null
      let topN = 0
      if (cm) {
        for (const [c, n] of cm) {
          if (n > topN) {
            topN = n
            topCity = c
          }
        }
      }
      return { day, count: dayCount.get(day) ?? 0, totalCount: t, topCity }
    })

  // 组装分层地点树
  const countries: PlaceNode[] = [...countryMap.entries()]
    .map(([name, cAcc]) => ({
      name,
      count: cAcc.count,
      cities: [...cAcc.cities.entries()]
        .map(([cityName, ciAcc]) => ({
          name: cityName,
          count: ciAcc.count,
          places: [...ciAcc.places.entries()]
            .map(([pName, pCount]) => ({ name: pName, count: pCount }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN')),
        }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN')),
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))

  const placeGroups: PlaceGroupFacet[] = [...groupSeen]
    .map((id) => {
      const meta = groupMeta.get(id)
      return {
        id,
        label: meta?.label ?? `地点组 #${id}`,
        country: meta?.country ?? null,
        city: meta?.city ?? null,
        startTime: meta?.startTime ?? null,
        endTime: meta?.endTime ?? null,
        offsetMinutes: groupOffset.get(id) ?? null,
        count: groupCount.get(id) ?? 0,
      }
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))

  const cameras: ValueLabelFacet[] = [...cameraMap.entries()]
    .map(([value, v]) => ({ value, label: v.label, count: v.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))

  const lenses: ValueLabelFacet[] = [...lensMap.entries()]
    .map(([value, v]) => ({ value, label: v.label, count: v.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))

  // 零匹配诊断：找出去掉哪一个维度能恢复最多照片
  let zeroHint: ZeroHint | null = null
  if (total === 0 && onlyFailed.size > 0) {
    let best: ZeroHint | null = null
    for (const d of DIM_META) {
      const c = onlyFailed.get(d.bit) ?? 0
      if (c > 0 && (!best || c > best.count)) {
        best = { dim: d.key, label: d.label, count: c }
      }
    }
    zeroHint = best
  }

  return {
    total,
    editedCount,
    dates,
    countries,
    placeGroups,
    cameras,
    lenses,
    focalBands: FOCAL_BANDS.map((b) => ({
      key: b.key,
      label: b.label,
      range: b.range,
      count: focalBandCount.get(b.key) ?? 0,
    })),
    focalHistogram: FOCAL_HIST_BINS.map((b, i) => ({ ...b, count: focalHist[i] })),
    focalBounds: hasAnyFocal ? { min: Math.round(focalMinSeen), max: Math.round(focalMaxSeen) } : null,
    timeSlots: LIGHT_SLOTS.map((s) => ({
      key: s.key,
      label: s.label,
      range: s.range,
      count: slotCount.get(s.key) ?? 0,
    })),
    hourHistogram: hourHist,
    orientations: ORIENTATIONS.map((o) => ({
      key: o.key,
      label: o.label,
      count: orientCount.get(o.key) ?? 0,
    })),
    edited: { yes: editedYes, no: editedNo },
    zeroHint,
  }
}

/** 轻量零匹配诊断（给 previewFilter 调用，返回去掉哪一个维度后有最多照片） */
export function diagnoseZeroFilter(filter: PhotoFilter): ZeroHint | null {
  return computeAlbumFacets(filter).zeroHint
}
