// 弹层既有窗口捕获监听，也有文档冒泡监听。按打开顺序分配按键，
// 避免下层抢先处理 Esc 或把 Tab 焦点拉回去。保留控件自己的按键处理阶段。
interface Layer {
  restoreFocus(): void
}
const layers: Layer[] = []

export function dialogKeys(panel: () => HTMLElement | null | undefined, dismiss: () => void) {
  let opener: HTMLElement | null = null
  let last: HTMLElement | null = null
  const layer: Layer = {
    restoreFocus() {
      const root = panel()
      const target = last && root?.contains(last) ? last : root
      target?.focus({ preventScroll: true })
    },
  }

  function open() {
    opener = document.activeElement as HTMLElement | null
    layers.push(layer)
  }

  function close() {
    const index = layers.indexOf(layer)
    if (index < 0) return
    layers.splice(index, 1)
    if (index === layers.length) {
      // 齿轮菜单选项会随菜单移除。回到下层刚才编辑的字段，而非已消失的菜单项。
      const previous = layers[layers.length - 1]
      if (previous) previous.restoreFocus()
      else if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true })
    }
    opener = last = null
  }

  function remember(e: FocusEvent) {
    last = e.target as HTMLElement
  }

  function onKey(e: KeyboardEvent) {
    if (layers[layers.length - 1] !== layer || e.defaultPrevented) return
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (e.isComposing || e.repeat) return
      e.preventDefault()
      dismiss()
    } else if (e.key === 'Tab' && !e.isComposing) {
      const root = panel()
      if (root) trapTab(root, e)
    }
  }

  return { open, close, remember, onKey, isTop: () => layers[layers.length - 1] === layer }
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'

export function focusables(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => el.offsetParent !== null && el.tabIndex >= 0 && !el.closest('[inert]'))
}

function trapTab(panel: HTMLElement, e: KeyboardEvent) {
  const list = focusables(panel)
  const active = document.activeElement
  if (!list.length) {
    e.preventDefault()
  } else if (!panel.contains(active) || active === panel || active === (e.shiftKey ? list[0] : list[list.length - 1])) {
    e.preventDefault()
    const target = e.shiftKey ? list[list.length - 1] : list[0]
    target.focus()
  }
}
