import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { router } from './router'
import App from './App.vue'
import './styles.css'
import { initMotion } from './composables/motion'
import { initNightSky } from './composables/nightSky'

// 在页面挂载前写入 <html data-motion>
initMotion()
initNightSky()

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')
