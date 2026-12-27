<template>
  <!-- 足迹页左下角图层切换器（Google Maps 风格）：常态是一枚当前底图的微缩示意图，
       悬停 / 点击 / 键盘聚焦后向右滑出面板，选底图（标准 / 卫星 / 夜景）与叠加层（3D 地形） -->
  <div ref="root" class="gls" :class="{ open, night }" @mouseenter="onEnter" @mouseleave="onLeave"
    @focusin="onFocusIn" @focusout="onFocusOut">
    <!-- 示意图用 symbol 定义一次，触发器与面板里的卡片共用；颜色走 CSS 变量，日夜自动切换 -->
    <svg class="gls-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <symbol id="gls-t-standard" viewBox="0 0 56 42" preserveAspectRatio="xMidYMid slice">
          <rect width="56" height="42" style="fill: var(--t-land)" />
          <path d="M33 3h17a3 3 0 0 1 3 3v9H33z" style="fill: var(--t-park)" />
          <path d="M-2 31C9 25 17 37 29 30s20-8 31-3v17H-2z" style="fill: var(--t-water)" />
          <path d="M20 -2V44M-2 15H60M-2 40L58 7" style="stroke: var(--t-road); fill: none" stroke-width="3" />
          <path d="M6 -2C13 12 27 19 60 19" style="stroke: var(--t-hwy); fill: none" stroke-width="2.2" stroke-linecap="round" />
          <path d="M38 15V28M8 15V26M46 -2V15" style="stroke: var(--t-road); fill: none" stroke-width="1.4" />
        </symbol>
        <symbol id="gls-t-satellite" viewBox="0 0 56 42" preserveAspectRatio="xMidYMid slice">
          <rect width="56" height="42" fill="#2d4527" />
          <path d="M0 0h22l-6 14-16 4z" fill="#3b5a31" />
          <path d="M22 0h20l4 10-14 8z" fill="#4c6a3a" />
          <path d="M42 0h14v16l-10-6z" fill="#355230" />
          <path d="M0 18l16-4 8 12-10 8H0z" fill="#5d5b3b" />
          <path d="M16 14l14 4 6 14-12 10-10-16z" fill="#436335" />
          <path d="M36 18l20-2v14l-14 4z" fill="#6c6b47" />
          <path d="M27 6l7-2 3 6-8 2z" fill="#7d7d52" />
          <path d="M-2 37C11 29 21 40 34 31s17-5 26-12" fill="none" stroke="#20414a" stroke-width="4.5" stroke-linecap="round" />
          <path d="M-2 37C11 29 21 40 34 31s17-5 26-12" fill="none" stroke="#3b6d73" stroke-width="1.2" stroke-linecap="round" opacity="0.7" />
          <path d="M4 2L22 22L30 40" fill="none" stroke="#b9aa84" stroke-width="0.9" opacity="0.65" />
        </symbol>
        <symbol id="gls-t-night" viewBox="0 0 56 42" preserveAspectRatio="xMidYMid slice">
          <rect width="56" height="42" fill="#080c16" />
          <path d="M-2 -2H37C33 6 41 11 36 18S22 25 25 33s-7 7-9 11H-2z" fill="#1b2231" />
          <path d="M46 9l6 3-2 9-6 5-3-6z" fill="#1b2231" />
          <g fill="#ff9632" opacity="0.32">
            <circle cx="28" cy="15" r="9" /><circle cx="14" cy="27" r="5.5" /><circle cx="47" cy="17" r="4.5" /><circle cx="8" cy="9" r="3.5" />
          </g>
          <g fill="#ffbe5a" opacity="0.75">
            <circle cx="28" cy="15" r="4" /><circle cx="14" cy="27" r="2.4" /><circle cx="47" cy="17" r="2" /><circle cx="8" cy="9" r="1.6" />
          </g>
          <g fill="#fff4da">
            <circle cx="28" cy="15" r="1.7" /><circle cx="14" cy="27" r="1.1" /><circle cx="47" cy="17" r="1" /><circle cx="8" cy="9" r="0.9" />
          </g>
        </symbol>
        <symbol id="gls-t-terrain" viewBox="0 0 56 42" preserveAspectRatio="xMidYMid slice">
          <rect width="56" height="42" style="fill: var(--t-sky)" />
          <path d="M-2 26L9 15l8 7 11-15 12 15 8-6 10 9v21H-2z" style="fill: var(--t-ridge-far)" />
          <path d="M28 7L22 16l4-1.5 2 3 3-3 3 2z" fill="#f4f6f8" opacity="0.92" />
          <path d="M28 7l12 15-9 1-3-5z" style="fill: var(--t-ridge-shade)" opacity="0.55" />
          <path d="M-2 34L12 22l10 9 12-11 11 11 13-7v18H-2z" style="fill: var(--t-ridge-near)" />
          <path d="M12 22l10 9-9 4-8-2z" style="fill: var(--t-ridge-shade)" opacity="0.5" />
          <path d="M34 20l11 11-8 3-9-4z" style="fill: var(--t-ridge-shade)" opacity="0.5" />
          <path d="M6 37c10-3 20-1 30-3s14-5 20-4M4 41c12-3 24-1 34-3s12-3 18-3" fill="none" style="stroke: var(--t-contour)" stroke-width="0.8" />
        </symbol>
      </defs>
    </svg>

    <button type="button" class="gls-trigger" :aria-expanded="open" aria-controls="globe-layer-panel"
      :aria-label="isEnglish ? `Layers: ${basemapLabel} map${terrain3d ? ', 3D terrain on' : ''}` : `图层：${basemapLabel}底图${terrain3d ? '，3D 地形已开启' : ''}`" @click="onTrigger">
      <svg class="gls-thumb" viewBox="0 0 56 42" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <use :href="`#gls-t-${basemap}`" width="56" height="42" />
      </svg>
      <span v-if="terrain3d" class="gls-badge" aria-hidden="true">3D</span>
      <span class="gls-cap" aria-hidden="true">{{ basemapLabel }}</span>
    </button>

    <!-- 面板外圈留一段透明内边距：鼠标从触发器移到面板的途中不会离开悬停区域而提前收起 -->
    <div v-show="open" class="gls-reach">
      <div id="globe-layer-panel" class="gls-panel" role="group" :aria-label="ui('图层')">
        <div class="gls-sect" id="gls-basemap-label">{{ ui('底图') }}</div>
        <div class="gls-cards" role="radiogroup" aria-labelledby="gls-basemap-label" @keydown="onRadioKey">
          <button v-for="b in OPTIONS" :key="b.id" type="button" class="gls-card" :class="{ on: basemap === b.id }"
            role="radio" :aria-checked="basemap === b.id" :tabindex="basemap === b.id ? 0 : -1"
            :aria-label="isEnglish ? `${b.label} map` : `${b.label}底图`" :data-basemap="b.id" @click="basemap = b.id">
            <svg class="gls-thumb" viewBox="0 0 56 42" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              <use :href="`#gls-t-${b.id}`" width="56" height="42" />
            </svg>
            <span class="gls-name">{{ b.label }}</span>
          </button>
        </div>

        <div class="gls-sect">{{ ui('叠加层') }}</div>
        <div class="gls-cards">
          <button type="button" class="gls-card" :class="{ on: terrain3d }" :aria-pressed="terrain3d"
            :aria-label="ui('3D 地形')" @click="terrain3d = !terrain3d">
            <svg class="gls-thumb" viewBox="0 0 56 42" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              <use href="#gls-t-terrain" width="56" height="42" />
            </svg>
            <span class="gls-name">{{ ui('3D 地形') }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../composables/uiText'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useColorMode } from '../../composables/colorMode'
import type { Basemap } from '../../utils/globeLayers'

const basemap = defineModel<Basemap>('basemap', { required: true })
const terrain3d = defineModel<boolean>('terrain3d', { required: true })

const OPTIONS = computed<ReadonlyArray<{ id: Basemap; label: string }>>(() => [
  { id: 'standard', label: ui('标准') },
  { id: 'satellite', label: ui('卫星') },
  { id: 'night', label: ui('夜景') },
])
const basemapLabel = computed(() => OPTIONS.value.find((o) => o.id === basemap.value)?.label ?? '')

const colorMode = useColorMode()
const night = computed(() => colorMode.value.value === 'dark')

// 展开条件：鼠标悬停 / 点击固定 / 键盘焦点在面板内，任一成立就保持展开
const root = ref<HTMLElement | null>(null)
const hovering = ref(false)
const pinned = ref(false)
const focusWithin = ref(false)
const open = computed(() => hovering.value || pinned.value || focusWithin.value)

let leaveTimer = 0
const onEnter = () => { clearTimeout(leaveTimer); hovering.value = true }
const onLeave = () => {
  clearTimeout(leaveTimer)
  leaveTimer = window.setTimeout(() => { hovering.value = false }, 180)
}
// 只有键盘聚焦才算「聚焦展开」；鼠标点击造成的聚焦由 pinned 管，否则再点一次收不起来
const onFocusIn = (e: FocusEvent) => {
  try { if ((e.target as HTMLElement).matches(':focus-visible')) focusWithin.value = true } catch { /* 不支持就只靠悬停与点击 */ }
}
// 焦点移出整个切换器才算离开
const onFocusOut = (e: FocusEvent) => {
  if (!root.value?.contains(e.relatedTarget as Node | null)) focusWithin.value = false
}
const onTrigger = () => {
  if (pinned.value) { pinned.value = false; hovering.value = false; return }
  pinned.value = true
}

const collapse = () => {
  const hadFocus = focusWithin.value
  pinned.value = false
  hovering.value = false
  focusWithin.value = false
  clearTimeout(leaveTimer)
  if (hadFocus) root.value?.querySelector<HTMLElement>('.gls-trigger')?.focus({ preventScroll: true })
}

// Esc 收起；点到切换器外面也收起
const onKey = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && open.value) collapse()
}
const onPointerDown = (e: PointerEvent) => {
  if (!open.value || root.value?.contains(e.target as Node | null)) return
  pinned.value = false
}

