import { createRouter, createWebHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Home2 from './pages/Home2.vue'
import Portfolio from './pages/Portfolio.vue'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import CelestialMap from './pages/CelestialMap.vue'
import Group from './pages/Group.vue'
import AlbumPreview from './pages/AlbumPreview.vue'
import AlbumWall from './pages/AlbumWall.vue'
import AlbumDetail from './pages/AlbumDetail.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // 画廊是应用首页；/home、/home2、/portfolio 保留为仅可通过地址访问的隐藏页面
    { path: '/', redirect: '/gallery' },
    { path: '/home', component: Home },
    // 新增一版可选 Home 设计：基于相机背面 UI 的 Home2 页面
    { path: '/home2', component: Home2 },
    // 作品集风格首页（与 Home2 并存，在设置中心切换）
    { path: '/portfolio', component: Portfolio },
    // 相册墙（导航里的“作品集”）与相册内页；/albums/loose 是散页
    { path: '/albums', component: AlbumWall },
    { path: '/albums/:id', component: AlbumDetail },
    { path: '/gallery', component: Gallery },
    { path: '/map', component: MapGlobe },
    { path: '/celestial', component: CelestialMap },
    { path: '/group', component: Group },
    // 相册内页的临时预览：相册接口完成前按 ?from=&to= 日期取一段照片，不在导航里
    { path: '/album-preview', component: AlbumPreview },
  ],
})
