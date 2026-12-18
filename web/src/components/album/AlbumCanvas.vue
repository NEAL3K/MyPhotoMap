<template>
  <div ref="rootEl" class="album-canvas" aria-label="相册概览画布" @pointerdown="onDown" @pointermove="onMove"
    @pointerup="onUp" @pointercancel="onUp">
    <!-- 世界层：相机只改它的 transform，缩略图列表不依赖相机，平移缩放时不会重渲染 -->
    <div ref="worldEl" class="world">
      <div v-for="c in layout.clusters" :key="c.key" class="cluster"
        :style="{ left: c.x + 'px', top: c.y + 'px', width: c.w + 'px', height: c.h + 'px' }">
        <div class="label" :data-w="c.fw + LABEL_SPILL" :style="{ maxWidth: c.fw + LABEL_SPILL + 'px' }"
          :title="c.cluster.sub ? `${c.cluster.title} · ${c.cluster.sub}` : c.cluster.title">
          <div class="l1">{{ c.cluster.title }}<template v-if="c.cluster.sub"> · {{ c.cluster.sub }}</template></div>
          <div class="l2">{{ onlyEdited ? `${c.n} 张成片` : `${c.n} 张 · 成片 ${c.cluster.editedCount}` }}</div>
        </div>
        <div class="grid" :style="{ gridTemplateColumns: `repeat(${c.cols}, ${CELL}px)` }">
          <div v-for="p in c.cluster.photos" :key="p.id" class="cell" :data-pid="p.id">
            <img v-if="p.thumbnailUrl" :src="p.thumbnailUrl" alt="" loading="lazy" decoding="async"
              draggable="false" />
          </div>
        </div>
      </div>
    </div>

    <!-- 缩略总览：点击/拖动即把相机移到该处 -->
    <div ref="mmEl" class="minimap" aria-hidden="true" @pointerdown.stop="onMmDown" @pointermove="onMmMove"
      @pointerup="onMmUp" @pointercancel="onMmUp">
      <i v-for="r in layout.mm.rects" :key="r.key" class="mm-cluster"
        :style="{ left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }"></i>
      <b ref="mmViewEl" class="mm-view"></b>
    </div>

    <div class="zoom-ctl" @pointerdown.stop>
      <button type="button" class="zbtn" aria-label="缩小" @click="zoomBy(1 / 1.35)">−</button>
      <span ref="zoomEl" class="zoom-pct">100%</span>
      <button type="button" class="zbtn" aria-label="放大" @click="zoomBy(1.35)">+</button>
      <button type="button" class="zbtn fit" @click="fit(true)">适应</button>
    </div>

    <div class="hint">拖动平移 · 滚轮缩放 · 点照片查看大图</div>
  </div>
</template>

<script lang="ts">
export type { AlbumCluster } from './types'
</script>

<script setup lang="ts">
import { onMounted, onUnmounted, shallowRef, watch, nextTick, ref } from 'vue'
import type { AlbumCluster } from './types'

const props = defineProps<{ clusters: AlbumCluster[]; onlyEdited: boolean }>()
// open：点了某张照片，rect 是这一格当时在屏幕上的位置（查看器从这里展开）
const emit = defineEmits<{ (e: 'open', photoId: string, rect: { x: number; y: number; w: number; h: number } | null): void }>()

// ---- 版式常量（世界坐标，单位 px） ----
const CELL = 66
const GAP = 5
const COL_GAP = 90
const ROW_GAP = 90
const LABEL_H = 50 // 簇上方给文字留的高度
const LABEL_MIN_W = 200 // 每团至少占这么宽，日期和地点不至于被截得只剩一两个字
const LABEL_SPILL = 30 // 标签最多伸进右侧间距这么宽，再长（多个城市）就截断
const MAX_COLS = 40 // 单日照片极多时别摊得太宽
// 适应视图的留白：顶部给导航和相册抬头，底部给控件
const HEAD_BOTTOM = 124 // 外层没给 --album-head-bottom 时的抬头下沿
const HEAD_GAP = 40 // 抬头下沿到照片簇顶的距离，簇上方的日期标签在这里
const PAD_B = 80
const PAD_X = 60
const K_MAX = 4
const FIT_K_CAP = 2 // 照片很少时别把画面放大到离谱
const MM_W = 170
const MM_H = 110
const MM_PAD = 8
const CLICK_SLOP = 4

