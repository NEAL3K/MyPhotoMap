import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { router } from './router'
import App from './App.vue'
import './styles.css'
import { initMotion } from './composables/motion'

// 在页面挂载前写入 <html data-motion>
initMotion()

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')
