import { computed, ref, shallowRef, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import { ocr, useTextEvents, type Search } from './api'

type Found = { items: { photoId: string }[]; coverage: { total: number; searchable: number; outside: number }; switching: boolean; active?: string }

/** 画廊里的照片文字查找。范围由服务端按已授权的相册判断，这里只提交词，拿回命中的编号 */
export function useGalleryText() {
  const store = usePhotosStore()
  const query = ref('')
  const albums = shallowRef<Search['albums']>()
  const found = shallowRef<Found>()
  const busy = ref(false)
  const error = ref('')
  const active = computed(() => !!query.value)
  const ids = computed(() => new Set(found.value?.items.map(item => item.photoId)))
  let seq = 0

  async function load() {
    const mine = ++seq
    const check = () => {
      if (mine !== seq || store.writesInvalid) throw new Error(ui('无法确认照片仍在当前图库'))
    }
    busy.value = true
    error.value = ''
    try {
      const { databaseId } = store
      // 先确认有已授权的相册，再把词交出去
      const list = await ocr<Search['albums']>('albums', { databaseId }, check)
      const result = list.length && mine === seq ? await ocr<Found>('gallery', { databaseId, query: query.value }, check) : undefined
      if (mine !== seq) return
      albums.value = list
      found.value = result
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
    albums.value = found.value = undefined
  }
  function search(text: string) {
    clear()
    query.value = text
    void load()
  }
  watch(() => [store.databaseId, store.libraryRevision, store.writesInvalid], clear, { flush: 'sync' })
  useTextEvents(() => { if (active.value) void load() })
  return { query, albums, found, ids, busy, error, active, search, clear, retry: load }
}
export type GalleryTextSearch = ReturnType<typeof useGalleryText>
