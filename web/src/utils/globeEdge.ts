import mapboxgl from 'mapbox-gl'

// 地球在屏幕上的轮廓检测，供足迹页顶栏按地球边缘局部换色使用。
//
// 1. zoom <= 5（纯 Globe）与 zoom >= 6（纯 Mercator）：
//    首选 mapbox-gl 变换对象自带的 isPointAboveHorizon（Globe 下为射线与球体求交，
//    Mercator 下为倾斜平面地平线比较，任意 pitch / bearing 精度 < 0.5px）；
//    拿不到私有字段时退回 project(unproject(p)) 往返像素偏差法。
// 2. 5 < zoom < 6（Globe -> Mercator 过渡区间）：
//    mapbox-gl 的 isPointAboveHorizon 仍按未过渡的纯球体计算，但 WebGL 着色器已按
//    t = smoothstep(5, 6, zoom) 将球面与切平面 Mercator 混合，高 pitch 下偏差可达 20-140px。
//    这里复现着色器的 3D 混合投影，沿视锥扇形求精确地平线轮廓，与真实画面贴合到 ~1px 内。

const ROUNDTRIP_TOLERANCE = 1.5 // px
const DEG = Math.PI / 180
const EXTENT = 8192
const GLOBE_R = EXTENT / (2 * Math.PI)
const PHI = (Math.sqrt(5) - 1) / 2 // 黄金分割比，用于过渡态单峰搜索地平线最小 y

type MapboxTransform = {
  isPointAboveHorizon?: (p: mapboxgl.Point) => boolean
  projection?: { name?: string }
  globeMatrix?: Float64Array | number[]
  projMatrix?: Float64Array | number[]
  _pixelsPerMercatorPixel?: number
  width: number
  height: number
}

export function isPointOnGlobe(map: mapboxgl.Map, x: number, y: number): boolean {
  const tr = (map as unknown as { transform?: MapboxTransform }).transform
  if (tr && typeof tr.isPointAboveHorizon === 'function') {
    return !tr.isPointAboveHorizon(new mapboxgl.Point(x, y))
  }
  const back = map.project(map.unproject([x, y]))
  return Math.abs(back.x - x) < ROUNDTRIP_TOLERANCE && Math.abs(back.y - y) < ROUNDTRIP_TOLERANCE
}

// 顶栏范围内的局部遮罩：返回给日间深色层用的 clip-path。
//   'inset(100%)'：顶栏全在宇宙里，深色层整层不显示
//   'none'：顶栏全在地球上，深色层整层显示
//   polygon(...)：地球弧线穿过顶栏，连成贴合弧线的多边形
export const CLIP_ALL_COSMOS = 'inset(100%)'
export const CLIP_ALL_GLOBE = 'none'

export interface NavClipOptions {
  width: number // 顶栏宽度（与地图同为视口宽，坐标原点都在左上角）
  height: number // 顶栏高度
  columns?: number // 采样列数（含两端），默认按每 ~40px 一列，至少 17 列
  steps?: number // 每次二分的步数，7 步在 76px 高度内精度 < 0.6px
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const u = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
  return u * u * (3 - 2 * u)
}

// 4×4 列主序矩阵乘法：out = a * b
const mulMat4 = (a: ArrayLike<number>, b: ArrayLike<number>): Float64Array => {
  const out = new Float64Array(16)
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3]
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3
  }
  return out
}

