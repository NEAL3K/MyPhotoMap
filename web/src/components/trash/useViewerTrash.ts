import { ui } from '../../composables/uiText'
import type { Notice, NoticeAction } from '../../composables/useNotice'
import { computed, nextTick, onUnmounted, ref, watch, type Ref } from 'vue'
import { viewKey, type ViewPhoto } from '../../utils/pickFolders'
import type { RecordEdit } from '../gallery/viewerHistory'
import { type TrashInput, useTrashStore } from '../../stores/trash'
import { showResult } from '../../composables/useNotice'
import { displayError } from '../../locales/errors'
import { isSkipped, repeatedClick, rememberConfirm, type ConfirmChoice } from '../../composables/confirmSkip'
import { genie } from './genie'
import { chooseFiles } from './chooseFiles'
import { blockedText, isPair, putTail, switchFiles, type TrashFiles } from '../../utils/trashFiles'

// 从普通大图、对照和垃圾桶审核大图恢复时，按服务端实际移出的文件和原顺序撤销。
export function recordRestore(record: RecordEdit, key: string, saving: Promise<TrashInput>) {
  const trash = useTrashStore()
  return record({ key }, saving, input =>
    input.ids.length ? async () => (await trash.add(input)).added.includes(input.ids[0]) : null)
}

const DRAG_THRESHOLD = 6
/** 拖到图标附近就算放在上面：四周多出的范围 */
const HIT_X = 16
const HIT_Y = 20

/**
 * 大图里的垃圾桶：放进去（点图标、按键、拖到图标上）、放回、撤销，和对应的动画。
 * review：审核页打开的大图，列表里全是垃圾桶里的照片，操作由页面提供
 */
