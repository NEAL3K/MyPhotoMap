// 地点对话框「应用范围」的默认值：打开对话框、换地点组、保存后留在对话框里，都从这里取

export type PlaceScope = 'photos' | 'group'

export interface PlaceScopeState {
  scope: PlaceScope
  // “选择照片”范围下勾选的照片 id
  picked: string[]
}

// 从查看器打开时记下的当前照片；从菜单打开时没有
export interface CurrentPhoto {
  id: string
  groupId: number
}

export function defaultScopeState(current: CurrentPhoto | null, groupId: number): PlaceScopeState {
  return { scope: 'photos', picked: current && current.groupId === groupId ? [current.id] : [] }
}

export const PLACE_SCOPE_OPTIONS: Array<{ value: PlaceScope; label: string }> = [
  { value: 'photos', label: '选择照片' },
  { value: 'group', label: '整组' },
]

// 保存不可用时给「保存」按钮的提示；可以保存时为空
// favoriteName：整组都显示这个常用地点的名字。它比整组地名优先，改整组地名看不到变化，只能单独改照片
export function saveBlockedReason(scope: PlaceScope, picked: readonly string[], favoriteName?: string | null): string {
  if (scope === 'group' && favoriteName) return `这些照片在常用地点「${favoriteName}」的范围内，请用「选择照片」修改`
  return scope === 'photos' && !picked.length ? '先勾选照片' : ''
}