// 5 < zoom < 6 过渡态：按 Mapbox GLSL mix_globe_mercator + GPU farZ 裁剪（cz <= cw）计算
// 屏幕宽 W、高 H 内的精确上边缘多边形。若无法拿到变换矩阵返回 null，回退到标准采样。
function computeTransitionClip(map: mapboxgl.Map, W: number, H: number, xs: number[]): string | null {
  const tr = (map as unknown as { transform?: MapboxTransform }).transform
  if (!tr || tr.projection?.name !== 'globe' || !tr.globeMatrix || !tr.projMatrix || !tr._pixelsPerMercatorPixel) {
    return null
  }
  const zoom = map.getZoom()
  const t = smoothstep(5, 6, zoom)
  if (t <= 0 || t >= 1) return null

  const c = map.getCenter()
  const clat = c.lat * DEG, clng = c.lng * DEG
  const sinLat = Math.sin(clat), cosLat = Math.cos(clat)
  const sinLng = Math.sin(clng), cosLng = Math.cos(clng)
  const cMx = (c.lng + 180) / 360
  const cMy = (1 - Math.log(Math.tan(Math.PI / 4 + clat / 2)) / Math.PI) / 2
  const ppm = tr._pixelsPerMercatorPixel
  const mapW = tr.width || W
  const mapH = tr.height || map.getCanvas().clientHeight
  // 预乘 projMatrix * globeMatrix，一步映射到 WebGL 裁剪空间 (cx, cy, cz, cw)
  const m = mulMat4(tr.projMatrix, tr.globeMatrix)

  const projectNDC = (mx: number, my: number): { x: number; y: number; visible: boolean } | null => {
    if (my <= 0.005 || my >= 0.995) return null
    const lng = (mx - 0.5) * 360
    const lat = (360 / Math.PI) * Math.atan(Math.exp((1 - 2 * my) * Math.PI)) - 90
    const la = lat * DEG, lo = lng * DEG
    const cLa = Math.cos(la)
    const gx = GLOBE_R * cLa * Math.sin(lo)
    const gy = -GLOBE_R * Math.sin(la)
    const gz = GLOBE_R * cLa * Math.cos(lo)

    // 切平面 Mercator 点变换到球心 ECEF 空间（与 GLSL mercator_tile_position 一致）
    const dx = (mx - cMx) * EXTENT * ppm
    const dy = (my - cMy) * EXTENT * ppm
    const sy1 = dy * cosLat - GLOBE_R * sinLat
    const sz1 = dy * sinLat + GLOBE_R * cosLat
    const mx3 = dx * cosLng + sz1 * sinLng
    const my3 = sy1
    const mz3 = -dx * sinLng + sz1 * cosLng

    const px = gx + (mx3 - gx) * t
    const py = gy + (my3 - gy) * t
    const pz = gz + (mz3 - gz) * t
    const cw = m[3] * px + m[7] * py + m[11] * pz + m[15]
    if (cw <= 1e-6) return null
    const cz = m[2] * px + m[6] * py + m[10] * pz + m[14]
    const visible = cz <= cw // 超出 GPU farZ 裁剪面时 WebGL 会裁掉该像素
    const cx = m[0] * px + m[4] * py + m[8] * pz + m[12]
    const cy = m[1] * px + m[5] * py + m[9] * pz + m[13]
    return {
      x: (cx / cw + 1) * 0.5 * mapW,
      y: (1 - cy / cw) * 0.5 * mapH,
      visible,
    }
  }

  // 从地图中心朝视线前方按偏航角扇形发射射线：
  // 1) 二分求 GPU farZ 裁剪边界 distMax；
  // 2) 在有效区间 [0, distMax] 内用黄金分割求最小 y（并与端点 distMax 比较），得到真实可见边缘
  const bRad = map.getBearing() * DEG
  const fx = Math.sin(bRad), fy = -Math.cos(bRad)
  const rx = Math.cos(bRad), ry = Math.sin(bRad)
  const RAYS = 29
  const MAX_DIST = 0.35
  const horizonPts: { x: number; y: number }[] = []

  for (let i = 0; i < RAYS; i++) {
    const alpha = ((i / (RAYS - 1)) * 2 - 1) * (62 * DEG)
    const ca = Math.cos(alpha), sa = Math.sin(alpha)
    const dirX = ca * fx + sa * rx
    const dirY = ca * fy + sa * ry
    const at = (dist: number) => projectNDC(cMx + dirX * dist, cMy + dirY * dist)

    // 1) 求可见距离上限 distMax（cz <= cw 且在纬度有效范围内）
    let distMax = MAX_DIST
    const farEnd = at(MAX_DIST)
    if (!farEnd || !farEnd.visible) {
      let lo = 0, hi = MAX_DIST
      for (let k = 0; k < 10; k++) {
        const mid = (lo + hi) / 2
        const p = at(mid)
        if (p && p.visible) lo = mid
        else hi = mid
      }
      distMax = lo
    }

    // 2) 在 [0, distMax] 内黄金分割求最小 y（兼顾曲率最高点与 farZ 截断点）
    let a = 0, b = distMax
    let x1 = b - PHI * (b - a), x2 = a + PHI * (b - a)
    let f1 = at(x1)?.y ?? 1e9, f2 = at(x2)?.y ?? 1e9
    for (let k = 0; k < 10; k++) {
      if (f1 < f2) {
        b = x2; x2 = x1; f2 = f1
        x1 = b - PHI * (b - a); f1 = at(x1)?.y ?? 1e9
      } else {
        a = x1; x1 = x2; f1 = f2
        x2 = a + PHI * (b - a); f2 = at(x2)?.y ?? 1e9
      }
    }
    const pMid = at((a + b) / 2)
    const pEdge = at(distMax)
    const best = pMid && pEdge ? (pEdge.y < pMid.y ? pEdge : pMid) : (pEdge ?? pMid)
    if (best && Number.isFinite(best.x) && Number.isFinite(best.y)) {
      horizonPts.push({ x: best.x, y: best.y })
    }
  }
  if (horizonPts.length < 2) return null
  horizonPts.sort((p, q) => p.x - q.x)

  // 在采样列 xs 上线性插值出地平线 yTop(x)
  const interpY = (x: number): number => {
    if (x <= horizonPts[0].x) {
      const p0 = horizonPts[0], p1 = horizonPts[1]
      const span = p1.x - p0.x
      return span > 1e-3 ? p0.y + ((x - p0.x) / span) * (p1.y - p0.y) : p0.y
    }
    const last = horizonPts.length - 1
    if (x >= horizonPts[last].x) {
      const p0 = horizonPts[last - 1], p1 = horizonPts[last]
      const span = p1.x - p0.x
      return span > 1e-3 ? p1.y + ((x - p1.x) / span) * (p1.y - p0.y) : p1.y
    }
    let lo = 0, hi = last
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (horizonPts[mid].x <= x) lo = mid
      else hi = mid
    }
    const p0 = horizonPts[lo], p1 = horizonPts[hi]
    const span = p1.x - p0.x
    return span > 1e-3 ? p0.y + ((x - p0.x) / span) * (p1.y - p0.y) : p0.y
  }

  const N = xs.length
  const yVals = xs.map(interpY)
  if (yVals.every((y) => y <= 0.5)) return CLIP_ALL_GLOBE
  if (yVals.every((y) => y >= H - 0.5)) return CLIP_ALL_COSMOS

  const r = (v: number) => Math.round(v * 2) / 2
  const upper: string[] = []
  let first = -1, last = -1
  for (let i = 0; i < N; i++) {
    if (yVals[i] < H) { if (first < 0) first = i; last = i }
  }
  if (first < 0) return CLIP_ALL_COSMOS

  // 左端底边交点
  if (first > 0) {
    const denom = yVals[first] - yVals[first - 1]
    const frac = Math.abs(denom) > 1e-3 ? (H - yVals[first - 1]) / denom : 1
    const xEdge = xs[first - 1] + Math.max(0, Math.min(1, frac)) * (xs[first] - xs[first - 1])
    upper.push(`${r(xEdge)}px ${r(H)}px`)
  }
  for (let i = first; i <= last; i++) {
    upper.push(`${r(xs[i])}px ${r(Math.max(0, yVals[i]))}px`)
  }
  // 右端底边交点
  if (last < N - 1) {
    const denom = yVals[last + 1] - yVals[last]
    const frac = Math.abs(denom) > 1e-3 ? (H - yVals[last]) / denom : 0
    const xEdge = xs[last] + Math.max(0, Math.min(1, frac)) * (xs[last + 1] - xs[last])
    upper.push(`${r(xEdge)}px ${r(H)}px`)
  } else {
    upper.push(`${r(xs[last])}px ${r(H)}px`)
  }
  if (first === 0) upper.push(`${r(xs[0])}px ${r(H)}px`)
  return `polygon(${upper.join(', ')})`
}

