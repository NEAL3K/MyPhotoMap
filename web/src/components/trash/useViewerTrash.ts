import { ui } from '../../composables/uiText'
import type { NoticeAction } from '../../composables/useNotice'
import { computed, nextTick, onUnmounted, ref, watch, type Ref } from 'vue'
import type { Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import { showResult } from '../../composables/useNotice'
import { isSkipped, repeatedClick, rememberConfirm, type ConfirmChoice } from '../../composables/confirmSkip'
import { genie } from './genie'

const DRAG_THRESHOLD = 6
/** 拖到图标附近就算放在上面：四周多出的范围 */
const HIT_X = 16
const HIT_Y = 20

/**
 * 大图里的垃圾桶：放进去（点图标、按键、拖到图标上）、放回、撤销，和对应的动画。
 * review：审核页打开的大图，列表里全是垃圾桶里的照片，操作由页面提供
 */
export function useViewerTrash(o: {
  photo: Ref<Photo | null>
  photos: () => Photo[]
  index: Ref<number>
  review: () => boolean
  readOnly?: () => boolean
  isLow: Ref<boolean>
  isZoomed: Ref<boolean>
  frameRef: Ref<HTMLElement | null>
  select: (id: string) => void
  notify: (text: string, error?: boolean, action?: NoticeAction) => void
}) {
  const trash = useTrashStore()
  const canRef = ref<HTMLElement | null>(null)
  const inTrash = computed(() => !!o.photo.value && trash.has(o.photo.value.id))
  const asking = ref(false)
  // 从图标里出来的动画期间，先不显示照片本身
  const returning = ref(false)
  // 这次看图放进去的，按先后；离开大图就清空
  const done = ref<string[]>([])
  const canUndo = computed(() => !o.review() && done.value.some((id) => trash.has(id)))

  const shownImage = () =>
    o.frameRef.value?.querySelector<HTMLImageElement>('.base-img.loaded') ?? o.frameRef.value?.querySelector<HTMLImageElement>('.thumb-img') ?? null

  let putting = false
  /** 画廊大图右下角的垃圾桶图标和恢复按钮 */
  function toggle() {
    if (o.readOnly?.() || putting || (inTrash.value && isSkipped('trash.put') && repeatedClick('trash.put'))) return
    if (inTrash.value) void putBack()
    else ask()
  }

  function ask() {
    if (o.readOnly?.() || !o.photo.value || inTrash.value || o.review() || asking.value) return
    if (isSkipped('trash.put')) void put()
    else asking.value = true
  }

  async function put(animate = true, remember?: ConfirmChoice) {
    if (o.readOnly?.() || putting || (!asking.value && repeatedClick('trash.put'))) return
    asking.value = false
    const id = o.photo.value?.id
    if (!id || inTrash.value) return
    const img = shownImage()
    if (animate && !o.isLow.value && img && o.frameRef.value && canRef.value) void genie(img, o.frameRef.value.getBoundingClientRect(), canRef.value)
    putting = true
    const saving = trash.add({ ids: [id] })
    done.value = [...done.value.filter((x) => x !== id), id]
    // 下一张不在垃圾桶里的；后面没有了就停在这张
    const next = o.photos().slice(o.index.value + 1).find((p) => !trash.has(p.id))
    if (next) o.select(next.id)
    try {
      await saving
      showResult(ui('已放进垃圾桶'))
      await rememberConfirm(remember)
    } catch (e) {
      done.value = done.value.filter((x) => x !== id)
      showResult(ui('放进垃圾桶失败：{0}', (e as Error).message), true)
    } finally {
      putting = false
    }
  }

  async function putBack() {
    const id = o.photo.value?.id
    if (!id) return
    void comeBack(id)
    done.value = done.value.filter((x) => x !== id)
    try {
      const input = await trash.putBack([id])
      o.notify(ui('已恢复'), false, { label: ui('撤销'), run: async () => {
        try {
          if (o.readOnly?.()) return
          await trash.add(input)
          o.notify(ui('已撤销'))
        } catch (e) {
          o.notify(ui('撤销失败：{0}', (e as Error).message), true)
        }
      } })
    } catch (e) {
      o.notify(ui('恢复失败：{0}', (e as Error).message), true)
    }
  }

  async function undo() {
    const id = [...done.value].reverse().find((x) => trash.has(x))
    if (o.readOnly?.() || !id || o.review() || asking.value) return
    if (o.photos().some((p) => p.id === id)) {
      o.select(id)
      void comeBack(id)
    }
    await restore(id)
  }

  async function restore(id: string) {
    done.value = done.value.filter((x) => x !== id)
    try {
      await trash.putBack([id])
    } catch (e) {
      o.notify(ui('恢复失败：{0}', (e as Error).message), true)
    }
  }

  async function comeBack(id: string) {
    if (o.isLow.value) return
    returning.value = true
    try {
      await nextTick()
      // 清晰的那层稍等一下，来不及就用缩略图
      const until = performance.now() + 300
      const ready = () => o.frameRef.value?.querySelector<HTMLImageElement>('.base-img.loaded')
      while (!ready() && performance.now() < until) await new Promise((r) => requestAnimationFrame(r))
      const img = shownImage()
      if (o.photo.value?.id !== id || !img || !o.frameRef.value || !canRef.value) return
      await genie(img, o.frameRef.value.getBoundingClientRect(), canRef.value, true)
    } finally {
      returning.value = false
    }
  }

  // ---- 把照片拖到图标上。放大后拖动只移动画面 ----
  const dragging = ref(false)
  const over = ref(false)
  const ghost = ref<{ x: number; y: number; src: string; dropped: boolean } | null>(null)
  let start: { id: number; x: number; y: number } | null = null

  function onPointerDown(e: PointerEvent) {
    if (o.readOnly?.() || e.button !== 0 || e.pointerType === 'touch' || o.isZoomed.value || inTrash.value || o.review() || !o.photo.value || ghost.value) return
    start = { id: e.pointerId, x: e.clientX, y: e.clientY }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('keydown', onKey, true)
  }

  function onMove(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return
    if (!dragging.value) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return
      dragging.value = true
    }
    const r = canRef.value?.getBoundingClientRect()
    over.value = !!r && e.clientX > r.left - HIT_X && e.clientX < r.right + HIT_X && e.clientY > r.top - HIT_Y && e.clientY < r.bottom + HIT_Y
    ghost.value = { x: e.clientX, y: e.clientY, src: o.photo.value?.thumbnailUrl ?? '', dropped: false }
  }

  function onUp(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return
    const hit = dragging.value && over.value
    const last = ghost.value
    if (dragging.value) swallowClick()
    stop()
    if (!hit) return
    if (!isSkipped('trash.put')) return ask()
    // 已经拖到图标上了，缩进去就行，不再从原处吸一遍
    if (last && !o.isLow.value) {
      ghost.value = { ...last, dropped: true }
      setTimeout(() => (ghost.value = null), 180)
    }
    void put(false)
  }

  // 拖完松开鼠标的那次点击不算点了下面的按钮
  function swallowClick() {
    const block = (e: MouseEvent) => {
      e.stopPropagation()
      e.preventDefault()
    }
    window.addEventListener('click', block, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', block, true), 50)
  }

  function onKey(e: KeyboardEvent) {
    if (!dragging.value) return
    // 拖动中只认 Esc（取消），其他按键不换张、不关闭
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      swallowNextUp()
      stop()
    }
  }
  function swallowNextUp() {
    window.addEventListener('pointerup', swallowClick, { once: true })
  }

  function stop() {
    start = null
    dragging.value = over.value = false
    ghost.value = null
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', stop)
    window.removeEventListener('keydown', onKey, true)
  }

  watch(() => o.photo.value?.id, (id) => {
    asking.value = false
    if (start) stop()
    if (!id) done.value = []
  })
  watch(() => o.readOnly?.(), (blocked) => {
    if (!blocked) return
    asking.value = false
    if (start) stop()
  })
  onUnmounted(stop)

  return { trash, canRef, inTrash, asking, returning, canUndo, dragging, over, ghost, toggle, ask, put, undo, onPointerDown }
}
