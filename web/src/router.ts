import { createRouter, createWebHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import AlbumPreview from './pages/AlbumPreview.vue'
import Trash from './pages/Trash.vue'
import Compare from './pages/Compare.vue'
import AlbumWall from './pages/AlbumWall.vue'
import AlbumDetail from './pages/AlbumDetail.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // 画廊是应用首页；/home 保留为仅可通过地址访问的隐藏页面
    { path: '/', redirect: '/gallery' },
    { path: '/home', component: Home },
    // 相册墙（导航里的“相册”）与相册内页；/albums/loose 是散页
    { path: '/albums', component: AlbumWall },
    { path: '/albums/:id', component: AlbumDetail },
    { path: '/gallery', component: Gallery },
    // 垃圾桶审核页，从画廊右上角进入
    { path: '/gallery/trash', component: Trash },
    // 对照照片：找相同和相似的照片，从画廊工具栏进入；带 ?photo= 时从那张照片查找
    { path: '/gallery/compare', component: Compare },
    { path: '/map', component: MapGlobe },
    // 相册内页的临时预览：相册接口完成前按 ?from=&to= 日期取一段照片，不在导航里
    { path: '/album-preview', component: AlbumPreview },
  ],
})
