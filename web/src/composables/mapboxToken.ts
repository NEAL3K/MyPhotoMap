/**
 * Mapbox 密钥全局共享状态：四处地图组件共用同一份结果，避免重复请求。
 * 运行时优先取后端 /api/config/mapbox-token（数据库优先，回退 server/.env）；
 * 后端未配置或请求失败时，再回退前端构建期 VITE_MAPBOX_TOKEN，保证开发环境不受影响。
 * 绝不把密钥原文写入日志。
 */
import { ref } from 'vue'

const envFallback = () => String(import.meta.env.VITE_MAPBOX_TOKEN ?? '').trim()

const token = ref('')
const loaded = ref(false)
let inflight: Promise<string> | null = null

export async function loadMapboxToken(force = false): Promise<string> {
  if (loaded.value && !force) return token.value
  if (inflight && !force) return inflight

  const run = (async () => {
    let next = envFallback()
    try {
      const res = await fetch('/api/config/mapbox-token', { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json().catch(() => null)
        const serverToken = typeof data?.token === 'string' ? data.token.trim() : ''
        if (serverToken) next = serverToken
      }
    } catch {
      // 后端不可用时静默回退 envFallback（无则为空），避免页面报错或白屏
    }
    token.value = next
    loaded.value = true
    return next
  })()

  inflight = run
  try {
    return await run
  } finally {
    if (inflight === run) inflight = null
  }
}

export function refreshMapboxToken(): Promise<string> {
  return loadMapboxToken(true)
}

export function useMapboxToken() {
  return {
    token,
    loaded,
    loadMapboxToken,
    refreshMapboxToken,
  }
}