// 底图三选一：左右 / 上下方向键在卡片间移动并选中
const onRadioKey = (e: KeyboardEvent) => {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const i = OPTIONS.value.findIndex((o) => o.id === basemap.value)
  const next = OPTIONS.value[(i + step + OPTIONS.value.length) % OPTIONS.value.length]
  basemap.value = next.id
  void Promise.resolve().then(() => root.value?.querySelector<HTMLElement>(`[data-basemap="${next.id}"]`)?.focus())
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', onPointerDown, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', onPointerDown, true)
  clearTimeout(leaveTimer)
})
</script>

<style scoped>
.gls {
  /* 日间：暖纸色 + 琥珀高亮；夜间：深空蓝。与右下角调试胶囊同一套观感 */
  --g-bg: #f3f0ea;
  --g-text: #1a1814;
  --g-muted: #6f695c;
  --g-line: rgba(26, 24, 20, 0.2);
  --g-accent: #d6a254;
  --t-land: #ece8dd;
  --t-park: #bcd8a3;
  --t-water: #9cc7e8;
  --t-road: #ffffff;
  --t-hwy: #f2b66b;
  --t-sky: #dfe9f1;
  --t-ridge-far: #a9b59a;
  --t-ridge-near: #7e9468;
  --t-ridge-shade: #2f4426;
  --t-contour: rgba(255, 255, 255, 0.55);

  position: fixed;
  /* 紧贴左下角设置按钮（left 16 / bottom 44 / 38×38）右侧 12px，底边齐平；层级低于设置菜单（500），不会盖住它 */
  left: 66px;
  bottom: 44px;
  z-index: 20;
  width: 46px;
  height: 46px;
  font-family: var(--font-kaiti);
}