export function useViewerTrash(o: {
  photo: Ref<ViewPhoto | null>
  record: RecordEdit
  /** 只有对照有左右两边。普通大图按原列表往后翻。 */
  compare?: (id: string) => void
  photos?: () => ViewPhoto[]
  index?: Ref<number>
  review?: () => boolean
  readOnly?: () => boolean
  isLow?: Ref<boolean>
  isZoomed?: Ref<boolean>
  frameRef?: Ref<HTMLElement | null>
  select?: (id: string) => void
  notify: (text: string, error?: boolean, action?: NoticeAction) => void
  /** notify 正在显示的那条，和收起它的办法 */
  notice?: Ref<Notice | null>
  clearNotice?: () => void
}) {
  const trash = useTrashStore()
  const canRef = ref<HTMLElement | null>(null)
  const inTrash = computed(() => !!o.photo.value && trash.has(o.photo.value.id))
  // 放进去时用的选项，一直沿用；这张在垃圾桶里时，记下的是 item.files
  const files = computed(() => trash.defaultFiles)
  const item = computed(() => (o.photo.value ? trash.byId.get(o.photo.value.id) : undefined))
  const pair = computed(() => isPair(o.photo.value))
  const asking = ref(false)
  // 确认框开着时，放进去的是框里写的那种，不跟着别处改
  const askedFiles = ref<TrashFiles>('both')
  // 从图标里出来的动画期间，先不显示照片本身
  const returning = ref(false)
  // 这次看图放进去的，按先后；离开大图就清空
  const done = ref<string[]>([])
  const forgetPut = new Map<string, () => void>()
  const result = o.compare ? o.notify : showResult
  const canUndo = computed(() => !o.review?.() && done.value.some((id) => trash.has(id)))

  const shownImage = () =>
    o.frameRef?.value?.querySelector<HTMLImageElement>('.base-img.loaded') ?? o.frameRef?.value?.querySelector<HTMLImageElement>('.thumb-img') ?? null

  let putting = false
  /** 画廊大图右下角的垃圾桶图标和恢复按钮 */
  function toggle() {
    if (o.readOnly?.() || putting || (!o.compare && inTrash.value && isSkipped('trash.put') && repeatedClick('trash.put'))) return
    if (inTrash.value) void putBack()
    else ask()
  }

  /** 点图标、按键、拖到图标上都走这里。返回 false 表示这张没有可以单独删的文件，不能放 */
  function ask(as: TrashFiles = files.value, animate = true) {
    if (o.readOnly?.() || !o.photo.value || inTrash.value || o.review?.() || asking.value) return
    if (blocked(as)) return
    askedFiles.value = as
    if (isSkipped('trash.put')) void put(animate)
    else asking.value = true
  }

  // 只删一种、这张却没有另一份可留：不放进去，说明原因。按钮只对这一张有效，换了照片就收起
  let blockedNotice: { id: string; notice?: number } | null = null
  function blocked(as: TrashFiles): boolean {
    const p = o.photo.value
    if (as === 'both' || !p || isPair(p)) return false
    o.notify(blockedText(p, as), false, { label: ui('整张放进去'), run: () => {
      o.clearNotice?.()
      if (o.photo.value?.id === p.id) ask('both')
    } })
    blockedNotice = { id: p.id, notice: o.notice?.value?.id }
    return true
  }

  /** 快捷键：换成只删这一种，再按一次回到删 JPG + RAW。只换选项 */
  const switchTo = (key: 'jpg' | 'raw') => chooseFiles(switchFiles(files.value, key))

  /** 改这张已经在垃圾桶里的照片要删的文件，不影响上面的选项 */
  async function changeFiles(to: TrashFiles) {
    const id = o.photo.value?.id
    if (o.readOnly?.() || !id) return
    try {
      await trash.setFiles([id], to)
    } catch (e) {
      o.notify(ui('修改失败：{0}', displayError((e as Error).message)), true)
    }
  }

  async function put(animate = true, remember?: ConfirmChoice) {
    if (o.readOnly?.() || putting || (repeatedClick('trash.put') && !asking.value)) return
    asking.value = false
    const as = askedFiles.value
    const p = o.photo.value
    if (!p || inTrash.value) return
    const id = p.id
    const img = shownImage()
    if (animate && !o.isLow?.value && img && o.frameRef?.value && canRef.value) void genie(img, o.frameRef.value.getBoundingClientRect(), canRef.value)
    putting = true
    const saving = trash.add({ ids: [id], files: as })
    const forget = o.record({ key: viewKey(p) }, saving, r => {
      const addedAt = r.addedAt[id]
      return addedAt ? async () => (await trash.putBack([id], { addedAt, files: as })).ids.includes(id) : null
    })
    if (!o.compare) {
      done.value = [...done.value.filter((x) => x !== id), id]
      forgetPut.set(id, forget)
    }
    if (o.compare) o.compare(id)
    else if (o.photos && o.index) {
      const next = o.photos().slice(o.index.value + 1).find(p => !trash.has(p.id))
      if (next) o.select?.(viewKey(next))
    }
    try {
      // 网页里的照片信息可能旧了，能不能只删一种以服务端为准
      if ((await saving).skipped.length) throw new Error(ui('这张只有一种文件'))
      result(ui('已放进垃圾桶') + putTail(as))
      await rememberConfirm(remember)
    } catch (e) {
      done.value = done.value.filter((x) => x !== id)
      result(ui('放进垃圾桶失败：{0}', (e as Error).message), true)
    } finally {
      putting = false
    }
  }

  async function putBack() {
    const p = o.photo.value
    if (!p) return
    const id = p.id
    void comeBack(id)
    done.value = done.value.filter((x) => x !== id)
    try {
      const saving = trash.putBack([id])
      const forget = recordRestore(o.record, viewKey(p), saving)
      const input = await saving
      if (o.compare) return o.notify(ui('已恢复'))
      o.notify(ui('已恢复'), false, { label: ui('撤销'), run: async () => {
        try {
          if (o.readOnly?.()) return
          await trash.add(input)
          forget()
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
    if (o.readOnly?.() || !id || o.review?.() || asking.value) return
    const found = o.photos?.().find(p => p.id === id)
    if (found && o.select) {
      o.select(viewKey(found))
      void comeBack(id)
    }
    await restore(id)
  }

  async function restore(id: string) {
    done.value = done.value.filter((x) => x !== id)
    try {
      await trash.putBack([id])
      forgetPut.get(id)?.()
      forgetPut.delete(id)
    } catch (e) {
      o.notify(ui('恢复失败：{0}', (e as Error).message), true)
    }
  }

  async function comeBack(id: string) {
    if (o.compare || o.isLow?.value) return
    returning.value = true
    try {
      await nextTick()
      // 清晰的那层稍等一下，来不及就用缩略图
      const until = performance.now() + 300
      const ready = () => o.frameRef?.value?.querySelector<HTMLImageElement>('.base-img.loaded')
      while (!ready() && performance.now() < until) await new Promise((r) => requestAnimationFrame(r))
      const img = shownImage()
      if (o.photo.value?.id !== id || !img || !o.frameRef?.value || !canRef.value) return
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
    if (o.readOnly?.() || e.button !== 0 || e.pointerType === 'touch' || o.isZoomed?.value || inTrash.value || o.review?.() || !o.photo.value || ghost.value) return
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
    // 已经拖到图标上了，缩进去就行，不再从原处吸一遍
    const direct = isSkipped('trash.put')
    if (direct && last && !o.isLow?.value && (files.value === 'both' || pair.value)) {
      ghost.value = { ...last, dropped: true }
      setTimeout(() => (ghost.value = null), 180)
    }
    ask(files.value, !direct)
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
    if (blockedNotice && blockedNotice.id !== id) {
      if (o.notice?.value?.id === blockedNotice.notice) o.clearNotice?.()
      blockedNotice = null
    }
    if (start) stop()
    if (!id) { done.value = []; forgetPut.clear() }
  })
  watch(() => o.readOnly?.(), (blocked) => {
    if (!blocked) return
    asking.value = false
    if (start) stop()
  })
  onUnmounted(stop)

  return { trash, files, item, pair, switchTo, changeFiles, askedFiles, canRef, inTrash, asking, returning, canUndo, dragging, over, ghost, toggle, ask, put, undo, onPointerDown }
}
