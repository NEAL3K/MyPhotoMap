import { onUnmounted } from 'vue'
import { subscribeTrashEvents, useAppEvents } from '../../composables/appEvents'
import { mutate } from '../../utils/albumsApi'

export type Line = { original: string; text: string; box: number[]; hit: boolean }
export type TextPhoto = {
  lines: Line[] | null; retained: string[]; version: string; failure: string | null
  /** 有没有能用来识别的模型 */
  ready: boolean; switching: boolean
}
export const ocr = <T>(path: string, body: unknown, check?: () => void, signal?: AbortSignal) =>
  mutate<T>(path === 'line' ? 'PUT' : 'POST', '/api/ocr/' + path, body, check, signal)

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
