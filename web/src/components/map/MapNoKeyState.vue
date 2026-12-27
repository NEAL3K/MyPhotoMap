<template>
  <div class="nokey-space">
    <canvas ref="canvasRef" class="nokey-stars" aria-hidden="true"></canvas>
    <div class="nokey-inner">
      <div class="nokey-globe" aria-hidden="true">
        <div class="nokey-ball"></div>
        <span class="nokey-q nokey-q1">?</span>
        <span class="nokey-q nokey-q2">?</span>
        <span class="nokey-q nokey-q3">?</span>
      </div>
      <div class="nokey-text">
        <h2 class="nokey-title">{{ ui('前面的宇宙还没开放') }}</h2>
        <p class="nokey-desc">{{ ui('需要 Mapbox 密钥才能探索。') }}</p>
        <button type="button" class="nokey-btn" @click="openSettings('api', 'mapbox')">{{ ui('去填写密钥') }}</button>
        <a
          class="nokey-link"
          href="https://account.mapbox.com/auth/signup/"
          target="_blank"
          rel="noopener noreferrer"
        >{{ ui('还没有密钥？免费申请一个') }}</a>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { openSettings } from '../../composables/settingsControl'
import { useMotion } from '../../composables/motion'

interface Star {
  x: number
  y: number
  r: number
  a: number
  s: number
  tw: number
}

const STAR_COUNT = 160
const canvasRef = ref<HTMLCanvasElement | null>(null)
const { isLow: motionLow } = useMotion()

let raf = 0
let width = 0
let height = 0
let dpr = 1
let stars: Star[] = []
let reduceQuery: MediaQueryList | null = null
const systemReduced = ref(false)
let resizeObserver: ResizeObserver | null = null

const isStatic = () => motionLow.value || systemReduced.value

function seedStars() {
  stars = []
  for (let i = 0; i < STAR_COUNT; i++) {
    stars.push({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.4 + 0.3,
      a: Math.random() * Math.PI * 2,
      s: Math.random() * 0.00025 + 0.00008,
      tw: Math.random() * Math.PI * 2,
    })
  }
}

function resize() {
  const cv = canvasRef.value
  if (!cv) return
  dpr = Math.min(window.devicePixelRatio || 1, 2)
  width = cv.offsetWidth * dpr
  height = cv.offsetHeight * dpr
  cv.width = width
  cv.height = height
  if (isStatic()) drawFrame(0, false)
}

function drawFrame(t: number, animate: boolean) {
  const cv = canvasRef.value
  if (!cv || !width || !height) return
  const ctx = cv.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, width, height)
  for (const p of stars) {
    if (animate) {
      p.a += Math.sin(t / 2400 + p.tw) * 0.02
      p.x += Math.cos(p.a) * p.s
      p.y += Math.sin(p.a) * p.s
      if (p.x < 0) p.x += 1
      if (p.x > 1) p.x -= 1
      if (p.y < 0) p.y += 1
      if (p.y > 1) p.y -= 1
    }
    const al = animate ? 0.35 + 0.45 * Math.sin(t / 700 + p.tw) ** 2 : 0.35 + 0.45 * Math.sin(p.tw) ** 2
    ctx.fillStyle = `rgba(200,210,255,${al})`
    ctx.beginPath()
    ctx.arc(p.x * width, p.y * height, p.r * dpr, 0, Math.PI * 2)
    ctx.fill()
  }
}

function stopLoop() {
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
}

function tick(t: number) {
  if (isStatic()) {
    raf = 0
    return
  }
  drawFrame(t, true)
  raf = requestAnimationFrame(tick)
}

function syncLoop() {
  stopLoop()
  if (isStatic()) drawFrame(0, false)
  else raf = requestAnimationFrame(tick)
}

function onReduceChange(e: MediaQueryListEvent) {
  systemReduced.value = e.matches
}

onMounted(() => {
  try {
    reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    systemReduced.value = reduceQuery.matches
    reduceQuery.addEventListener('change', onReduceChange)
  } catch { /* 忽略不支持 matchMedia 的环境 */ }

  seedStars()
  resize()
  if (typeof ResizeObserver !== 'undefined' && canvasRef.value) {
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvasRef.value)
  } else {
    window.addEventListener('resize', resize)
  }
  syncLoop()
})

watch([motionLow, systemReduced], syncLoop)

