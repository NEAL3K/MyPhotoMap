import { computed, shallowRef, watch } from 'vue'
import { parsePhotos, usePhotosStore, type Photo } from '../stores/photos'
import type { ViewPhoto } from '../utils/pickFolders'

type Scope = 'card' | 'filter' | 'track' | 'pick' | 'compare' | 'link'
async function fields(ids: string[], scope: Scope, database: string | null, signal?: AbortSignal): Promise<Photo[]> {
  const response = await fetch('/api/photos/fields', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, scope }),
  })
  if (!response.ok || response.headers.get('X-PhotoMap-Database') !== database) throw new Error('Photo fields unavailable')
  return response.json()
}

// 虚拟行同一帧挂载的卡片共用一次读取，滚出视口的待处理项直接跳过。
const waiting = new Set<Photo>()
const ready = new WeakMap<Photo, number>()
let running = false
async function fillCards(store: ReturnType<typeof usePhotosStore>) {
  if (running) return
  running = true
  try {
    while (waiting.size) {
      const revision = store.layoutRevision
      const batch = [...waiting].slice(0, 128)
      for (const p of batch) waiting.delete(p)
      const byId = new Map(batch.map(p => [p.id, p]))
      try {
        const rows = await fields([...byId.keys()], 'card', store.databaseId)
        if (revision !== store.layoutRevision) continue
        store.applyPhotoPatches(rows, byId)
        for (const row of rows) {
          const p = byId.get(row.id)
          if (p) ready.set(p, revision)
        }
      } catch { /* 占位图和标题失败不影响缩略图，重新进入视口可重试 */ }
    }
  } finally { running = false }
}
export function useCardFields(read: () => Photo) {
  const store = usePhotosStore()
  watch([read, () => store.layoutRevision], ([p, revision], _, cleanup) => {
    if (!p.layoutOnly || ready.get(p) === revision) return
    waiting.add(p)
    cleanup(() => waiting.delete(p))
    queueMicrotask(() => void fillCards(store))
  }, { immediate: true })
}

const hydrated = new WeakMap<Photo, Partial<Record<Scope, number>>>()
// 只补当前页面指定的成员和用途，不读取整张照片详情。
export function useFilterFields(read: () => Photo[], scope: Scope = 'filter') {
  const store = usePhotosStore()
  const loading = shallowRef(false)
  const failed = shallowRef(false)
  watch([read, () => store.layoutRevision], async ([items], _, cleanup) => {
    const controller = new AbortController()
    cleanup(() => controller.abort())
    const { signal } = controller
    const revision = store.layoutRevision
    const pending = items.filter(p => p.layoutOnly && hydrated.get(p)?.[scope] !== revision)
    failed.value = false
    loading.value = !!pending.length
    try {
      for (let i = 0; i < pending.length; i += 256) {
        const batch = new Map(pending.slice(i, i + 256).map(p => [p.id, p]))
        const rows = await fields([...batch.keys()], scope, store.databaseId, signal)
        // 照片可能在查询期间被删除，仍补齐其他成员，删除通知会更新成员列表。
        if (signal.aborted || store.layoutRevision !== revision) return
        store.applyPhotoPatches(rows, batch)
        for (const row of rows) {
          const p = batch.get(row.id)
          if (p) {
            hydrated.set(p, { ...hydrated.get(p), [scope]: revision })
          }
        }
      }
    } catch { if (!signal.aborted) failed.value = true }
    finally { if (!signal.aborted) loading.value = false }
  }, { immediate: true })
  return { loading, failed }
}

// 详情只属于当前查看器，不写回整库。照片变化时立即切断旧响应，标记等可编辑字段仍以 store 为准。
export function useViewerDetails(read: () => ViewPhoto | null) {
  const store = usePhotosStore()
  const detail = shallowRef<Photo>()
  const failed = shallowRef(false)
  let database: string | null = null
  watch([read, () => store.layoutRevision, () => store.databaseId, () => read()?.pickVersion], async ([p], _, cleanup) => {
    if (!p?.layoutOnly || database !== store.databaseId || detail.value?.id !== p.id ||
        detail.value?.pickVersion !== p.pickVersion) detail.value = undefined
    database = store.databaseId
    failed.value = false
    if (!p?.layoutOnly) return
    const controller = new AbortController()
    cleanup(() => controller.abort())
    try {
      const response = await fetch('/api/photos?ids=' + encodeURIComponent(p.id), { signal: controller.signal })
      if (!response.ok || response.headers.get('X-PhotoMap-Database') !== store.databaseId) throw new Error()
      const [row] = parsePhotos(await response.json())
      if (row?.id !== p.id || row.pickVersion !== p.pickVersion) throw new Error()
      if (!controller.signal.aborted) detail.value = row
    } catch { if (!controller.signal.aborted && !detail.value) failed.value = true }
  }, { immediate: true, flush: 'sync' })
  const photo = computed(() => {
    const p = read()
    return p && detail.value?.id === p.id ? { ...detail.value, ...p, exif: detail.value.exif } : p
  })
  return { photo, failed, pending: computed(() => read()?.layoutOnly && !detail.value && !failed.value) }
}
