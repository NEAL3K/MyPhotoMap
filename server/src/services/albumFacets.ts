import { getDB } from '../db'
import { folderDisplayName, folderPrefixOf, matchesFolderPrefix } from '../utils/folderPath'
import { fileNameContains } from '../utils/fileName'
import { dayKey, parseOffsetMinutes } from './days'
import { FolderCountAccumulator, type LibraryFolderTree } from './folderTree'
import {
  FOCAL_BANDS,
  FOCAL_HIST_BINS,
  LIGHT_SLOTS,
  ORIENTATIONS,
  OTHER_BRAND,
  cameraModelLabel,
  focalBandKeyOf,
  focalHistBinIndex,
  lensDisplayName,
  normalizeCameraBrand,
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
 * 维度掩码共 9 位（不同维度 AND，同一维度内部 OR）：
 * - DATE (dateFrom / dateTo / dateRanges)
 * - PLACE (countries / cities / placeNames / placeGroupIds 互为 OR)
 * - GEAR (cameraBrands / cameras / cameraLenses 互为 OR，再与旧条件 lenses 取 AND)
 * - FOCAL (focalBands 或 focalMin/focalMax)
 * - SLOT (timeSlots)
 * - ORIENT (orientations)
 * - EDITED (edited)
 * - FOLDER (folders 前缀边界匹配)
 * - NAME (fileNames，几个要全部符合；放宽建议里每个单独算一项)
 */

const BIT_DATE = 1 << 0
const BIT_PLACE = 1 << 1
const BIT_GEAR = 1 << 2
const BIT_FOCAL = 1 << 3
const BIT_SLOT = 1 << 4
const BIT_ORIENT = 1 << 5
const BIT_EDITED = 1 << 6
const BIT_FOLDER = 1 << 7
const BIT_NAME = 1 << 8

export type FacetDimKey = 'date' | 'place' | 'gear' | 'focal' | 'slot' | 'orientation' | 'edited' | 'folder' | 'name'

const DIM_META: { bit: number; key: FacetDimKey; label: string }[] = [
  { bit: BIT_DATE, key: 'date', label: '日期' },
  { bit: BIT_PLACE, key: 'place', label: '地点' },
  { bit: BIT_GEAR, key: 'gear', label: '器材' },
  { bit: BIT_FOCAL, key: 'focal', label: '焦段' },
  { bit: BIT_SLOT, key: 'slot', label: '时段' },
  { bit: BIT_ORIENT, key: 'orientation', label: '构图' },
  { bit: BIT_EDITED, key: 'edited', label: '成片' },
  { bit: BIT_FOLDER, key: 'folder', label: '文件夹' },
  { bit: BIT_NAME, key: 'name', label: '文件名' },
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
  startOffsetMinutes: number | null // 起、止那两张照片各自的拍摄地时区偏移（分钟）；没有记录则为 null
  endOffsetMinutes: number | null
  count: number
}

export type ValueLabelFacet = {
  value: string
  label: string
  count: number
}

/** 器材分面：品牌 → 相机 → 镜头，数量均排除器材维度自身的条件 */
export type GearLensFacet = { value: string; label: string; count: number; none?: boolean }
export type GearCameraFacet = {
  value: string // EXIF Model，条件里存的就是它
  label: string // 去掉重复品牌词后的显示名
  name: string // 完整显示名：品牌 + 型号
  count: number
  /** 这台相机用过的镜头；有没记录镜头的照片时最后多一项 none（value 为空） */
  lenses: GearLensFacet[]
}
export type GearBrandFacet = { brand: string; count: number; cameras: GearCameraFacet[] }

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
  value?: string // 仅文件名：几个文件名条件要全部符合，所以每个单独算一项，这里是要去掉的那一个
}

export type ZeroPairHint = {
  dims: [FacetDimKey, FacetDimKey]
  labels: [string, string]
  count: number
  values?: [string | undefined, string | undefined] // 同 ZeroHint.value
}

export type StaleFilterField =
  | 'folders'
  | 'dateRanges'
  | 'dateFrom'
  | 'dateTo'
  | 'countries'
  | 'cities'
  | 'placeNames'
  | 'placeGroupIds'
  | 'cameraBrands'
  | 'cameras'
  | 'cameraLenses'
  | 'lenses'
  | 'focalBands'
  | 'timeSlots'
  | 'orientations'
  | 'fileNames'

