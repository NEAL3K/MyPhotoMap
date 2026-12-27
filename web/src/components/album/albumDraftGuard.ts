import { ref } from 'vue'
import { filterSignature } from '../../utils/filterSummary'
import { InvalidPlaceScopeError, readGalleryFilter, type QueryRecord } from '../../utils/galleryFilterUrl'
import type { PhotoFilter } from '../../utils/suggestionsApi'

type Draft = { name: string; description: string; filter: PhotoFilter | null; busy: boolean }

/** 只拦截会因地点范围损坏而关闭建册窗的导航。开窗时带入的条件不算编辑。 */
export function useAlbumDraftGuard(initial: PhotoFilter, draft: () => Draft) {
  const initialSignature = filterSignature(initial)
  const confirmOpen = ref(false)
  let pending: ((leave: boolean) => void) | null = null

  function decide(leave: boolean) {
    confirmOpen.value = false
    pending?.(leave)
    pending = null
  }

  function beforeUpdate(query: QueryRecord) {
    // 新导航已取代前一次。让路由自行取消旧导航，避免两次回退、重复确认。
    if (pending) decide(true)
    if (!('pgs' in query) || !(readGalleryFilter(query) instanceof InvalidPlaceScopeError)) return true
    const { name, description, filter, busy } = draft()
    if (busy) return false
    if (!name && !description && filterSignature(filter) === initialSignature) return true
    confirmOpen.value = true
    return new Promise<boolean>(resolve => { pending = resolve })
  }

  return { confirmOpen, beforeUpdate, decide }
}