.gls:lang(en),
.gls:lang(en) .gls-trigger { width: 60px; }

.gls.night {
  --g-bg: #0e1626;
  --g-text: #e6eaf2;
  --g-muted: #9aa5ba;
  --g-line: rgba(230, 234, 242, 0.24);
  --t-land: #232c3a;
  --t-park: #29402f;
  --t-water: #1c3b5e;
  --t-road: #4a566a;
  --t-hwy: #b68443;
  --t-sky: #18233a;
  --t-ridge-far: #46556a;
  --t-ridge-near: #34463f;
  --t-ridge-shade: #0b121c;
  --t-contour: rgba(200, 220, 255, 0.28);
}

.gls-defs {
  position: absolute;
  width: 0;
  height: 0;
  overflow: hidden;
}

.gls button {
  font-family: inherit;
  cursor: pointer;
}

.gls-thumb {
  display: block;
  width: 100%;
  height: 100%;
}

/* 触发器：46×46 的微缩地图，底部压一条暗渐变放标签 */
.gls-trigger {
  position: relative;
  display: block;
  width: 46px;
  height: 46px;
  padding: 0;
  overflow: hidden;
  border: 2px solid var(--g-bg);
  border-radius: 10px;
  background: var(--g-bg);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28), 0 0 0 1px var(--g-line);
  transition: box-shadow 0.2s ease, transform 0.2s ease;
}