export type StaleFilterValue = {
  dim: FacetDimKey
  field: StaleFilterField
  value: string | number
  subValue?: string // 仅 cameraLenses：镜头名，空串表示 noLens
  label: string
}

export type AlbumFacetsResult = {
  total: number
  editedCount: number
  dates: DayFacet[]
  countries: PlaceNode[]
  placeGroups: PlaceGroupFacet[]
  gear: GearBrandFacet[]
  focalBands: { key: FocalBandKey; label: string; range: string; count: number }[]
  focalHistogram: FocalHistBin[]
  focalBounds: { min: number; max: number } | null
  timeSlots: { key: LightSlotKey; label: string; range: string; count: number }[]
  hourHistogram: number[]
  orientations: { key: OrientationKey; label: string; count: number }[]
  edited: { yes: number; no: number }
  folders: LibraryFolderTree[]
  zeroHint: ZeroHint | null
  zeroHints: ZeroHint[]
  zeroPairHints: ZeroPairHint[]
  staleValues: StaleFilterValue[]
}

type RawPhotoRow = {
  scanRoot: string | null
  storageKey: string | null
  dateTaken: string | null
  country: string | null
  city: string | null
  locationName: string | null
  placeGroupId: number | null
  isFinal: number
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
        scanRoot,
        storageKey,
        dateTaken,
        country,
        city,
        locationName,
        placeGroupId,
        isFinal,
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
  const brandSet = f.cameraBrands?.length ? new Set(f.cameraBrands) : null
  const cameraSet = f.cameras?.length ? new Set(f.cameras) : null
  const comboMap = f.cameraLenses?.length
    ? new Map(f.cameraLenses.map((c) => [c.camera, { lenses: new Set(c.lenses ?? []), noLens: !!c.noLens }]))
    : null
  const lensSet = f.lenses?.length ? new Set(f.lenses) : null
  const hasGearFilter = !!(brandSet || cameraSet || comboMap || lensSet)
  const focalBandSet = f.focalBands?.length ? new Set(f.focalBands) : null
  const hasFocalRange = f.focalMin != null || f.focalMax != null
  const hasFocalFilter = !!(focalBandSet || hasFocalRange)
  const slotSet = f.timeSlots?.length ? new Set(f.timeSlots) : null
  const orientSet = f.orientations?.length ? new Set(f.orientations) : null
  const hasEditedFilter = f.edited !== undefined
  const folderMatchers = f.folders?.length ? f.folders.map(folderPrefixOf) : null

  const nameNeedles = f.fileNames?.length ? f.fileNames.map((x) => x.toLowerCase()) : null

  // 累加器
  let total = 0
  let editedCount = 0
  // 放宽建议按「项」计数：一个维度是一项（值为它的位），每个文件名条件单独是一项（值为 -(序号+1)）
  const onlyFailed = new Map<number, number>() // 项 -> 仅此项不满足的照片数
  const pairFailed = new Map<string, number>() // "项A,项B" -> 恰好这两项不满足的照片数
  // 全库存在性检查：记录各个已选值是否在全库至少命中过 1 张照片（用于 0 张时提示失效值）
  const seenFolders = folderMatchers ? new Uint8Array(folderMatchers.length) : null
  const seenCountries = countrySet ? new Set<string>() : null
  const seenCities = citySet ? new Set<string>() : null
  const seenPlaceNames = placeNameSet ? new Set<string>() : null
  const seenGroupIds = groupSet ? new Set<number>() : null
  const seenBrands = brandSet ? new Set<string>() : null
  const seenCameras = cameraSet ? new Set<string>() : null
  const seenLenses = lensSet ? new Set<string>() : null
  const seenCombo = comboMap ? new Set<string>() : null
  const seenDateRanges = f.dateRanges?.length ? new Uint8Array(f.dateRanges.length) : null
  let seenDateFrom = !f.dateFrom
  const seenNames = nameNeedles ? new Uint8Array(nameNeedles.length) : null
  let seenDateTo = !f.dateTo
  const seenFocalBands = focalBandSet ? new Set<FocalBandKey>() : null
  const seenSlots = slotSet ? new Set<LightSlotKey>() : null
  const seenOrients = orientSet ? new Set<OrientationKey>() : null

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
  const groupStartOffset = new Map<number, number | null>()
  const groupEndOffset = new Map<number, number | null>()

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

  // 器材：品牌 -> 相机 -> 镜头；保留全库出现过的值 + 排除器材条件后的计数
  type CameraAcc = { label: string; count: number; lenses: Map<string, { label: string; count: number }>; hasNoLens: boolean; noLensCount: number }
  type BrandAcc = { count: number; cameras: Map<string, CameraAcc> }
  const brandMap = new Map<string, BrandAcc>()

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

  // 文件夹树（排除文件夹条件自身）
  const folderAcc = new FolderCountAccumulator()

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
    const isEd = r.isFinal === 1
    const model = typeof r.model === 'string' && r.model.trim() ? r.model : null
    const lensModel = typeof r.lensModel === 'string' && r.lensModel.trim() ? r.lensModel : null
    const country = r.country?.trim() || null
    const city = r.city?.trim() || null
    const locName = r.locationName?.trim() || null
    const gid = r.placeGroupId

    // 算出每个维度是否未通过（位掩码）并同步记录全库存在性
    let fail = 0
    if (hasDateFilter) {
      if (f.dateFrom && day && day >= f.dateFrom) seenDateFrom = true
      if (f.dateTo && day && day <= f.dateTo) seenDateTo = true
      if (seenDateRanges && f.dateRanges && day) {
        for (let j = 0; j < f.dateRanges.length; j++) {
          const r = f.dateRanges[j]
          if (day >= r.from && day <= r.to) seenDateRanges[j] = 1
        }
      }
      if (!dayMatches(day, f.dateFrom, f.dateTo, f.dateRanges)) fail |= BIT_DATE
    }
    if (hasPlaceFilter) {
      const hitCountry = countrySet != null && country != null && countrySet.has(country)
      const hitCity = citySet != null && city != null && citySet.has(city)
      const hitPlace = placeNameSet != null && locName != null && placeNameSet.has(locName)
      const hitGroup = groupSet != null && gid != null && groupSet.has(gid)
      if (hitCountry && seenCountries && country) seenCountries.add(country)
      if (hitCity && seenCities && city) seenCities.add(city)
      if (hitPlace && seenPlaceNames && locName) seenPlaceNames.add(locName)
      if (hitGroup && seenGroupIds && gid != null) seenGroupIds.add(gid)
      if (!hitCountry && !hitCity && !hitPlace && !hitGroup) fail |= BIT_PLACE
    }
    const brand = model ? normalizeCameraBrand(r.make) : null
    if (hasGearFilter) {
      let ok = true
      if (brandSet || cameraSet || comboMap) {
        const combo = model && comboMap ? comboMap.get(model) : undefined
        const hitBrand = brandSet != null && brand != null && brandSet.has(brand)
        const hitCam = cameraSet != null && model != null && cameraSet.has(model)
        const hitCombo = combo != null && (lensModel != null ? combo.lenses.has(lensModel) : combo.noLens)
        if (hitBrand && seenBrands && brand) seenBrands.add(brand)
        if (hitCam && seenCameras && model) seenCameras.add(model)
        if (hitCombo && seenCombo && model) seenCombo.add(`${model}\u0000${lensModel ?? ''}`)
        ok = hitBrand || hitCam || hitCombo
      }
      if (lensSet && lensModel && lensSet.has(lensModel) && seenLenses) seenLenses.add(lensModel)
      if (ok && lensSet && (!lensModel || !lensSet.has(lensModel))) ok = false
      if (!ok) fail |= BIT_GEAR
    }
    if (hasFocalFilter) {
      if (focalRounded == null) {
        fail |= BIT_FOCAL
      } else if (focalBandSet) {
        if (focalBand && focalBandSet.has(focalBand)) {
          seenFocalBands?.add(focalBand)
        } else {
          fail |= BIT_FOCAL
        }
      } else {
        if (f.focalMin != null && focalRounded < f.focalMin) fail |= BIT_FOCAL
        if (f.focalMax != null && focalRounded > f.focalMax) fail |= BIT_FOCAL
      }
    }
    if (slotSet) {
      if (slot && slotSet.has(slot)) seenSlots?.add(slot)
      else fail |= BIT_SLOT
    }
    if (orientSet) {
      if (orient && orientSet.has(orient)) seenOrients?.add(orient)
      else fail |= BIT_ORIENT
    }
    if (hasEditedFilter && isEd !== f.edited) fail |= BIT_EDITED
    if (folderMatchers) {
      let ok = false
      for (let j = 0; j < folderMatchers.length; j++) {
        const m = folderMatchers[j]
        if (matchesFolderPrefix(r.storageKey, m.prefix, m.caseInsensitive)) {
          ok = true
          seenFolders![j] = 1
        }
      }
      if (!ok) fail |= BIT_FOLDER
    }

    let failedNames: number[] | null = null
    if (nameNeedles) {
      for (let j = 0; j < nameNeedles.length; j++) {
        if (fileNameContains(r.storageKey, nameNeedles[j])) seenNames![j] = 1
        else (failedNames ??= []).push(-(j + 1))
      }
      if (failedNames) fail |= BIT_NAME
    }

    // 全库候选值登记（保证 0 张的候选项也作为灰色不可选项留在浮层里）
    if (r.storageKey) folderAcc.add(r.scanRoot, r.storageKey, fail === 0 || fail === BIT_FOLDER ? 1 : 0)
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
      // 起止时间属于哪张照片，就用哪张的时区
      const meta = groupMeta.get(gid)
      if (r.dateTaken && r.dateTaken === meta?.startTime) groupStartOffset.set(gid, parseOffsetMinutes(offset))
      if (r.dateTaken && r.dateTaken === meta?.endTime) groupEndOffset.set(gid, parseOffsetMinutes(offset))
    }
    let camAcc: CameraAcc | null = null
    let brandAcc: BrandAcc | null = null
    if (model && brand) {
      brandAcc = brandMap.get(brand) ?? null
      if (!brandAcc) {
        brandAcc = { count: 0, cameras: new Map() }
        brandMap.set(brand, brandAcc)
      }
      camAcc = brandAcc.cameras.get(model) ?? null
      if (!camAcc) {
        camAcc = { label: cameraModelLabel(r.make, brand, model), count: 0, lenses: new Map(), hasNoLens: false, noLensCount: 0 }
        brandAcc.cameras.set(model, camAcc)
      }
      if (lensModel) {
        if (!camAcc.lenses.has(lensModel)) camAcc.lenses.set(lensModel, { label: lensDisplayName(r.lensMake, lensModel) ?? lensModel, count: 0 })
      } else camAcc.hasNoLens = true
    }

    // 全部通过
    if (fail === 0) {
      total++
      if (isEd) editedCount++
    } else {
      // 记下恰好一项、两项不满足的照片，供 0 张时算「去掉哪一项 / 哪两项才有」
      const items = failedNames ?? []
      let dims = fail & ~BIT_NAME
      while (dims && items.length <= 2) {
        items.push(dims & -dims)
        dims &= dims - 1
      }
      if (items.length === 1) onlyFailed.set(items[0], (onlyFailed.get(items[0]) ?? 0) + 1)
      else if (items.length === 2) {
        const key = items.sort((a, b) => a - b).join(',')
        pairFailed.set(key, (pairFailed.get(key) ?? 0) + 1)
      }
      // 两个以上维度不满足的照片不进任何分面
      if (fail & (fail - 1)) continue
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
    if (camAcc && brandAcc && (fail === 0 || fail === BIT_GEAR)) {
      brandAcc.count++
      camAcc.count++
      if (lensModel) camAcc.lenses.get(lensModel)!.count++
      else camAcc.noLensCount++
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
        startOffsetMinutes: groupStartOffset.get(id) ?? null,
        endOffsetMinutes: groupEndOffset.get(id) ?? null,
        count: groupCount.get(id) ?? 0,
      }
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))

  const byCountThenName = <T extends { count: number }>(name: (x: T) => string) => (a: T, b: T) =>
    b.count - a.count || name(a).localeCompare(name(b), 'zh-CN')
  const gear: GearBrandFacet[] = [...brandMap.entries()]
    .map(([brand, bAcc]) => ({
      brand,
      count: bAcc.count,
      cameras: [...bAcc.cameras.entries()]
        .map(([value, c]) => {
          const lenses: GearLensFacet[] = [...c.lenses.entries()]
            .map(([lv, l]) => ({ value: lv, label: l.label, count: l.count }))
            .sort(byCountThenName((x) => x.label))
          if (c.hasNoLens) lenses.push({ value: '', label: '未记录镜头', count: c.noLensCount, none: true })
          return { value, label: c.label, name: `${brand} ${c.label}`, count: c.count, lenses }
        })
        .sort(byCountThenName((x) => x.label)),
    }))
    // 「其他品牌」永远排最后
    .sort((a, b) => Number(a.brand === OTHER_BRAND) - Number(b.brand === OTHER_BRAND) || byCountThenName<GearBrandFacet>((x) => x.brand)(a, b))

  // 零匹配诊断：失效值、去掉一项、同时去掉两项
  const zeroHints: ZeroHint[] = []
  const zeroPairHints: ZeroPairHint[] = []
  const staleValues: StaleFilterValue[] = []
  if (total === 0) {
    // 1. 全库已不存在照片的条件值（例如旧网址里已移除的文件夹或地名）
    if (f.folders && seenFolders) {
      // 若两个路径大小写不同但指向同一位置，只取原始项本身
      for (let j = 0; j < f.folders.length; j++) {
        if (!seenFolders[j]) {
          staleValues.push({
            dim: 'folder',
            field: 'folders',
            value: f.folders[j],
            label: folderDisplayName(f.folders[j]),
          })
        }
      }
    }
    if (f.countries && seenCountries) {
      for (const v of f.countries) if (!seenCountries.has(v)) staleValues.push({ dim: 'place', field: 'countries', value: v, label: v })
    }
    if (f.cities && seenCities) {
      for (const v of f.cities) if (!seenCities.has(v)) staleValues.push({ dim: 'place', field: 'cities', value: v, label: v })
    }
    if (f.placeNames && seenPlaceNames) {
      for (const v of f.placeNames) if (!seenPlaceNames.has(v)) staleValues.push({ dim: 'place', field: 'placeNames', value: v, label: v })
    }
    if (f.placeGroupIds && seenGroupIds) {
      for (const id of f.placeGroupIds) {
        if (!seenGroupIds.has(id)) {
          staleValues.push({ dim: 'place', field: 'placeGroupIds', value: id, label: groupMeta.get(id)?.label ?? `地点组 #${id}` })
        }
      }
    }
    if (f.cameraBrands && seenBrands) {
      for (const v of f.cameraBrands) if (!seenBrands.has(v)) staleValues.push({ dim: 'gear', field: 'cameraBrands', value: v, label: v })
    }
    if (f.cameras && seenCameras) {
      for (const v of f.cameras) if (!seenCameras.has(v)) staleValues.push({ dim: 'gear', field: 'cameras', value: v, label: v })
    }
    if (f.cameraLenses && seenCombo) {
      for (const cl of f.cameraLenses) {
        for (const l of cl.lenses ?? []) {
          if (!seenCombo.has(`${cl.camera}\u0000${l}`)) {
            staleValues.push({ dim: 'gear', field: 'cameraLenses', value: cl.camera, subValue: l, label: `${cl.camera} · ${l}` })
          }
        }
        if (cl.noLens && !seenCombo.has(`${cl.camera}\u0000`)) {
          staleValues.push({ dim: 'gear', field: 'cameraLenses', value: cl.camera, subValue: '', label: `${cl.camera} · 未记录镜头` })
        }
      }
    }
    if (f.lenses && seenLenses) {
      for (const v of f.lenses) if (!seenLenses.has(v)) staleValues.push({ dim: 'gear', field: 'lenses', value: v, label: v })
    }
    if (f.dateRanges && seenDateRanges) {
      for (let j = 0; j < f.dateRanges.length; j++) {
        if (!seenDateRanges[j]) {
          const r = f.dateRanges[j]
          const val = r.from === r.to ? r.from : `${r.from}..${r.to}`
          const fmtDay = (iso: string) => {
            const [y, m, d] = iso.split('-').map(Number)
            return `${y} 年 ${m} 月 ${d} 日`
          }
          const lbl = r.from === r.to ? fmtDay(r.from) : `${fmtDay(r.from)}–${fmtDay(r.to)}`
          staleValues.push({ dim: 'date', field: 'dateRanges', value: val, label: lbl })
        }
      }
    }
    if (f.dateFrom && !seenDateFrom) staleValues.push({ dim: 'date', field: 'dateFrom', value: f.dateFrom, label: `${f.dateFrom} 起` })
    if (f.dateTo && !seenDateTo) staleValues.push({ dim: 'date', field: 'dateTo', value: f.dateTo, label: `${f.dateTo} 前` })
    if (f.focalBands && seenFocalBands) {
      for (const k of f.focalBands) {
        if (!seenFocalBands.has(k)) {
          const label = FOCAL_BANDS.find((b) => b.key === k)?.label ?? k
          staleValues.push({ dim: 'focal', field: 'focalBands', value: k, label })
        }
      }
    }
    if (f.timeSlots && seenSlots) {
      for (const k of f.timeSlots) {
        if (!seenSlots.has(k)) {
          const label = LIGHT_SLOTS.find((s) => s.key === k)?.label ?? k
          staleValues.push({ dim: 'slot', field: 'timeSlots', value: k, label })
        }
      }
    }
    if (f.orientations && seenOrients) {
      for (const k of f.orientations) {
        if (!seenOrients.has(k)) {
          const label = ORIENTATIONS.find((o) => o.key === k)?.label ?? k
          staleValues.push({ dim: 'orientation', field: 'orientations', value: k, label })
        }
      }
    }

    if (f.fileNames && seenNames) {
      for (let j = 0; j < f.fileNames.length; j++) {
        if (!seenNames[j]) staleValues.push({ dim: 'name', field: 'fileNames', value: f.fileNames[j], label: `文件名含 ${f.fileNames[j]}` })
      }
    }

    // 2. 去掉某一项后能恢复的照片数（按张数降序）
    const items: { id: number; dim: FacetDimKey; label: string; value?: string }[] = [
      ...DIM_META.filter((d) => d.bit !== BIT_NAME).map((d) => ({ id: d.bit, dim: d.key, label: d.label })),
      ...(f.fileNames ?? []).map((v, j) => ({ id: -(j + 1), dim: 'name' as const, label: `文件名含 ${v}`, value: v })),
    ]
    for (const { id, ...item } of items) {
      const c = onlyFailed.get(id) ?? 0
      if (c > 0) zeroHints.push({ ...item, count: c })
    }
    zeroHints.sort((a, b) => b.count - a.count)

    // 3. 只有去掉任何一项都是 0 时，才统计两两同时去掉（恰好两项不满足的张数此时严格等于同时移除后的结果数）
    if (zeroHints.length === 0 && pairFailed.size > 0) {
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i]
          const b = items[j]
          const c = pairFailed.get([a.id, b.id].sort((x, y) => x - y).join(',')) ?? 0
          if (c > 0) {
            zeroPairHints.push({
              dims: [a.dim, b.dim],
              labels: [a.label, b.label],
              count: c,
              ...(a.value !== undefined || b.value !== undefined ? { values: [a.value, b.value] as [string | undefined, string | undefined] } : {}),
            })
          }
        }
      }
      zeroPairHints.sort((x, y) => y.count - x.count)
    }
  }
  const zeroHint: ZeroHint | null = zeroHints[0] ?? null

  return {
    total,
    editedCount,
    dates,
    countries,
    placeGroups,
    gear,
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
    folders: folderAcc.build(),
    zeroHint,
    zeroHints,
    zeroPairHints,
    staleValues,
  }
}

/** 轻量零匹配诊断（给 previewFilter 调用，返回去掉哪一个维度后有最多照片） */
export function diagnoseZeroFilter(filter: PhotoFilter): ZeroHint | null {
  return computeAlbumFacets(filter).zeroHint
}
