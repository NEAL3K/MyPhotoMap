import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { router } from './router'
import App from './App.vue'
import './styles.css'
import { observeLanguage } from './composables/uiText'
import { vTooltip } from './directives/tooltip'
import { initMotion } from './composables/motion'
import { initNightSky } from './composables/nightSky'
import { initColorMode } from './composables/colorMode'
import { prewarmIpGeo } from './utils/globeIntro'

// 在页面挂载前写入 <html data-motion>
initMotion()
initNightSky()
initColorMode()
// 静默预热 IP 定位，首次点进足迹页时缓存多半已就绪
prewarmIpGeo()

const stopLanguage = observeLanguage(document.documentElement)
if (import.meta.hot) import.meta.hot.dispose(stopLanguage)

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.directive('tooltip', vTooltip)
app.mount('#app')
