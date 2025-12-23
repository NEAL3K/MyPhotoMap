import { createRouter, createWebHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Home2 from './pages/Home2.vue'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import CelestialMap from './pages/CelestialMap.vue'
import Group from './pages/Group.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/home2' },
    { path: '/home', component: Home },
    // 新增一版可选 Home 设计：基于相机背面 UI 的 Home2 页面
    { path: '/home2', component: Home2 },
    { path: '/gallery', component: Gallery },
    { path: '/map', component: MapGlobe },
    { path: '/celestial', component: CelestialMap },
    { path: '/group', component: Group },
  ],
})
