/**
 * 删除相册的消散特效：把相册卡片上叠放的相纸（封面和下面的相纸，含投影）画到一张离屏画布上，
 * 再按小方格取样成粒子，由一道扫过相纸的“波”带着随机错开，一格一格地从原位脱落，向上、向外缓缓飘走并淡出。
 *
 * - 没有脱落的部分仍是那张高清快照，开始的那一帧和原来的卡片看上去一样（不会先变成色块）；
 * - 粒子数量封顶（约 2500），只在用到的区域里画一张画布，不碰整个页面；
 * - 画布固定在视口里，跟着滚动容器的位移补偿，消散期间滚动页面也不会错位；
 * - 结束（或被取消）后画布立刻移除。
 */

export interface DissolveHandle {
  /** 全部粒子消失、画布已清理后兑现 */
  done: Promise<void>
  /** 提前结束：立刻移除画布 */
  cancel: () => void
}

const MAX_PARTICLES = 2500
const MIN_CELL = 4 // 方格最小边长（CSS 像素）

function scrollParent(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p
  }
  return (document.scrollingElement as HTMLElement) ?? document.documentElement
}

function parseOrigin(s: string, w: number, h: number): [number, number] {
  const v = s.split(' ').map((x) => parseFloat(x))
  return [Number.isFinite(v[0]) ? v[0] : w / 2, Number.isFinite(v[1]) ? v[1] : h / 2]
}

