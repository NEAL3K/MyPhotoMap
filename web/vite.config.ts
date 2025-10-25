import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5175',
      '/image': 'http://localhost:5175',
      '/thumb': 'http://localhost:5175',
      '/local-image': 'http://localhost:5175',
      // WebSocket 代理配置
      '/ws': {
        target: 'ws://localhost:5175',
        ws: true,  // 启用 WebSocket 代理
        changeOrigin: true
      }
    }
  }
})

