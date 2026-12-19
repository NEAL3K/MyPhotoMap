/**
 * 版面变化后的“补位”动画（FLIP：先记下旧位置，改完版面再记新位置，用反向位移瞬间摆回旧处，再放开让它滑到新位置）。
 * 用在相册墙：删掉一本相册后，后面的相册按顺序滑过去补上空位，跨行时也是各走各的直线，同时出发、略微错开。
 *
 * 元素用 data-fx 标记：`sec:*` 是年份分段，`card:*` 是相册卡片。卡片是分段的子元素，
 * 所以卡片只补偿它相对自己分段的位移，分段自己的位移由分段补偿，两层叠加起来正好回到旧位置，不会重复位移。
 */

export type FxRects = Map<string, { x: number; y: number; secKey: string | null }>

function keyOf(el: Element): string | null {
  return el.getAttribute('data-fx')
}

/** 记下 root 里所有带 data-fx 的元素现在的位置 */
export function snapshotRects(root: HTMLElement): FxRects {
  const m: FxRects = new Map()
  root.querySelectorAll<HTMLElement>('[data-fx]').forEach((el) => {
    const r = el.getBoundingClientRect()
    const sec = el.parentElement?.closest('[data-fx^="sec:"]') ?? null
    m.set(keyOf(el)!, { x: r.left, y: r.top, secKey: sec ? keyOf(sec) : null })
  })
  return m
}

/** 管着 el 滚动的容器：最近的纵向可滚祖先（不管现在内容够不够长，新内容进来后可能才变得可滚），没有就是整个文档 */
export function scrollerOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY
    if (o === 'auto' || o === 'scroll') return p
  }
  return (document.scrollingElement as HTMLElement) ?? document.documentElement
}

export interface FlipOptions {
  duration?: number
  /** 卡片之间依次错开的间隔和上限（毫秒） */
  stagger?: number
  maxStagger?: number
  /** 先停在旧位置不动，等它兑现再开始滑（比如先等页面滚到位）。不给就马上开始 */
  hold?: Promise<unknown>
}

/** 对比 before 和现在的位置，让位置变了的元素从旧位置滑到新位置。返回全部动画播完的 Promise */
export function playFlip(root: HTMLElement, before: FxRects, opts: FlipOptions = {}): Promise<void> {
  const { duration = 520, stagger = 16, maxStagger = 160 } = opts
  const after = snapshotRects(root)
  const anims: Animation[] = []
  const ease = 'cubic-bezier(0.33, 1, 0.68, 1)'
  let order = 0

  root.querySelectorAll<HTMLElement>('[data-fx]').forEach((el) => {
    const k = keyOf(el)!
    const a = after.get(k)
    const b = before.get(k)
    if (!a || !b) return // 新出现的，没有旧位置
    let dx = b.x - a.x
    let dy = b.y - a.y
    let delay = 0
    if (k.startsWith('card:')) {
      // 只补偿相对分段的位移（分段自己的位移由分段补偿）
      const sa = a.secKey ? after.get(a.secKey) : null
      const sb = b.secKey ? before.get(b.secKey) : null
      if (a.secKey !== b.secKey || !sa || !sb) {
        // 换了分段（比如分段被删了）：按整体位移走
      } else {
        dx = b.x - sb.x - (a.x - sa.x)
        dy = b.y - sb.y - (a.y - sa.y)
      }
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) delay = Math.min(order++ * stagger, maxStagger)
    }
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
    anims.push(
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], {
        duration,
        delay,
        easing: ease,
        fill: 'backwards',
      }),
    )
  })
  if (opts.hold) {
    // 动画先停在起点（不会闪一下新位置），hold 兑现后再放开
    anims.forEach((x) => x.pause())
    opts.hold.then(() => anims.forEach((x) => x.play()))
  }
  return Promise.all(anims.map((x) => x.finished.catch(() => undefined))).then(() => undefined)
}
