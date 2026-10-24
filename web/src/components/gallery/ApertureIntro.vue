<template>
  <!-- 对焦模糊层：必须与光圈根节点是兄弟；光圈根节点有 will-change，会成为 Backdrop Root，放在里面看不到画廊 -->
  <div v-if="visible" ref="blurEl" class="aperture-blur" :style="blurStyle" aria-hidden="true" />
  <div v-if="visible" ref="rootEl" class="aperture-intro" aria-hidden="true">
    <svg class="iris" viewBox="-500 -500 1000 1000" preserveAspectRatio="xMidYMid slice">
      <defs>
        <!-- 叶片金属渐变：沿叶片局部 x 方向，随叶片一起旋转 -->
        <linearGradient id="aperture-blade-grad" gradientUnits="userSpaceOnUse" x1="-500" y1="0" x2="140" y2="0">
          <stop offset="0" stop-color="#0a0b0d" />
          <stop offset="0.7" stop-color="#16181c" />
          <stop offset="1" stop-color="#2b2f36" />
        </linearGradient>
      </defs>

      <g v-for="i in BLADE_COUNT" :key="i" :transform="`rotate(${(i - 1) * (360 / BLADE_COUNT)})`">
        <g class="blade">
          <!-- 叶片：以弧形内缘为边界的大块区域，内缘向内凹，张开时光孔接近圆形；最凹处仍略过圆心以保证闭合时无缝 -->
          <path
            d="M 140 -1400 L 140 -700 Q -100 0 140 700 L 140 1400 L -1400 1400 L -1400 -1400 Z"
            fill="url(#aperture-blade-grad)"
            stroke="rgba(190,198,210,0.28)"
            stroke-width="1.5"
          />
          <!-- 枢轴螺丝：位于外圈，叶片绕它转动 -->
          <circle :cx="0" :cy="-PIVOT_R" r="9" fill="#1d2025" stroke="rgba(190,198,210,0.35)" stroke-width="1.5" />
        </g>
      </g>

      <!-- 镜筒外环：圆孔以外全部遮住，保证任意比例下四角都被盖住 -->
      <path
        d="M -4000 -4000 H 4000 V 4000 H -4000 Z M 548 0 A 548 548 0 1 0 -548 0 A 548 548 0 1 0 548 0 Z"
        fill-rule="evenodd"
        fill="#0b0c0e"
      />
      <circle r="548" fill="none" stroke="rgba(190,198,210,0.22)" stroke-width="3" />
    </svg>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { gsap } from 'gsap'
import { CustomEase } from 'gsap/CustomEase'
import { useMotion } from '../../composables/motion'

gsap.registerPlugin(CustomEase)

const BLADE_COUNT = 8
// 枢轴到中心的距离（叶片绕外圈上的这个点转动）
const PIVOT_R = 520

// ===== 动画调参 =====
// 停顿时光孔直径占屏幕短边的比例：0.5 ≈ 光孔直径为屏幕短边的一半
const PAUSE_RATIO = 1
// 挂载后保持闭合、然后才开始张开的时间（秒）
const HOLD_CLOSED = 0.12
// 每帧最多推进的时间（秒）；主线程卡顿时动画只会稍慢，不会跳帧
const MAX_STEP = 1 / 30
// 快速张开到停顿位置的时长（秒）；三段合成为一条 C1 连续的缓动曲线
const OPEN_DURATION = 0.45
// 停顿阶段的时长（秒）
const PAUSE_DURATION = 0.15
// 停顿期间叶片仍缓慢转动的角度（度），让停顿有“呼吸感”而不是完全冻结
const PAUSE_CREEP = 0
// 最后一段完全张开的时长（秒）
const FINAL_DURATION = 0.3
// 叶片最终转到的角度（度）
const FULL_ANGLE = 72
// 初始模糊半径（px）：光孔里透出的画廊一开始是虚的
const BLUR_MAX = 15
// 变清晰的缓动
const BLUR_EASE = 'sine.inOut'
// 模糊从 HOLD_CLOSED 起，用 OPEN_DURATION + PAUSE_DURATION 的时间清除，
// 即最后一段完全张开开始时，画面恰好完全清晰

// 叶片内缘采样点（局部坐标）：中间二次贝塞尔曲线 + 两端 x=140 的直线段
function edgePoints(): Array<[number, number]> {
  const pts: Array<[number, number]> = []
  const n = 300
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    pts.push([u * u * 140 + 2 * u * t * -100 + t * t * 140, u * u * -700 + t * t * 700])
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
const blurEl = ref<HTMLElement | null>(null)
// 首帧就带模糊，避免先清晰再变糊的闪烁
const blurStyle = { backdropFilter: `blur(${BLUR_MAX}px)`, webkitBackdropFilter: `blur(${BLUR_MAX}px)` }
let tl: gsap.core.Timeline | null = null
let unmounted = false
let rafId = 0

function start() {
  const root = rootEl.value
  if (unmounted || !root) return

  const blades = root.querySelectorAll('.blade')
  const origin = `0 ${-PIVOT_R}`
  const thetaP = pauseAngle()
  const ease = CustomEase.create('apertureIntro', buildEasePath(thetaP))
  const total = OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION
  // 时间线暂停，由下面的 rAF 手动推进；开头的闭合停留用起始偏移表达，这样也受限幅时钟控制
  tl = gsap.timeline({ paused: true })
  // 叶片绕各自枢轴旋转，中间的光圈随之变成不断扩大并转动的多边形
  // 单段连续运动：快速张开到停顿位置 → 缓慢转动（停顿）→ 完全张开
  tl.to(blades, { rotation: FULL_ANGLE, svgOrigin: origin, duration: total, ease }, HOLD_CLOSED)
  // 对焦：背景由模糊变清晰；清零后写 none，让浏览器不再做模糊运算
  const blurTarget = blurEl.value
  if (blurTarget) {
    const proxy = { px: BLUR_MAX }
    const bs = blurTarget.style as CSSStyleDeclaration & { webkitBackdropFilter: string }
    tl.to(proxy, {
      px: 0,
      duration: OPEN_DURATION + PAUSE_DURATION,
      ease: BLUR_EASE,
      onUpdate: () => {
        const v = proxy.px > 0 ? `blur(${proxy.px}px)` : 'none'
        bs.backdropFilter = v
        bs.webkitBackdropFilter = v
      },
    }, HOLD_CLOSED)
  }
  // 收尾：整体放大并淡出，彻底清空四角残留的叶片边缘
  tl.to(root, { scale: 3, opacity: 0, duration: 0.4, ease: 'power2.in', transformOrigin: '50% 50%' }, HOLD_CLOSED + OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION * 0.4)

  let last = 0
  const loop = (now: number) => {
    if (unmounted || !tl) return
    if (last) {
      const dt = Math.min((now - last) / 1000, MAX_STEP)
      tl.time(tl.time() + dt)
      if (tl.time() >= tl.duration()) {
        rafId = 0
        visible.value = false
        return
      }
    }
    last = now
    rafId = requestAnimationFrame(loop)
  }
  rafId = requestAnimationFrame(loop)
}

onMounted(async () => {
  if (!visible.value) return
  await nextTick()
  // 挂载后立即开始：先闭合 HOLD_CLOSED 秒再张开
  start()
})

onBeforeUnmount(() => {
  unmounted = true
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  tl?.kill()
  tl = null
})
</script>

<style scoped>
.aperture-blur {
  position: fixed;
  inset: 0;
  /* 紧贴在光圈之下；只模糊这一层视口大小的背景，不对画廊本身加 filter */
  z-index: 1999;
  pointer-events: none;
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
