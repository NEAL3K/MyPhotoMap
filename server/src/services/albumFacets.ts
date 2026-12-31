import { getDB } from '../db'
import { folderDisplayName } from '../utils/folderPath'
import { dayKey, hourOf, takenMs } from './days'
import { FolderCountAccumulator, type LibraryFolderTree } from './folderTree'
import {
  FOCAL_BANDS,
  FOCAL_HIST_BINS,
  SUPER_TELE_STARTS,
  LIGHT_SLOTS,
  ORIENTATIONS,
  OTHER_BRAND,
  cameraBrandOfExif,
  cameraModelLabel,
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
import { GROUP_NAME_SQL } from './placeName'
import { CAMERA_SQL, HAS_RAW_SQL, LENS_SQL, NO_LENS_SQL, filterClauses, filterToSql, validateFilter, type FilterDim, type PhotoFilter } from './photoFilter'

/**
 * 分面计数与零匹配诊断服务：
 * 一张照片符不符合某项条件一律由 photoFilter.filterClauses 的 SQL 判断，这里不另判。
 * 一次轻量查询（各项是否符合各成一列）+ 位掩码单次线性扫描，算出每个维度「排除自身条件」后的候选值与张数，
 * 并在 total === 0 时直接得出「去掉哪个维度能恢复最多照片」。
 *
 * 维度掩码共 13 位（不同维度 AND，同一维度内部 OR）：
 * - DATE (dateFrom / dateTo / dateRanges)
 * - PLACE (countries / cities / placeNames / placeGroupIds 互为 OR)
 * - GEAR (cameraBrands / cameras / cameraLenses 互为 OR，再与旧条件 lenses 取 AND)
 * - FOCAL (focalBands、focalMin/focalMax 或 focalRanges)
 * - SLOT (timeSlots)
 * - ORIENT (orientations)
 * - EDITED (edited)
 * - RATING (rating)
 * - TAG (tags，有其中任意一个)
 * - FOLDER (folders 前缀边界匹配)
 * - RAW (hasRaw)
 * - NAME (fileNames，几个要全部符合；放宽建议里每个单独算一项)
 * - PATH (pathNames，同上)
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
const BIT_RAW = 1 << 9
const BIT_PATH = 1 << 10
const BIT_RATING = 1 << 11
const BIT_TAG = 1 << 12

export type FacetDimKey = FilterDim

const DIM_META: { bit: number; key: FacetDimKey; label: string }[] = [
  { bit: BIT_DATE, key: 'date', label: '日期' },
  { bit: BIT_PLACE, key: 'place', label: '地点' },
  { bit: BIT_GEAR, key: 'gear', label: '器材' },
  { bit: BIT_FOCAL, key: 'focal', label: '焦段' },
  { bit: BIT_SLOT, key: 'slot', label: '时段' },
  { bit: BIT_ORIENT, key: 'orientation', label: '构图' },
  { bit: BIT_EDITED, key: 'edited', label: '成片' },
  { bit: BIT_RATING, key: 'rating', label: '星级' },
  { bit: BIT_TAG, key: 'tag', label: '标签' },
  { bit: BIT_FOLDER, key: 'folder', label: '文件夹' },
  { bit: BIT_RAW, key: 'raw', label: 'RAW' },
  { bit: BIT_NAME, key: 'name', label: '文件名' },
  { bit: BIT_PATH, key: 'path', label: '文件名和文件夹' },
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
  unnamed?: true // 仅在 label 是系统生成的地点组编号时标记，保留旧客户端使用的 label
  country: string | null
  city: string | null
  startTime: string | null // 这组最早、最晚那两张照片的钟点（供同名地点组区分）
  endTime: string | null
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
  band: FocalBandKey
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
  | 'hasRaw'
  | 'fileNames'
  | 'pathNames'

export type StaleFilterValue = {
  dim: FacetDimKey
  field: StaleFilterField
  value: string | number
  subValue?: string // 仅 cameraLenses：镜头名，空串表示 noLens
  label: string
  unnamed?: true // 仅 placeGroupIds，含已不存在的地点组
}

export type AlbumFacetsResult = {
  total: number
  editedCount: number
  dates: DayFacet[]
  countries: PlaceNode[]
  placeGroups: PlaceGroupFacet[]
  gear: GearBrandFacet[]
  focalBands: { key: FocalBandKey; label: string; range: string; count: number }[]
  superTeleCounts: number[]
  focalHistogram: FocalHistBin[]
  focalBounds: { min: number; max: number } | null
  timeSlots: { key: LightSlotKey; label: string; range: string; count: number }[]
  hourHistogram: number[]
  orientations: { key: OrientationKey; label: string; count: number }[]
  edited: { yes: number; no: number }
  raw: number // 有 RAW 文件的照片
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
  placeOriginalName: string | null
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
  tzOffset: string | null
  noLens: number | null
  hasRaw: number
  /** m0、m1……：是否符合第 i 项条件 */
  [match: `m${number}`]: number
}