.gls-trigger:hover,
.gls.open .gls-trigger {
  box-shadow: 0 3px 12px rgba(0, 0, 0, 0.34), 0 0 0 1px color-mix(in srgb, var(--g-text) 45%, transparent);
}

.gls-trigger:focus-visible,
.gls-card:focus-visible {
  outline: 2px solid var(--g-text);
  outline-offset: 2px;
}

.gls-cap {
  position: absolute;
  inset: auto 0 0 0;
  padding: 7px 0 2px;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.62), transparent);
  color: #fff;
  font-size: 11px;
  line-height: 1.1;
  text-align: center;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
}

.gls-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  padding: 1px 4px;
  border-radius: 6px;
  background: var(--g-accent);
  color: #2a1d08;
  font-size: 9px;
  font-weight: 700;
  line-height: 1.2;
}

/* 面板：向右滑出，底边与触发器齐平 */
.gls-reach {
  position: absolute;
  left: 100%;
  bottom: 0;
  padding-left: 10px;
}

.gls-panel {
  width: 255px;
  padding: 10px 12px 12px;
  border: 1px solid var(--g-line);
  border-radius: 12px;
  background: color-mix(in srgb, var(--g-bg) 92%, transparent);
  backdrop-filter: blur(14px);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22);
  color: var(--g-text);
  transform-origin: left bottom;
  animation: gls-slide 0.18s ease-out;
}

@keyframes gls-slide {
  from { opacity: 0; transform: translateX(-8px) scale(0.97); }
  to { opacity: 1; transform: none; }
}

.gls-sect {
  margin-bottom: 6px;
  color: var(--g-muted);
  font-size: 12px;
  line-height: 1.2;
}

.gls-cards {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
}

.gls-cards:last-child {
  margin-bottom: 0;
}

.gls-card {
  flex: 0 0 calc((100% - 16px) / 3);
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--g-muted);
  text-align: center;
}

.gls-card .gls-thumb {
  width: 100%;
  height: 46px;
  box-sizing: border-box;
  border: 2px solid transparent;
  border-radius: 9px;
  box-shadow: 0 0 0 1px var(--g-line);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}

.gls-name {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.2;
}

.gls-card:hover {
  color: var(--g-text);
}

.gls-card.on {
  color: var(--g-text);
}

.gls-card.on .gls-thumb {
  border-color: var(--g-accent);
  box-shadow: 0 0 0 1px var(--g-accent);
}

.gls-card.on .gls-name {
  font-weight: 700;
}

html[data-motion='low'] .gls-trigger,
html[data-motion='low'] .gls-card .gls-thumb {
  transition: none;
}

html[data-motion='low'] .gls-panel {
  animation: none;
  backdrop-filter: none;
  background: var(--g-bg);
}
</style>
