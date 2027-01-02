import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { awaitingReconnect } from '../../composables/appEvents'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import { ocr, useTextEvents } from './api'

/** coverage 按整个画廊算，unavailable 是没有画面、不能识别的 */
type Found = { items: { photoId: string }[]; coverage: { total: number; searchable: number; unavailable: number }; switching: boolean; active?: string }

/** 画廊里的照片文字查找。识别过的照片都能找，这里只提交词，拿回命中的编号 */
export function useGalleryText() {
  const store = usePhotosStore()
  const query = ref('')
  const found = shallowRef<Found>()
  const busy = ref(false)
  const error = ref('')
  const active = computed(() => !!query.value)
  /** 还没有识别结果的照片，与「已识别 N / M 张」的差额是同一批 */
  const unsearched = shallowRef<ReadonlySet<string>>(new Set())
  const showUnsearched = ref(false)
  const ids = computed(() => showUnsearched.value ? unsearched.value : new Set(found.value?.items.map(item => item.photoId)))
  const missing = computed(() => {
    const c = found.value?.coverage
    return c ? c.total - c.unavailable - c.searchable : 0
  })
  let seq = 0
  let controller: AbortController | undefined
  onUnmounted(clear)

  watch(showUnsearched, on => {
    if (on && missing.value && !unsearched.value.size) void load(true)
  })
  async function load(onlyMissing = false) {
    const reuse = onlyMissing && !busy.value && found.value
    controller?.abort()
    controller = new AbortController()
    const mine = ++seq
    const check = () => {
      if (mine !== seq || store.writesInvalid) throw new Error(ui('无法确认照片仍在当前图库'))
    }
    busy.value = true
    error.value = ''
    try {
      const { databaseId } = store
      const result = reuse || await ocr<Found>('gallery', { databaseId, query: query.value }, check, controller.signal)
      const { searchable, total, unavailable } = result.coverage
      const rest = mine === seq && showUnsearched.value && searchable < total - unavailable
        ? await ocr<{ items: { photoId: string; reason: string }[] }>('gallery', { databaseId, view: 'unsearched' }, check, controller.signal) : undefined
      if (mine !== seq) return
      found.value = result
      unsearched.value = new Set(rest?.items.filter(item => item.reason !== 'unavailable').map(item => item.photoId))
      if (!unsearched.value.size) showUnsearched.value = false
    } catch (e) {
      if (mine === seq) error.value = (e as Error).message
    } finally {
      if (mine === seq) busy.value = false
    }
  }
  function clear() {
    seq++
    controller?.abort()
    query.value = error.value = ''
    busy.value = false
    found.value = undefined
    unsearched.value = new Set()
    showUnsearched.value = false
  }
  function search(text: string) {
    clear()
    query.value = text
    void load()
  }
  watch(() => [store.databaseId, store.libraryRevision, store.mustVerify, awaitingReconnect.value], clear, { flush: 'sync' })
  useTextEvents(() => { if (active.value) void load() })
  return { query, found, ids, missing, showUnsearched, busy, error, active, search, clear, retry: () => load() }
}
export type GalleryTextSearch = ReturnType<typeof useGalleryText>
