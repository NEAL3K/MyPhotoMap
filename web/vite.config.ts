import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5175',
      '/image': 'http://localhost:5175',
      '/thumb': 'http://localhost:5175'
    }
  }
})

