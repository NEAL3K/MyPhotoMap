import sharp from 'sharp'

/**
 * 照片代表色：从缩略图提取调色板（OKLab k-means）和“特征色”（accentColor）
 * 纯平均色会发灰发脏，所以这里选的是“占比够大且饱和”的那一簇
 */

export type PaletteEntry = { hex: string; weight: number }
export type PhotoColors = { palette: PaletteEntry[]; accentColor: string }
type Lab = [number, number, number]

const SAMPLE_SIZE = 64 // 降采样到最长边 64px
const PALETTE_K = 5
const KMEANS_ITERATIONS = 8
const MIN_ACCENT_WEIGHT = 0.08 // 占比低于此值的簇不参与特征色竞选
const CHROMA_EPSILON = 0.02 // 避免灰色簇得分恰好为 0
const GREY_CHROMA = 0.04 // 所有候选簇色度都低于此值，视为黑白/灰照片，取最重的簇

// ---------- sRGB <-> OKLab ----------

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const fromLinear = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)

/** sRGB（0-255）转 OKLab */
export function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = toLinear(r / 255)
  const lg = toLinear(g / 255)
  const lb = toLinear(b / 255)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/** OKLab 转 sRGB（0-255，超出色域的做截断） */
export function oklabToRgb([L, a, b]: Lab): [number, number, number] {
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3)
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3)
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3)
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
  return lin.map((c) => Math.round(Math.min(1, Math.max(0, fromLinear(Math.min(1, Math.max(0, c))))) * 255)) as [
    number,
    number,
    number,
  ]
}

export function oklabToHex(lab: Lab): string {
  return '#' + oklabToRgb(lab).map((v) => v.toString(16).padStart(2, '0')).join('')
}

export function hexToOklab(hex: string): Lab {
  const n = parseInt(hex.slice(1), 16)
  return rgbToOklab((n >> 16) & 255, (n >> 8) & 255, n & 255)
}

export const chromaOf = (lab: Lab) => Math.hypot(lab[1], lab[2])

// ---------- 调色板 ----------

const dist2 = (p: Lab, q: Lab) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2

/**
 * 确定性 k-means：初始中心用最远点法（第一个取离均值最近的点），固定迭代次数
 * 最远点法比亮度分位数更容易抓到占比小但很饱和的颜色
 */
export function kmeans(points: Lab[], k: number, iterations = KMEANS_ITERATIONS) {
  const n = points.length
  const mean: Lab = [0, 0, 0]
  for (const p of points) {
    mean[0] += p[0] / n
    mean[1] += p[1] / n
    mean[2] += p[2] / n
  }
  let first = 0
  let best = Infinity
  for (let i = 0; i < n; i++) {
    const d = dist2(points[i], mean)
    if (d < best) {
      best = d
      first = i
    }
  }
  const centers: Lab[] = [[...points[first]] as Lab]
  const minD = points.map((p) => dist2(p, centers[0]))
  while (centers.length < k) {
    let far = 0
    for (let i = 1; i < n; i++) if (minD[i] > minD[far]) far = i
    if (minD[far] < 1e-8) break // 剩下的点都已与某个中心重合（纯色图）
    const c = [...points[far]] as Lab
    centers.push(c)
    for (let i = 0; i < n; i++) minD[i] = Math.min(minD[i], dist2(points[i], c))
  }

  const assign = new Int32Array(n)
  const counts = new Array(centers.length).fill(0)
  for (let it = 0; it < iterations; it++) {
    const sums = centers.map(() => [0, 0, 0])
    counts.fill(0)
    for (let i = 0; i < n; i++) {
      let bi = 0
      let bd = Infinity
      for (let c = 0; c < centers.length; c++) {
        const d = dist2(points[i], centers[c])
        if (d < bd) {
          bd = d
          bi = c
        }
      }
      assign[i] = bi
      counts[bi]++
      sums[bi][0] += points[i][0]
      sums[bi][1] += points[i][1]
      sums[bi][2] += points[i][2]
    }
    for (let c = 0; c < centers.length; c++) {
      if (counts[c] > 0) centers[c] = [sums[c][0] / counts[c], sums[c][1] / counts[c], sums[c][2] / counts[c]]
    }
  }
  return centers.map((center, i) => ({ center, weight: counts[i] / n })).filter((c) => c.weight > 0)
}

