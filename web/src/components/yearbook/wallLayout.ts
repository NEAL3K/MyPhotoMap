export interface Box { x: number; y: number; w: number; h: number }

/** 按顺序分成 n 行，让最宽的一行尽量窄 */
function split(ratios: number[], n: number): number[][] {
  let best: { worst: number; rows: number[][] } = { worst: Infinity, rows: [] }
  const walk = (start: number, left: number, worst: number, rows: number[][]) => {
    if (worst >= best.worst) return
    if (left === 1) {
      const row = ratios.slice(start)
      worst = Math.max(worst, row.reduce((a, b) => a + b, 0))
      if (worst < best.worst) best = { worst, rows: [...rows, row] }
      return
    }
    let sum = 0
    for (let end = start + 1; end <= ratios.length - left + 1; end++) {
      sum += ratios[end - 1]
      walk(end, left - 1, Math.max(worst, sum), [...rows, ratios.slice(start, end)])
    }
  }
  walk(0, n, 0, [])
  return best.rows
}

/**
 * 把几张照片不裁切地排进 width × height：每行等高、占满宽度，行数取照片总面积最大的那种。
 * height 为 null 时不限高（窄屏上下滚动），一行放到合适的高度为止。cap 是每张下方留给文字的高度，maxRows 限制行数
 */
export function wallLayout(ratios: number[], width: number, height: number | null, gap: number, cap: number, maxRows = Infinity): { boxes: Box[]; height: number } {
  if (!ratios.length || width <= 0) return { boxes: [], height: 0 }
  let best: { area: number; boxes: Box[]; height: number } | null = null
  for (let n = 1; n <= Math.min(ratios.length, height === null ? Infinity : maxRows); n++) {
    const rows = split(ratios, n)
    const heights = rows.map((r) => (width - gap * (r.length - 1)) / r.reduce((a, b) => a + b, 0))
    const total = heights.reduce((a, b) => a + b, 0)
    const room = height === null ? Infinity : height - n * cap - (n - 1) * gap
    if (room <= 0) break
    // 不限高时单行也不超过宽度的 1.2 倍，竖图不会占掉几屏
    const scale = Math.min(1, height === null ? (width * 1.2) / Math.max(...heights) : room / total)
    const boxes: Box[] = []
    let y = 0
    let area = 0
    rows.forEach((row, i) => {
      const h = heights[i] * scale
      // 高度先用完时，各行按实际照片宽度居中，间距不随照片缩放。
      let x = Math.max(0, (width - gap * (row.length - 1)) * (1 - scale) / 2)
      for (const r of row) {
        boxes.push({ x, y, w: r * h, h })
        area += r * h * h
        x += r * h + gap
      }
      y += h + cap + gap
    })
    const layout = { area, boxes, height: y - gap }
    if (height === null) {
      best = layout
      if (Math.min(...heights) >= width * (ratios.length > 3 ? 0.3 : 0.42)) break // 每张都够大了，不再多分行；张数多时允许小一点
    } else if (!best || area > best.area) best = layout
  }
  return best ?? { boxes: ratios.map(() => ({ x: 0, y: 0, w: 0, h: 0 })), height: 0 }
}