interface Cluster {
  key: string
  x: number // 网格左上角（世界坐标）
  y: number
  w: number
  fw: number // 排版占位宽（≥ w，给标签留位）
  h: number
  cols: number
  n: number
  cluster: AlbumCluster
}
interface Layout {
  clusters: Cluster[]
  W: number
  H: number
  mm: { s: number; ox: number; oy: number; rects: { key: string; x: number; y: number; w: number; h: number }[] }
}
const EMPTY: Layout = { clusters: [], W: 1, H: 1, mm: { s: 1, ox: 0, oy: 0, rects: [] } }

const rootEl = ref<HTMLElement | null>(null)
const worldEl = ref<HTMLElement | null>(null)
const mmEl = ref<HTMLElement | null>(null)
const mmViewEl = ref<HTMLElement | null>(null)
const zoomEl = ref<HTMLElement | null>(null)

// 版式只在照片集变化时重算，相机状态全部放在普通变量里，避免触发渲染
const layout = shallowRef<Layout>(EMPTY)
const cellPos = new Map<string, { cx: number; cy: number }>()
let layoutSig = ''
let layoutGuess = false // 版式是用兜底尺寸算的，拿到真实尺寸后要重算

const cam = { x: 0, y: 0, k: 1 }
let cw = 0
let ch = 0
let fitK = 1
let kMin = 0.1
let userMoved = false // 自上次适应以来用户动过相机

// 适应视图的顶部留白：跟随外层抬头的下沿（宽窄屏不同）
function padT(): number {
  const el = rootEl.value
  const v = el ? parseFloat(getComputedStyle(el).getPropertyValue('--album-head-bottom')) : NaN
  return (Number.isFinite(v) && v > 0 ? v : HEAD_BOTTOM) + HEAD_GAP
}

const isLow = () => document.documentElement.dataset.motion === 'low'
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

