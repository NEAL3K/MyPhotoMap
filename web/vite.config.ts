import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:5175',
      '/image': 'http://127.0.0.1:5175',
      '/thumb': 'http://127.0.0.1:5175',
      '/local-image': 'http://127.0.0.1:5175',
      // WebSocket 代理配置
      '/ws': {
        target: 'ws://127.0.0.1:5175',
        ws: true,  // 启用 WebSocket 代理
        changeOrigin: true
      }
    }
  }
})

