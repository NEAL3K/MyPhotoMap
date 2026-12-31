import { onMounted, onUnmounted, type Ref } from 'vue'

/**
 * 挂在触发按钮旁边的小窗口怎样关闭：选相册、加标签共用。
 * Esc 在捕获阶段处理并拦下，不会传给查看器或画廊，它们不会同时响应。
 * 点在窗口和它的父元素（触发按钮在里面，自己负责开关）之外时关闭；这次点击若落在图片、空白处
 * （不是按钮、链接、输入框）就吞掉，不会顺带触发「点空白关闭查看器」之类的操作。
 */
export function usePickerDismiss(root: Ref<HTMLElement | null>, o: {
  escape: () => void
  outside: () => void
  /** 窗口外与它一起操作的控件 */
  inside?: (target: Element) => boolean
  /** 上面还有确认框，按键和点击归它 */
  hold?: () => boolean
}) {
  function onKeydown(e: KeyboardEvent) {
    if (o.hold?.()) return
    if (e.key !== 'Escape' || e.repeat || e.isComposing || e.defaultPrevented) return
    e.stopPropagation()
    e.stopImmediatePropagation()
    e.preventDefault()
    o.escape()
  }

  function onPointerDown(e: PointerEvent) {
    const el = root.value
    const target = e.target as Element | null
    if (!el || !target || o.hold?.()) return
    if (el.contains(target) || el.parentElement?.contains(target) || o.inside?.(target)) return
    o.outside()
    const swallow = (ev: MouseEvent) => {
      cleanup()
      if (!(ev.target as Element | null)?.closest('button, a, input, textarea, select, [role="button"]')) ev.stopPropagation()
    }
    const cleanup = () => {
      window.removeEventListener('click', swallow, true)
      window.clearTimeout(timer)
    }
    window.addEventListener('click', swallow, true)
    const timer = window.setTimeout(cleanup, 600)
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeydown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
  })
  onUnmounted(() => {
    window.removeEventListener('keydown', onKeydown, true)
    window.removeEventListener('pointerdown', onPointerDown, true)
  })
}
