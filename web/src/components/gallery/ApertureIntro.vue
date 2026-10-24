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
        <clipPath id="aperture-clip">
          <circle r="560" />
        </clipPath>
      </defs>

      <g clip-path="url(#aperture-clip)">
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
import { useMotion } from '../../composables/motion'

const BLADE_COUNT = 8
// 枢轴到中心的距离（叶片绕外圈上的这个点转动）
const PIVOT_R = 520

// ===== 动画调参 =====
// 停顿时光孔直径占屏幕短边的比例：0.5 ≈ 光孔直径为屏幕短边的一半
const PAUSE_RATIO = 1
// 开场前保持闭合的时间（秒）
const HOLD_CLOSED = 0.12
// 快速张开到停顿位置的时长（秒）
const OPEN_DURATION = 0.5
// 停顿阶段的时长（秒）
const PAUSE_DURATION = 0.2
// 停顿期间叶片仍缓慢转动的角度（度），让停顿有“呼吸感”而不是完全冻结
const PAUSE_CREEP = 0
// 最后一段完全张开的时长（秒）
const FINAL_DURATION = 0.4
// 叶片最终转到的角度（度）
const FULL_ANGLE = 72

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

const { isLow } = useMotion()
const visible = ref(!isLow.value)
const rootEl = ref<HTMLElement | null>(null)
let tl: gsap.core.Timeline | null = null

onMounted(async () => {
  if (!visible.value) return
  await nextTick()
  const root = rootEl.value
  if (!root) return
  const blades = root.querySelectorAll('.blade')

  const origin = `0 ${-PIVOT_R}`
  const thetaP = pauseAngle()
  tl = gsap.timeline({ delay: HOLD_CLOSED, onComplete: () => { visible.value = false } })
  // 叶片绕各自枢轴旋转，中间的光圈随之变成不断扩大并转动的多边形
  // 1) 快速张开到停顿位置（光孔约为 PAUSE_RATIO）
  tl.to(blades, { rotation: thetaP, svgOrigin: origin, duration: OPEN_DURATION, ease: 'power3.out' }, 0)
  // 2) 停顿：线性缓慢转动一点点
  tl.to(blades, { rotation: thetaP + PAUSE_CREEP, svgOrigin: origin, duration: PAUSE_DURATION, ease: 'none' }, '>')
  // 3) 完全张开
  const finalStart = OPEN_DURATION + PAUSE_DURATION
  tl.to(blades, { rotation: FULL_ANGLE, svgOrigin: origin, duration: FINAL_DURATION, ease: 'power2.in' }, finalStart)
  // 收尾：整体放大并淡出，彻底清空四角残留的叶片边缘
  tl.to(root, { scale: 3, opacity: 0, duration: 0.4, ease: 'power2.in', transformOrigin: '50% 50%' }, finalStart + FINAL_DURATION * 0.4)
})

onBeforeUnmount(() => {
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
}

.iris {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
