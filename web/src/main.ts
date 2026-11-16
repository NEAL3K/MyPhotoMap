import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { router } from './router'
import App from './App.vue'
import './styles.css'
import { vTooltip } from './directives/tooltip'
import { initMotion } from './composables/motion'
import { initNightSky } from './composables/nightSky'
import { initColorMode } from './composables/colorMode'

// 在页面挂载前写入 <html data-motion>
initMotion()
initNightSky()
initColorMode()

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.directive('tooltip', vTooltip)
app.mount('#app')
