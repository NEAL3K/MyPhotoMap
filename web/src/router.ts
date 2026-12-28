import { createRouter, createWebHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import AlbumPreview from './pages/AlbumPreview.vue'
import Trash from './pages/Trash.vue'
import People from './pages/People.vue'
import Person from './pages/Person.vue'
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
    // 人物：逐组确认；单个人物的照片。从左下角设置进入，不属于顶栏的任何一项
    { path: '/people', component: People, meta: { nav: false } },
    { path: '/people/:id(\\d+)', component: Person, meta: { nav: false } },
    { path: '/map', component: MapGlobe },
    // 相册内页的临时预览：相册接口完成前按 ?from=&to= 日期取一段照片，不在导航里
    { path: '/album-preview', component: AlbumPreview },
  ],
})
