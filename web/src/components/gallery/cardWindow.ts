/**
 * 画廊只把屏幕附近的几行照片放进网页。距离都以屏幕高度为单位，想调保留范围只改这里
 */
/** 离屏幕多近时放进网页：留够加载和解码的时间，滚到之前照片已经准备好 */
const MOUNT_SCREENS = 1.5
/** 离屏幕多远才移除：在这个距离内滚走再滚回来，照片一直都在 */
const KEEP_SCREENS = 3
/** 每次多放（或多删）这么一段，免得滚动时每帧都重算 */
const STEP_SCREENS = 0.25

/** 放进网页的纵向范围 [上, 下]（px，从照片区顶端算起） */
export type CardRange = readonly [number, number]

/**
 * 按照片区顶端在屏幕上的位置算出新的范围。上一次的范围仍合适时原样返回，调用方据此跳过重渲染。
 * height 是照片区的总高度，范围收在其内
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