// ---------- 版式 ----------
function buildLayout() {
  const w = cw || 1600
  const h = ch || 900
  layoutGuess = !cw
  const availW = Math.max(1, w - PAD_X * 2)
  const availH = Math.max(1, h - padT() - PAD_B)

  const items = props.clusters.map((d) => {
    const n = d.photos.length
    const cols = Math.max(1, Math.min(n, MAX_COLS, Math.max(2, Math.ceil(Math.sqrt(n * 1.4)))))
    const rows = Math.max(1, Math.ceil(n / cols))
    const w = cols * CELL + (cols - 1) * GAP
    // fw：排版占位宽度，照片很少的一团也给标签留出位置
    return { d, n, cols, w, fw: Math.max(w, LABEL_MIN_W), h: rows * CELL + (rows - 1) * GAP }
  })

  const flow = (width: number) => {
    const pos: { x: number; y: number }[] = []
    let x = 0
    let rowTop = 0
    let rowStart = 0
    let rowMaxH = 0
    let W = 0
    const closeRow = (end: number) => {
      for (let i = rowStart; i < end; i++) pos[i].y = rowTop + LABEL_H
    }
    items.forEach((it, i) => {
      if (x > 0 && x + it.fw > width) {
        closeRow(i)
        rowTop += LABEL_H + rowMaxH + ROW_GAP
        rowStart = i
        rowMaxH = 0
        x = 0
      }
      pos.push({ x, y: 0 })
      x += it.fw + COL_GAP
      W = Math.max(W, x - COL_GAP)
      rowMaxH = Math.max(rowMaxH, it.h)
    })
    closeRow(items.length)
    return { pos, W: Math.max(1, W), H: Math.max(1, rowTop + LABEL_H + rowMaxH) }
  }

  let best = flow(1)
  if (items.length) {
    const maxW = Math.max(...items.map((it) => it.fw))
    const totalW = items.reduce((s, it) => s + it.fw + COL_GAP, 0) - COL_GAP
    // 在“最窄”到“一行排完”之间试一批换行宽度，挑 fit 后放得最大的（即最贴合容器比例）
    const STEPS = 40
    let bestK = -1
    for (let i = 0; i < STEPS; i++) {
      const width = totalW > maxW ? maxW * Math.pow(totalW / maxW, i / (STEPS - 1)) : maxW
      const f = flow(width)
      const k = Math.min(availW / f.W, availH / f.H)
      if (k > bestK + 1e-9) {
        bestK = k
        best = f
      }
      if (totalW <= maxW) break
    }
  }

  cellPos.clear()
  const clusters: Cluster[] = items.map((it, i) => {
    const { x, y } = best.pos[i]
    it.d.photos.forEach((p, j) => {
      if (cellPos.has(p.id)) return
      cellPos.set(p.id, {
        cx: x + (j % it.cols) * (CELL + GAP) + CELL / 2,
        cy: y + Math.floor(j / it.cols) * (CELL + GAP) + CELL / 2,
      })
    })
    return { key: it.d.key, x, y, w: it.w, fw: it.fw, h: it.h, cols: it.cols, n: it.n, cluster: it.d }
  })

  const s = Math.min((MM_W - MM_PAD * 2) / best.W, (MM_H - MM_PAD * 2) / best.H)
  const mm = {
    s,
    ox: (MM_W - best.W * s) / 2,
    oy: (MM_H - best.H * s) / 2,
    rects: [] as { key: string; x: number; y: number; w: number; h: number }[],
  }
  mm.rects = clusters.map((c) => ({
    key: c.key,
    x: mm.ox + c.x * s,
    y: mm.oy + c.y * s,
    w: Math.max(1.5, c.w * s),
    h: Math.max(1.5, c.h * s),
  }))
  layout.value = { clusters, W: best.W, H: best.H, mm }
  layoutSig = signature()
  nextTick(() => {
    collectLabels()
    lastInv = NaN
    applyNow()
  })
}

function signature() {
  return props.clusters.map((d) => d.key + '|' + d.photos.map((p) => p.id).join(',')).join(';')
}

// ---------- 相机 ----------
function computeFit() {
  const L = layout.value
  const availW = Math.max(1, cw - PAD_X * 2)
  const top = padT()
  const availH = Math.max(1, ch - top - PAD_B)
  fitK = Math.min(availW / L.W, availH / L.H)
  kMin = Math.min(0.1, fitK * 0.5)
  const k = clamp(Math.min(fitK, FIT_K_CAP), kMin, K_MAX)
  return {
    k,
    x: PAD_X + (availW - L.W * k) / 2,
    y: top + (availH - L.H * k) / 2,
  }
}

function fit(animated: boolean) {
  const t = computeFit()
  userMoved = false
  if (animated) animateTo(t, 320)
  else {
    cancelAnim()
    cam.x = t.x
    cam.y = t.y
    cam.k = t.k
    applyNow()
  }
}

// ---------- 写入 DOM（相机唯一出口） ----------
let labels: HTMLElement[] = []
let lastInv = NaN
let lastPct = ''
let rafApply = 0

function collectLabels() {
  widthInv = NaN
  labels = worldEl.value ? Array.from(worldEl.value.querySelectorAll<HTMLElement>('.label')) : []
}

function schedule() {
  if (rafApply) return
  rafApply = requestAnimationFrame(() => {
    rafApply = 0
    applyNow()
  })
}

