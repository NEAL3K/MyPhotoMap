import { computed, ref, watch, type Ref } from 'vue'
import type { PhotoExif } from '../stores/photos'

const KEY = 'viewer-focus-mark'
function read() {
  try { return localStorage.getItem(KEY) !== '0' } catch { return true }
}

export const showFocusMark = ref(read())

export function setShowFocusMark(on: boolean) {
  showFocusMark.value = on
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* 本次打开仍生效 */ }
}

/** 拖动或滚轮缩放会退出对焦视图（下次按 F 重新对准），记号则一直留到还原或换张。 */
export function useFocusMark(point: Ref<PhotoExif['FocusPoint'] | null>, focusView: Ref<boolean>, isZoomed: Ref<boolean>) {
  const fromFocus = ref(false)
  watch([focusView, isZoomed], ([focused, zoomed]) => {
    if (!zoomed) fromFocus.value = false
    else if (focused) fromFocus.value = true
  }, { flush: 'sync' })

  const markStyle = computed(() => {
    const p = point.value
    if (!fromFocus.value || !showFocusMark.value || !p) return null
    // 靠近边缘时，放大的区域会往图内挪，记号仍指向相机记录的原位置。
    return { left: `${p.x * 100}%`, top: `${p.y * 100}%` }
  })
  return { fromFocus, markStyle }
}
