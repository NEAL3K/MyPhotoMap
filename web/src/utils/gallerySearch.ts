import { ui } from '../composables/uiText'
/**
 * 画廊筛选搜索建议：从分面结果（AlbumFacetsResult）就地构建候选并匹配（纯函数，无 Vue 依赖）。
 * 匹配范围：国家、城市、地名、地点组、相机、镜头、文件夹、RAW、年、月、日期。
 * 每条带类型标签、完整路径和张数（排除自身维度后的分面计数），只列张数 > 0 且尚未选中的项。
 */
import { cleanFilter, getFilterDateRanges, mergeDateRanges, type SentenceDim } from './filterSummary'
import { buildFolderTree, toggleFolderNode } from './folderSelection'
import { buildGearTree, toggleGearNode } from './gearSelection'
import { applyPlaceSelection, buildPlaceTree, placeGroupLabel, togglePlaceNode, UNKNOWN_CITY, UNKNOWN_COUNTRY } from './placeSelection'
import type { AlbumFacetsResult, DateRange, FolderNode, PhotoFilter } from './suggestionsApi'

export type SuggestionKind = '国家' | '城市' | '地名' | '地点组' | '相机' | '镜头' | '文件夹' | '格式' | '年' | '月' | '日期' | '文件名'

const KIND_ORDER: Record<SuggestionKind, number> = {
  国家: 0,
  城市: 1,
  地名: 2,
  地点组: 3,
  相机: 4,
  镜头: 5,
  文件夹: 6,
  格式: 7,
  年: 8,
  月: 9,
  日期: 10,
  文件名: 11,
}

export type SearchSuggestion = {
  id: string
  dim: SentenceDim
  kind: SuggestionKind
  label: string
  path?: string
  /** 结果还没回来的「文件名」行没有张数 */
  count?: number
  /** 内部匹配用 */
  matchKey: string
  /** 应用该建议时所需载荷 */
  payload:
    | { type: 'country'; name: string }
    | { type: 'city'; name: string }
    | { type: 'placeName'; name: string }
    | { type: 'placeGroup'; id: number }
    | { type: 'camera'; value: string }
    | { type: 'lens'; camera: string; lens: string }
    | { type: 'folder'; path: string }
    | { type: 'raw' }
    | { type: 'date'; range: DateRange }
    | { type: 'fileName'; text: string }
}


/** 归一化匹配字符串：转小写、去空格、「年07」→「年7」、去连字符 */
export function normalizeSearchText(s: string): string {
  return s.toLowerCase().replace(/\s+/g, '').replace(/年0?/g, '年').replace(/-/g, '')
}

