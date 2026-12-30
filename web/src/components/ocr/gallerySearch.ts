import type { RouteLocationNormalized, Router } from 'vue-router'

type Library = { databaseId: string | null; libraryRevision: number; writesInvalid: boolean }

// 只交给这一次导航生成的路由对象。刷新、前进或手动打开同一个地址都没有这个词。
const searches = new WeakMap<RouteLocationNormalized, { query: string; databaseId: string | null; revision: number }>()

export async function openAlbumSearch(router: Router, store: Library, albumId: number, query: string, current: () => boolean) {
  const path = '/albums/' + albumId
  const from = router.currentRoute.value
  const intent = { query, databaseId: store.databaseId, revision: store.libraryRevision }
  const remove = router.afterEach((to, previous, failure) => {
    if (!failure && previous === from && to.path === path && current()) searches.set(to, intent)
  })
  try { await router.push(path) }
  finally { remove() }
}

export function takeAlbumSearch(route: RouteLocationNormalized, store: Library) {
  const intent = searches.get(route)
  searches.delete(route)
  if (intent && !store.writesInvalid && intent.databaseId === store.databaseId && intent.revision === store.libraryRevision) {
    return intent.query
  }
}
