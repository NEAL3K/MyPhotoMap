import { createRouter, createWebHistory } from 'vue-router'
import Home from './pages/Home.vue'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import CelestialMap from './pages/CelestialMap.vue'
import Group from './pages/Group.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/home' },
    { path: '/home', component: Home },
    { path: '/gallery', component: Gallery },
    { path: '/map', component: MapGlobe },
    { path: '/celestial', component: CelestialMap },
    { path: '/group', component: Group },
  ],
})
