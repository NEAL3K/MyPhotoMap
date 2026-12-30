import { onUnmounted } from 'vue'
import { subscribeTrashEvents, useAppEvents } from '../../composables/appEvents'
import { ui } from '../../composables/uiText'
import { mutate } from '../../utils/albumsApi'

export type Line = { original: string; text: string; box: number[]; hit: boolean }
export type TextPhoto = {
  lines: Line[] | null; retained: string[]; version: string; failure: string | null
  enabled: boolean; paused: boolean; switching: boolean; inScope: boolean; eager: boolean
}
export type Coverage = { total: number; analysed: number; pending: number; failed: number }
export type Search = {
  albums: { id: number; name: string }[]; ids: string[] | null; coverage: Coverage | null
  switching: boolean; active?: string
}
export type Plan = {
  task: 'ocr'; mode: 'eager' | 'on-demand' | 'off'; scopes: { kind: 'album'; albumId: number }[]
  model: { modelName: string } | null
}
export type Status = Plan & {
  status: 'running' | 'queued' | 'paused' | 'failed' | 'idle'
  coverage: Coverage; error: string | null
}
export const ocr = <T>(path: string, body: unknown, check?: () => void) =>
  mutate<T>(path === 'line' ? 'PUT' : 'POST', '/api/ocr/' + path, body, check)
export const ai = <T>(path: string, body?: unknown, check?: () => void) =>
  mutate<T>(path === 'status' ? 'GET' : path === 'plan' ? 'PUT' : 'POST', '/api/ai/' + path, body, check)
export async function task() {
  const status = (await ai<{ tasks: Status[] }>('status')).tasks.find(t => t.task === 'ocr')
  if (!status) throw new Error(ui('无法读取文字识别设置'))
  return status
}

export function manage() {
  const event = new CustomEvent('mpm-open-ai-settings', { cancelable: true, detail: { task: 'ocr' } })
  return window.dispatchEvent(event) ? ui('文字识别设置暂不可用') : ''
}
export function changed() {
  window.dispatchEvent(new Event('mpm-ai-changed'))
}
export function useTextEvents(refresh: () => void) {
  useAppEvents(refresh)
  const off = subscribeTrashEvents(refresh)
  window.addEventListener('mpm-ai-changed', refresh)
  onUnmounted(() => {
    off()
    window.removeEventListener('mpm-ai-changed', refresh)
  })
}
