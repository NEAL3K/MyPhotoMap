import { createRouter, createWebHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import AlbumPreview from './pages/AlbumPreview.vue'
import Trash from './pages/Trash.vue'
import Yearbooks from './pages/Yearbooks.vue'
import AlbumWall from './pages/AlbumWall.vue'
import AlbumDetail from './pages/AlbumDetail.vue'
import People from './pages/People.vue'
import Picks from './pages/Picks.vue'
import Compare from './pages/Compare.vue'
import Places from './pages/Places.vue'
import Library from './pages/Library.vue'
import { setNavigator } from './composables/settingsControl'

// 左侧导航由 App.vue 统一放，切换页面时不重画。没有导航的页面写 noNav
declare module 'vue-router' {
  interface RouteMeta { noNav?: boolean }
}

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // 画廊是应用首页；/home 保留为仅可通过地址访问的隐藏页面
    { path: '/', redirect: '/gallery' },
    { path: '/home', component: Home, meta: { noNav: true } },
    // 相册墙（导航里的“相册”）与相册内页；/albums/loose 是散页
    { path: '/albums', component: AlbumWall },
    { path: '/albums/:id', component: AlbumDetail },
    { path: '/gallery', component: Gallery },
    { path: '/people/:id(\\d+)?', component: People },
    { path: '/picks', component: Picks },
    { path: '/compare', component: Compare },
    { path: '/places', component: Places },
    { path: '/library', component: Library },
    // 兼容旧地址
    { path: '/gallery/picks', redirect: (to) => ({ path: '/picks', query: to.query }) },
    { path: '/gallery/compare', redirect: (to) => ({ path: '/compare', query: to.query }) },
    // 垃圾桶审核页，从画廊右上角进入
    { path: '/gallery/trash', component: Trash },
    { path: '/map', component: MapGlobe },
    { path: '/yearbook', component: Yearbooks },
    // 相册内页的临时预览：相册接口完成前按 ?from=&to= 日期取一段照片，不在导航里
    { path: '/album-preview', component: AlbumPreview },
  ],
})

setNavigator((to) => { void router.push(to) })
