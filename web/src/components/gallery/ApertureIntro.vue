<template>
  <div v-if="visible" ref="rootEl" class="aperture-intro" aria-hidden="true">
    <svg class="iris" viewBox="-500 -500 1000 1000" preserveAspectRatio="xMidYMid slice">
      <defs>
        <!-- 叶片金属渐变：沿叶片局部 x 方向，随叶片一起旋转 -->
        <linearGradient id="aperture-blade-grad" gradientUnits="userSpaceOnUse" x1="-500" y1="0" x2="140" y2="0">
          <stop offset="0" stop-color="#0a0b0d" />
          <stop offset="0.7" stop-color="#16181c" />
          <stop offset="1" stop-color="#2b2f36" />
        </linearGradient>
        <!-- 叶片高光：窄的白色亮带，x1/x2 由时间线驱动，沿叶片局部 x 方向扫过 -->
        <linearGradient id="aperture-sheen-grad" gradientUnits="userSpaceOnUse" x1="-660" y1="0" x2="-540" y2="0">
          <stop offset="0" stop-color="rgb(255, 255, 255)" stop-opacity="0" />
          <stop offset="0.5" stop-color="rgb(255, 255, 255)" :stop-opacity="SHEEN_OPACITY" />
          <stop offset="1" stop-color="rgb(255, 255, 255)" stop-opacity="0" />
        </linearGradient>
        <!-- 透光光晕：柔和的环，亮环落在光孔边缘，孔内有淡淡薄雾，向叶片一侧衰减 -->
        <radialGradient id="aperture-glow-grad" cx="0.5" cy="0.5" r="0.5">
          <!-- 窄亮环：贴着光孔边缘（略大于内切半径，兼顾八边形的角），内外两侧快速衰减 -->
          <stop offset="0" :stop-color="glowColor" stop-opacity="0" />
          <stop :offset="0.9 / GLOW_SPREAD" :stop-color="glowColor" stop-opacity="0" />
          <stop :offset="1.03 / GLOW_SPREAD" :stop-color="glowColor" stop-opacity="1" />
          <stop :offset="1.25 / GLOW_SPREAD" :stop-color="glowColor" stop-opacity="0" />
          <stop offset="1" :stop-color="glowColor" stop-opacity="0" />
        </radialGradient>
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
          <!-- 高光层：与叶片同形，随叶片一起旋转 -->
          <path
            d="M 140 -1400 L 140 -700 Q -100 0 140 700 L 140 1400 L -1400 1400 L -1400 -1400 Z"
            fill="url(#aperture-sheen-grad)"
            stroke="none"
            style="pointer-events: none"
          />
          <!-- 枢轴螺丝：位于外圈，叶片绕它转动 -->
          <circle :cx="0" :cy="-PIVOT_R" r="9" fill="#1d2025" stroke="rgba(190,198,210,0.35)" stroke-width="1.5" />
        </g>
      </g>

      <!-- 透光光晕：画在叶片之上、镜筒外环之下；缩放随光孔半径逐帧更新 -->
      <g class="glow" opacity="0">
        <circle r="100" fill="url(#aperture-glow-grad)" />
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
import { useColorMode } from '../../composables/colorMode'

gsap.registerPlugin(CustomEase)

const props = defineProps<{ focusTarget?: HTMLElement | null }>()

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
const OPEN_DURATION = 0.3
// 停顿阶段的时长（秒）
const PAUSE_DURATION = 0.2
// 停顿期间叶片仍缓慢转动的角度（度），让停顿有“呼吸感”而不是完全冻结
const PAUSE_CREEP = 0
// 最后一段完全张开的时长（秒）
const FINAL_DURATION = 0.4
// 叶片最终转到的角度（度）
const FULL_ANGLE = 72
// 透光光晕：光晕整体半径相对光孔内切半径的倍数（亮环落在 1.03/GLOW_SPREAD 处，即光孔边缘）
const GLOW_SPREAD = 1.6
// 光晕最大不透明度
const GLOW_OPACITY = 0.55
// 光晕颜色：日间暖金色 / 夜间淡月黄
const GLOW_DAY = 'rgb(255, 214, 140)'
const GLOW_NIGHT = 'rgb(240, 230, 140)'
// 叶片高光不透明度峰值
const SHEEN_OPACITY = 0.14
// 叶片高光亮带宽度（viewBox 单位）
const SHEEN_WIDTH = 120
// 画廊对焦拉近：起始放大倍数，动画中缓缓回到 1
const FOCUS_SCALE = 1.04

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
// 光晕颜色在启动时按当前日夜模式读取一次
const { value: colorMode } = useColorMode()
const glowColor = colorMode.value === 'dark' ? GLOW_NIGHT : GLOW_DAY
let tl: gsap.core.Timeline | null = null
let unmounted = false
let rafId = 0
let focusEl: HTMLElement | null = null

