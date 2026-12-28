import { watch } from 'vue'
import type { PlaceGroup, PlaceGroupSummary, usePhotosStore } from '../../../stores/photos'

type Store = Pick<ReturnType<typeof usePhotosStore>, 'placeLookup' | 'fetchPlaceGroup'>

// 列表和详情的读取可能早于一次查询完成。只重读本地库，不重发地图请求。
export async function readAfterLookup<T>(store: Store, read: () => Promise<T>, active: () => boolean) {
  let before
  let value: T
  do {
    before = store.placeLookup
    value = await read()
  } while (active() && before !== store.placeLookup)
  return value
}

// 对话框接管查询完成通知，发起查询的面板即使已经卸载也能刷新左栏。
// 切库可能复用组号，只读当前库，核对本次打开的列表行和代表照片，不回放旧查询结果。
export function watchPlaceLookups(store: Store, row: (id: number) => PlaceGroupSummary | undefined,
  update: (group: PlaceGroup) => void) {
  const pending = new WeakMap<PlaceGroupSummary, object>()
  watch(() => store.placeLookup, async (lookup) => {
    if (!lookup || lookup.applied) return
    const { id } = lookup
    const old = row(id)
    if (!old) return
    pending.set(old, lookup)
    const fresh = await store.fetchPlaceGroup(id).catch(() => null)
    if (pending.get(old) !== lookup || row(id) !== old) return
    if (fresh?.id === id && fresh.photos?.some(p => p.id === old.firstPhotoId)) update(fresh)
  }, { flush: 'sync' })
}
