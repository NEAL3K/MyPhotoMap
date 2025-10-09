import { createRouter, createWebHistory } from 'vue-router'
import Gallery from './pages/Gallery.vue'
import MapGlobe from './pages/MapGlobe.vue'
import CelestialMap from './pages/CelestialMap.vue'
import Group from './pages/Group.vue'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: Gallery },
    { path: '/map', component: MapGlobe },
    { path: '/celestial', component: CelestialMap },
    { path: '/group', component: Group },
  ],
})