function applyNow() {
  const w = worldEl.value
  if (!w) return
  w.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`

  // 文字反向缩放，缩得很小时仍可读。直接写各标签而不是写继承变量，避免整棵缩略图树样式失效
  const inv = Math.max(1, 0.75 / cam.k)
  if (Math.abs(inv - lastInv) > 0.002 || Number.isNaN(lastInv)) {
    lastInv = inv
    const v = inv === 1 ? '' : `scale(${inv})`
    for (const el of labels) el.style.transform = v
  }
  // 交互中只改 transform；收窄标签宽度要重排文字，几百个标签每帧做会超出帧预算，等停下来再做
  if (!w.style.willChange) syncLabelWidths()

  const pct = Math.round(cam.k * 100) + '%'
  if (pct !== lastPct && zoomEl.value) {
    lastPct = pct
    zoomEl.value.textContent = pct
  }

  // 缩略图里的视口框
  const v = mmViewEl.value
  if (v && cw) {
    const { s, ox, oy } = layout.value.mm
    const x = ox + (-cam.x / cam.k) * s
    const y = oy + (-cam.y / cam.k) * s
    v.style.width = Math.max(2, (cw / cam.k) * s) + 'px'
    v.style.height = Math.max(2, (ch / cam.k) * s) + 'px'
    v.style.transform = `translate(${x}px, ${y}px)`
  }
}

// 放大后的标签按比例收窄可用宽度，缩小视图时也不会压到右边那一团
let widthInv = NaN
function syncLabelWidths() {
  if (widthInv === lastInv) return
  widthInv = lastInv
  for (const el of labels) el.style.maxWidth = Number(el.dataset.w) / lastInv + 'px'
}

// will-change 只在交互期间开启，结束 200ms 后移除，让浏览器按新缩放重新栅格化
let holding = false
let animating = false
let willTimer = 0
function touchWill() {
  const w = worldEl.value
  if (!w) return
  w.style.willChange = 'transform'
  clearTimeout(willTimer)
  if (!holding && !animating) {
    willTimer = window.setTimeout(() => {
      if (worldEl.value) worldEl.value.style.willChange = ''
      syncLabelWidths()
    }, 200)
  }
}

// ---------- 动画：rAF + 缓动，apply 仍是唯一出口 ----------
let animId = 0
let animTo: { x: number; y: number; k: number } | null = null

function cancelAnim() {
  if (animId) cancelAnimationFrame(animId)
  animId = 0
  animating = false
  animTo = null
}

function animateTo(to: { x: number; y: number; k: number }, ms: number, done?: () => void) {
  cancelAnim()
  const target = { x: to.x, y: to.y, k: clamp(to.k, kMin, K_MAX) }
  if (isLow() || ms <= 0) {
    cam.x = target.x
    cam.y = target.y
    cam.k = target.k
    applyNow()
    done?.()
    return
  }
  // 以视口中心的世界点 + 对数缩放插值，放大时不会“漂”
  const c0x = (cw / 2 - cam.x) / cam.k
  const c0y = (ch / 2 - cam.y) / cam.k
  const c1x = (cw / 2 - target.x) / target.k
  const c1y = (ch / 2 - target.y) / target.k
  const l0 = Math.log(cam.k)
  const l1 = Math.log(target.k)
  const t0 = performance.now()
  animating = true
  animTo = target
  touchWill()
  const step = (now: number) => {
    const p = Math.min(1, (now - t0) / ms)
    const e = 1 - Math.pow(1 - p, 3)
    const k = Math.exp(l0 + (l1 - l0) * e)
    cam.k = k
    cam.x = cw / 2 - (c0x + (c1x - c0x) * e) * k
    cam.y = ch / 2 - (c0y + (c1y - c0y) * e) * k
    applyNow()
    if (p < 1) {
      animId = requestAnimationFrame(step)
    } else {
      animId = 0
      animating = false
      animTo = null
      touchWill()
      done?.()
    }
  }
  animId = requestAnimationFrame(step)
}

// 以 (px,py)（容器坐标）为锚点缩放 cam，返回新的相机值，不写入
function zoomedAt(base: { x: number; y: number; k: number }, px: number, py: number, factor: number) {
  const k = clamp(base.k * factor, kMin, K_MAX)
  const r = k / base.k
  return { k, x: px - (px - base.x) * r, y: py - (py - base.y) * r }
}

function zoomBy(factor: number) {
  userMoved = true
  const base = animTo ?? cam
  animateTo(zoomedAt(base, cw / 2, ch / 2, factor), 200)
}

// ---------- 指针：拖动平移 / 点击照片 ----------
let pointerId: number | null = null
let startX = 0
let startY = 0
let lastX = 0
let lastY = 0
let moved = false
let downPid: string | null = null

function onDown(e: PointerEvent) {
  if (e.button !== 0 || pointerId !== null) return
  const t = e.target as HTMLElement | null
  downPid = t?.closest?.('[data-pid]')?.getAttribute('data-pid') ?? null
  pointerId = e.pointerId
  startX = lastX = e.clientX
  startY = lastY = e.clientY
  moved = false
  rootEl.value?.setPointerCapture(e.pointerId)
  cancelAnim()
  holding = true
  touchWill()
}

function onMove(e: PointerEvent) {
  if (e.pointerId !== pointerId) return
  if (!moved) {
    if (Math.hypot(e.clientX - startX, e.clientY - startY) < CLICK_SLOP) return
    moved = true
    userMoved = true
    // 拖动期间世界层不接收指针事件，省去悬停命中测试
    rootEl.value?.classList.add('is-dragging')
  }
  cam.x += e.clientX - lastX
  cam.y += e.clientY - lastY
  lastX = e.clientX
  lastY = e.clientY
  schedule()
}

function onUp(e: PointerEvent) {
  if (e.pointerId !== pointerId) return
  pointerId = null
  holding = false
  touchWill()
  rootEl.value?.classList.remove('is-dragging')
  try {
    rootEl.value?.releasePointerCapture(e.pointerId)
  } catch {
    /* 已释放 */
  }
  if (!moved && downPid && e.type === 'pointerup') openPhoto(downPid)
  downPid = null
}

// 点照片：相机不动，直接交给查看器从这一格展开；退出看图后画布还在原处
function openPhoto(id: string) {
  const r = cellEl(id)?.getBoundingClientRect()
  emit('open', id, r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null)
}

function cellEl(id: string): HTMLElement | null {
  return worldEl.value?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(id)}"]`) ?? null
}