// 清除对焦拉近在目标上留下的所有样式
function clearFocus() {
  if (!focusEl) return
  gsap.set(focusEl, { clearProps: 'transform,transformOrigin,willChange' })
  focusEl = null
}

function start() {
  const root = rootEl.value
  if (unmounted || !root) return

  const blades = root.querySelectorAll('.blade')
  const origin = `0 ${-PIVOT_R}`
  const thetaP = pauseAngle()
  const ease = CustomEase.create('apertureIntro', buildEasePath(thetaP))
  const total = OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION
  const glow = root.querySelector<SVGGElement>('.glow')
  const sheen = root.querySelector<SVGLinearGradientElement>('#aperture-sheen-grad')
  const firstBlade = blades[0]
  // 时间线暂停，由下面的 rAF 手动推进；开头的闭合停留用起始偏移表达，这样也受限幅时钟控制
  tl = gsap.timeline({ paused: true })
  // 叶片绕各自枢轴旋转，中间的光圈随之变成不断扩大并转动的多边形
  // 单段连续运动：快速张开到停顿位置 → 缓慢转动（停顿）→ 完全张开
  tl.to(blades, { rotation: FULL_ANGLE, svgOrigin: origin, duration: total, ease }, HOLD_CLOSED)
  // 收尾：整体放大并淡出，彻底清空四角残留的叶片边缘
  tl.to(root, { scale: 3, opacity: 0, duration: 0.4, ease: 'power2.in', transformOrigin: '50% 50%' }, HOLD_CLOSED + OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION * 0.4)

  // 透光光晕：张开阶段淡入，停顿保持，收尾前淡出
  if (glow) {
    const openEnd = HOLD_CLOSED + OPEN_DURATION
    tl.fromTo(glow, { opacity: 0 }, { opacity: GLOW_OPACITY, duration: OPEN_DURATION, ease: 'power2.out' }, HOLD_CLOSED)
    tl.to(glow, { opacity: 0, duration: PAUSE_DURATION + FINAL_DURATION * 0.6, ease: 'power1.in' }, openEnd)
  }

  // 叶片高光：亮带由叶片深处扫向内缘
  if (sheen) {
    const half = SHEEN_WIDTH / 2
    tl.fromTo(
      sheen,
      { attr: { x1: -600 - half, x2: -600 + half } },
      { attr: { x1: 100 - half, x2: 100 + half }, duration: OPEN_DURATION + PAUSE_DURATION + FINAL_DURATION * 0.5, ease: 'power1.inOut' },
      HOLD_CLOSED
    )
  }

  // 画廊对焦拉近：以视口中心为原点，从略放大缓缓回到原尺寸；先立即定到起始倍数避免跳变
  const target = props.focusTarget
  if (target) {
    focusEl = target
    const rect = target.getBoundingClientRect()
    gsap.set(target, {
      transformOrigin: `${window.innerWidth / 2 - rect.left}px ${window.innerHeight / 2 - rect.top}px`,
      willChange: 'transform',
      scale: FOCUS_SCALE,
    })
    tl.fromTo(target, { scale: FOCUS_SCALE }, { scale: 1, duration: total, ease: 'power2.out' }, HOLD_CLOSED)
  }

  let last = 0
  const loop = (now: number) => {
    if (unmounted || !tl) return
    if (last) {
      const dt = Math.min((now - last) / 1000, MAX_STEP)
      tl.time(tl.time() + dt)
      // 光晕随光孔大小缩放
      if (glow && firstBlade) {
        const theta = Number(gsap.getProperty(firstBlade, 'rotation')) || 0
        glow.setAttribute('transform', `scale(${(holeRadius(theta) * GLOW_SPREAD) / 100})`)
      }
      if (tl.time() >= tl.duration()) {
        rafId = 0
        clearFocus()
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
  clearFocus()
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
  tl?.kill()
  tl = null
})
</script>

<style scoped>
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
