import { onUnmounted, ref, watch, type Ref } from 'vue'
import { ui } from '../../composables/uiText'
import { liveVideoError } from '../../utils/liveVideo'

const SOUND_KEY = 'live-sound'
/** 按住这么久才播放 */
const HOLD_MS = 260
/** 按住时移动超过这么多算拖动，和拖到垃圾桶用同一个距离 */
const MOVE_PX = 6
/** 停下后视频淡出的时间，与样式里的一致 */
const FADE_MS = 260

function readSound() {
  try { return localStorage.getItem(SOUND_KEY) === '1' } catch { return false }
}
// 所有大图共用
const sound = ref(readSound())
function toggleSound() {
  sound.value = !sound.value
  try { localStorage.setItem(SOUND_KEY, sound.value ? '1' : '0') } catch { /* 只在这次有效 */ }
}

/** 大图里播放实况照片：点按钮或按键播放一次，按住照片时播放、松开就停。liveId 是当前这张实况照片，不是实况照片时为 null */
export function useLivePlay(o: { liveId: Ref<string | null>; onError: (text: string) => void }) {
  /** 挂着的视频，淡出期间还在 */
  const clip = ref<{ id: string; n: number } | null>(null)
  const playing = ref(false)
  /** 已经有画面，可以盖住照片 */
  const shown = ref(false)
  const player = ref<{ el: HTMLVideoElement | null; pause: () => void } | null>(null)
  let n = 0
  let fade = 0

  function play() {
    const id = o.liveId.value
    if (!id) return
    stop(true)
    clip.value = { id, n: ++n }
    playing.value = true
  }

  /** now：立即拿掉，不淡出 */
  function stop(now = false) {
    clearTimeout(fade)
    player.value?.pause()
    playing.value = shown.value = false
    if (now) clip.value = null
    else fade = window.setTimeout(() => { clip.value = null }, FADE_MS)
  }

  const toggle = () => (playing.value ? stop() : play())
  function onPlaying() {
    if (playing.value) shown.value = true
  }
  async function onFail() {
    const id = clip.value?.id
    if (!id || !playing.value) return
    stop(true)
    const reason = await liveVideoError(id)
    if (o.liveId.value === id) o.onError(ui('播放失败：{0}', reason))
  }

  // ---- 按住照片 ----
  interface Hold { id: number; x: number; y: number; timer: number; on: boolean }
  let hold: Hold | null = null
  let heldAt = -Infinity

  function onPointerDown(e: PointerEvent) {
    // 只认照片本身，不认叠在上面的文字和人脸框
    if (e.button !== 0 || !o.liveId.value || !(e.target instanceof HTMLImageElement)) return
    release()
    const h: Hold = hold = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, timer: window.setTimeout(() => {
      h.on = true
      play()
    }, HOLD_MS) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', release)
    window.addEventListener('blur', release)
  }
  function onMove(e: PointerEvent) {
    if (hold && e.pointerId === hold.id && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > MOVE_PX) release()
  }
  function onUp(e: PointerEvent) {
    if (hold?.id !== e.pointerId) return
    if (hold.on) {
      heldAt = performance.now()
      swallowClick()
    }
    release()
  }
  function release() {
    if (!hold) return
    clearTimeout(hold.timer)
    if (hold.on) stop()
    hold = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', release)
    window.removeEventListener('blur', release)
  }
  // 松开后的那次点击不算点了照片
  function swallowClick() {
    const block = (e: MouseEvent) => {
      e.stopPropagation()
      e.preventDefault()
    }
    window.addEventListener('click', block, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', block, true), 50)
  }
  /** 刚按住播放过，紧接着的一次点击会和它凑成双击 */
  const justHeld = () => performance.now() - heldAt < 500

  watch(o.liveId, () => {
    release()
    stop(true)
  }, { flush: 'sync' })
  onUnmounted(() => {
    release()
    stop(true)
  })

  return { clip, playing, shown, player, sound, toggle, toggleSound, onPlaying, onFail, onEnded: () => stop(), onPointerDown, justHeld }
}
