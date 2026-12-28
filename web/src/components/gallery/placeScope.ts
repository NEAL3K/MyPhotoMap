import { ui } from '../../composables/uiText'
// 「地点」界面里不涉及显示的规则：默认勾选哪些照片、保存时改整组还是只改勾选的、保存后跳到哪一组

type NamedPhoto = {
  id: string
  locationName: string | null
  placeOverride: string | null
  placeSource?: string | null
  handName?: string | null
}

/** 从查看器打开时只勾那一张；从菜单打开、或这一组里没有那张时全部勾上 */
export function defaultPicked(photos: readonly { id: string }[], currentId: string | null): Set<string> {
  const current = photos.find((p) => p.id === currentId)
  return new Set((current ? [current] : photos).map((p) => p.id))
}

export interface PlaceSelection {
  photoIds: string[]
  viewed: string | null
}

/** 改名后可能进入已有的同名行，不能把那里原有的照片也勾上。 */
export function resumeSelection(photos: readonly { id: string }[], selection: PlaceSelection) {
  const available = new Set(photos.map(p => p.id))
  const ids = selection.photoIds.filter(id => available.has(id))
  const viewed = selection.viewed && available.has(selection.viewed) ? selection.viewed : ids[0] ?? photos[0]?.id ?? null
  return { picked: new Set(ids), viewed }
}

// 界面只提交勾选的 id，服务端在事务中与完整组核对，避免把筛选后全选误当作整组。
export type NamePlan = { ids: string[] } | { blocked: string }

export function planSave(photos: readonly NamedPhoto[], picked: ReadonlySet<string>, name: string | null): NamePlan {
  const chosen = photos.filter(p => picked.has(p.id))
  if (!chosen.length) return { blocked: ui('先勾选照片') }
  if (!name) return { blocked: ui('先选择地点') }
  if (chosen.every(p => p.locationName === name)) return { blocked: ui('地名没有变化') }
  return { ids: chosen.map(p => p.id) }
}

export function planRestore(photos: readonly NamedPhoto[], picked: ReadonlySet<string>, overrideName: string | null) {
  const chosen = photos.filter(p => picked.has(p.id))
  if (!chosen.some(p => p.placeOverride || (overrideName && p.handName === overrideName))) return null
  return { ids: chosen.map(p => p.id) }
}

/** 同名照片共用同一个标记，缩略图只写与左栏不同的名字。 */
export function photoLabels(photos: readonly NamedPhoto[], rowName: string | null) {
  const manual = new Set(photos.filter(p => p.placeSource === 'favorite' || p.handName === p.locationName).map(p => p.locationName))
  return (p: NamedPhoto) => ({
    named: !!p.locationName && manual.has(p.locationName),
    different: p.locationName !== rowName,
  })
}

type Segment = { photos: readonly { id: string }[]; suggestions: readonly unknown[] }
const holds = (g: Segment, id: string | null | undefined) => !!id && g.photos.some((p) => p.id === id)
export const findSegment = <T extends Segment>(list: readonly T[], photoId: string | null | undefined) => list.find((g) => holds(g, photoId)) ?? null

/** 「仅看有推荐的照片」；keepId 所在的那一组始终列出来（从查看器打开的、刚撤销的） */
export const visibleSegments = <T extends Segment>(list: readonly T[], onlySuggested: boolean, keepId: string | null): T[] =>
  list.filter((g) => !onlySuggested || g.suggestions.length > 0 || holds(g, keepId))

/** 保存后要看的照片：还有没填的就留在这一组，否则去下一组，最后一组则去上一组 */
export function photoAfterSave<T extends Segment>(list: readonly T[], current: Segment, savedIds: ReadonlySet<string>): string | null {
  const left = current.photos.find((p) => !savedIds.has(p.id))
  if (left) return left.id
  const i = list.findIndex((g) => holds(g, current.photos[0]?.id))
  return (list[i + 1] ?? list[i - 1])?.photos[0].id ?? null
}

type Point = { lat: number; lng: number }

/** 勾选只决定应用范围，草稿只比较实际地名、位置和输入内容。 */
export function placeDraft(name: string | null | undefined, point: Point | null, query = '') {
  return JSON.stringify([name ?? null, point?.lat, point?.lng, query.trim()])
}

export function changeText(moved: boolean, named: boolean, en: boolean) {
  if (moved && named) return en ? 'Coordinates and name' : '坐标与地名'
  if (moved) return en ? 'Coordinates edited' : '改过坐标'
  if (named) return en ? 'Name edited' : '改过地名'
  return ''
}

/** 仅改地名走原改名接口，不能用空坐标调用填地点接口，否则会清掉上次的手动坐标。 */
export function planGroupSave(photos: readonly NamedPhoto[], picked: ReadonlySet<string>, name: string | null, moved: Point | null, nameOnly: boolean) {
  if (moved && !nameOnly && picked.size) return { point: moved }
  return planSave(photos, picked, name)
}
