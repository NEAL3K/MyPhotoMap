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
export function saveBlockedReason(scope: PlaceScope, picked: readonly string[]): string {
  return scope === 'photos' && !picked.length ? '先勾选照片' : ''
}
