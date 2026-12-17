<template>
  <div ref="reelEl" class="reel" aria-label="作品胶片" @wheel="onWheel">
    <div class="track" :style="{ transform: `translateX(${offset}px)`, transition: placed ? '' : 'none' }">
      <template v-for="(it, i) in items" :key="it.id">
        <!-- 换天分隔：竖排的月.日（只在传了 divider 时出现） -->
        <span v-if="it.divider" class="day-div" aria-hidden="true"><i>{{ it.divider }}</i></span>
        <button type="button" class="fr" :aria-current="i === index"
          :aria-label="it.label" @click="emit('select', i)">
          <img v-if="it.thumb" :src="it.thumb" alt="" loading="lazy" decoding="async" draggable="false" />
        </button>
      </template>
    </div>
    <!-- 对焦框：固定在片门中央，切换后脉冲一次 -->
    <div ref="afEl" class="af-frame" aria-hidden="true">
      <i></i><i></i><i></i><i></i><b></b>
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
const placed = ref(false) // 首次定位前不加过渡

// 每格左边缘的位置：前面的画格与换天分隔（各自带一个间距）依次累加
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

// 让当前格的中心对准条的中心
const offset = computed(() => width.value / 2 - ((lefts.value[props.index] ?? 0) + FW / 2))

let ro: ResizeObserver | null = null
onMounted(() => {
  width.value = reelEl.value?.clientWidth ?? 0
  ro = new ResizeObserver(() => {
    // 尺寸变化时不走过渡，直接重新居中
    placed.value = false
    width.value = reelEl.value?.clientWidth ?? 0
    nextTick(() => requestAnimationFrame(() => { placed.value = true }))
  })
  if (reelEl.value) ro.observe(reelEl.value)
  nextTick(() => requestAnimationFrame(() => { placed.value = true }))
})
onUnmounted(() => ro?.disconnect())

// ---- 滚轮逐张切换 ----
// 累计滚动量，满一格（STEP_PX）才切一张，且两次切换至少间隔 STEP_MS：
// 鼠标滚轮一档切一张；触控板连续滑动的细碎增量也不会一下滚过很多张
const STEP_PX = 50
const STEP_MS = 140
let acc = 0
let lastStep = 0
let idleTimer = 0
function onWheel(e: WheelEvent) {
  const n = props.items.length
  if (n < 2) return
  e.preventDefault()
  // 竖向、横向滚动都算；deltaMode：0 像素，1 行，2 页
  const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1
  const d = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unit
  // 换方向时从零累计，避免先抵消一段
  if (d * acc < 0) acc = 0
  acc = Math.max(-STEP_PX * 2, Math.min(STEP_PX * 2, acc + d))
  // 停止滚动一会儿后清零，下次从头累计
  clearTimeout(idleTimer)
  idleTimer = window.setTimeout(() => { acc = 0 }, 200)
  const now = performance.now()
  if (Math.abs(acc) < STEP_PX || now - lastStep < STEP_MS) return
  const next = props.index + (acc > 0 ? 1 : -1)
  acc = 0
  lastStep = now
  if (next >= 0 && next < n) emit('select', next)
}
onUnmounted(() => clearTimeout(idleTimer))

// 每次切换后重播对焦脉冲
watch(() => props.index, () => {
  const f = afEl.value
  if (!f || !placed.value) return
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
  height: 96px;
  overflow: hidden;
  background-color: var(--film-base);
  background-image: var(--hole-img), var(--hole-img);
  background-size: 16px 6px, 16px 6px;
  background-position: 0 5px, 0 calc(100% - 5px);
  background-repeat: repeat-x;
  transition: background-color 0.4s;
}

/* 日间：淡黑——炭灰片基，暖纸色齿孔 */
:global(html:not(.dark)) .reel {
  --film-base: rgba(34, 32, 28, 0.88);
  --film-frame: rgba(255, 255, 255, 0.06);
  --hole-img: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='6'%3E%3Crect x='0' y='0' width='9' height='6' rx='1.5' fill='%23f3f0ea' fill-opacity='.7'/%3E%3C/svg%3E");
}

.track {
  position: absolute;
  top: 17px;
  bottom: 17px;
  left: 0;
  display: flex;
  gap: 10px;
  transition: transform 0.5s cubic-bezier(0.34, 1.2, 0.5, 1);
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
  left: 50%;
  width: 107px;
  margin-left: -53.5px;
  top: 11px;
  bottom: 11px;
  pointer-events: none;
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
html[data-motion='low'] .track,
html[data-motion='low'] .fr,
html[data-motion='low'] .reel {
  transition: none !important;
}
html[data-motion='low'] .af-frame.pulse,
html[data-motion='low'] .af-frame.pulse b {
  animation: none;
}
</style>