// 定位到某张照片（退出看图时用）：平移到可用画布视觉中央，并把该区域合理放大到一眼看清内容且保留邻近上下文；
// 若用户原本已放得更大则保持原缩放不缩小。到位后在目标格上方播一次琥珀描边脉冲
const FOCUS_VIEW_RATIO = 0.16 // 目标单格在屏幕上约占视口短边的比例（1080p 约 173px，1440p 约 185px）
const FOCUS_K_MIN = 2.0
const FOCUS_K_MAX = 2.8
function focusPhoto(id: string) {
  const pos = cellPos.get(id)
  if (!pos || !cw || !ch) return
  userMoved = true
  const base = animTo ?? cam
  const targetK = clamp((Math.min(cw, ch) * FOCUS_VIEW_RATIO) / CELL, FOCUS_K_MIN, Math.min(FOCUS_K_MAX, K_MAX))
  const k = Math.max(base.k, targetK)
  const headBottom = padT() - HEAD_GAP
  const viewCy = headBottom + Math.max(0, ch - headBottom - PAD_B) / 2
  animateTo({ k, x: cw / 2 - pos.cx * k, y: viewCy - pos.cy * k }, 460, () => pulse(id))
}

let pulseTimer = 0
let pulsed: HTMLElement | null = null
function pulse(id: string) {
  clearTimeout(pulseTimer)
  pulsed?.classList.remove('pulse')
  const el = cellEl(id)
  if (!el) return
  void el.offsetWidth // 同一格连续两次也重新播放
  el.classList.add('pulse')
  pulsed = el
  pulseTimer = window.setTimeout(() => {
    el.classList.remove('pulse')
    pulsed = null
  }, 1750)
}

defineExpose({ focusPhoto })

// ---------- 滚轮 ----------
function onWheel(e: WheelEvent) {
  e.preventDefault()
  const root = rootEl.value
  if (!root) return
  cancelAnim()
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
  let dy = e.deltaY * unit
  const factor = e.ctrlKey ? Math.exp(-clamp(dy, -60, 60) * 0.01) : Math.exp(-clamp(dy, -300, 300) * 0.0015)
  const r = root.getBoundingClientRect()
  const z = zoomedAt(cam, e.clientX - r.left, e.clientY - r.top, factor)
  cam.x = z.x
  cam.y = z.y
  cam.k = z.k
  userMoved = true
  touchWill()
  schedule()
}

