/**
 * 模态层打开时锁定页面（视口）滚动。
 *
 * 画廊页等整页滚动的页面，滚动的是视口本身；遮罩挂在 body 下，遮罩 / 设置内容滚到头后的滚轮、
 * 触控板、方向键、空格都会穿透到视口，背景就跟着滚。这里把 <html> 设为 overflow: hidden 来冻结视口。
 *
 * - 视口原本有滚动条时，同时 scrollbar-gutter: stable 把滚动条槽留住，页面宽度不变，不会横向跳动；
 *   本来就没有滚动条的页面（地图页、相册内页）不加，避免凭空多出一条空白槽；
 * - 视口被冻结时滚动位置原样保留，解锁后继续从原位置滚动；
 * - 计数式：多处同时加锁时，最后一个释放才解锁；解锁只还原加锁前的内联样式。
 *
 * 相册墙等“页面内部容器滚动”的页面，遮罩不在它的子树里，滚轮本来就到不了它；
 * 键盘滚动由 SettingsDialog 在打开时把焦点移进对话框、并拦截对话框外的滚动键来处理。
 */
let count = 0
let saved: { overflow: string; gutter: string } | null = null

export function lockPageScroll(): () => void {
  const root = document.documentElement
  if (count === 0) {
    saved = { overflow: root.style.overflow, gutter: root.style.scrollbarGutter }
    const hadScrollbar = window.innerWidth - root.clientWidth > 0
    if (hadScrollbar) root.style.scrollbarGutter = 'stable'
    root.style.overflow = 'hidden'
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
      saved = null
    }
  }
}
