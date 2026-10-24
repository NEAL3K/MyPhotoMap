<template>
  <div ref="rootEl" class="settings" :class="{ 'on-map': onMap }">
    <Transition name="panel">
      <div v-if="open" id="settings-panel" class="panel" role="dialog" aria-label="设置">
        <h2 class="heading">设置</h2>
        <div class="row">
          <span class="row-label">外观</span>
          <div class="seg" role="radiogroup" aria-label="日夜模式">
            <button v-for="opt in modeOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
              :class="{ active: colorMode === opt.value }" :aria-checked="colorMode === opt.value"
              :disabled="locked" @click="onModeClick(opt.value, $event)">
              {{ opt.label }}
            </button>
          </div>
        </div>
        <p class="desc">所有页面统一使用，自动记住</p>
        <div class="row row-next">
          <span class="row-label">动效</span>
          <div class="seg" role="radiogroup" aria-label="动效等级">
            <button v-for="opt in options" :key="opt.value" type="button" class="seg-btn" role="radio"
              :class="{ active: level === opt.value }" :aria-checked="level === opt.value"
              @click="setLevel(opt.value)">
              {{ opt.label }}
            </button>
          </div>
        </div>
        <p class="desc">{{ level === 'high' ? '高：完整动画与过渡' : '低：减少动画，更省性能' }}</p>
        <div class="row row-next">
          <span class="row-label">进场</span>
          <div class="seg" role="radiogroup" aria-label="画廊进场动画">
            <button v-for="opt in introOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
              :class="{ active: intro === opt.value }" :aria-checked="intro === opt.value"
              @click="setIntro(opt.value)">
              {{ opt.label }}
            </button>
          </div>
        </div>
        <p class="desc">{{ introDesc }}</p>
        <div class="row row-next">
          <span class="row-label">夜空</span>
          <div class="seg" role="radiogroup" aria-label="夜空背景">
            <button v-for="opt in skyOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
              :class="{ active: sky === opt.value }" :aria-checked="sky === opt.value" @click="setSky(opt.value)">
              {{ opt.label }}
            </button>
          </div>
        </div>
        <p class="desc">{{ skyDesc }}</p>
        <p class="note">画廊夜间生效</p>
      </div>
    </Transition>

    <button class="gear" :class="{ 'is-open': open }" type="button" aria-label="设置" title="设置"
      aria-haspopup="dialog" :aria-expanded="open" aria-controls="settings-panel" @click="open = !open">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useMotion, type MotionLevel } from '../composables/motion'
import { useColorMode } from '../composables/colorMode'
import { useNightSky, type NightSky } from '../composables/nightSky'
import { useGalleryIntro, type GalleryIntro } from '../composables/galleryIntro'

const { level, setLevel } = useMotion()
const { sky, setSky } = useNightSky()
const { intro, setIntro } = useGalleryIntro()
const { value: colorMode, locked, setMode } = useColorMode()
const route = useRoute()
const open = ref(false)
const rootEl = ref<HTMLElement | null>(null)

const options: { value: MotionLevel; label: string }[] = [
  { value: 'high', label: '高' },
  { value: 'low', label: '低' },
]

const modeOptions: { value: 'light' | 'dark'; label: string }[] = [
  { value: 'light', label: '日间' },
  { value: 'dark', label: '夜间' },
]

// 以被点击按钮的中心作为圆形揭示动画的起点
function onModeClick(value: 'light' | 'dark', e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  setMode(value, { origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } })
}

const introDescs: Record<GalleryIntro, string> = {
  iris: '光圈：相机光圈张开后进入画廊',
  focus: '对焦：画廊淡入并缓缓拉近',
}
const introDesc = computed(() => introDescs[intro.value])

const introOptions: { value: GalleryIntro; label: string }[] = [
  { value: 'iris', label: '光圈' },
  { value: 'focus', label: '对焦' },
]

const skyDescs:Record<NightSky, string> = {
  nebula: '星云：深空与淡星云',
  milkyway: '银河：斜贯画面的淡银河光带',
}
const skyDesc = computed(() => skyDescs[sky.value])

const skyOptions: { value: NightSky; label: string }[] = [
  { value: 'nebula', label: '星云' },
  { value: 'milkyway', label: '银河' },
]

// 地图页左下角被 Mapbox 标志占用，设置按钮需要上移
const onMap = computed(() => route.path === '/map' || route.path === '/celestial')

// 点击面板外部关闭
function onDocPointerDown(e: PointerEvent) {
  if (!open.value) return
  if (rootEl.value && !rootEl.value.contains(e.target as Node)) open.value = false
}

// Esc 关闭
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && open.value) open.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointerDown)
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.settings {
  position: fixed;
  left: 16px;
  bottom: 16px;
  /* 高于页面内容（时间轴 100），低于模态框（1000） */
  z-index: 500;
}

/* 地图页：避开左下角 Mapbox 标志 */
.settings.on-map {
  bottom: 44px;
}

.gear {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.72);
  color: var(--ui-text-toned);
  cursor: pointer;
  opacity: 0.6;
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  transition: opacity 0.25s ease, background-color 0.25s ease, color 0.25s ease;
}

.gear:hover,
.gear.is-open,
.gear:focus-visible {
  opacity: 1;
  background: rgb(from var(--ui-bg) r g b / 0.92);
  color: var(--ui-text-highlighted);
}

.gear svg {
  transition: transform 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.gear:hover svg {
  transform: rotate(60deg);
}

.panel {
  position: absolute;
  left: 0;
  bottom: calc(100% + 10px);
  width: 236px;
  padding: 14px 16px 12px;
  border-radius: 12px;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.86);
  color: var(--ui-text);
  backdrop-filter: blur(14px) saturate(140%);
  -webkit-backdrop-filter: blur(14px) saturate(140%);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
  transform-origin: left bottom;
}

.heading {
  margin: 0 0 12px;
  font-family: var(--font-kaiti);
  font-size: 20px;
  font-weight: 700;
  color: var(--ui-text-highlighted);
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.row-next {
  margin-top: 14px;
}

.note {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.3;
  color: var(--ui-text-dimmed, var(--ui-text-muted));
  opacity: 0.8;
}

.row-label {
  font-family: var(--font-kaiti);
  font-size: 17px;
}

.seg {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--ui-bg-accented);
}

.seg-btn {
  min-width: 44px;
  padding: 3px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--font-kaiti);
  font-size: 16px;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.seg-btn:hover {
  color: var(--ui-text-highlighted);
}

.seg-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.seg-btn.active {
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.desc {
  margin: 10px 0 0;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--ui-text-muted);
}

/* 面板进出场（高动效） */
.panel-enter-active,
.panel-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.panel-enter-from,
.panel-leave-to {
  opacity: 0;
  transform: scale(0.92) translateY(6px);
}

/* 低动效：无任何动画 */
:global(html[data-motion='low'] .settings .panel-enter-active),
:global(html[data-motion='low'] .settings .panel-leave-active),
:global(html[data-motion='low'] .settings .gear),
:global(html[data-motion='low'] .settings .gear svg),
:global(html[data-motion='low'] .settings .seg-btn) {
  transition: none;
}

:global(html[data-motion='low'] .settings .gear:hover svg) {
  transform: none;
}

/* 低动效下关闭毛玻璃，改用更不透明的背景 */
:global(html[data-motion='low'] .settings .gear),
:global(html[data-motion='low'] .settings .panel) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--ui-bg);
}
</style>