// ---------- 缩略总览交互 ----------
let mmDrag = false
function mmRecenter(e: PointerEvent) {
  const el = mmEl.value
  if (!el) return
  const r = el.getBoundingClientRect()
  const { s, ox, oy } = layout.value.mm
  const wx = (e.clientX - r.left - el.clientLeft - ox) / s
  const wy = (e.clientY - r.top - el.clientTop - oy) / s
  cancelAnim()
  cam.x = cw / 2 - wx * cam.k
  cam.y = ch / 2 - wy * cam.k
  userMoved = true
  touchWill()
  schedule()
}
function onMmDown(e: PointerEvent) {
  if (e.button !== 0) return
  mmDrag = true
  mmEl.value?.setPointerCapture(e.pointerId)
  holding = true
  mmRecenter(e)
}
function onMmMove(e: PointerEvent) {
  if (mmDrag) mmRecenter(e)
}
function onMmUp(e: PointerEvent) {
  if (!mmDrag) return
  mmDrag = false
  holding = false
  touchWill()
  try {
    mmEl.value?.releasePointerCapture(e.pointerId)
  } catch {
    /* 已释放 */
  }
}

// ---------- 尺寸 ----------
let ro: ResizeObserver | null = null

function measure() {
  const root = rootEl.value
  if (!root) return
  const w = root.clientWidth
  const h = root.clientHeight
  if (!w || !h) return // v-show 隐藏时为 0，忽略
  if (w === cw && h === ch) return
  cw = w
  ch = h
  if (layoutGuess) {
    // 首次拿到真实尺寸：按真实比例重排版式
    buildLayout()
    fit(false)
    return
  }
  const t = computeFit()
  if (!userMoved && !animating) {
    cam.x = t.x
    cam.y = t.y
    cam.k = t.k
  }
  // 用户动过相机则保持原样
  schedule()
}

onMounted(() => {
  const root = rootEl.value
  if (!root) return
  root.addEventListener('wheel', onWheel, { passive: false })
  cw = root.clientWidth
  ch = root.clientHeight
  buildLayout()
  fit(false)
  ro = new ResizeObserver(measure)
  ro.observe(root)
})

onUnmounted(() => {
  rootEl.value?.removeEventListener('wheel', onWheel)
  ro?.disconnect()
  cancelAnim()
  if (rafApply) cancelAnimationFrame(rafApply)
  clearTimeout(willTimer)
  clearTimeout(pulseTimer)
})

// 照片集变了：重排并回到适应视图；只是引用变了（内容相同）则只换数据、相机不动
watch(
  () => props.clusters,
  () => {
    if (!rootEl.value) return
    if (signature() === layoutSig) {
      const L = layout.value
      layout.value = { ...L, clusters: L.clusters.map((c, i) => ({ ...c, cluster: props.clusters[i] ?? c.cluster })) }
      nextTick(collectLabels)
      return
    }
    measure()
    buildLayout()
    fit(false)
  },
)

</script>

<style scoped>
.album-canvas {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  cursor: grab;
  /* 底色与静态点阵由页面外壳（AlbumPageShell 的看片台）画，画布本身透明 */
  color: var(--p-text);
}

.album-canvas.is-dragging {
  cursor: grabbing;
}

.album-canvas.is-dragging .world {
  pointer-events: none;
}

.world {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  transform-origin: 0 0;
}

.cluster {
  position: absolute;
}

.label {
  position: absolute;
  left: 0;
  bottom: 100%;
  margin-bottom: 10px;
  white-space: nowrap;
  transform-origin: 0 100%;
  pointer-events: none;
}

.l1,
.l2 {
  overflow: hidden;
  text-overflow: ellipsis;
}

.l1 {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--p-text);
}

.l2 {
  margin-top: 2px;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.3;
  color: var(--p-muted);
}

