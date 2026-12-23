/**
 * 「点外面」的判断：按下和松开都在外面才算。
 * 只看 click 不够：在面板里按下、拖到遮罩上松开时，浏览器把 click 派发给两者的共同祖先，看起来和点了遮罩一样；
 * 反过来从遮罩拖进面板也是如此。所以按下、松开的位置要分别记下来。
 */
export function outsidePress<E extends Event>(isOutside: (e: E) => boolean) {
  let down = false
  let up = false
  return {
    // 每次按下都重新记：上一次没等到松开（如拖出浏览器窗口）留下的记录不会带到这一次
    onDown(e: E) {
      down = isOutside(e)
      up = false
    },
    onUp(e: E) {
      up = isOutside(e)
    },
    /** click 时调用：这一次是不是完整地点在外面。读完即清 */
    take() {
      const outside = down && up
      down = up = false
      return outside
    },
  }
}

/**
 * 遮罩包着面板的弹窗：点遮罩关闭。用法：遮罩元素上写 v-on="useOverlayDismiss(...) 的返回值"。
 * 按下、松开在捕获阶段记录：面板里有些控件会拦下 pointerdown（如关系图的圆点），冒泡阶段收不到。
 */
export function useOverlayDismiss(close: () => void) {
  const press = outsidePress<Event>((e) => e.target === e.currentTarget)
  return {
    pointerdownCapture: press.onDown,
    pointerupCapture: press.onUp,
    click(e: Event) {
      if (press.take() && e.target === e.currentTarget) close()
    },
  }
}
