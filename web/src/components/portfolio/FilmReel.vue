<template>
  <!-- 胶片条本身可以横向滚动：滚轮 / 触控板只滚动胶片，不切换照片；点画格才切换 -->
  <div ref="reelEl" class="reel" aria-label="作品胶片" @wheel="onWheel" @scroll.passive="onScroll"
    @pointerdown.passive="cancelScroll" @touchstart.passive="cancelScroll">
    <div class="track" :style="{ width: `${trackW}px`, paddingLeft: `${pad}px` }">
      <template v-for="(it, i) in items" :key="it.id">
        <!-- 换天分隔：竖排的月.日（只在传了 divider 时出现） -->
        <span v-if="it.divider" class="day-div" aria-hidden="true"><i>{{ it.divider }}</i></span>
        <button type="button" class="fr" :aria-current="i === index"
          :aria-label="it.label" @click="emit('select', i)">
          <!-- 只用缩略图；远处的画格滚到附近才加载 -->
          <img v-if="it.thumb" :src="it.thumb" alt="" loading="lazy" decoding="async" draggable="false" />
        </button>
      </template>
      <!-- 对焦框：套在当前画格上，随胶片一起滚动；切换后脉冲一次 -->
      <div ref="afEl" class="af-frame" :style="{ left: `${pad + (lefts[index] ?? 0) + FW / 2}px` }" aria-hidden="true">
        <i></i><i></i><i></i><i></i><b></b>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  // thumb 必须是缩略图地址；divider 非空时在这一格前加一道换天分隔，内容为分隔上的文字
  items: { id: string | number; thumb?: string; label: string; divider?: string }[]
  index: number
}>()
const emit = defineEmits<{ (e: 'select', i: number): void }>()

const FW = 93 // 画格宽（约 3:2）
const GAP = 10
const DW = 26 // 换天分隔宽

const reelEl = ref<HTMLElement | null>(null)
const afEl = ref<HTMLElement | null>(null)
const width = ref(0)
const placed = ref(false) // 首次定位之后才做平滑滚动与脉冲

// 每格左边缘的位置（不含两端留白）：前面的画格与换天分隔（各自带一个间距）依次累加
const lefts = computed(() => {
  const out: number[] = []
  let x = 0
  for (const it of props.items) {
    if (it.divider) x += DW + GAP
    out.push(x)
    x += FW + GAP
  }
  return out
})
const contentW = computed(() => {
  const l = lefts.value
  return l.length ? l[l.length - 1] + FW : 0
})

// 两端留白各半个条宽：第一格和最后一格也能滚到正中
const pad = computed(() => Math.max(0, width.value / 2 - FW / 2))
const trackW = computed(() => contentW.value + pad.value * 2)

const isLow = () => document.documentElement.dataset.motion === 'low'

// ---- 滚动：滚轮与切换后的居中共用一个目标位置，逐帧向它靠近（带惯性，帧率无关） ----
// 当前格居中时 scrollLeft 恰好等于它的 left（留白已经补上了半个条宽）
let target = 0
let raf = 0
let animating = false
let lastTs = 0

function maxScroll() {
  const el = reelEl.value
  return el ? Math.max(0, el.scrollWidth - el.clientWidth) : 0
}

function cancelScroll() {
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  animating = false
  lastTs = 0
  if (reelEl.value) target = reelEl.value.scrollLeft
}

function step(ts: number) {
  const el = reelEl.value
  raf = 0
  if (!el) {
    animating = false
    lastTs = 0
    return
  }
  const d = target - el.scrollLeft
  if (Math.abs(d) < 0.6) {
    el.scrollLeft = target
    animating = false
    lastTs = 0
    return
  }
  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 1 / 60
  lastTs = ts
  const ease = 1 - Math.exp(-dt * 12)
  el.scrollLeft += d * ease
  raf = requestAnimationFrame(step)
}

function scrollToX(x: number, smooth: boolean) {
  const el = reelEl.value
  if (!el) return
  target = Math.min(maxScroll(), Math.max(0, x))
  if (!smooth || isLow()) {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    animating = false
    lastTs = 0
    el.scrollLeft = target
    return
  }
  // 立即标记 animating，同一帧内连续滚轮就能基于 target 累加而不会丢事件
  animating = true
  if (!raf) {
    lastTs = 0
    raf = requestAnimationFrame(step)
  }
}

// 竖向滚轮转成横向滚动；横向为主的手势（触控板左右滑）先停掉补间动画，再交给浏览器原生滚动
function onWheel(e: WheelEvent) {
  const el = reelEl.value
  if (!el) return
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) {
    if (animating && Math.abs(e.deltaX) > 0) cancelScroll()
    return
  }
  e.preventDefault()
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1
  const base = animating ? target : el.scrollLeft
  scrollToX(base + e.deltaY * unit * 1.25, true)
}

// 原生滚动（触控板、拖滚动条）时同步目标，后续滚轮从当前位置接着滚
function onScroll() {
  if (!animating && reelEl.value) target = reelEl.value.scrollLeft
}

// 切换照片（点画格、左右键）后把当前格滚到正中；用户自己滚动不会触发这里
function center(smooth: boolean) {
  scrollToX(lefts.value[props.index] ?? 0, smooth)
}

