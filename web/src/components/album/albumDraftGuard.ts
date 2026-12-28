import { onScopeDispose, ref } from 'vue'
import type { Router } from 'vue-router'
import { filterSignature } from '../../utils/filterSummary'
import { InvalidPlaceScopeError, readGalleryFilter, type QueryRecord } from '../../utils/galleryFilterUrl'
import type { PhotoFilter } from '../../utils/suggestionsApi'

type Draft = { name: string; description: string; filter: PhotoFilter | null; busy: boolean }

function invalid(query: QueryRecord) {
  return 'pgs' in query && readGalleryFilter(query) instanceof InvalidPlaceScopeError
}

// popstate 到达时地址栏已经移动，路由守卫还在等待。取消导航只能撤回最后一次移动，
// 而且手动追加片段的两项可以共用 position。优先用浏览器真实下标，其余历史累计位移。
function trackSource(router: Router, signature: string) {
  const history = router.options.history
  const navigation = (globalThis as { navigation?: { currentEntry?: NavigationHistoryEntry } }).navigation
  let source = router.currentRoute.value
  let entry = navigation?.currentEntry
  let offset: number | null = 0
  const blocked = ref(false)
  const unlisten = history.listen((to, _, { delta }) => {
    offset = delta && offset != null ? offset + delta : null
    blocked.value = invalid(router.resolve(to).query)
  })
  const unregister = router.afterEach((to, _, failure) => {
    if (failure) return
    const filter = readGalleryFilter(to.query)
    blocked.value = filter instanceof InvalidPlaceScopeError
    // 画廊可能在开窗后才把防抖中的条件写进网址。
    if (!(filter instanceof InvalidPlaceScopeError) && filterSignature(filter) === signature) {
      source = to
      entry = navigation?.currentEntry
      offset = 0
    }
  })
  onScopeDispose(() => { unlisten(); unregister() })

  function restore() {
    const current = navigation?.currentEntry
    let steps = -(offset ?? 0)
    if (entry && current) steps = entry.index < 0 ? 0 : entry.index - current.index
    if (steps) router.go(steps)
    // 来源已被新历史截掉，或旧浏览器无法判断片段方向时，不猜前后或调用 go(0) 刷新。
    else void router.replace({ path: source.path, query: source.query, hash: source.hash, force: true })
  }

  return { blocked, restore }
}

/** 只拦截会因地点范围损坏而关闭建册窗的导航。开窗时带入的条件不算编辑。 */
export function useAlbumDraftGuard(initial: PhotoFilter, draft: () => Draft, router?: Router) {
  const initialSignature = filterSignature(initial)
  const source = router && trackSource(router, initialSignature)
  const confirmOpen = ref(false)
  let pending: ((leave: boolean) => void) | null = null
  let restoring = false

  function settle(leave: boolean) {
    restoring = false
    confirmOpen.value = false
    pending?.(leave)
    pending = null
  }
  if (router) onScopeDispose(() => settle(true))

  function decide(leave: boolean) {
    if (restoring || !pending) return
    if (leave || !source?.blocked.value) return settle(leave)
    // 保持下层窗口停用，等回到来源的导航接管旧导航，避免路由再自动回退一次。
    restoring = true
    source.restore()
  }

  function beforeUpdate(query: QueryRecord) {
    // 新导航已取代前一次。让路由自行取消旧导航，避免两次回退、重复确认。
    if (pending) settle(true)
    if (!invalid(query)) return true
    const { name, description, filter, busy } = draft()
    if (busy) return false
    if (!name && !description && filterSignature(filter) === initialSignature) return true
    confirmOpen.value = true
    return new Promise<boolean>(resolve => { pending = resolve })
  }

  return { confirmOpen, beforeUpdate, decide, blocked: source?.blocked ?? ref(false) }
}
