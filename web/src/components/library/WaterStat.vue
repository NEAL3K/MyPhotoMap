<template>
  <div class="ws" :class="`ws--${tone}`" aria-hidden="true">
    <div ref="bodyEl" class="ws-track" :style="bodyStyle">
      <div class="ws-body">
        <div class="ws-solid"></div>
        <svg class="ws-edge" viewBox="0 0 16 64" preserveAspectRatio="none" focusable="false">
          <path ref="pathEl" :d="edgePath(REST_AMP, REST_PHASE)" />
        </svg>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 统计卡片的“水位”底纹：从左向右填充，右缘是竖直方向的波浪水面。
 * 只在打开 / 切换图库 / 数值变化时播放一次约 1.9 秒的涨水与晃动，之后完全静止（不留任何循环动画）。
 * 水体用 translateX 位移，波浪边缘每帧只改一条 SVG 路径，动画结束即停止 rAF。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue'

const props = defineProps<{
  /** 0~1 的占比 */
  ratio: number
  /** 色调：水蓝 / 琥珀 */
  tone: 'water' | 'amber'
  /** 变化时重播动画（如切换图库，即使占比相同） */
  replayKey?: string | number
}>()

const bodyEl = ref<HTMLElement | null>(null)
const pathEl = ref<SVGPathElement | null>(null)

const MIN_SLIVER_PX = 5 // 占比很小但大于 0 时至少露出的宽度
const RISE_MS = 900 // 涨水
const TOTAL_MS = 1900 // 含余波，之后静止
const REST_AMP = 2.4 // 静止时的波幅（viewBox 单位）
const REST_PHASE = 0.6
const PHASE_TRAVEL = 14 // 晃动期间水面相位推进的总量，结束时速度减到 0

const target = computed(() => Math.min(1, Math.max(0, Number.isFinite(props.ratio) ? props.ratio : 0)))

// 水面中心线在 SVG 内 8 处；真正占满时再多推出一点，让波谷也落到卡片之外
const full = computed(() => target.value >= 1)
const bodyStyle = computed<CSSProperties>(() => ({
  '--r': full.value ? '1' : String(target.value),
  '--x': full.value ? '18px' : '8px',
  '--min': `${MIN_SLIVER_PX}px`,
  visibility: target.value > 0 ? 'visible' : 'hidden',
}))

/** 竖直波浪线：右侧留空，左侧（水）填满 */
function edgePath(amp: number, phase: number): string {
  const H = 64
  const step = 4
  let d = 'M0,0 '
  for (let y = 0; y <= H; y += step) {
    const x = 8 + amp * Math.sin((y / 32) * Math.PI * 2 + phase)
    d += `L${x.toFixed(2)},${y} `
  }
  return d + `L0,${H} Z`
}

let raf = 0
let token = 0

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)

function lowMotion(): boolean {
  return (
    document.documentElement.dataset.motion === 'low' ||
    (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  )
}

function paint(p: number, amp: number, phase: number) {
  bodyEl.value?.style.setProperty('--p', p.toFixed(4))
  pathEl.value?.setAttribute('d', edgePath(amp, phase))
}

function stop() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  token++
}

function play() {
  stop()
  if (!bodyEl.value || !pathEl.value) return
  if (target.value <= 0 || lowMotion()) {
    paint(1, REST_AMP, REST_PHASE)
    return
  }
  const my = token
  const t0 = performance.now()
  // 所有量都是时间的连续函数，且在 TOTAL_MS 处恰好等于静止值、速度归零，结束时不会跳变
  const at = (t: number) => {
    const u = Math.min(t / TOTAL_MS, 1)
    const left = 1 - u
    const p = easeOutCubic(Math.min(t / RISE_MS, 1)) // 涨水，不冲过头
    const amp = REST_AMP + 3.4 * left * left * (0.75 + 0.25 * Math.cos((t / 1000) * 9))
    const phase = REST_PHASE - PHASE_TRAVEL * Math.pow(left, 3)
    paint(p, amp, phase)
  }
  at(0)
  const frame = (now: number) => {
    if (my !== token) return
    const t = now - t0
    at(t)
    if (t >= TOTAL_MS) {
      raf = 0 // 静止，不再请求下一帧
      return
    }
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)
}

onMounted(play)
watch(() => [target.value, props.replayKey], play, { flush: 'post' })
onBeforeUnmount(stop)
</script>

<style scoped>
.ws {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
}

.ws--water {
  --ws-c: #6a9ccc;
  --ws-o: 0.22;
}

.ws--amber {
  --ws-c: #dca03c;
  --ws-o: 0.3;
}

:global(html.dark) .ws--water {
  --ws-c: #6aa6e0;
  --ws-o: 0.24;
}

:global(html.dark) .ws--amber {
  --ws-c: #e8b050;
  --ws-o: 0.2;
}

/* 轨道与卡片同宽，只负责位移：水面位置 = p × max(占比 × 卡片宽, 最小露出宽度)；p 由脚本在 0→1 之间驱动 */
.ws-track {
  --p: 0;
  position: absolute;
  inset: 0;
  transform: translate3d(calc(var(--p) * (max(var(--r) * 100%, var(--min)) + var(--x)) - 100%), 0, 0);
  will-change: transform;
}

/* 水体向左多伸出一截：占满时轨道右移把波浪推出卡片，左侧也不会露出空隙。
   整体不透明度放在这一层，内部实心块与波浪边缘重叠处不会叠色 */
.ws-body {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  width: calc(100% + 32px);
  opacity: var(--ws-o);
}

.ws-solid {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  right: 15px;
  background: var(--ws-c);
}

.ws-edge {
  position: absolute;
  top: 0;
  right: 0;
  width: 16px;
  height: 100%;
  fill: var(--ws-c);
  overflow: visible;
}
</style>