onBeforeUnmount(() => {
  stopLoop()
  resizeObserver?.disconnect()
  resizeObserver = null
  window.removeEventListener('resize', resize)
  reduceQuery?.removeEventListener('change', onReduceChange)
  reduceQuery = null
})
</script>

<style scoped>
.nokey-space {
  position: fixed;
  inset: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: radial-gradient(ellipse at 50% 60%, #16203a 0%, #0a0e1a 60%, #05070d 100%);
  color: #e8ecf6;
}

.nokey-stars {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.nokey-inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
  padding: 76px 24px 32px;
  text-align: center;
}

.nokey-globe {
  position: relative;
  width: 120px;
  height: 120px;
  animation: nokey-wob 4.5s ease-in-out infinite;
}

.nokey-ball {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  overflow: hidden;
  background: radial-gradient(circle at 35% 30%, #3a4a6e, #1b2540 70%);
  box-shadow: inset -14px -10px 24px rgba(0, 0, 0, 0.55), 0 0 40px rgba(120, 150, 255, 0.12);
  border: 1px dashed rgba(170, 190, 255, 0.35);
}

.nokey-ball::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: repeating-linear-gradient(
    90deg,
    transparent 0 22px,
    rgba(170, 190, 255, 0.1) 22px 23px
  );
  animation: nokey-spin 9s linear infinite;
}

.nokey-q {
  position: absolute;
  font-weight: 700;
  color: #b9c6ff;
  opacity: 0;
  font-size: 20px;
  user-select: none;
  animation: nokey-q 3.6s ease-in-out infinite;
}

.nokey-q1 {
  left: -26px;
  top: -8px;
  animation-delay: 0s;
}

.nokey-q2 {
  right: -30px;
  top: 10px;
  font-size: 26px;
  animation-delay: 1.2s;
}

.nokey-q3 {
  left: 50%;
  top: -38px;
  transform: translateX(-50%);
  font-size: 16px;
  animation-delay: 2.4s;
}

@keyframes nokey-wob {
  0%, 100% { transform: rotate(-7deg) translateY(0); }
  50% { transform: rotate(7deg) translateY(-6px); }
}

@keyframes nokey-spin {
  from { background-position: 0 0; }
  to { background-position: -46px 0; }
}

@keyframes nokey-q {
  0% { opacity: 0; transform: translateY(6px) rotate(-10deg); }
  30% { opacity: 0.9; }
  70% { opacity: 0.6; }
  100% { opacity: 0; transform: translateY(-18px) rotate(12deg); }
}

.nokey-text {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.nokey-title {
  margin: 0 0 8px;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.5px;
  color: #e8ecf6;
}

.nokey-desc {
  margin: 0 0 18px;
  font-size: 14.5px;
  line-height: 1.5;
  color: #a9b3cc;
}

.nokey-btn {
  min-height: 36px;
  padding: 8px 20px;
  border: 0;
  border-radius: 999px;
  background: #e8ecf6;
  color: #0a0e1a;
  font-size: 14.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.2s ease;
}

.nokey-btn:hover {
  background: #ffffff;
}

.nokey-btn:focus-visible {
  outline: 2px solid #b9c6ff;
  outline-offset: 3px;
}

.nokey-link {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  margin-top: 8px;
  padding: 2px 6px;
  border-radius: 6px;
  font-size: 13px;
  color: #8f9fc0;
  text-decoration: underline;
  text-underline-offset: 3px;
  transition: color 0.2s ease;
}

.nokey-link:hover {
  color: #cfd9f2;
}

.nokey-link:focus-visible {
  outline: 2px solid #b9c6ff;
  outline-offset: 2px;
}

/* 应用低动效设置与系统「减少动态效果」：停掉动效，保留静态问号 */
html[data-motion='low'] .nokey-globe,
html[data-motion='low'] .nokey-ball::before,
html[data-motion='low'] .nokey-q {
  animation: none;
}

html[data-motion='low'] .nokey-q {
  opacity: 0.7;
}

html[data-motion='low'] .nokey-btn,
html[data-motion='low'] .nokey-link {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .nokey-globe,
  .nokey-ball::before,
  .nokey-q {
    animation: none;
  }

  .nokey-q {
    opacity: 0.7;
  }

  .nokey-btn,
  .nokey-link {
    transition: none;
  }
}
</style>