/** 把相册卡片上的 .stack（几张相纸）消散掉。调用时 .stack 必须还在文档里、有尺寸 */
export function dissolveStack(stack: HTMLElement, duration = 1000): DissolveHandle {
  const papers = Array.from(stack.querySelectorAll<HTMLElement>('.pr'))
  const stackRect = stack.getBoundingClientRect()
  const dark = document.documentElement.classList.contains('dark')

  // 要画的区域：所有相纸旋转后的外框，再向外留出投影的余量
  let l = stackRect.left, t = stackRect.top, r = stackRect.right, b = stackRect.bottom
  for (const p of papers) {
    const pr = p.getBoundingClientRect()
    l = Math.min(l, pr.left); t = Math.min(t, pr.top); r = Math.max(r, pr.right); b = Math.max(b, pr.bottom)
  }
  const PAD = 34
  const rx = Math.floor(l - PAD)
  const ry = Math.floor(t - PAD)
  const W = Math.ceil(r - l + PAD * 2)
  const H = Math.ceil(b - t + PAD * 2 + 8)
  const s = Math.min(window.devicePixelRatio || 1, 2)

  // ---- 快照 ----
  const snap = document.createElement('canvas')
  snap.width = Math.ceil(W * s)
  snap.height = Math.ceil(H * s)
  const sc = snap.getContext('2d', { willReadFrequently: true })
  if (!sc) return { done: Promise.resolve(), cancel() {} }

  const ordered = [...papers].sort((a, c) => (parseInt(getComputedStyle(a).zIndex) || 0) - (parseInt(getComputedStyle(c).zIndex) || 0))
  for (const p of ordered) {
    const cs = getComputedStyle(p)
    const w = p.offsetWidth
    const h = p.offsetHeight
    const m = cs.transform && cs.transform !== 'none' ? new DOMMatrix(cs.transform) : new DOMMatrix()
    const [ox, oy] = parseOrigin(cs.transformOrigin, w, h)
    sc.save()
    sc.setTransform(s, 0, 0, s, 0, 0)
    sc.translate(stackRect.left - rx + p.offsetLeft, stackRect.top - ry + p.offsetTop)
    sc.translate(ox, oy)
    sc.transform(m.a, m.b, m.c, m.d, m.e, m.f)
    sc.translate(-ox, -oy)
    const img = p.querySelector('img')
    const hasImg = !!img && img.complete && img.naturalWidth > 0 && parseFloat(getComputedStyle(img).opacity) > 0.5
    const empty = stack.classList.contains('is-empty')
    // 纸面（带两层投影）
    sc.fillStyle = empty ? 'rgba(0,0,0,0)' : cs.backgroundColor
    if (!empty) {
      const layers = dark
        ? [[0.4, 1, 2], [0.5, 8, 24]]
        : [[0.06, 1, 2], [0.08, 8, 24]]
      for (const [a, oyy, blur] of layers) {
        sc.shadowColor = `rgba(0,0,0,${a})`
        sc.shadowOffsetY = oyy * s
        sc.shadowBlur = blur * s
        sc.fillRect(0, 0, w, h)
      }
    }
    sc.shadowColor = 'transparent'
    sc.shadowBlur = 0
    sc.shadowOffsetY = 0
    const pad = parseFloat(cs.paddingLeft) || 0
    const iw = w - pad * 2
    const ih = h - pad * 2
    if (hasImg && img) {
      const k = Math.max(iw / img.naturalWidth, ih / img.naturalHeight)
      const sw = iw / k
      const sh = ih / k
      sc.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, pad, pad, iw, ih)
    } else if (empty) {
      sc.strokeStyle = getComputedStyle(p.querySelector('.blank') ?? p).borderTopColor
      sc.setLineDash([4, 3])
      sc.strokeRect(pad + 0.5, pad + 0.5, iw - 1, ih - 1)
    } else {
      const blank = p.querySelector('.blank')
      sc.fillStyle = blank ? getComputedStyle(blank).backgroundColor : cs.backgroundColor
      sc.fillRect(pad, pad, iw, ih)
    }
    sc.restore()
  }

  // ---- 取样成粒子 ----
  let data: ImageData
  try {
    data = sc.getImageData(0, 0, snap.width, snap.height)
  } catch {
    return { done: Promise.resolve(), cancel() {} } // 画布被污染（跨域图片）：不播特效
  }
  const cell = Math.max(MIN_CELL, Math.ceil(Math.sqrt((stackRect.width * stackRect.height) / MAX_PARTICLES)))
  const cols = Math.ceil(W / cell)
  const rows = Math.ceil(H / cell)
  const cx = (stackRect.left - rx) + stackRect.width / 2
  const cy = (stackRect.top - ry) + stackRect.height / 2

  const px: number[] = [], py: number[] = [], col: string[] = []
  const tsArr: number[] = [], life: number[] = [], vx: number[] = [], rise: number[] = [], ph: number[] = []
  const cellsAll: number[] = [] // 每个方格（含只有投影的）在脱落时都要从底图上擦掉
  const cellStart: number[] = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * cell + cell / 2
      const y = j * cell + cell / 2
      // 方格里取 3×3 个点，挑不透明度最高的那个定颜色：只看中心点的话，相纸的细边、投影的淡边会落在“空”方格里
      let best = -1
      let o = 0
      for (let sj = 0; sj < 3; sj++) {
        for (let si = 0; si < 3; si++) {
          const sx = Math.min(snap.width - 1, Math.floor((i * cell + ((si + 0.5) / 3) * cell) * s))
          const sy = Math.min(snap.height - 1, Math.floor((j * cell + ((sj + 0.5) / 3) * cell) * s))
          const k = (sy * snap.width + sx) * 4
          if (data.data[k + 3] > best) {
            best = data.data[k + 3]
            o = k
          }
        }
      }
      // 波：从左下扫向右上，再叠上随机，让边缘是毛的
      const wave = Math.min(1, Math.max(0, (x / W) * 0.65 + ((H - y) / H) * 0.35))
      const w = wave * 0.72 + Math.random() * 0.28
      const T = duration
      const start = w * T * 0.5
      // 每个方格（包括只有淡淡投影、甚至看上去全空的）到点都要从底图上擦掉，否则卡片的轮廓会以很淡的样子留到画布移除
      cellsAll.push(i, j)
      cellStart.push(start)
      if (best < 70) continue // 太淡的（投影的边）只是擦掉，不飞
      px.push(x); py.push(y)
      col.push(`rgb(${data.data[o]},${data.data[o + 1]},${data.data[o + 2]})`)
      tsArr.push(start)
      life.push(T * (0.42 + Math.random() * 0.1))
      vx.push((Math.random() - 0.5) * 36 + ((x - cx) / W) * 46)
      rise.push(46 + Math.random() * 96)
      ph.push(Math.random() * Math.PI * 2)
    }
  }
  const N = px.length
  if (!N) return { done: Promise.resolve(), cancel() {} }

  // 底图：没脱落的部分；脱落的方格从上面擦掉
  const rem = document.createElement('canvas')
  rem.width = snap.width
  rem.height = snap.height
  rem.getContext('2d')!.drawImage(snap, 0, 0)
  const remCtx = rem.getContext('2d')!

  const cv = document.createElement('canvas')
  cv.width = snap.width
  cv.height = snap.height
  cv.setAttribute('aria-hidden', 'true')
  cv.style.cssText = `position:fixed;left:${rx}px;top:${ry}px;width:${W}px;height:${H}px;pointer-events:none;z-index:40;will-change:transform;`
  const ctx = cv.getContext('2d')!

  // 按开始时间排序，帧里只处理「已开始且没结束」的
  const order = Array.from({ length: N }, (_, i) => i).sort((a, c) => tsArr[a] - tsArr[c])
  const cellOrder = Array.from({ length: cellStart.length }, (_, i) => i).sort((a, c) => cellStart[a] - cellStart[c])

  const scroller = scrollParent(stack)
  const scroll0 = scroller.scrollTop
  let cancelled = false
  let raf = 0
  let resolve!: () => void
  const done = new Promise<void>((res) => (resolve = res))

  function finish() {
    cancelAnimationFrame(raf)
    cv.remove()
    resolve()
  }

  function drawFrame(now: number, t0: number) {
    const t = now - t0
    // 擦掉到点脱落的方格
    while (nextCell < cellOrder.length && cellStart[cellOrder[nextCell]] <= t) {
      const k = cellOrder[nextCell++]
      remCtx.clearRect(Math.floor(cellsAll[k * 2] * cell * s) - 1, Math.floor(cellsAll[k * 2 + 1] * cell * s) - 1, Math.ceil(cell * s) + 2, Math.ceil(cell * s) + 2)
    }
    // 方格都擦完了就整张清空，边缘取整留下的零星像素也不会残留
    if (nextCell >= cellOrder.length && !clearedAll) {
      clearedAll = true
      remCtx.clearRect(0, 0, rem.width, rem.height)
    }
    while (nextP < N && tsArr[order[nextP]] <= t) active.push(order[nextP++])
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, cv.width, cv.height)
    ctx.drawImage(rem, 0, 0)
    ctx.setTransform(s, 0, 0, s, 0, 0)
    let w2 = 0
    for (let n = 0; n < active.length; n++) {
      const i = active[n]
      const u = (t - tsArr[i]) / life[i]
      if (u >= 1) continue
      active[w2++] = i
      const e = Math.pow(u, 1.15)
      const x = px[i] + vx[i] * u + Math.sin(ph[i] + u * 5) * 4 * u
      const y = py[i] - rise[i] * e
      const size = cell * (1 - 0.55 * u)
      ctx.globalAlpha = Math.pow(1 - u, 1.25)
      ctx.fillStyle = col[i]
      ctx.fillRect(x - size / 2, y - size / 2, size, size)
    }
    active.length = w2
    ctx.globalAlpha = 1
    cv.style.transform = `translateY(${scroll0 - scroller.scrollTop}px)`
  }

  let nextCell = 0
  let clearedAll = false
  let nextP = 0
  const active: number[] = []

  document.body.appendChild(cv)
  const t0 = performance.now()
  drawFrame(t0, t0) // 第一帧和原来的卡片一样
  stack.style.visibility = 'hidden' // 同一个任务里换成画布，不会闪

  const total = duration * 1.02
  const loop = (now: number) => {
    if (cancelled) return
    if (now - t0 >= total && !active.length && nextP >= N) {
      finish()
      return
    }
    drawFrame(now, t0)
    raf = requestAnimationFrame(loop)
  }
  raf = requestAnimationFrame(loop)

  return {
    done,
    cancel() {
      cancelled = true
      finish()
    },
  }
}