function monthEndIso(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function isRangeAlreadySelected(filter: PhotoFilter, target: DateRange): boolean {
  const ranges = getFilterDateRanges(filter)
  return ranges.some((r) => r.from <= target.from && r.to >= target.to)
}

function isPlaceCovered(filter: PhotoFilter, facets: AlbumFacetsResult | null, item: SearchSuggestion): boolean {
  const p = item.payload
  if (p.type === 'country') return !!filter.countries?.includes(p.name)
  if (p.type === 'city') {
    if (filter.cities?.includes(p.name)) return true
    if (filter.countries?.length && facets) {
      return facets.countries.some(
        (co) => filter.countries!.includes(co.name) && co.cities?.some((ci) => ci.name === p.name),
      )
    }
    return false
  }
  if (p.type === 'placeName') {
    if (filter.placeNames?.includes(p.name)) return true
    if ((filter.countries?.length || filter.cities?.length) && facets) {
      return facets.countries.some((co) =>
        (co.cities ?? []).some(
          (ci) =>
            (filter.countries?.includes(co.name) || filter.cities?.includes(ci.name)) &&
            ci.places.some((pl) => pl.name === p.name),
        ),
      )
    }
    return false
  }
  return false
}

function isCameraCovered(filter: PhotoFilter, facets: AlbumFacetsResult | null, camera: string): boolean {
  if (filter.cameras?.includes(camera)) return true
  if (filter.cameraBrands?.length && facets) {
    return facets.gear.some(
      (b) => filter.cameraBrands!.includes(b.brand) && b.cameras.some((c) => c.value === camera),
    )
  }
  return false
}

function isLensAlreadySelected(filter: PhotoFilter, facets: AlbumFacetsResult | null, camera: string, lens: string): boolean {
  if (isCameraCovered(filter, facets, camera)) return true
  const cl = filter.cameraLenses?.find((c) => c.camera === camera)
  return !!cl?.lenses?.includes(lens)
}

/** 从分面结果构建全部搜索候选（仅 count > 0） */
export function buildSearchCandidates(facets: AlbumFacetsResult): SearchSuggestion[] {
  const out: SearchSuggestion[] = []
  const seen = new Set<string>()
  const add = (item: SearchSuggestion) => {
    if (!item.count || seen.has(item.id)) return
    seen.add(item.id)
    out.push(item)
  }

  // 地点：国家 → 城市 → 地名
  for (const co of facets.countries) {
    const isUnknown = co.name === UNKNOWN_COUNTRY
    if (!isUnknown) {
      add({
        id: `country:${co.name}`,
        dim: 'place',
        kind: '国家',
        label: co.name,
        count: co.count,
        matchKey: co.name,
        payload: { type: 'country', name: co.name },
      })
    }
    for (const ci of co.cities ?? []) {
      const noCity = ci.name === UNKNOWN_CITY
      if (!noCity) add({
        id: `city:${co.name}:${ci.name}`,
        dim: 'place',
        kind: '城市',
        label: ci.name,
        path: isUnknown ? undefined : co.name,
        count: ci.count,
        matchKey: `${ci.name} ${isUnknown ? '' : co.name}`,
        payload: { type: 'city', name: ci.name },
      })
      for (const pl of ci.places ?? []) {
        const pPath = noCity ? undefined : isUnknown ? ci.name : `${co.name} › ${ci.name}`
        add({
          id: `place:${co.name}:${ci.name}:${pl.name}`,
          dim: 'place',
          kind: '地名',
          label: pl.name,
          path: pPath,
          count: pl.count,
          matchKey: `${pl.name} ${noCity ? '' : ci.name} ${isUnknown ? '' : co.name}`,
          payload: { type: 'placeName', name: pl.name },
        })
      }
    }
  }

  // 地点组
  for (const g of facets.placeGroups) {
    const label = placeGroupLabel(g)
    const parts: string[] = []
    if (g.country) parts.push(g.country)
    if (g.city && g.city !== label) parts.push(g.city)
    add({
      id: `pg:${g.id}`,
      dim: 'place',
      kind: '地点组',
      label,
      path: parts.length ? parts.join(' › ') : undefined,
      count: g.count,
      matchKey: `${label} ${parts.join(' ')}`,
      payload: { type: 'placeGroup', id: g.id },
    })
  }

  // 器材：相机、镜头（挂在具体相机下，选中时生成 cameraLenses 组合）
  for (const b of facets.gear) {
    for (const c of b.cameras) {
      add({
        id: `cam:${c.value}`,
        dim: 'gear',
        kind: '相机',
        label: c.label,
        path: b.brand,
        count: c.count,
        matchKey: `${c.value} ${c.label} ${c.name} ${b.brand}`,
        payload: { type: 'camera', value: c.value },
      })
      for (const l of c.lenses) {
        if (l.none || !l.value) continue
        add({
          id: `lens:${c.value}:${l.value}`,
          dim: 'gear',
          kind: '镜头',
          label: l.label,
          path: c.name,
          count: l.count,
          matchKey: `${l.value} ${l.label} ${c.value} ${c.label} ${b.brand}`,
          payload: { type: 'lens', camera: c.value, lens: l.value },
        })
      }
    }
  }

  // 文件夹
  const walkFolder = (node: FolderNode, parentPath: string[]) => {
    add({
      id: `folder:${node.path}`,
      dim: 'folder',
      kind: '文件夹',
      label: node.name,
      path: parentPath.length ? parentPath.join(' › ') : undefined,
      count: node.count,
      matchKey: `${node.name} ${node.path}`,
      payload: { type: 'folder', path: node.path },
    })
    for (const child of node.children) walkFolder(child, [...parentPath, node.name])
  }
  for (const lib of facets.folders) {
    if (lib.root) {
      add({
        id: `folder:${lib.root}`,
        dim: 'folder',
        kind: '文件夹',
        label: lib.name,
        path: lib.root !== lib.name ? lib.root : undefined,
        count: lib.count,
        matchKey: `${lib.name} ${lib.root}`,
        payload: { type: 'folder', path: lib.root },
      })
    }
    for (const child of lib.children) walkFolder(child, [lib.name])
  }

  // 有 RAW 文件的照片，不分后缀
  add({ id: 'raw', dim: 'raw', kind: '格式', label: 'RAW', count: facets.raw, matchKey: 'raw', payload: { type: 'raw' } })

  // 日期：年 / 月 / 日（按排除日期条件后的 count 聚合）
  const yearCounts = new Map<string, number>()
  const monthCounts = new Map<string, number>()
  for (const d of facets.dates) {
    if (d.count <= 0) continue
    const y = d.day.slice(0, 4)
    const ym = d.day.slice(0, 7)
    yearCounts.set(y, (yearCounts.get(y) ?? 0) + d.count)
    monthCounts.set(ym, (monthCounts.get(ym) ?? 0) + d.count)
    const [yy, mm, dd] = d.day.split('-').map(Number)
    add({
      id: `date:${d.day}`,
      dim: 'date',
      kind: '日期',
      label: ui('{0} 年 {1} 月 {2} 日', yy, mm, dd),
      path: d.topCity ?? undefined,
      count: d.count,
      matchKey: `${d.day} ${yy}年${mm}月${dd}日`,
      payload: { type: 'date', range: { from: d.day, to: d.day } },
    })
  }
  for (const [y, count] of yearCounts) {
    add({
      id: `year:${y}`,
      dim: 'date',
      kind: '年',
      label: ui('{0} 年', y),
      count,
      matchKey: `${y} ${y}年`,
      payload: { type: 'date', range: { from: `${y}-01-01`, to: `${y}-12-31` } },
    })
  }
  for (const [ym, count] of monthCounts) {
    const [yy, mm] = ym.split('-').map(Number)
    add({
      id: `month:${ym}`,
      dim: 'date',
      kind: '月',
      label: ui('{0} 年 {1} 月', yy, mm),
      count,
      matchKey: `${ym} ${yy}年${mm}月 ${mm}月`,
      payload: { type: 'date', range: { from: `${ym}-01`, to: monthEndIso(yy, mm) } },
    })
  }

  return out
}

function isAlreadySelected(filter: PhotoFilter, item: SearchSuggestion, facets: AlbumFacetsResult | null): boolean {
  const p = item.payload
  switch (p.type) {
    case 'country':
    case 'city':
    case 'placeName':
      return isPlaceCovered(filter, facets, item)
    case 'placeGroup':
      return !!filter.placeGroupIds?.includes(p.id)
    case 'camera':
      return isCameraCovered(filter, facets, p.value)
    case 'lens':
      return isLensAlreadySelected(filter, facets, p.camera, p.lens)
    case 'folder':
      return !!filter.folders?.includes(p.path)
    case 'date':
      return isRangeAlreadySelected(filter, p.range)
    case 'raw':
      return !!filter.hasRaw
    case 'fileName':
      return !!filter.fileNames?.includes(p.text)
  }
}

/** 匹配搜索词并排序截断（日期类最多 3 条，总计最多 8 条） */
export function matchSearchSuggestions(
  query: string,
  candidates: SearchSuggestion[],
  filter: PhotoFilter,
  limit = 8,
  dateLimit = 3,
  facets: AlbumFacetsResult | null = null,
): SearchSuggestion[] {
  const trimmed = query.trim()
  if (!trimmed) return []
  const compact = trimmed.replace(/\s+/g, '')
  const monthMatch = /^(\d{1,2})月$/.exec(compact)
  const qNorm = normalizeSearchText(trimmed)

  let matched: SearchSuggestion[]
  if (monthMatch && Number(monthMatch[1]) >= 1 && Number(monthMatch[1]) <= 12) {
    const targetMonth = Number(monthMatch[1])
    matched = candidates.filter((it) => {
      if (it.kind !== '月' || !it.count || isAlreadySelected(filter, it, facets)) return false
      return Number(it.id.slice(6).split('-')[1]) === targetMonth
    })
  } else {
    matched = candidates.filter((it) => {
      if (!it.count || isAlreadySelected(filter, it, facets)) return false
      return normalizeSearchText(it.label).includes(qNorm) || normalizeSearchText(it.matchKey).includes(qNorm)
    })
  }

  // 输入的正好是「raw」时，「RAW」排在最前，回车就选中它（名字里带 raw 的文件夹、地名排在后面）
  const first = (it: SearchSuggestion) => Number(it.payload.type === 'raw' && qNorm === 'raw')
  matched.sort(
    (a, b) =>
      first(b) - first(a) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      (b.count ?? 0) - (a.count ?? 0) ||
      a.label.localeCompare(b.label, 'zh-CN'),
  )

  const dates = matched.filter((x) => x.kind === '日期').slice(0, dateLimit)
  const others = matched.filter((x) => x.kind !== '日期')
  return others.concat(dates).slice(0, limit)
}

/**
 * 把「文件名」一行接在建议最后（不占其他建议的条数上限）。match 是服务端对某次输入的匹配结果；
 * pending 时上一次有匹配就先保留这一行，只是不带张数和例子。同样的文字已经选过就不再列
 */
export function withFileNameSuggestion(
  list: SearchSuggestion[],
  query: string,
  match: { text: string; count: number; examples: string[] } | null,
  pending: boolean,
  filter: PhotoFilter,
): SearchSuggestion[] {
  const text = query.trim()
  if (!text || !match || match.count <= 0) return list
  const fresh = !pending && match.text === text
  if (filter.fileNames?.some((x) => x.toLowerCase() === text.toLowerCase())) return list
  const examples = match.examples.join('、') + (match.count > match.examples.length ? ' …' : '')
  return [
    ...list,
    {
      id: 'filename',
      dim: 'name',
      kind: '文件名',
      label: ui('含「{0}」', text),
      path: fresh ? examples : undefined,
      count: fresh ? match.count : undefined,
      matchKey: text,
      payload: { type: 'fileName', text },
    },
  ]
}

/** 将一条搜索建议合并到当前 PhotoFilter（三态树维度复用收拢规则） */
export function applySearchSuggestion(
  filter: PhotoFilter,
  item: SearchSuggestion,
  facets: AlbumFacetsResult | null,
): PhotoFilter {
  const next = cleanFilter(filter)
  const p = item.payload
  switch (p.type) {
    case 'country':
    case 'city':
    case 'placeName': {
      if (facets) {
        const tree = buildPlaceTree(facets.countries)
        const id =
          p.type === 'country'
            ? `countries\u0000${p.name}`
            : p.type === 'city'
              ? `cities\u0000${p.name}`
              : `placeNames\u0000${p.name}`
        const node = tree.twins.get(id)?.[0]
        if (node) {
          return cleanFilter(applyPlaceSelection(next, togglePlaceNode(tree, next, node.key)))
        }
      }
      if (p.type === 'country') next.countries = [...new Set([...(next.countries ?? []), p.name])]
      else if (p.type === 'city') next.cities = [...new Set([...(next.cities ?? []), p.name])]
      else next.placeNames = [...new Set([...(next.placeNames ?? []), p.name])]
      return next
    }
    case 'placeGroup': {
      next.placeGroupIds = [...new Set([...(next.placeGroupIds ?? []), p.id])]
      return next
    }
    case 'camera': {
      if (facets) {
        const tree = buildGearTree(facets.gear)
        const node = tree.twins.get(`camera\u0000${p.value}`)?.[0]
        if (node) return cleanFilter(toggleGearNode(tree, next, facets.gear, node.key))
      }
      next.cameras = [...new Set([...(next.cameras ?? []), p.value])]
      return next
    }
    case 'lens': {
      if (facets) {
        const tree = buildGearTree(facets.gear)
        const node = tree.twins.get(`lens\u0000${p.camera}\u0000${p.lens}`)?.[0]
        if (node) return cleanFilter(toggleGearNode(tree, next, facets.gear, node.key))
      }
      const list = next.cameraLenses ? [...next.cameraLenses] : []
      const existing = list.find((c) => c.camera === p.camera)
      if (existing) {
        existing.lenses = [...new Set([...(existing.lenses ?? []), p.lens])]
      } else {
        list.push({ camera: p.camera, lenses: [p.lens] })
      }
      next.cameraLenses = list
      return next
    }
    case 'folder': {
      if (facets) {
        const tree = buildFolderTree(facets.folders)
        const node = tree.twins.get(p.path)?.[0]
        if (node) return cleanFilter(toggleFolderNode(tree, next, node.key))
      }
      next.folders = [...new Set([...(next.folders ?? []), p.path])]
      return next
    }
    case 'raw': {
      next.hasRaw = true
      return next
    }
    case 'fileName': {
      next.fileNames = [...(next.fileNames ?? []), p.text]
      return next
    }
    case 'date': {
      const existing = getFilterDateRanges(next)
      delete next.dateFrom
      delete next.dateTo
      next.dateRanges = mergeDateRanges([...existing, p.range])
      return next
    }
  }
}