export function computeNavDayClip(map: mapboxgl.Map, opts: NavClipOptions): string {
  const { width: W, height: H } = opts
  if (W <= 0 || H <= 0) return CLIP_ALL_COSMOS
  const N = opts.columns ?? Math.max(17, Math.min(49, Math.ceil(W / 40) + 1))
  const steps = opts.steps ?? 7

  // 地图画布外（例如顶栏比地图宽）一律视为宇宙
  const on = (x: number, y: number) => isPointOnGlobe(map, Math.min(Math.max(x, 0), W - 0.5), Math.min(Math.max(y, 0), H))

  // 每列只取两端，各取 0.5px 的内缩避免正好落在画布边界
  const yTopRow = 0.5
  const yBotRow = H - 0.5
  const xs: number[] = new Array(N)
  const topOn: boolean[] = new Array(N)
  const botOn: boolean[] = new Array(N)
  let anyTop = false, allTop = true, anyBot = false, allBot = true
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * W
    xs[i] = x
    const t = on(x, yTopRow)
    const b = on(x, yBotRow)
    topOn[i] = t
    botOn[i] = b
    anyTop ||= t; allTop &&= t
    anyBot ||= b; allBot &&= b
  }

  // 快路径：纯球体已铺满顶栏时，过渡态曲率更平缓，必然也铺满
  if (allTop && allBot) return CLIP_ALL_GLOBE

  // 5 < zoom < 6 的 Globe -> Mercator 过渡态：优先用 3D 混合模型求真实地平线
  const zoom = map.getZoom()
  if (zoom > 5 && zoom < 6) {
    const mixed = computeTransitionClip(map, W, H, xs)
    if (mixed !== null) return mixed
  }

  const midOn: boolean[] = new Array(N)
  let anyMid = false
  if (!anyTop && !anyBot) {
    // 两条边都不碰地球时，地球仍可能从侧面伸进顶栏中段（很少见），补查一行中线
    for (let i = 0; i < N; i++) { midOn[i] = on(xs[i], H / 2); anyMid ||= midOn[i] }
    if (!anyMid) return CLIP_ALL_COSMOS
  }

  // 在一列上二分：lo 处状态为 loState，hi 处相反，返回边界 y
  const bisectY = (x: number, lo: number, hi: number, loState: boolean) => {
    for (let k = 0; k < steps; k++) {
      const mid = (lo + hi) / 2
      if (on(x, mid) === loState) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
  const bisectX = (y: number, lo: number, hi: number, loState: boolean) => {
    for (let k = 0; k < steps + 2; k++) {
      const mid = (lo + hi) / 2
      if (on(mid, y) === loState) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }

  // 每列地球覆盖的区间 [top, bottom]；地球在屏幕上是凸形，每列至多一段
  const top: number[] = new Array(N)
  const bot: number[] = new Array(N)
  const has: boolean[] = new Array(N)
  for (let i = 0; i < N; i++) {
    const x = xs[i]
    const t = topOn[i], b = botOn[i]
    if (t && b) { top[i] = 0; bot[i] = H; has[i] = true }
    else if (!t && b) { top[i] = bisectY(x, yTopRow, yBotRow, false); bot[i] = H; has[i] = true }
    else if (t && !b) { top[i] = 0; bot[i] = bisectY(x, yTopRow, yBotRow, true); has[i] = true }
    else {
      const m = midOn[i] ?? on(x, H / 2)
      if (m) {
        top[i] = bisectY(x, yTopRow, H / 2, false)
        bot[i] = bisectY(x, H / 2, yBotRow, true)
        has[i] = true
      } else has[i] = false
    }
  }

  let a = -1, b = -1
  for (let i = 0; i < N; i++) if (has[i]) { if (a < 0) a = i; b = i }
  if (a < 0) return CLIP_ALL_COSMOS

  // 精确求左右两端与顶栏上下边（或中段）的交点，避免两列间弦切漏角
  const r = (v: number) => Math.round(v * 2) / 2
  const upper: string[] = []
  const lower: string[] = []
  if (a > 0) {
    if (topOn[a] && botOn[a]) {
      upper.push(`${r(bisectX(yTopRow, xs[a - 1], xs[a], false))}px 0px`)
      lower.push(`${r(bisectX(yBotRow, xs[a - 1], xs[a], false))}px ${r(H)}px`)
    } else if (botOn[a]) {
      const xEdge = bisectX(yBotRow, xs[a - 1], xs[a], false)
      upper.push(`${r(xEdge)}px ${r(H)}px`)
    } else if (topOn[a]) {
      const xEdge = bisectX(yTopRow, xs[a - 1], xs[a], false)
      upper.push(`${r(xEdge)}px 0px`)
    } else {
      const yRef = (top[a] + bot[a]) / 2
      upper.push(`${r(bisectX(yRef, xs[a - 1], xs[a], false))}px ${r(yRef)}px`)
    }
  }
  for (let i = a; i <= b; i++) {
    upper.push(`${r(xs[i])}px ${r(top[i])}px`)
    lower.push(`${r(xs[i])}px ${r(bot[i])}px`)
  }
  if (b < N - 1) {
    if (topOn[b] && botOn[b]) {
      upper.push(`${r(bisectX(yTopRow, xs[b], xs[b + 1], true))}px 0px`)
      lower.push(`${r(bisectX(yBotRow, xs[b], xs[b + 1], true))}px ${r(H)}px`)
    } else if (botOn[b]) {
      const xEdge = bisectX(yBotRow, xs[b], xs[b + 1], true)
      upper.push(`${r(xEdge)}px ${r(H)}px`)
    } else if (topOn[b]) {
      const xEdge = bisectX(yTopRow, xs[b], xs[b + 1], true)
      upper.push(`${r(xEdge)}px 0px`)
    } else {
      const yRef = (top[b] + bot[b]) / 2
      upper.push(`${r(bisectX(yRef, xs[b], xs[b + 1], true))}px ${r(yRef)}px`)
    }
  }
  lower.reverse()
  return `polygon(${upper.concat(lower).join(', ')})`
}
