import { onMounted, onUnmounted, shallowRef } from 'vue'
import { mutate } from '../utils/albumsApi'
import { useAppEvents } from './appEvents'

export type PickMode = 'raw' | 'jpeg' | 'both'
export type PickPhoto = { id: string; version?: string }
type Problem = { id: string; name: string; reason: string }
export type Preview = { files: { id: string; name: string; kind: string; fallback: boolean }[]; problems: Problem[] }
export type Result = { added: number; existing: number; problems: Problem[] }

export async function pickRequest<T>(action: 'preview' | 'put' | 'status', body?: unknown): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('未收到响应，请核对 picked 后重试'))
    }, action === 'preview' ? 10000 : 65000)
  })
  try {
    return await Promise.race([timeout, mutate<T>(action === 'status' ? 'GET' : 'POST',
      '/api/picks' + (action === 'preview' ? '/preview' : ''), body, controller.signal)])
  } finally { clearTimeout(timer) }
}

export function usePlaced() {
  const placed = shallowRef(new Map<string, string>())
  let seq = 0
  async function refreshPlaced() {
    const mine = ++seq
    try {
      const list = await pickRequest<{ id: string; kind: string }[]>('status')
      if (seq !== mine) return
      const byPhoto = new Map<string,string>()
      for (const f of list) byPhoto.set(f.id, byPhoto.has(f.id) ? 'RAW + JPEG' : f.kind)
      placed.value = byPhoto
    } catch { if (mine === seq) placed.value = new Map() }
  }
  useAppEvents(e => {
    if (e.type === 'picks-changed' || e.type === 'reconnected' || e.type === 'photos-changed' && !e.photos) void refreshPlaced()
  })
  onMounted(() => {
    void refreshPlaced()
    window.addEventListener('focus', refreshPlaced)
  })
  onUnmounted(() => { seq++; window.removeEventListener('focus', refreshPlaced) })
  return { placed, refreshPlaced }
}
