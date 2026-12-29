import { nextTick } from 'vue'

/**
 * 用 close 关上扉页（AlbumReader），再把焦点交还给下面的页面，不滚动页面。
 * 自动关上时（manual 为 false），焦点在扉页以外的控件上就不动它。
 * target 在页面更新完之后才找；这时开着对话框，或焦点已被别处接走，也不动。
 */
export function returnReaderFocus(close: () => void, target: () => HTMLElement | null | undefined, manual: boolean) {
  const from = document.activeElement // 关上之前才看得出焦点在哪
  close()
  if (!manual && from && from !== document.body && !from.closest('.album-reader')) return
  nextTick(() => {
    const now = document.activeElement
    if (now && now !== document.body && now !== from) return
    if (document.querySelector('[aria-modal="true"]')) return
    target()?.focus({ preventScroll: true })
  })
}