let ro: ResizeObserver | null = null
onMounted(() => {
  width.value = reelEl.value?.clientWidth ?? 0
  ro = new ResizeObserver(() => {
    width.value = reelEl.value?.clientWidth ?? 0
    nextTick(() => center(false)) // 尺寸变化时直接重新居中
  })
  if (reelEl.value) ro.observe(reelEl.value)
  nextTick(() => {
    center(false)
    requestAnimationFrame(() => { placed.value = true })
  })
})
onUnmounted(() => {
  ro?.disconnect()
  if (raf) cancelAnimationFrame(raf)
})

watch(() => props.index, () => {
  if (!placed.value) return
  center(true)
  // 重播对焦脉冲
  const f = afEl.value
  if (!f) return
  f.classList.remove('pulse')
  void f.offsetWidth
  f.classList.add('pulse')
})
</script>

<style scoped>
.reel {
  /* 夜间：黑色胶片 */
  --film-base: #0b0b0b;
  --film-frame: #181816;
  --film-accent: #e0a63a;
  --hole-img: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='6'%3E%3Crect x='0' y='0' width='9' height='6' rx='1.5' fill='%23d9d2c0' fill-opacity='.5'/%3E%3C/svg%3E");

  position: relative;
  z-index: 1;
  flex: none;
  height: 96px;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none; /* 不显示滚动条，胶片本身就是滚动的提示 */
  overscroll-behavior-x: contain;
  background-color: var(--film-base);
  transition: background-color 0.4s;
}

.reel::-webkit-scrollbar {
  display: none;
}

/* 日间：淡黑——炭灰片基，暖纸色齿孔 */
:global(html:not(.dark)) .reel {
  --film-base: rgba(34, 32, 28, 0.88);
  --film-frame: rgba(255, 255, 255, 0.06);
  --hole-img: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='6'%3E%3Crect x='0' y='0' width='9' height='6' rx='1.5' fill='%23f3f0ea' fill-opacity='.7'/%3E%3C/svg%3E");
}

.track {
  position: relative;
  box-sizing: border-box;
  height: 100%;
  padding-top: 17px;
  padding-bottom: 17px;
  display: flex;
  gap: 10px;
  /* 齿孔画在胶片上，跟着一起滚动 */
  background-image: var(--hole-img), var(--hole-img);
  background-size: 16px 6px, 16px 6px;
  background-position: 0 5px, 0 calc(100% - 5px);
  background-repeat: repeat-x;
}

.fr {
  flex: 0 0 93px;
  padding: 0;
  border: none;
  background: var(--film-frame);
  cursor: pointer;
  display: grid;
  place-items: center;
  overflow: hidden;
  opacity: 0.62;
  transition: opacity 0.3s;
}

.fr img {
  max-width: 100%;
  max-height: 100%;
  display: block;
  user-select: none;
}

/* 换天分隔：一道细竖线，日期竖排在线旁 */
.day-div {
  flex: 0 0 26px;
  position: relative;
  display: grid;
  place-items: center;
}

.day-div::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 0;
  bottom: 0;
  border-left: 1px solid rgba(217, 210, 192, 0.35);
}

.day-div i {
  position: relative;
  padding: 4px 0;
  background: var(--film-base);
  font-family: var(--font-mono);
  font-style: normal;
  font-size: 10px;
  letter-spacing: 0.08em;
  line-height: 1;
  color: rgba(217, 210, 192, 0.85);
  writing-mode: vertical-rl;
  white-space: nowrap;
}

.fr:hover { opacity: 0.9; }
.fr[aria-current='true'] { opacity: 1; }

/* 对焦框：略大于一格，四角括号 + 中心点 */
.af-frame {
  position: absolute;
  width: 107px;
  margin-left: -53.5px;
  top: 11px;
  bottom: 11px;
  pointer-events: none;
  transition: left 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.af-frame i {
  position: absolute;
  width: 11px;
  height: 9px;
  border: 2px solid var(--film-accent);
}
.af-frame i:nth-child(1) { left: 0; top: 0; border-right: 0; border-bottom: 0; }
.af-frame i:nth-child(2) { right: 0; top: 0; border-left: 0; border-bottom: 0; }
.af-frame i:nth-child(3) { left: 0; bottom: 0; border-right: 0; border-top: 0; }
.af-frame i:nth-child(4) { right: 0; bottom: 0; border-left: 0; border-top: 0; }

.af-frame b {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 4px;
  height: 4px;
  margin: -2px 0 0 -2px;
  border-radius: 50%;
  background: var(--film-accent);
  opacity: 0;
}

.af-frame.pulse { animation: af 0.46s cubic-bezier(0.2, 0.8, 0.2, 1) 0.26s both; }
.af-frame.pulse b { animation: lock 0.9s ease 0.5s both; }

@keyframes af {
  0% { transform: scale(1.22); opacity: 0.5; }
  60% { transform: scale(0.96); opacity: 1; }
  100% { transform: scale(1); }
}

@keyframes lock {
  0%, 100% { opacity: 0; }
  25%, 60% { opacity: 0.9; }
}

/* 低动效：不做过渡与脉冲 */
html[data-motion='low'] .af-frame,
html[data-motion='low'] .fr,
html[data-motion='low'] .reel {
  transition: none !important;
}
html[data-motion='low'] .af-frame.pulse,
html[data-motion='low'] .af-frame.pulse b {
  animation: none;
}
</style>
