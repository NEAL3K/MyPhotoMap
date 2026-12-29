/**
 * 模态层打开时锁定页面（视口）滚动。
 *
 * 画廊页等整页滚动的页面，滚动的是视口本身；遮罩挂在 body 下，遮罩 / 设置内容滚到头后的滚轮、
 * 触控板、方向键、空格都会穿透到视口，背景就跟着滚。这里把 <html> 设为 overflow: hidden 来冻结视口。
 *
 * 冻结视口会让经典滚动条（Windows 上约 15px）消失，页面凭空变宽。视口原本有滚动条时，有两种补偿方式：
 * - 'gutter'（默认）：scrollbar-gutter: stable 把滚动条槽留住，页面宽度不变。槽位上会露出一条页面底色的空白，
 *   适合遮罩不满屏、本来就有居中弹窗的设置对话框；
 * - 'padding'：<html> 右侧补一段等宽的内边距，普通流里的内容宽度不变；遮罩仍然铺满整个视口（查看器要整幅铺满，
 *   不能留白条）。position: fixed 的元素不受 padding 影响，补偿宽度写进 --scroll-lock-w，
 *   靠右 / 全宽 / 居中的固定元素自己减去它（见 PageTopBar、RulerNav、TimelineNav 等）。
 *   不复用 --scrollbar-w：它是相册页实测的“本机滚动条宽度”，写入后不会清掉，含义是常驻的，不是“正在补偿”。
 * 本来就没有滚动条的页面（地图页、相册内页）两种方式都不加，避免凭空多出一条空白槽。
 *
 * - 视口被冻结时滚动位置原样保留（程序里的 scrollTo 仍然有效），解锁后继续从原位置滚动；
 * - 计数式：多处同时加锁时，最后一个释放才解锁；解锁只还原加锁前的内联样式；补偿方式以第一个加锁者为准。
 *
 * 相册墙等“页面内部容器滚动”的页面，遮罩不在它的子树里，滚轮本来就到不了它；
 * 键盘滚动由 SettingsDialog 在打开时把焦点移进对话框、并拦截对话框外的滚动键来处理。
 */
export type ScrollLockMode = 'gutter' | 'padding'

const LOCK_VAR = '--scroll-lock-w'

let count = 0
let saved: { overflow: string; gutter: string; padding: string; lockW: string } | null = null

export function lockPageScroll(mode: ScrollLockMode = 'gutter'): () => void {
  const root = document.documentElement
  if (count === 0) {
    saved = {
      overflow: root.style.overflow,
      gutter: root.style.scrollbarGutter,
      padding: root.style.paddingRight,
      lockW: root.style.getPropertyValue(LOCK_VAR),
    }
    const hasScrollbar = window.innerWidth > root.clientWidth
    if (hasScrollbar && mode === 'gutter') root.style.scrollbarGutter = 'stable'
    // innerWidth 和 clientWidth 都取整，缩放时会丢掉小数。用实际增加的宽度补偿。
    const before = hasScrollbar && mode === 'padding' ? root.getBoundingClientRect().width : null
    // 两次测量之间画廊会暂时变宽，避免浏览器按重排后的照片位置滚动页面。
    const anchor = root.style.overflowAnchor
    if (before !== null) root.style.overflowAnchor = 'none'
    root.style.overflow = 'hidden'
    if (before !== null) {
      const sbw = root.getBoundingClientRect().width - before
      root.style.overflowAnchor = anchor
      if (sbw > 0) {
        root.style.paddingRight = `${sbw}px`
        root.style.setProperty(LOCK_VAR, `${sbw}px`)
      }
    }
  }
  count++

  let released = false
  return () => {
    if (released) return
    released = true
    count--
    if (count === 0 && saved) {
      root.style.overflow = saved.overflow
      root.style.scrollbarGutter = saved.gutter
      root.style.paddingRight = saved.padding
      if (saved.lockW) root.style.setProperty(LOCK_VAR, saved.lockW)
      else root.style.removeProperty(LOCK_VAR)
      saved = null
    }
  }
}
