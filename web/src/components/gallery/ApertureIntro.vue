<template>
  <!-- 曝光遮罩：黑色层，不透明度随光圈通光面积变化（光圈小则暗、张开则亮）；张开与闭合都要有 -->
  <div v-if="visible" ref="dimEl" class="aperture-dim" :style="{ opacity: dimMax }" aria-hidden="true" />
  <div v-if="visible" ref="rootEl" class="aperture-intro" aria-hidden="true">
    <canvas ref="canvasEl" class="iris" />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { gsap } from 'gsap'
import { CustomEase } from 'gsap/CustomEase'
import { useMotion } from '../../composables/motion'
import { useColorMode } from '../../composables/colorMode'
import { armCloseFallback, notifyClosed, releaseIris } from '../../composables/irisTransition'

gsap.registerPlugin(CustomEase)

const props = withDefaults(defineProps<{ mode?: 'open' | 'close' }>(), { mode: 'open' })

const BLADE_COUNT = 8
// 枢轴到中心的距离（叶片绕外圈上的这个点转动）
const PIVOT_R = 520

// ===== 动画调参 =====
// 停顿时光孔直径占屏幕短边的比例：0.5 ≈ 光孔直径为屏幕短边的一半
const PAUSE_RATIO = 1
// 挂载后保持闭合、然后才开始张开的时间（秒）
const HOLD_CLOSED = 0.2
// 每帧最多推进的时间（秒）；主线程卡顿时动画只会稍慢，不会跳帧
const MAX_STEP = 1 / 30
// 快速张开到停顿位置的时长（秒）；三段合成为一条 C1 连续的缓动曲线
const OPEN_DURATION = 0.5
// 停顿阶段的时长（秒）；设为 0 则不停顿：张开与闭合都以 CLOSE_DURATION、CLOSE_EASE 为准，互为倒放
const PAUSE_DURATION = 0
// 停顿期间叶片仍缓慢转动的角度（度），让停顿有“呼吸感”而不是完全冻结
const PAUSE_CREEP = 5
// 最后一段完全张开的时长（秒）
const FINAL_DURATION = 0.3
// 叶片最终转到的角度（度）
const FULL_ANGLE = 72
// 光圈完全闭合时曝光遮罩的不透明度：不取纯黑，让深色叶片在画面上仍可辨认
const DIM_MAX = 1
// 深色主题下的值
const DIM_MAX_DARK = 1
// 切换页面时闭合的时长（秒）；不停顿时也是张开的总时长（此时 OPEN_DURATION / FINAL_DURATION 不起作用）
const CLOSE_DURATION = 0.6
// 闭合的缓动，'none' 为匀速；不停顿时也是张开叶片的缓动（闭合按它倒放） power1.out power1.in
const CLOSE_EASE = 'power1.in'
// 不停顿时，收尾的放大淡出在张开进行到这个比例时开始、与叶片同时结束，避免光孔开到屏幕边缘后出现空档；闭合倒放同一段运动，也随之对称变化
const NO_PAUSE_TAIL_AT = 0.45
// 前几帧只记录时间不推进，让页面首帧的布局与绘制在光圈闭合时完成，避免张开时卡顿
const WARMUP_FRAMES = 2

// 光圈收到最小时仍留下的小孔半径（viewBox 单位，1 单位 = 屏幕长边的 1/1000）；真实镜头最小光圈也不会完全闭死
const MIN_HOLE_R = 25
// 叶片内缘二次贝塞尔的控制点 x：使内缘最凹处 x = 70 + cx/2 = -MIN_HOLE_R，即 0° 时离圆心恰好 MIN_HOLE_R
const EDGE_CX = -2 * MIN_HOLE_R - 140

// 叶片内缘采样点（局部坐标）：中间二次贝塞尔曲线 + 两端 x=140 的直线段
function edgePoints(): Array<[number, number]> {
  const pts: Array<[number, number]> = []
  const n = 300
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    pts.push([u * u * 140 + 2 * u * t * EDGE_CX + t * t * 140, u * u * -700 + t * t * 700])
  }
  for (let i = 0; i <= 20; i++) {
    const y = (i / 20) * 700
    pts.push([140, 700 + y], [140, -700 - y])
  }
  return pts
}
const EDGE_POINTS = edgePoints()

