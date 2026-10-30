import { createRouter, createWebHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Home2 from './pages/Home2.vue'
import Portfolio from './pages/Portfolio.vue'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import CelestialMap from './pages/CelestialMap.vue'
import Group from './pages/Group.vue'
import { useMotion } from './composables/motion'
import { useHomeStyle } from './composables/homeStyle'
import { closeIris, releaseIris } from './composables/irisTransition'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // 根路径跟随设置中选择的首页风格
    { path: '/', redirect: () => useHomeStyle().homePath.value },
    { path: '/home', component: Home },
    // 新增一版可选 Home 设计：基于相机背面 UI 的 Home2 页面
    { path: '/home2', component: Home2 },
    // 作品集风格首页（与 Home2 并存，在设置中心切换）
    { path: '/portfolio', component: Portfolio },
    { path: '/gallery', component: Gallery },
    { path: '/map', component: MapGlobe },
    { path: '/celestial', component: CelestialMap },
    { path: '/group', component: Group },
  ],
})

router.beforeEach(async (to, from) => {
  // 站内切换到画廊：先在旧页面上极速闭合光圈，再切换路由
  if (to.path === '/gallery' && from.matched.length > 0 && from.path !== '/gallery' && !useMotion().isLow.value) {
    await closeIris()
  }
})
router.afterEach((_to, _from, failure) => {
  if (failure) releaseIris()
})