type PlaceGroupRow = {
  id: number
  name: string | null
  city: string | null
  country: string | null
  startTime: string | null
  endTime: string | null
}

/** 归类用的节点名，不能作为条件保存；界面见 placeSelection.ts */
export const UNKNOWN_COUNTRY = '未知国家'
export const UNKNOWN_CITY = '未知城市'

/** 一张照片的地名（去掉首尾空格）；exact：和存的原样相同，筛选能匹配到 */
function placeNamesOf(r: { locationName: string | null; placeOriginalName: string | null }): { name: string; exact: boolean }[] {
  const out: { name: string; exact: boolean }[] = []
  for (const raw of [r.locationName, r.placeOriginalName]) {
    const name = raw?.trim()
    if (name && !out.some((x) => x.name === name)) out.push({ name, exact: raw === name })
  }
  return out
}

/** 根据当前筛选条件计算全部维度的分面计数（每个维度排除自身条件） */
export function computeAlbumFacets(rawFilter: unknown): AlbumFacetsResult {
  const f: PhotoFilter = validateFilter(rawFilter)
  const db = getDB()

  // 查询 place_groups 元信息（数量通常很少，全读出来映射显示名）
  const groupRows = db
    .prepare(`SELECT id, ${GROUP_NAME_SQL('place_groups')} AS name, city, country, startTime, endTime FROM place_groups`)
    .all() as PlaceGroupRow[]
  const groupMeta = new Map<number, PlaceGroupRow>()
  for (const g of groupRows) {
    groupMeta.set(g.id, {
      id: g.id,
      name: g.name?.trim() || null,
      country: g.country?.trim() || null,
      city: g.city?.trim() || null,
      startTime: g.startTime || null,
      endTime: g.endTime || null,
    })
  }

  function groupLabel(id: number): Pick<PlaceGroupFacet, 'label' | 'unnamed'> {
    const name = groupMeta.get(id)?.name
    return name ? { label: name } : { label: `地点组 #${id}`, unnamed: true }
  }

  // 每项条件一列。放宽建议按「项」计数：一个维度是一项（值为它的位），fileNames、pathNames 里每个单独是一项（值为 -(序号+1)）
  const clauses = filterClauses(f)
  let nameNo = 0
  const bits = clauses.map((c) => DIM_META.find((d) => d.key === c.dim)!.bit)
  const items = clauses.map((c, i) => (c.value === undefined ? bits[i] : -++nameNo))

  // 一次读取全部照片的轻量列；EXIF 字段由 SQLite json_extract 提取为标量，避免搬运整段 JSON
  const rows = db
    .prepare(
      `SELECT
        p.scanRoot,
        p.storageKey,
        p.dateTaken,
        p.tzOffset,
        p.country,
        p.city,
        p.locationName,
        p.placeOriginalName,
        p.placeGroupId,
        p.isFinal,
        p.width,
        p.height,
        p.aspectRatio,
        CASE WHEN json_valid(p.exif) THEN json_extract(p.exif, '$.Make') END AS make,
        ${CAMERA_SQL()} AS model,
        CASE WHEN json_valid(p.exif) THEN json_extract(p.exif, '$.LensMake') END AS lensMake,
        ${LENS_SQL()} AS lensModel,
        CASE WHEN json_valid(p.exif) THEN json_extract(p.exif, '$.FocalLength') END AS focal,
        ${NO_LENS_SQL()} AS noLens,
        ${HAS_RAW_SQL()} AS hasRaw${clauses.map((c, i) => `,\n        (${c.where}) IS TRUE AS m${i}`).join('')}
      FROM photos p`,
    )
    .all(...clauses.flatMap((c) => c.params)) as RawPhotoRow[]

  // 累加器
  let total = 0
  let editedCount = 0
  const onlyFailed = new Map<number, number>() // 项 -> 仅此项不满足的照片数
  const pairFailed = new Map<string, number>() // "项A,项B" -> 恰好这两项不满足的照片数

  // 日期：记录排除 DATE 条件后的 count 与全库 totalCount，以及主城市
  const dayCount = new Map<string, number>()
  const dayTotal = new Map<string, number>()
  const dayCityCount = new Map<string, Map<string, number>>()

  // 地点分层（国家 -> 城市 -> 地名），记录全库出现过的结构（初始 count=0）与排除 PLACE 后的 count。
  // 选项按去掉首尾空格的名字归类，但筛选按存的原样完全匹配，所以只有原样相同的照片才计入张数
  type CityAcc = { count: number; places: Map<string, number> }
  type CountryAcc = { count: number; cities: Map<string, CityAcc> }
  const countryMap = new Map<string, CountryAcc>()
  const groupCount = new Map<number, number>()
  const groupSeen = new Set<number>()
  const groupStartWall = new Map<number, string>()
  const groupEndWall = new Map<number, string>()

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
  const superTeleCounts = SUPER_TELE_STARTS.map(() => 0)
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

  // 有 RAW 文件
  let rawCount = 0

  // 文件夹树（排除文件夹条件自身）
  const folderAcc = new FolderCountAccumulator()

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const day = dayKey(r.dateTaken)
    const hour = hourOf(r.dateTaken)
    const slot = hour == null ? null : lightSlotKeyOfHour(hour)
    const focalMm = parseFocalMmFromValue(r.focal)
    const focalBand = focalMm == null ? null : focalBandKeyOf(focalMm)
    const orient = orientationOf(r.width, r.height, r.aspectRatio)
    const isEd = r.isFinal === 1
    const model = typeof r.model === 'string' ? r.model : null
    const lensModel = typeof r.lensModel === 'string' ? r.lensModel : null
    const country = r.country?.trim() || null
    const city = r.city?.trim() || null
    // 显示常用地点名字的照片，原地名也算一个地名：筛选两个都能匹配
    const names = placeNamesOf(r)
    const gid = r.placeGroupId

    // 哪些项没通过（位掩码）
    let fail = 0
    let failedNames: number[] | null = null
    for (let j = 0; j < items.length; j++) {
      if (r[`m${j}`]) continue
      if (items[j] < 0) (failedNames ??= []).push(items[j])
      fail |= bits[j]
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
        for (const n of names) if (!ciAcc.places.has(n.name)) ciAcc.places.set(n.name, 0)
      }
    } else if (city || names.length) {
      const cAcc = getCountryAcc(UNKNOWN_COUNTRY)
      const ciAcc = getCityAcc(cAcc, city ?? UNKNOWN_CITY)
      for (const n of names) if (!ciAcc.places.has(n.name)) ciAcc.places.set(n.name, 0)
    }
    if (gid != null) {
      groupSeen.add(gid)
      // 起止时间属于哪张照片，就用哪张的时区
      const meta = groupMeta.get(gid)
      const at = takenMs(r.dateTaken, r.tzOffset)
      if (at != null && meta?.startTime && at === Date.parse(meta.startTime)) groupStartWall.set(gid, r.dateTaken!)
      if (at != null && meta?.endTime && at === Date.parse(meta.endTime)) groupEndWall.set(gid, r.dateTaken!)
    }
    let camAcc: CameraAcc | null = null
    let brandAcc: BrandAcc | null = null
    // 只有厂商、没有型号的照片也算这个品牌的张数（勾品牌时筛得出它），只是不挂在任何一台相机下
    const brand = cameraBrandOfExif({ Make: r.make, Model: r.model }) // 就是 SQL 里的 camera_brand
    if (brand) {
      brandAcc = brandMap.get(brand) ?? null
      if (!brandAcc) {
        brandAcc = { count: 0, cameras: new Map() }
        brandMap.set(brand, brandAcc)
      }
    }
    if (model && brandAcc && brand) {
      camAcc = brandAcc.cameras.get(model) ?? null
      if (!camAcc) {
        camAcc = { label: cameraModelLabel(r.make, brand, model), count: 0, lenses: new Map(), hasNoLens: false, noLensCount: 0 }
        brandAcc.cameras.set(model, camAcc)
      }
      if (lensModel) {
        if (!camAcc.lenses.has(lensModel)) camAcc.lenses.set(lensModel, { label: lensDisplayName(r.lensMake, lensModel)!, count: 0 })
      } else if (r.noLens) camAcc.hasNoLens = true
    }

    // 全部通过
    if (fail === 0) {
      total++
      if (isEd) editedCount++
    } else {
      // 记下恰好一项、两项不满足的照片，供 0 张时算「去掉哪一项 / 哪两项才有」
      const missed = failedNames ?? []
      let rest = fail & ~(BIT_NAME | BIT_PATH)
      while (rest && missed.length <= 2) {
        missed.push(rest & -rest)
        rest &= rest - 1
      }
      if (missed.length === 1) onlyFailed.set(missed[0], (onlyFailed.get(missed[0]) ?? 0) + 1)
      else if (missed.length === 2) {
        const key = missed.sort((a, b) => a - b).join(',')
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
      if (country || city || names.length) {
        const cAcc = getCountryAcc(country ?? UNKNOWN_COUNTRY)
        if (!country || r.country === country) cAcc.count++
        if (city || !country) {
          const ciAcc = getCityAcc(cAcc, city ?? UNKNOWN_CITY)
          if (!city || r.city === city) ciAcc.count++
          for (const n of names) if (n.exact) ciAcc.places.set(n.name, (ciAcc.places.get(n.name) ?? 0) + 1)
        }
      }
      if (gid != null) groupCount.set(gid, (groupCount.get(gid) ?? 0) + 1)
    }
    if (brandAcc && (fail === 0 || fail === BIT_GEAR)) {
      brandAcc.count++
      if (camAcc) {
        camAcc.count++
        if (lensModel) camAcc.lenses.get(lensModel)!.count++
        else if (r.noLens) camAcc.noLensCount++
      }
    }
    if (focalMm != null && (fail === 0 || fail === BIT_FOCAL)) {
      if (focalBand) focalBandCount.set(focalBand, (focalBandCount.get(focalBand) ?? 0) + 1)
      focalHist[focalHistBinIndex(focalMm)]++
      const rounded = Math.round(focalMm)
      for (let j = SUPER_TELE_STARTS.length - 1; j >= 0; j--) {
        if (rounded < SUPER_TELE_STARTS[j]) continue
        superTeleCounts[j]++
        break
      }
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
    if (r.hasRaw && (fail === 0 || fail === BIT_RAW)) rawCount++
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
        ...groupLabel(id),
        country: meta?.country ?? null,
        city: meta?.city ?? null,
        startTime: groupStartWall.get(id) ?? null,
        endTime: groupEndWall.get(id) ?? null,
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
    // 1. 全库已不存在照片的条件值（例如旧网址里已移除的文件夹或地名）：单独用这一个值查一次
    const gone = (one: PhotoFilter) => {
      const s = filterToSql(one)
      return !db.prepare(`SELECT 1 FROM photos p WHERE ${s.where} LIMIT 1`).get(...s.params)
    }
    for (const v of f.folders ?? []) {
      if (gone({ folders: [v] })) staleValues.push({ dim: 'folder', field: 'folders', value: v, label: folderDisplayName(v) })
    }
    for (const field of ['countries', 'cities', 'placeNames'] as const) {
      for (const v of f[field] ?? []) if (gone({ [field]: [v] })) staleValues.push({ dim: 'place', field, value: v, label: v })
    }
    for (const id of f.placeGroupIds ?? []) {
      if (gone({ placeGroupIds: [id], placeGroupScopes: f.placeGroupScopes })) staleValues.push({ dim: 'place', field: 'placeGroupIds', value: id, ...groupLabel(id) })
    }
    for (const field of ['cameraBrands', 'cameras'] as const) {
      for (const v of f[field] ?? []) if (gone({ [field]: [v] })) staleValues.push({ dim: 'gear', field, value: v, label: v })
    }
    for (const cl of f.cameraLenses ?? []) {
      for (const l of cl.lenses ?? []) {
        if (gone({ cameraLenses: [{ camera: cl.camera, lenses: [l] }] })) {
          staleValues.push({ dim: 'gear', field: 'cameraLenses', value: cl.camera, subValue: l, label: `${cl.camera} · ${l}` })
        }
      }
      if (cl.noLens && gone({ cameraLenses: [{ camera: cl.camera, noLens: true }] })) {
        staleValues.push({ dim: 'gear', field: 'cameraLenses', value: cl.camera, subValue: '', label: `${cl.camera} · 未记录镜头` })
      }
    }
    for (const v of f.lenses ?? []) if (gone({ lenses: [v] })) staleValues.push({ dim: 'gear', field: 'lenses', value: v, label: v })
    const fmtDay = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number)
      return `${y} 年 ${m} 月 ${d} 日`
    }
    for (const r of f.dateRanges ?? []) {
      if (!gone({ dateRanges: [r] })) continue
      const value = r.from === r.to ? r.from : `${r.from}..${r.to}`
      const label = r.from === r.to ? fmtDay(r.from) : `${fmtDay(r.from)}–${fmtDay(r.to)}`
      staleValues.push({ dim: 'date', field: 'dateRanges', value, label })
    }
    if (f.dateFrom && gone({ dateFrom: f.dateFrom })) staleValues.push({ dim: 'date', field: 'dateFrom', value: f.dateFrom, label: `${f.dateFrom} 起` })
    if (f.dateTo && gone({ dateTo: f.dateTo })) staleValues.push({ dim: 'date', field: 'dateTo', value: f.dateTo, label: `${f.dateTo} 前` })
    for (const k of f.focalBands ?? []) {
      if (gone({ focalBands: [k] })) staleValues.push({ dim: 'focal', field: 'focalBands', value: k, label: FOCAL_BANDS.find((b) => b.key === k)?.label ?? k })
    }
    for (const k of f.timeSlots ?? []) {
      if (gone({ timeSlots: [k] })) staleValues.push({ dim: 'slot', field: 'timeSlots', value: k, label: LIGHT_SLOTS.find((x) => x.key === k)?.label ?? k })
    }
    for (const k of f.orientations ?? []) {
      if (gone({ orientations: [k] })) staleValues.push({ dim: 'orientation', field: 'orientations', value: k, label: ORIENTATIONS.find((o) => o.key === k)?.label ?? k })
    }
    if (f.hasRaw && gone({ hasRaw: true })) staleValues.push({ dim: 'raw', field: 'hasRaw', value: 'raw', label: 'RAW' })
    const names = [
      ...(f.fileNames ?? []).map((value) => ({ dim: 'name' as const, field: 'fileNames' as const, label: `文件名含 ${value}`, value })),
      ...(f.pathNames ?? []).map((value) => ({ dim: 'path' as const, field: 'pathNames' as const, label: `文件名或文件夹含 ${value}`, value })),
    ]
    for (const n of names) if (gone({ [n.field]: [n.value] })) staleValues.push(n)

    // 2. 去掉某一项后能恢复的照片数（按张数降序）
    const dims: { id: number; dim: FacetDimKey; label: string; value?: string }[] = [
      ...DIM_META.filter((d) => d.bit !== BIT_NAME && d.bit !== BIT_PATH).map((d) => ({ id: d.bit, dim: d.key, label: d.label })),
      ...names.map(({ dim, label, value }, j) => ({ id: -(j + 1), dim, label, value })),
    ]
    for (const { id, ...item } of dims) {
      const c = onlyFailed.get(id) ?? 0
      if (c > 0) zeroHints.push({ ...item, count: c })
    }
    zeroHints.sort((a, b) => b.count - a.count)

    // 3. 只有去掉任何一项都是 0 时，才统计两两同时去掉（恰好两项不满足的张数此时严格等于同时移除后的结果数）
    if (zeroHints.length === 0 && pairFailed.size > 0) {
      for (let i = 0; i < dims.length; i++) {
        for (let j = i + 1; j < dims.length; j++) {
          const a = dims[i]
          const b = dims[j]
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
    superTeleCounts,
    focalBands: FOCAL_BANDS.map((b) => ({
      key: b.key,
      label: b.label,
      range: b.range,
      count: focalBandCount.get(b.key) ?? 0,
    })),
    // band：这根柱子中点所在的焦段区间，界面据此在选了区间时点亮柱子
    focalHistogram: FOCAL_HIST_BINS.map((b, i) => ({ ...b, count: focalHist[i], band: focalBandKeyOf(b.max == null ? b.min : Math.round((b.min + b.max) / 2)) })),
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
    raw: rawCount,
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