// 叶片旋转 theta 度时光孔的内切半径（viewBox 单位）：内缘旋转后到原点的最小距离
function holeRadius(theta: number): number {
  const rad = (theta * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const py = -PIVOT_R
  let min = Infinity
  for (const [x, y] of EDGE_POINTS) {
    const dy = y - py
    const rx = x * cos - dy * sin
    const ry = x * sin + dy * cos + py
    min = Math.min(min, Math.hypot(rx, ry))
  }
  return min
}

// 二分查找使光孔直径达到 PAUSE_RATIO * 屏幕短边 的叶片角度
function pauseAngle(): number {
  const W = window.innerWidth
  const H = window.innerHeight
  const target = PAUSE_RATIO * Math.min(W, H)
  const unit = Math.max(W, H) / 1000
  const hi = FULL_ANGLE - PAUSE_CREEP - 1
  let lo = 0
  let up = hi
  for (let i = 0; i < 40; i++) {
    const mid = (lo + up) / 2
    if (2 * holeRadius(mid) * unit < target) lo = mid
    else up = mid
  }
  return Math.min(hi, Math.max(0, (lo + up) / 2))
}

// 由三段三次贝塞尔拼成的缓动：快速张开(power3.out 式) → 直线缓转 → 加速张开(power2.in 式)，
// 接缝处斜率一致（速度连续），避免“停—顿—停—冲”
function buildEasePath(thetaP: number): string {
  const T = OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION
  const p1 = thetaP / FULL_ANGLE
  const p2 = (thetaP + PAUSE_CREEP) / FULL_ANGLE
  const t1 = OPEN_DURATION / T
  const t2 = (OPEN_DURATION + PAUSE_DURATION) / T
  const m = (p2 - p1) / (t2 - t1)
  const clamp = (y: number) => Math.min(1, Math.max(0, y))
  const f = (n: number) => +n.toFixed(5)
  // Hermite 风格控制点：起点斜率 sA，终点斜率 sB
  const seg = (xa: number, ya: number, xb: number, yb: number, sA: number, sB: number) => {
    const dx = xb - xa
    return `C${f(xa + dx / 3)},${f(clamp(ya + (sA * dx) / 3))} ${f(xb - dx / 3)},${f(clamp(yb - (sB * dx) / 3))} ${f(xb)},${f(yb)}`
  }
  return [
    'M0,0',
    seg(0, 0, t1, p1, (3 * p1) / t1, m),
    seg(t1, p1, t2, p2, m, m),
    seg(t2, p2, 1, 1, m, (2 * (1 - p2)) / (1 - t2)),
  ].join(' ')
}

const { isLow } = useMotion()
const visible = ref(!isLow.value)
const rootEl = ref<HTMLElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const dimEl = ref<HTMLElement | null>(null)
// 按站内昼夜模式取遮罩上限，挂载时读一次
const dimMax = useColorMode().value.value === 'dark' ? DIM_MAX_DARK : DIM_MAX
let lastDim = -1
let tl: gsap.core.Timeline | null = null
let unmounted = false
let rafId = 0

// ===== 画布绘制 =====
// 叶片在 0–72° 转动中可能进入可见圆 r=548 的部分都在此范围内（叶片局部坐标，viewBox 单位）
const SPRITE_X0 = -1060
const SPRITE_X1 = 160
const SPRITE_Y0 = -920
const SPRITE_Y1 = 560
// 动画状态代理：theta 为叶片转角（度），由 gsap 驱动，每帧据此重绘
const iris = { theta: 0 }
let sprite: HTMLCanvasElement | null = null
let ctx: CanvasRenderingContext2D | null = null
// 首尾压叠修正用的离屏层，与主画布同尺寸
let layer: HTMLCanvasElement | null = null
let lctx: CanvasRenderingContext2D | null = null
let cw = 0
let ch = 0
let unit = 1
// 一次性创建的路径
const BLADE_PATH = new Path2D(`M 140 -1400 L 140 -700 Q ${EDGE_CX} 0 140 700 L 140 1400 L -1400 1400 L -1400 -1400 Z`)
const BARREL_PATH = new Path2D('M -4000 -4000 H 4000 V 4000 H -4000 Z M 548 0 A 548 548 0 1 0 -548 0 A 548 548 0 1 0 548 0 Z')
const RING_PATH = new Path2D()
RING_PATH.arc(0, 0, 548, 0, Math.PI * 2)

// 初始化画布尺寸，并把一片叶片预渲染成离屏精灵；之后每帧只做 8 次 drawImage，避免 SVG 整屏重绘
function setupCanvas(): boolean {
  const canvas = canvasEl.value
  if (!canvas) return false
  const W = window.innerWidth
  const H = window.innerHeight
  const dpr = Math.min(window.devicePixelRatio || 1, 4096 / Math.max(W, H))
  cw = Math.round(W * dpr)
  ch = Math.round(H * dpr)
  unit = (Math.max(W, H) / 1000) * dpr
  canvas.width = cw
  canvas.height = ch
  canvas.style.width = `${W}px`
  canvas.style.height = `${H}px`
  ctx = canvas.getContext('2d')
  if (!ctx) return false
  layer = document.createElement('canvas')
  layer.width = cw
  layer.height = ch
  lctx = layer.getContext('2d')
  if (!lctx) return false

  const sw = SPRITE_X1 - SPRITE_X0
  const sh = SPRITE_Y1 - SPRITE_Y0
  const su = unit * Math.min(1, 4096 / (Math.max(sw, sh) * unit))
  sprite = document.createElement('canvas')
  sprite.width = Math.ceil(sw * su)
  sprite.height = Math.ceil(sh * su)
  const sctx = sprite.getContext('2d')
  if (!sctx) return false
  sctx.setTransform(su, 0, 0, su, -SPRITE_X0 * su, -SPRITE_Y0 * su)
  // 叶片：以弧形内缘为边界的大块区域，内缘向内凹，张开时光孔接近圆形；最凹处离圆心 MIN_HOLE_R，闭合时中间留一个小孔
  // 金属渐变沿叶片局部 x 方向，随叶片一起旋转
  const grad = sctx.createLinearGradient(-500, 0, 140, 0)
  grad.addColorStop(0, '#0a0b0d')
  grad.addColorStop(0.7, '#16181c')
  grad.addColorStop(1, '#2b2f36')
  sctx.fillStyle = grad
  sctx.fill(BLADE_PATH)
  // 描边只画在叶片内侧（裁剪后线宽减半），这样叶片的所有像素都落在 BLADE_PATH 内，循环压叠修正时不会漏出被压住叶片的边线
  sctx.save()
  sctx.clip(BLADE_PATH)
  sctx.strokeStyle = 'rgba(190,198,210,0.28)'
  sctx.lineWidth = 3
  sctx.stroke(BLADE_PATH)
  sctx.restore()
  // 枢轴螺丝：位于外圈，叶片绕它转动
  sctx.beginPath()
  sctx.arc(0, -PIVOT_R, 9, 0, Math.PI * 2)
  sctx.fillStyle = '#1d2025'
  sctx.fill()
  sctx.strokeStyle = 'rgba(190,198,210,0.35)'
  sctx.lineWidth = 1.5
  sctx.stroke()
  return true
}

// 把画布变换设为第 i 片叶片的局部坐标（绕自己的枢轴转 rad）
function setBladeTransform(c: CanvasRenderingContext2D, i: number, rad: number) {
  c.setTransform(unit, 0, 0, unit, cw / 2, ch / 2)
  c.rotate((i * Math.PI * 2) / BLADE_COUNT)
  c.translate(0, -PIVOT_R)
  c.rotate(rad)
  c.translate(0, PIVOT_R)
}

// 首尾压叠修正时重画的叶片数：可见圆内任一点最多被 5 片叶片覆盖，同时被第 7、0 片覆盖的点露出的叶片只会是 0–3 中的一片
const WRAP_REDRAW = 4

// 每帧绘制：清屏 → 8 片叶片（各绕自己的枢轴转 theta 度）→ 修正首尾压叠 → 镜筒外环
// 真实光圈的叶片循环压叠：每片压住前一片、又被后一片压住。按 0→7 顺序画时只有第 7、0 片都覆盖的区域是错的（7 压住了 0），
// 于是在离屏层里只取这块区域，按 0→3 重画后盖回主画布。不用 clip：多层路径裁剪每帧都要重新光栅化整屏蒙版，大屏高 DPI 下会掉帧
function draw(theta: number) {
  if (!ctx || !sprite || !layer || !lctx) return
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, cw, ch)
  const rad = (theta * Math.PI) / 180
  const sw = SPRITE_X1 - SPRITE_X0
  const sh = SPRITE_Y1 - SPRITE_Y0
  for (let i = 0; i < BLADE_COUNT; i++) {
    setBladeTransform(ctx, i, rad)
    ctx.drawImage(sprite, SPRITE_X0, SPRITE_Y0, sw, sh)
  }
  // 离屏层：先填第 7 片的形状，source-in 画第 0 片得到两者交集，再 source-atop 依次画 1–3 片（只落在交集内）
  lctx.globalCompositeOperation = 'source-over'
  lctx.setTransform(1, 0, 0, 1, 0, 0)
  lctx.clearRect(0, 0, cw, ch)
  setBladeTransform(lctx, BLADE_COUNT - 1, rad)
  lctx.fillStyle = '#fff'
  lctx.fill(BLADE_PATH)
  lctx.globalCompositeOperation = 'source-in'
  setBladeTransform(lctx, 0, rad)
  lctx.drawImage(sprite, SPRITE_X0, SPRITE_Y0, sw, sh)
  lctx.globalCompositeOperation = 'source-atop'
  for (let j = 1; j < WRAP_REDRAW; j++) {
    setBladeTransform(lctx, j, rad)
    lctx.drawImage(sprite, SPRITE_X0, SPRITE_Y0, sw, sh)
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(layer, 0, 0)
  ctx.setTransform(unit, 0, 0, unit, cw / 2, ch / 2)
  // 镜筒外环：圆孔以外全部遮住，保证任意比例下四角都被盖住
  ctx.fillStyle = '#0b0c0e'
  ctx.fill(BARREL_PATH, 'evenodd')
  ctx.strokeStyle = 'rgba(190,198,210,0.22)'
  ctx.lineWidth = 3
  ctx.stroke(RING_PATH)
}

// 曝光遮罩：不透明度 = dimMax * (1 - f²)，f 为有效光孔半径与屏幕半对角线之比（曝光量正比于通光面积）
// 有效半径取光孔内切半径与镜筒半径 548 的较小者，再乘根节点当前缩放（收尾放大到 3 倍，保证末尾归零）
function updateDim(theta: number) {
  const el = dimEl.value
  const root = rootEl.value
  if (!el || !root) return
  const W = window.innerWidth
  const H = window.innerHeight
  const scale = Number(gsap.getProperty(root, 'scale')) || 1
  const r = Math.min(holeRadius(theta), 548) * (Math.max(W, H) / 1000) * scale
  const f = Math.min(1, Math.max(0, r / (Math.hypot(W, H) / 2)))
  const v = Math.round(dimMax * (1 - f * f) * 1000) / 1000
  if (v === lastDim) return
  lastDim = v
  el.style.opacity = String(v)
}

function start() {
  const root = rootEl.value
  if (unmounted || !root) return

  if (!setupCanvas()) return
  iris.theta = 0
  draw(iris.theta)
  updateDim(iris.theta)
  const thetaP = pauseAngle()
  // 三段拼接的曲线只用于有停顿的情况（不停顿时停顿段会除以 0）
  const ease = PAUSE_DURATION > 0 ? CustomEase.create('apertureIntro', buildEasePath(thetaP)) : 'none'
  const total = OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION
  // 时间线暂停，由下面的 rAF 手动推进；开头的闭合停留用起始偏移表达，这样也受限幅时钟控制
  tl = gsap.timeline({ paused: true })
  if (PAUSE_DURATION > 0) {
    // 叶片绕各自枢轴旋转，中间的光圈随之变成不断扩大并转动的多边形
    // 单段连续运动：快速张开到停顿位置 → 缓慢转动（停顿）→ 完全张开
    tl.to(iris, { theta: FULL_ANGLE, duration: total, ease }, HOLD_CLOSED)
    // 收尾：整体放大并淡出，彻底清空四角残留的叶片边缘
    tl.to(root, { scale: 3, opacity: 0, duration: 0.4, ease: 'power2.in', transformOrigin: '50% 50%' }, HOLD_CLOSED + OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION * 0.4)
  } else {
    // 不停顿：叶片按 CLOSE_EASE 张开，收尾与张开重叠（与切换页面时的闭合共用同一段运动）
    tl.add(buildNoPauseMotion(root), HOLD_CLOSED)
  }

  runLoop(WARMUP_FRAMES, () => { visible.value = false }, releaseIris)
}

// 不停顿时的张开运动：以闭合为准，总时长 CLOSE_DURATION，叶片用 CLOSE_EASE 张开；收尾的放大淡出提前开始并用平缓的 power1.in，
// 与叶片转动重叠，避免光孔开到屏幕边缘后出现空档。张开时正放，闭合时倒放，两者对称
function buildNoPauseMotion(root: HTMLElement, paused = false) {
  const total = CLOSE_DURATION
  const tailAt = total * NO_PAUSE_TAIL_AT
  const motion = gsap.timeline({ paused })
  motion.to(iris, { theta: FULL_ANGLE, duration: total, ease: CLOSE_EASE }, 0)
  motion.to(root, { scale: 3, opacity: 0, duration: total - tailAt, ease: 'power1.in', transformOrigin: '50% 50%' }, tailAt)
  return motion
}

// 限幅步长的 rAF 循环：前 warmup 帧只记录时间；开始推进的那一帧调用 onAdvance；播完调用 onDone
function runLoop(warmup: number, onDone: () => void, onAdvance?: () => void) {
  let last = 0
  let frames = 0
  let advanced = false
  const loop = (now: number) => {
    if (unmounted || !tl) return
    if (last && frames >= warmup) {
      if (!advanced) {
        advanced = true
        onAdvance?.()
      }
      const dt = Math.min((now - last) / 1000, MAX_STEP)
      tl.time(tl.time() + dt)
      draw(iris.theta)
      updateDim(iris.theta)
      if (tl.time() >= tl.duration()) {
        rafId = 0
        onDone()
        return
      }
    }
    frames++
    last = now
    rafId = requestAnimationFrame(loop)
  }
  rafId = requestAnimationFrame(loop)
}

// 闭合模式：从“完全张开”的状态极速匀速闭合，完成后保持闭合并通知路由继续
function startClose() {
  const root = rootEl.value
  if (unmounted || !root) return
  if (!setupCanvas()) return
  tl = gsap.timeline({ paused: true })
  if (PAUSE_DURATION > 0) {
    // 先回到张开结束时的状态（首帧绘制前），再反向播放
    iris.theta = FULL_ANGLE
    gsap.set(root, { scale: 3, opacity: 0, transformOrigin: '50% 50%' })
    tl.to(iris, { theta: 0, duration: CLOSE_DURATION, ease: CLOSE_EASE }, 0)
    tl.to(root, { scale: 1, opacity: 1, duration: CLOSE_DURATION * 0.5, ease: CLOSE_EASE }, 0)
  } else {
    // 不停顿：把张开运动整段倒放，与张开完全对称（时长同为 CLOSE_DURATION）
    iris.theta = 0
    const motion = buildNoPauseMotion(root, true)
    motion.progress(1) // 先跳到张开结束（首帧绘制前），再倒放
    tl.add(motion.tweenFromTo(motion.duration(), 0, { ease: 'none' }), 0)
  }
  draw(iris.theta)
  updateDim(iris.theta)
  // 兜底按闭合时长重设，不会在动画结束前提前切换路由
  armCloseFallback(CLOSE_DURATION * 1000)
  // 晚一帧再放行导航：闭合的最后一帧先画到屏幕上，再让画廊挂载（较重）占用主线程，否则最后一帧会被推迟、看起来像跳过去
  runLoop(0, () => { rafId = requestAnimationFrame(() => notifyClosed()) })
}

onMounted(async () => {
  if (!visible.value) return
  await nextTick()
  if (props.mode === 'close') {
    startClose()
    return
  }
  // 挂载后立即开始：先闭合 HOLD_CLOSED 秒再张开
  start()
})

onBeforeUnmount(() => {
  unmounted = true
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  tl?.kill()
  tl = null
  sprite = null
  ctx = null
  layer = null
  lctx = null
  lastDim = -1
})
</script>

<style scoped>
.aperture-dim {
  position: fixed;
  inset: 0;
  background: #000;
  /* 紧贴在光圈之下；初始不透明度由内联样式给出，之后每帧由 updateDim 写入 */
  z-index: 1999;
  pointer-events: none;
  will-change: opacity;
}

.aperture-intro {
  position: fixed;
  inset: 0;
  /* 高于 PhotoViewer(1000) 及时间轴(100) 等所有画廊层 */
  z-index: 2000;
  pointer-events: none;
  overflow: hidden;
  will-change: transform, opacity;
}

.iris {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