/* 每个簇独立绘制范围，减少重绘与合成成本 */
.grid {
  display: grid;
  gap: 5px;
  contain: layout paint;
}

.cell {
  position: relative;
  width: 66px;
  height: 66px;
  overflow: hidden;
  cursor: pointer;
  background: color-mix(in srgb, var(--p-muted) 16%, transparent);
}

.cell img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  -webkit-user-drag: none;
}

/* 内描边，不会被格子的 overflow 裁掉 */
.cell:hover {
  outline: 2px solid color-mix(in srgb, var(--p-text) 60%, transparent);
  outline-offset: -2px;
}

/* 退出看图后定位到的那一格：用顶层伪元素画在照片上方，避免内阴影被 <img> 遮挡；日间/夜间皆一眼醒目 */
.cell.pulse {
  z-index: 2;
  outline: 1.5px solid rgba(224, 166, 58, 0.85);
  outline-offset: 1px;
  animation: cell-pulse-outline 1.7s ease-out both;
}

.cell.pulse::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  box-shadow: inset 0 0 0 2px rgba(224, 166, 58, 0.98), inset 0 0 0 3px rgba(0, 0, 0, 0.32);
  background: rgba(224, 166, 58, 0.08);
  animation: cell-pulse-ring 1.7s ease-out both;
}

@keyframes cell-pulse-outline {
  0% { outline-color: rgba(224, 166, 58, 0.35); }
  12%, 55% { outline-color: rgba(224, 166, 58, 0.85); }
  100% { outline-color: rgba(224, 166, 58, 0); }
}

@keyframes cell-pulse-ring {
  0% { opacity: 0.35; }
  12%, 55% { opacity: 1; }
  100% { opacity: 0; }
}

/* ---- 界面层：不随相机缩放 ---- */
.minimap {
  position: absolute;
  top: calc(var(--album-head-bottom, 124px) + 16px); /* 抬头下沿下方 */
  right: 24px;
  width: 170px;
  height: 110px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--p-line) 65%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--p-bg) 72%, transparent);
  backdrop-filter: blur(8px);
  cursor: pointer;
}

/* 每团一块：很淡的描边小块，不画成实心色块 */
.mm-cluster {
  position: absolute;
  box-sizing: border-box;
  border-radius: 1px;
  border: 1px solid color-mix(in srgb, var(--p-muted) 30%, transparent);
  background: color-mix(in srgb, var(--p-muted) 7%, transparent);
}

.mm-view {
  position: absolute;
  left: 0;
  top: 0;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--p-text) 55%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--p-text) 3%, transparent);
  pointer-events: none;
}

.zoom-ctl {
  position: absolute;
  right: 24px;
  bottom: 24px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 16px;
  border: 1px solid var(--p-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--p-bg) 80%, transparent);
  cursor: default;
}

.zbtn {
  padding: 0;
  border: none;
  background: none;
  color: var(--p-text);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.zbtn:hover {
  opacity: 0.6;
}

.zbtn.fit {
  margin-left: 4px;
  padding-left: 12px;
  border-left: 1px solid var(--p-line);
}

.zoom-pct {
  min-width: 38px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--p-muted);
}

.hint {
  position: absolute;
  left: 72px; /* 让开左下角的设置按钮 */
  bottom: 24px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--p-muted);
  pointer-events: none;
}

html[data-motion='low'] .zbtn {
  transition: none;
}

/* 低动效：不闪动，清晰静态琥珀描边停留片刻后移除 */
html[data-motion='low'] .cell.pulse,
html[data-motion='low'] .cell.pulse::after {
  animation: none;
}

html[data-motion='low'] .cell.pulse {
  outline-color: rgba(224, 166, 58, 0.82);
}

html[data-motion='low'] .cell.pulse::after {
  opacity: 1;
}

/* 窄屏：抬头占满顶部宽度，缩略总览和操作提示会与它和缩放按钮重叠，收起 */
@media (max-width: 900px) {
  .minimap,
  .hint {
    display: none;
  }
}
</style>