/** 从 RGB 原始像素（3 通道）计算调色板与特征色 */
export function colorsFromPixels(rgb: Uint8Array | Buffer): PhotoColors | null {
  const n = Math.floor(rgb.length / 3)
  if (n === 0) return null
  const points: Lab[] = new Array(n)
  for (let i = 0; i < n; i++) points[i] = rgbToOklab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])

  const clusters = kmeans(points, PALETTE_K).sort((a, b) => b.weight - a.weight)
  const palette = clusters.map((c) => ({ hex: oklabToHex(c.center), weight: Math.round(c.weight * 1000) / 1000 }))

  // 特征色：score = weight * (chroma + ε)，占比 < 8% 的簇不参与；全是低饱和则取最重的簇
  const eligible = clusters.filter((c) => c.weight >= MIN_ACCENT_WEIGHT)
  let pick = clusters[0]
  if (eligible.some((c) => chromaOf(c.center) >= GREY_CHROMA)) {
    let bestScore = -1
    for (const c of eligible) {
      const score = c.weight * (chromaOf(c.center) + CHROMA_EPSILON)
      if (score > bestScore) {
        bestScore = score
        pick = c
      }
    }
  }
  return { palette, accentColor: oklabToHex(pick.center) }
}

/** 从图片数据（缩略图 Buffer 或文件路径）提取颜色；只解码缩略图，不碰原图 */
export async function extractPhotoColors(input: Buffer | string): Promise<PhotoColors | null> {
  const { data } = await sharp(input)
    .resize(SAMPLE_SIZE, SAMPLE_SIZE, { fit: 'inside' })
    .removeAlpha()
    .toColorspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  return colorsFromPixels(data)
}

// ---------- 按天汇总 ----------

const DISTINCT_DELTA = 0.04 // OKLab 距离小于此值视为同一种颜色

/**
 * 一天的代表色（accentColor 列表 -> 单个颜色）：
 * 直接平均 a/b 会让红+蓝变成灰褐色（互相抵消），所以
 * - L：OKLab 的 L 取均值
 * - 色度：各图色度的均值（不被抵消）
 * - 色相：用 a/b 向量均值的方向
 * 最后按“均值色度 + 向量均值方向”重建，既保持亮度又不发灰
 */
export function dayColor(accents: string[]): string | null {
  if (!accents.length) return null
  const labs = accents.map(hexToOklab)
  const n = labs.length
  const L = labs.reduce((s, c) => s + c[0], 0) / n
  const chroma = labs.reduce((s, c) => s + chromaOf(c), 0) / n
  const A = labs.reduce((s, c) => s + c[1], 0) / n
  const B = labs.reduce((s, c) => s + c[2], 0) / n
  const norm = Math.hypot(A, B)
  // 向量几乎完全抵消时色相无意义，退回到第一张图的色相
  const [ha, hb] = norm > 1e-4 ? [A / norm, B / norm] : [labs[0][1] / (chromaOf(labs[0]) || 1), labs[0][2] / (chromaOf(labs[0]) || 1)]
  return oklabToHex([L, ha * chroma, hb * chroma])
}

/** 一天里最多 limit 个不同的特征色：按出现次数降序，感知上接近的合并（只保留靠前的） */
export function dayDistinctColors(accents: string[], limit = 5): string[] {
  const counts = new Map<string, number>()
  for (const h of accents) counts.set(h, (counts.get(h) || 0) + 1)
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h) // Map 保持插入序，次数相同按先出现排
  const out: string[] = []
  for (const h of sorted) {
    const lab = hexToOklab(h)
    if (out.every((o) => Math.sqrt(dist2(lab, hexToOklab(o))) >= DISTINCT_DELTA)) out.push(h)
    if (out.length >= limit) break
  }
  return out
}
