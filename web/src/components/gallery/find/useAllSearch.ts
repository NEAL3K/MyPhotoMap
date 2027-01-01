import { computed, ref, shallowRef, watch } from 'vue'
import { ui } from '../../../composables/uiText'
import { usePhotosStore } from '../../../stores/photos'
import { mutate } from '../../../utils/albumsApi'
import { useTextEvents } from '../../ocr/api'

/** 两段结果，按显示的先后 */
export const PARTS = ['name', 'ocr'] as const
export type PartKey = typeof PARTS[number]

/** 综合搜索：文件名和文件夹、照片里识别出来的字一起找。只查本机数据库，不需要识别服务；筛选条件由画廊套用 */
export function useAllSearch() {
  const store = usePhotosStore()
  const query = ref('')
  const found = shallowRef<Record<PartKey, ReadonlySet<string>>>()
  const busy = ref(false)
  const error = ref('')
  const active = computed(() => !!query.value)
  /** 收起来的、已经展开全部的段 */
  const folded = ref(new Set<string>())
  const whole = ref(new Set<string>())
  let seq = 0

  async function load() {
    const mine = ++seq
    const check = () => {
      if (mine !== seq || store.writesInvalid) throw new Error(ui('无法确认照片仍在当前图库'))
    }
    busy.value = true
    error.value = ''
    try {
      const body = { query: query.value, databaseId: store.databaseId }
      const { names, texts } = await mutate<{ names: string[]; texts: string[] }>('POST', '/api/photos/search', body, check)
      if (mine === seq) found.value = { name: new Set(names), ocr: new Set(texts) }
    } catch (e) {
      if (mine === seq) error.value = (e as Error).message
    } finally {
      if (mine === seq) busy.value = false
    }
  }
  function clear() {
    seq++
    query.value = error.value = ''
    busy.value = false
    found.value = undefined
    folded.value = new Set()
    whole.value = new Set()
  }
  function search(text: string) {
    clear()
    query.value = text
    void load()
  }
  function toggle(set: typeof folded, key: string) {
    const next = new Set(set.value)
    if (!next.delete(key)) next.add(key)
    set.value = next
  }
  watch(() => [store.databaseId, store.libraryRevision, store.writesInvalid], clear, { flush: 'sync' })
  useTextEvents(() => { if (active.value) void load() })
  return { query, found, busy, error, active, folded, whole, search, clear, retry: load,
    fold: (key: string) => toggle(folded, key), showAll: (key: string) => toggle(whole, key) }
}

// 文件名筛选和搜图跟随照片版本更新，只有这两种搜索需要在手动刷新时另查一次。
export function refreshTextSearch(all: ReturnType<typeof useAllSearch>, text: import('../../ocr/useGalleryText').GalleryTextSearch) {
  if (all.active.value) void all.retry()
  else if (text.active.value) void text.retry()
}
