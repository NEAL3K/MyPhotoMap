import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import { dayNightBootScript } from './src/utils/dayNight'

// 多个 worktree 并行开发时用环境变量换端口：WEB_PORT 是本前端端口，API_PORT 是要代理到的后端端口（后端用 PORT 指定）
function envPort(name: string, fallback: number): number {
  const n = Number(process.env[name])
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : fallback
}

const webPort = envPort('WEB_PORT', 5173)
const apiPort = envPort('API_PORT', 5175)
const api = `http://127.0.0.1:${apiPort}`

// 打开页面时应用脚本还没加载，这段内联脚本先按同一套规则定好日间 / 夜间；
// color-scheme 让样式加载前的空白页在夜间也是深色
const dayNightBoot: Plugin = {
  name: 'day-night-boot',
  transformIndexHtml: () => [
    { tag: 'script', children: dayNightBootScript(), injectTo: 'head-prepend' },
    { tag: 'style', children: 'html.dark{color-scheme:dark}', injectTo: 'head-prepend' },
  ],
}

export default defineConfig({
  plugins: [vue(), dayNightBoot],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    port: webPort,
    proxy: {
      '/api': api,
      '/image': api,
      '/thumb': api,
      '/mini-thumb': api,
      '/screen': api,
      '/preview': api,
      '/local-image': api,
      // WebSocket 代理配置
      '/ws': {
        target: `ws://127.0.0.1:${apiPort}`,
        ws: true,  // 启用 WebSocket 代理
        changeOrigin: true
      }
    }
  }
})
