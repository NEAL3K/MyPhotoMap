/**
 * 画廊只把屏幕附近的卡片放进网页：范围的计算，以及「页面滚动或排版变了」的统一通知。
 * 距离都以屏幕高度为单位，想调保留范围只改这里
 */
/** 卡片离屏幕多近时放进网页：留够加载和解码的时间，滚到之前照片已经准备好 */
export const MOUNT_SCREENS = 1.5
/** 卡片离屏幕多远才移除：在这个距离内滚走再滚回来，照片一直都在 */
export const KEEP_SCREENS = 3
/** 每次多放（或多删）这么一段，免得滚动时每帧都重算 */
const STEP_SCREENS = 0.25

/** 一组照片里放进网页的纵向范围 [上, 下]（px，从瀑布流顶端算起） */
export type CardRange = readonly [number, number]

/**
 * 按瀑布流顶端在屏幕上的位置算出新的范围；上一次的范围仍合适时原样返回，调用方据此跳过重渲染。
 * height 是瀑布流高度：范围收在其内，整组都在附近时范围不变
 */
export function nextRange(prev: CardRange | null, gridTop: number, viewH: number, height: number): CardRange {
    const clamp = (v: number) => Math.min(height, Math.max(0, v))
    const near = MOUNT_SCREENS * viewH
    const far = KEEP_SCREENS * viewH
    const step = STEP_SCREENS * viewH
    const viewTop = -gridTop
    const viewBottom = viewTop + viewH
    let lo = prev ? prev[0] : Infinity
    let hi = prev ? prev[1] : -Infinity
    // 整段跳走了，旧范围和新位置不相连：重新开始，不把中间的卡片都放进来
    if (lo > viewBottom + near || hi < viewTop - near) {
        lo = Infinity
        hi = -Infinity
    }
    if (lo > clamp(viewTop - near)) lo = viewTop - near - step
    else if (lo < viewTop - far) lo = viewTop - far + step
    if (hi < clamp(viewBottom + near)) hi = viewBottom + near + step
    else if (hi > viewBottom + far) hi = viewBottom + far - step
    lo = clamp(lo)
    hi = clamp(hi)
    return prev && prev[0] === lo && prev[1] === hi ? prev : [lo, hi]
}

// 所有分组共用一组监听。scroll 事件每帧最多一次，且在绘制之前，当场更新就不会晚一帧
const listeners = new Set<() => void>()
let ro: ResizeObserver | null = null
const notify = () => listeners.forEach((f) => f())

/** 页面滚动、窗口大小或 list（照片列表）的高度变化（如折叠了上面的日期）时调用 f；返回取消函数 */
export function onViewportChange(list: Element, f: () => void): () => void {
    if (!listeners.size) {
        window.addEventListener('scroll', notify, { passive: true })
        window.addEventListener('resize', notify)
        ro = new ResizeObserver(notify)
    }
    ro?.observe(list) // 各分组在同一个列表里，重复观察同一元素不会多次通知
    listeners.add(f)
    return () => {
        if (!listeners.delete(f) || listeners.size) return
        window.removeEventListener('scroll', notify)
        window.removeEventListener('resize', notify)
        ro?.disconnect()
        ro = null
    }
}

/** 卡片在屏幕坐标里的位置 */
export interface CardBox {
    top: number
    height: number
}

const locators = new Set<(id: string) => CardBox | null>()

export function registerLocator(f: (id: string) => CardBox | null): () => void {
    locators.add(f)
    return () => locators.delete(f)
}

/** 按布局算出卡片的位置，卡片不在网页里也能算；所在的日期折叠了则为 null */
export function locateCard(id: string): CardBox | null {
    for (const f of locators) {
        const box = f(id)
        if (box) return box
    }
    return null
}
