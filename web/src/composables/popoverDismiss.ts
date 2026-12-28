import { onUnmounted, watch, type Ref } from 'vue'

/**
 * 轻量弹层的收起规则：打开期间，点弹层外面或按 Esc 就收起。
 * Esc 在捕获阶段处理并拦下，不会顺带触发别处的 Esc（如关闭查看器）；
 * 收起后焦点回到触发按钮（只有键盘收起时才还，鼠标点别处不抢焦点）。
 */
export function usePopoverDismiss(open: Ref<boolean>, root: Ref<HTMLElement | null>, trigger: Ref<HTMLElement | null>) {
  function onPointerDown(e: PointerEvent) {
    if (root.value && !root.value.contains(e.target as Node)) open.value = false
  }
  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return
    e.stopPropagation()
    open.value = false
    trigger.value?.focus()
  }
  function off() {
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('keydown', onKeyDown, true)
  }
  watch(open, (v) => {
    off()
    if (!v) return
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
  })
  onUnmounted(off)
}
