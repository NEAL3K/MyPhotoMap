import { computed, onUnmounted, ref, shallowReactive, watch, type Ref } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import type { RecordEdit } from '../gallery/viewerHistory'
import { viewKey, type ViewPhoto } from '../../utils/pickFolders'

/** 打完停这么久再翻，看得到打了几星 */
const NEXT_DELAY = 320
const KEY = 'viewer-next-after-rating'

function read() {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}
// 所有大图共用
const nextAfter = ref(read())
function toggleNextAfter() {
  nextAfter.value = !nextAfter.value
  try { localStorage.setItem(KEY, nextAfter.value ? '1' : '0') } catch { /* 本次打开仍生效 */ }
}

/** 大图里打星，和「打完翻到下一张」 */
export function useViewerRating(o: {
  photo: Ref<ViewPhoto | null>
  record: RecordEdit
  readOnly: () => boolean
  /** 有确认框或弹层开着，它对着当前这张，不能翻走 */
  busy: () => boolean
  advance?: () => void
  notify: (text: string, error?: boolean) => void
}) {
  const store = usePhotosStore()
  // 正在保存的星级：点下去马上亮，存好以后看照片自己的
  const saving = shallowReactive(new Map<string, { n: number }>())
  const rating = computed(() => {
    const p = o.photo.value
    return p ? saving.get(p.id)?.n ?? p.rating ?? 0 : 0
  })

  let timer = 0
  function stay() {
    clearTimeout(timer)
    timer = 0
  }
  // 已经自己换了照片，或关掉了大图，就不再翻
  watch(() => o.photo.value && viewKey(o.photo.value), stay, { flush: 'sync' })
  onUnmounted(stay)

  /** n 为 0 时清除 */
  async function rate(n: number) {
    const p = o.photo.value
    if (!p || o.readOnly()) return
    stay()
    if (n && nextAfter.value && o.advance) {
      timer = window.setTimeout(() => {
        timer = 0
        if (!o.busy()) o.advance?.()
      }, NEXT_DELAY)
    }
    if (n === rating.value) return
    const mine = timer
    const entry = { n }
    saving.set(p.id, entry)
    try {
      const savingRating = store.setRating(p.id, n)
      o.record({ key: viewKey(p) }, savingRating, previous =>
        previous.length ? async () => !!(await store.setRatings(previous)).length : null)
      await savingRating
    } catch (e) {
      console.error('打星失败', e)
      if (mine === timer) stay()
      o.notify(ui('打星失败'), true)
    } finally {
      if (saving.get(p.id) === entry) saving.delete(p.id)
    }
  }

  return { rating, rate, stay, nextAfter, toggleNextAfter }
}
