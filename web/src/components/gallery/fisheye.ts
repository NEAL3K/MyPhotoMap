/**
 * 一维 Sarkar–Brown 图形鱼眼变换（用于时间轴放大镜）。
 * 坐标均为归一化 [0,1]：x 为未变形位置，u 为变形后位置，f 为焦点（f 变换前后不变）。
 * 焦点两侧各自按到边缘的距离归一化：t = |x - f| / edge，g(t) = (d+1)t / (d·t + 1)。
 * 变换单调且可解析求逆；焦点处放大倍率为 d + 1。
 */

/** 未变形位置 x → 变形后位置 */
export function distort(x: number, f: number, d: number): number {
    if (d <= 0) return x
    if (x >= f) {
        const edge = 1 - f
        if (edge <= 0) return f
        const t = (x - f) / edge
        return f + ((d + 1) * t / (d * t + 1)) * edge
    }
    const edge = f
    const t = (f - x) / edge
    return f - ((d + 1) * t / (d * t + 1)) * edge
}

/** 变形后位置 u → 未变形位置 x（distort 的逆） */
export function undistort(u: number, f: number, d: number): number {
    if (d <= 0) return u
    if (u >= f) {
        const edge = 1 - f
        if (edge <= 0) return f
        const g = Math.min(1, (u - f) / edge)
        return f + (g / ((d + 1) - d * g)) * edge
    }
    const edge = f
    const g = Math.min(1, (f - u) / edge)
    return f - (g / ((d + 1) - d * g)) * edge
}

/**
 * 由"焦点处目标日间距 s(px)"推导失真强度 d：局部日间距 ≈ (H/N)(d+1)。
 * 日数很少、H/N 已不小于 s 时 d = 0。
 */
export function strengthToD(s: number, n: number, h: number): number {
    if (n <= 0 || h <= 0) return 0
    return Math.max(0, (s * n) / h - 1)
}

/**
 * 透镜跨度（占 H 的比例）：局部放大倍率仍 ≥ 2 的区域在变形空间中的总长。
 * 由 g'(t) = (d+1)/(d·t+1)² ≥ 2 解得 t* = (√((d+1)/2) − 1) / d，跨度 = g(t*)。
 * 设下限 0.3，避免 d 很小时跨度趋于 0。
 */
export function lensSpan(d: number): number {
    if (d <= 1) return 0.3
    const t = Math.min(1, Math.max(0, (Math.sqrt((d + 1) / 2) - 1) / d))
    const g = ((d + 1) * t) / (d * t + 1)
    return Math.max(0.3, g)
}
