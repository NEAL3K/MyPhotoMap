import { ui } from '../../composables/uiText'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { usePhotosStore } from '../../stores/photos'
import { transientReadError } from '../../utils/photoSync'
import { cleanFilter, isFilterEmpty } from '../../utils/filterSummary'
import { fetchAlbumFacets, isReadDenied, queryPhotoIds, type AlbumFacetsResult, type PhotoFilter } from '../../utils/suggestionsApi'

type Source = Pick<ReturnType<typeof usePhotosStore>, 'items' | 'version' | 'writesInvalid' | 'refreshing' | 'databaseId' | 'libraryRevision' | 'invalidateLibrary' | 'reload'>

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
  const available = computed(() => !store.writesInvalid && !store.refreshing)
  const photos = computed(() => store.items)
  const query = latestRequest()
  const counts = latestRequest()
  const filterLoading = ref(false)
  const filterError = ref('')
  const facets = shallowRef<AlbumFacetsResult | null>(null)
  const facetsLoading = ref(false)
  const facetsError = ref('')

  // 'all' 只由无条件状态进入。网址带条件的首屏、失效和失败时都不允许回退到全库。
  // 只有同一次条件的暂时性错误能保留匹配，换条件时旧结果只用于等候画面。
  const shown = shallowRef<'all' | Set<string> | null>(null)
  const displayPhotos = computed(() => {
    const ids = shown.value
    if (!ids) return []
    return ids === 'all' ? photos.value : photos.value.filter(p => ids.has(p.id))
  })
  const locked = computed(() => !available.value || filterLoading.value || !!filterError.value || shown.value === null)
  const zero = computed(() => !locked.value && hasActiveFilter.value && photos.value.length > 0 &&
    displayPhotos.value.length === 0 && !facetsLoading.value)

  function denied(e: unknown) {
    if (!isReadDenied(e)) return false
    store.invalidateLibrary()
    return true
  }

  function ensureFacets(delay = 150) {
    if (!available.value || !photos.value.length) return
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

  let matchedFilter: PhotoFilter | null = null
  let catchingUp = false
  function update(delay: number) {
    query.cancel()
    counts.cancel()
    filterError.value = facetsError.value = ''
    filterLoading.value = facetsLoading.value = false
    if (!available.value) return
    if (!photos.value.length) {
      shown.value = null
      facets.value = null
      return
    }
    if (!hasActiveFilter.value) {
      matchedFilter = null
      shown.value = 'all'
    } else {
      filterLoading.value = true
      query.schedule(delay, async (signal) => {
        try {
          const result = await queryPhotoIds(cleanFilter(activeFilter.value), signal)
          if (signal.aborted) return
          if (!Array.isArray(result?.ids) || result.ids.length !== result.total ||
            result.ids.some(id => typeof id !== 'string' || !id)) {
            throw new Error(ui('筛选失败'))
          }
          const ids = new Set(result.ids)
          if (ids.size !== result.total) throw new Error(ui('筛选失败'))
          matchedFilter = activeFilter.value
          shown.value = ids
          // 扫描写入可能早于任务结束通知。先显示已读到的交集，只主动补读一次，
          // 仍有差额则等后续任务通知，避免查询和整库读取相互触发。
          if (displayPhotos.value.length === result.total) catchingUp = false
          else if (!catchingUp) {
            catchingUp = true
            store.reload()
            return
          } else if (!displayPhotos.value.length) {
            filterError.value = ui('未能更新筛选结果，暂时只能浏览')
          }
        } catch (e) {
          if (signal.aborted || denied(e)) return
          if (matchedFilter !== activeFilter.value || !transientReadError(e)) shown.value = null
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
    catchingUp = false
    viewerPhotoId.value = null
    activeFilter.value = cleanFilter(next)
    update(immediate ? 0 : 120)
  }

  // 首次加载保留网址条件。清库后同号组不再代表原地点，先撤去组号再查新库。
  watch(() => store.databaseId, (id, previous) => {
    if (previous && id && activeFilter.value.placeGroupIds?.length) {
      changeFilter({ ...activeFilter.value, placeGroupIds: undefined }, true)
    }
  }, { flush: 'sync' })

  // 整库失效才撤掉旧画面。普通重读保留同库卡片和查看器，等成功后再换结果。
  watch(() => store.libraryRevision, () => {
    deferred = catchingUp = false
    matchedFilter = null
    shown.value = null
    facets.value = null
    viewerPhotoId.value = null
    update(0)
  }, { flush: 'sync' })
  watch([() => store.version, available], () => {
    if (available.value && viewerPhotoId.value && photos.value.some(p => p.id === viewerPhotoId.value)) {
      deferred = true
      counts.cancel()
      facetsLoading.value = false
      return
    }
    if (available.value) viewerPhotoId.value = null
    deferred = false
    update(0)
  }, { flush: 'sync' })
  watch(viewerPhotoId, id => {
    if (id || !deferred) return
    deferred = false
    update(0)
  }, { flush: 'sync' })
  update(0)

  return {
    retry: () => catchingUp ? store.reload() : update(0),
    available, photos, activeFilter, hasActiveFilter, viewerPhotoId, displayPhotos, locked, zero,
    filterLoading, filterError, facets, facetsLoading, facetsError, ensureFacets, changeFilter,
  }
}
