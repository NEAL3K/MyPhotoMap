import { ui } from '../composables/uiText'
/**
 * 器材的三态选择：树为 品牌 → 相机 → 镜头。条件里分存三处：
 *  - cameraBrands：品牌（该品牌的所有相机）
 *  - cameras：整台相机（这台相机的所有照片）
 *  - cameraLenses：相机 + 镜头组合（镜头为空串的项 = 这台相机没有镜头信息的照片）
 * 联动与收拢规则见 treeSelection.ts。
 * 旧相册里的 cameras + lenses（并且）与单独的 lenses 读出时换算成组合，见 normalizeLegacyGear。
 */
import type { CheckState } from './checkList'
import type { CameraLens, GearBrandFacet, PhotoFilter } from './suggestionsApi'
import { buildSelectionTree, computeStates, markedFromStored, toggleStored, type SelectionTree, type TreeSpec } from './treeSelection'

export type GearSelection = Pick<PhotoFilter, 'cameraBrands' | 'cameras' | 'cameraLenses'>

const SEP = '\u0000'
const brandId = (brand: string) => `brand${SEP}${brand}`
const cameraId = (model: string) => `camera${SEP}${model}`
const lensId = (model: string, lens: string) => `lens${SEP}${model}${SEP}${lens}`

export function buildGearTree(gear: GearBrandFacet[]): SelectionTree {
  const specs: TreeSpec[] = gear.map((b) => ({
    id: `b:${b.brand}`,
    identity: brandId(b.brand),
    label: b.brand,
    count: b.count,
    children: b.cameras.map((c) => ({
      id: `c:${c.value}`,
      identity: cameraId(c.value),
      label: c.label,
      count: c.count,
      children: c.lenses.map((l) => ({ id: `l:${l.value}`, identity: lensId(c.value, l.value), label: l.none ? ui('未记录镜头') : l.label, count: l.count })),
    })),
  }))
  return buildSelectionTree(specs)
}

/**
 * 旧条件换算：旧的 cameras + lenses 是「并且」，等价于「每台相机配这些镜头」的组合；
 * 只有 lenses（不限相机）则换成每台用过这些镜头的相机各一项（需要分面里的相机 → 镜头关系）。
 * 已经带有新字段的条件、或镜头在分面里找不到时，保持原样。
 */
export function normalizeLegacyGear(f: PhotoFilter, gear: GearBrandFacet[] | null): PhotoFilter {
  if (!f.lenses?.length) return f
  if (f.cameraBrands?.length || f.cameraLenses?.length) return f
  const next: PhotoFilter = { ...f }
  if (f.cameras?.length) {
    next.cameraLenses = f.cameras.map((camera) => ({ camera, lenses: [...f.lenses!] }))
    delete next.cameras
    delete next.lenses
    return next
  }
  if (!gear) return f
  const wanted = new Set(f.lenses)
  const combos: CameraLens[] = []
  const found = new Set<string>()
  for (const b of gear) {
    for (const c of b.cameras) {
      if (combos.some((x) => x.camera === c.value)) continue
      const used = c.lenses.filter((l) => !l.none && wanted.has(l.value)).map((l) => l.value)
      if (used.length) {
        combos.push({ camera: c.value, lenses: used })
        used.forEach((u) => found.add(u))
      }
    }
  }
  if (!combos.length || f.lenses.some((l) => !found.has(l))) return f
  next.cameraLenses = combos
  delete next.lenses
  return next
}

function toIds(sel: GearSelection): string[] {
  const ids: string[] = []
  for (const b of sel.cameraBrands ?? []) ids.push(brandId(b))
  for (const c of sel.cameras ?? []) ids.push(cameraId(c))
  for (const cl of sel.cameraLenses ?? []) {
    for (const l of cl.lenses ?? []) ids.push(lensId(cl.camera, l))
    if (cl.noLens) ids.push(lensId(cl.camera, ''))
  }
  return ids
}

function fromIds(ids: string[]): GearSelection {
  const brands: string[] = []
  const cameras: string[] = []
  const combos: CameraLens[] = []
  for (const id of ids) {
    const [kind, a, b] = id.split(SEP)
    if (kind === 'brand') brands.push(a)
    else if (kind === 'camera') cameras.push(a)
    else {
      let c = combos.find((x) => x.camera === a)
      if (!c) combos.push((c = { camera: a }))
      if (b) (c.lenses ??= []).push(b)
      else c.noLens = true
    }
  }
  return { cameraBrands: brands, cameras, cameraLenses: combos }
}

const selectionOf = (f: PhotoFilter): GearSelection => ({ cameraBrands: f.cameraBrands, cameras: f.cameras, cameraLenses: f.cameraLenses })

/** 每个节点的三态：已勾 / 半选 / 未勾（旧条件先换算） */
export function gearStates(tree: SelectionTree, filter: PhotoFilter, gear: GearBrandFacet[] | null): Map<string, CheckState> {
  const f = normalizeLegacyGear(filter, gear)
  return computeStates(tree, markedFromStored(tree, toIds(selectionOf(f))))
}

/** 点击一个节点的复选框后的新条件（联动并收拢为最简集合；旧条件在这一刻换算成新写法） */
export function toggleGearNode(tree: SelectionTree, filter: PhotoFilter, gear: GearBrandFacet[] | null, key: string): PhotoFilter {
  const f = normalizeLegacyGear(filter, gear)
  const sel = fromIds(toggleStored(tree, toIds(selectionOf(f)), key))
  return applyGearSelection(f, sel)
}

/** 把器材三类条件写回，空的删掉；留下换算不了的旧 lenses */
export function applyGearSelection(filter: PhotoFilter, sel: GearSelection): PhotoFilter {
  const next: PhotoFilter = { ...filter }
  if (sel.cameraBrands?.length) next.cameraBrands = sel.cameraBrands
  else delete next.cameraBrands
  if (sel.cameras?.length) next.cameras = sel.cameras
  else delete next.cameras
  if (sel.cameraLenses?.length) next.cameraLenses = sel.cameraLenses
  else delete next.cameraLenses
  return next
}
