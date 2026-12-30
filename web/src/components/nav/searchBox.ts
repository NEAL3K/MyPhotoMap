import { ref } from 'vue'
import type { RouteLocationNormalized, Router } from 'vue-router'

/** 画面、照片文字、文件名。换页后保留上次选的类型 */
export type SearchKind = 'clip' | 'ocr' | 'name'
export const searchKind = ref<SearchKind>('clip')

export type GallerySearch = { kind: SearchKind; text: string } | { kind: 'image'; file: File } | { kind: 'filter' }

// 只交给这一次导航生成的路由对象，不进网址。文件名本来就是网址里的筛选条件，刷新后仍在。
const searches = new WeakMap<RouteLocationNormalized, { search: GallerySearch; from: string }>()

/** 在相册、足迹、垃圾桶提交的搜索：跳到画廊显示结果，并带上来处 */
export async function searchInGallery(router: Router, search: GallerySearch) {
  const start = router.currentRoute.value
  const remove = router.afterEach((to, previous, failure) => {
    if (!failure && previous === start && to.path === '/gallery') searches.set(to, { search, from: start.fullPath })
  })
  try { await router.push({ path: '/gallery', query: search.kind === 'name' ? { file: search.text } : {} }) }
  finally { remove() }
}

export function takeSearch(router: Router) {
  const route = router.currentRoute.value
  const value = searches.get(route)
  searches.delete(route)
  return value
}
