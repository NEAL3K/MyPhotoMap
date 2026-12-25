// 「地点」界面里不涉及显示的规则：默认勾选哪些照片、保存时改整组还是只改勾选的、保存后跳到哪一组

type NamedPhoto = { id: string; locationName: string | null; placeOverride: string | null }

/** 从查看器打开时只勾那一张；从菜单打开、或这一组里没有那张时全部勾上 */
export function defaultPicked(photos: readonly { id: string }[], currentId: string | null): Set<string> {
  const current = photos.find((p) => p.id === currentId)
  return new Set((current ? [current] : photos).map((p) => p.id))
}

/** 整组改名，或只改这几张；不能保存时给出原因 */
export type NamePlan = { scope: 'group' } | { scope: 'photos'; ids: string[] } | { blocked: string }

const sameName = (photos: readonly NamedPhoto[]) => photos.every((p) => p.locationName === photos[0].locationName)

/**
 * 全部勾选就是改整组，单独命名过的照片保留原名；只勾一部分就只改勾选的。两种情况例外：
 * - 照片都单独命名过：改组名看不到变化。名字都一样时直接改这些照片，不一样时要分别勾选，免得把写过的名字一次盖掉
 * - 整组显示的是常用地点的名字（favoriteName）：它比组名优先，所以改写到没有单独命名的照片上
 */
export function planSave(photos: readonly NamedPhoto[], picked: ReadonlySet<string>, name: string | null, favoriteName: string | null, namedOnly = false): NamePlan {
  const chosen = photos.filter((p) => picked.has(p.id))
  if (!chosen.length) return { blocked: '先勾选照片' }
  if (!name) return { blocked: '先选择地点' }
  // 筛选出的名字可能同时来自单张与组名。显式选择了这些照片时一起修改。
  if (namedOnly && chosen.some(p => p.placeOverride)) {
    return chosen.every(p => p.locationName === name) ? { blocked: '地名没有变化' } : { scope: 'photos', ids: chosen.map(p => p.id) }
  }
  const free = photos.filter((p) => !p.placeOverride)
  const all = chosen.length === photos.length
  if (all && !free.length && !sameName(photos)) return { blocked: '照片都已单独命名，请分别勾选' }
  const targets = all && free.length ? free : chosen
  if (targets.every((p) => p.locationName === name)) return { blocked: '地名没有变化' }
  return all && free.length && !favoriteName ? { scope: 'group' } : { scope: 'photos', ids: targets.map((p) => p.id) }
}

/** 恢复自动地名：范围和保存一致。没有手动改过的地名时为 null */
export function planRestore(photos: readonly NamedPhoto[], picked: ReadonlySet<string>, overrideName: string | null): Exclude<NamePlan, { blocked: string }> | null {
  const named = photos.filter((p) => picked.has(p.id) && p.placeOverride)
  if (photos.length && photos.every((p) => picked.has(p.id))) {
    if (overrideName) return { scope: 'group' }
    if (named.length < photos.length || !sameName(photos)) return null
  }
  return named.length ? { scope: 'photos', ids: named.map((p) => p.id) } : null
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
