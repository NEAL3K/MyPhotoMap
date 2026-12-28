import { ui } from '../../composables/uiText'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { usePhotosStore } from '../../stores/photos'
import { cleanFilter, isFilterEmpty } from '../../utils/filterSummary'
import { fetchAlbumFacets, isReadDenied, queryPhotoIds, type AlbumFacetsResult, type PhotoFilter } from '../../utils/suggestionsApi'

type Source = Pick<ReturnType<typeof usePhotosStore>, 'items' | 'version' | 'listState' | 'invalidateList'>

// 防抖从输入变化时就作废上一轮。即使请求已发出、服务端忽略取消，也不能提交过期的结果或错误。
function latestRequest() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: AbortController | undefined
  function cancel() {
    clearTimeout(timer)
    current?.abort()
    current = undefined
  }
  onScopeDispose(cancel)
  function schedule(delay: number, run: (signal: AbortSignal) => Promise<void>) {
    cancel()
    const controller = new AbortController()
    current = controller
    timer = setTimeout(() => void run(controller.signal), delay)
  }
  return { schedule, cancel }
}

/** 画廊的查询与分面共用同一份条件。只保存服务端给的 id，等候期间原画面与可操作的结果分开。 */
export function useGalleryResults(store: Source, initial: PhotoFilter, barVisible: () => boolean) {
  const activeFilter = ref(initial)
  const hasActiveFilter = computed(() => !isFilterEmpty(activeFilter.value))
  const viewerPhotoId = ref<string | null>(null)
  const available = computed(() => store.listState === 'ready')
  const photos = computed(() => available.value ? store.items : [])
  const query = latestRequest()
  const counts = latestRequest()
  const filterLoading = ref(false)
  const filterError = ref('')
  const facets = shallowRef<AlbumFacetsResult | null>(null)
  const facetsLoading = ref(false)
  const facetsError = ref('')

  // 'all' 只由无条件状态进入。网址带条件的首屏、失效和失败时都不允许回退到全库。
  const shown = shallowRef<'all' | Set<string> | null>(null)
  const displayPhotos = computed(() => {
    const ids = shown.value
    if (!ids) return []
    return ids === 'all' ? photos.value : photos.value.filter(p => ids.has(p.id))
  })
  const locked = computed(() => !available.value || filterLoading.value || shown.value === null)
  const zero = computed(() => !locked.value && hasActiveFilter.value && photos.value.length > 0 &&
    displayPhotos.value.length === 0 && !facetsLoading.value)

  function denied(e: unknown) {
    if (!isReadDenied(e)) return false
    store.invalidateList('failed')
    return true
  }

  function ensureFacets(delay = 150) {
    if (!photos.value.length) return
    facetsLoading.value = true
    facetsError.value = ''
    counts.schedule(delay, async (signal) => {
      try {
        const result = await fetchAlbumFacets(cleanFilter(activeFilter.value), signal)
        if (signal.aborted) return
        facets.value = result
      } catch (e) {
        if (signal.aborted || denied(e)) return
        facets.value = null
        facetsError.value = (e instanceof Error && e.message) || ui('读取可选条件失败')
      }
      facetsLoading.value = false
    })
  }

  function update(delay: number) {
    query.cancel()
    counts.cancel()
    filterError.value = facetsError.value = ''
    filterLoading.value = facetsLoading.value = false
    if (!photos.value.length) {
      shown.value = null
      facets.value = null
      return
    }
    if (!hasActiveFilter.value) {
      shown.value = 'all'
    } else {
      filterLoading.value = true
      query.schedule(delay, async (signal) => {
        try {
          const result = await queryPhotoIds(cleanFilter(activeFilter.value), signal)
          if (signal.aborted) return
          if (!Array.isArray(result.ids) || result.ids.length !== result.total) throw new Error(ui('筛选失败'))
          shown.value = new Set(result.ids)
          // 无分页查询的结果应全部存在于当前列表。整库通知可能晚于查询到达，不能把缺失当成零命中。
          if (displayPhotos.value.length !== result.total) {
            store.invalidateList('failed')
            return
          }
        } catch (e) {
          if (signal.aborted || denied(e)) return
          shown.value = null
          filterError.value = (e instanceof Error && e.message) || ui('筛选失败')
        }
        filterLoading.value = false
      })
    }
    // 同库编辑时保留已展开的选项，避免正在操作的面板收缩。新结果返回前不使用旧的放宽建议。
    if (barVisible() || hasActiveFilter.value) ensureFacets(delay ? 150 : 0)
    else facets.value = null
  }

  let deferred = false
  function changeFilter(next: PhotoFilter, immediate = false) {
    deferred = false
    viewerPhotoId.value = null
    activeFilter.value = cleanFilter(next)
    update(immediate ? 0 : 120)
  }

  // 原地改标记、地名时沿用查看器的现有顺序，退出再刷新。整体读取或失效则不能沿用旧列表。
  watch([() => store.items, () => store.version, () => store.listState], ([items, , state], [previous]) => {
    if (viewerPhotoId.value && !locked.value && state === 'ready' && items === previous) {
      deferred = true
      counts.cancel()
      facetsLoading.value = false
      return
    }
    deferred = false
    if (state !== 'ready') viewerPhotoId.value = null
    shown.value = null
    facets.value = null
    update(0)
  }, { flush: 'sync' })
  watch(viewerPhotoId, id => {
    if (id || !deferred) return
    deferred = false
    shown.value = null
    facets.value = null
    update(0)
  }, { flush: 'sync' })
  update(0)

  return {
    available, photos, activeFilter, hasActiveFilter, viewerPhotoId, displayPhotos, locked, zero,
    filterLoading, filterError, facets, facetsLoading, facetsError, ensureFacets, changeFilter,
  }
}
