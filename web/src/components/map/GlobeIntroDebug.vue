<template>
  <!-- 足迹页调试：右下角收起的小胶囊，展开后分「入场」「地形」两栏。入场参数写入本地，刷新保留；地形的开关与倍率与左下角图层切换器共用同一份状态 -->
  <div class="gid" :class="{ open, night }">
    <div v-if="open" id="globe-debug-panel" class="gid-panel" role="region" :aria-label="ui('地图调试')">
      <div class="gid-head">
        <div class="gid-tabs" role="tablist" :aria-label="ui('调试栏目')" @keydown="onTabKey">
          <button v-for="t in TABS" :id="`gid-tab-${t.id}`" :key="t.id" type="button" class="gid-tab"
            :class="{ on: tab === t.id }" role="tab" :aria-selected="tab === t.id" :tabindex="tab === t.id ? 0 : -1"
            aria-controls="gid-tabpanel" @click="tab = t.id">{{ t.label }}</button>
        </div>
        <button type="button" class="gid-close" :aria-label="ui('收起调试面板')" @click="open = false">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>

      <div id="gid-tabpanel" role="tabpanel" :aria-labelledby="`gid-tab-${tab}`">
        <div v-if="tab === 'intro'" class="gid-body">
          <label v-for="f in fields" :key="f.key" class="gid-row">
            <span class="gid-label" v-tooltip.left="f.hint">{{ f.label }}</span>
            <input class="gid-range" type="range" :min="f.min" :max="f.max" :step="f.step"
              :value="modelValue[f.key]" :aria-label="`${f.label}${isEnglish ? ': ' : '：'}${f.hint}`" @input="onInput(f, $event)" />
            <span class="gid-val">{{ format(f, modelValue[f.key]) }}</span>
          </label>
        </div>

        <div v-else class="gid-body">
          <div class="gid-row gid-switch-row">
            <span class="gid-label">{{ ui('3D 地形') }}</span>
            <button type="button" class="gid-switch" :class="{ on: layers.terrain3d }" role="switch"
              :aria-checked="layers.terrain3d" :aria-label="ui('3D 地形')" @click="toggleTerrain">
              <span class="gid-knob"></span>
            </button>
            <span class="gid-val">{{ layers.terrain3d ? ui('开') : ui('关') }}</span>
          </div>
          <label class="gid-row">
            <span class="gid-label" v-tooltip.left="ui('山体起伏的放大倍数，开启 3D 地形后拖动实时生效')">{{ ui('高程倍率') }}</span>
            <input class="gid-range" type="range" :min="EXAGGERATION_MIN" :max="EXAGGERATION_MAX" :step="EXAGGERATION_STEP"
              :value="layers.terrainExaggeration" :aria-label="ui('高程倍率：山体起伏的放大倍数')" @input="onExaggeration" />
            <span class="gid-val">{{ layers.terrainExaggeration.toFixed(1) }}×</span>
          </label>
          <p v-if="!layers.terrain3d" class="gid-hint">{{ ui('3D 地形已关闭，开启后倍率才会生效') }}</p>
        </div>
      </div>

      <div class="gid-foot">
        <div class="gid-actions">
          <button v-if="tab === 'intro'" type="button" class="gid-btn primary" :aria-label="ui('重播入场')" v-tooltip="ui('重播入场')" @click="replay">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="7.2" />
              <path class="solid" d="M8.4 7.1v5.8l4.9-2.9z" />
            </svg>
          </button>
          <button type="button" class="gid-btn" :aria-label="ui('恢复默认参数')" v-tooltip="ui('恢复默认')" @click="reset">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4.6 10a5.4 5.4 0 1 0 1.7-3.9" />
              <path d="M4.2 3.6v3.2h3.2" />
            </svg>
          </button>
          <button type="button" class="gid-btn" :aria-label="ui('复制参数')" v-tooltip="ui('复制参数')" @click="copy">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect x="7.2" y="7.2" width="9" height="9" rx="1.8" />
              <path d="M12.8 7.2V5a1.8 1.8 0 0 0-1.8-1.8H5A1.8 1.8 0 0 0 3.2 5v6A1.8 1.8 0 0 0 5 12.8h2.2" />
            </svg>
          </button>
        </div>
        <span class="gid-status" role="status" aria-live="polite">{{ status }}</span>
      </div>
    </div>

    <button type="button" class="gid-trigger" :aria-expanded="open" aria-controls="globe-debug-panel"
      :aria-label="ui('调试')" @click="open = !open">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 6h14M3 10h14M3 14h14" />
        <circle cx="7" cy="6" r="1.8" />
        <circle cx="13" cy="10" r="1.8" />
        <circle cx="9" cy="14" r="1.8" />
      </svg>
      <span>{{ ui('调试') }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../composables/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useColorMode } from '../../composables/colorMode'
import { matches } from '../../composables/shortcuts'
import { copyText } from '../../utils/copyText'
import { INTRO_FIELDS, sanitizeIntroParams, type IntroField, type IntroParams } from '../../utils/globeIntro'
import {
  DEFAULT_EXAGGERATION, EXAGGERATION_MAX, EXAGGERATION_MIN, EXAGGERATION_STEP, sanitizeExaggeration, serializeTerrain,
  type GlobeLayers,
} from '../../utils/globeLayers'

type TabId = 'intro' | 'terrain'
const TABS = computed<ReadonlyArray<{ id: TabId; label: string }>>(() => [
  { id: 'intro', label: ui('入场') },
  { id: 'terrain', label: ui('地形') },
])

const props = defineProps<{
  modelValue: IntroParams
  layers: GlobeLayers // 与左下角图层切换器共用的图层状态
  lowMotion: boolean // 低动效下重播只直接定位，面板据此给出提示
}>()
const emit = defineEmits<{
  'update:modelValue': [value: IntroParams]
  'update:layers': [value: GlobeLayers]
  replay: []
  reset: []
}>()

const fields = computed(() => isEnglish.value ? INTRO_FIELDS.map(f => ({ ...f, ...englishFields[f.key] })) : INTRO_FIELDS)
const englishFields: Record<IntroField['key'], Pick<IntroField, 'label' | 'hint'>> = {
  targetGlobeRatio: { label: 'Globe size', hint: 'Final diameter as a percentage of the shorter screen edge' },
  startZoom: { label: 'Start zoom', hint: 'Lower values start farther from the globe' },
  startLngOffset: { label: 'Start angle', hint: 'Degrees west of the target at the start' },
  fadeDurationMs: { label: 'Fade time', hint: 'Time for the globe to fade in' },
  flyDurationMs: { label: 'Flight time', hint: 'Time to rotate and zoom in on the target' },
  markerFadeDelayMs: { label: 'Pin delay', hint: 'Time before photo markers start to appear' },
}

const open = ref(false)
const tab = ref<TabId>('intro')
const colorMode = useColorMode()
const night = computed(() => colorMode.value.value === 'dark')
const status = ref('')
let statusTimer = 0

const say = (msg: string) => {
  status.value = msg
  clearTimeout(statusTimer)
  statusTimer = window.setTimeout(() => { status.value = '' }, 2200)
}

const format = (f: IntroField, v: number) => {
  if (f.unit === '%') return `${Math.round(v * 100)}%`
  if (f.unit === 'ms') return `${v}ms`
  if (f.unit === '°') return `${v}°`
  return v.toFixed(2)
}

const onInput = (f: IntroField, e: Event) => {
  const v = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(v)) emit('update:modelValue', sanitizeIntroParams({ ...props.modelValue, [f.key]: v })) // 收敛浮点误差（range 的值是单精度）
}

const onExaggeration = (e: Event) => {
  const v = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(v)) emit('update:layers', { ...props.layers, terrainExaggeration: sanitizeExaggeration(v) })
}

const toggleTerrain = () => emit('update:layers', { ...props.layers, terrain3d: !props.layers.terrain3d })

// 栏目切换：左右方向键在两栏间移动并切换
const onTabKey = (e: KeyboardEvent) => {
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  e.preventDefault()
  const i = TABS.value.findIndex((t) => t.id === tab.value)
  const next = TABS.value[(i + step + TABS.value.length) % TABS.value.length]
  tab.value = next.id
  void nextTick(() => document.getElementById(`gid-tab-${next.id}`)?.focus())
}

const replay = () => {
  emit('replay')
  say(props.lowMotion ? ui('低动效模式：已直接定位，不播放动画') : ui('已重播入场'))
}

const reset = () => {
  if (tab.value === 'terrain') {
    emit('update:layers', { ...props.layers, terrainExaggeration: DEFAULT_EXAGGERATION }) // 只恢复倍率，不改动地形开关
    say(ui('已恢复默认倍率'))
    return
  }
  emit('reset')
  say(ui('已恢复默认'))
}

const copy = async () => {
  const text = tab.value === 'terrain' ? serializeTerrain(props.layers) : JSON.stringify(props.modelValue, null, 2)
  const ok = await copyText(text)
  say(ok ? ui('已复制参数') : ui('复制失败，请手动选取'))
}

// 面板展开时的单键快捷键：输入框聚焦、对话框打开、带修饰键、按键重复时都不响应
const onKey = (e: KeyboardEvent) => {
  if (!open.value || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
  const t = e.target as HTMLElement | null
  if (t) {
    const tag = t.tagName
    const isRange = tag === 'INPUT' && (t as HTMLInputElement).type === 'range'
    if (!isRange && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable)) return
  }
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
  if (matches(e, 'globe.replay')) { if (tab.value !== 'intro') return; e.preventDefault(); replay() }
  else if (matches(e, 'globe.reset')) { e.preventDefault(); reset() }
  else if (matches(e, 'globe.copy')) { e.preventDefault(); void copy() }
  else if (e.key === 'Escape') { open.value = false }
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  clearTimeout(statusTimer)
})
</script>

<style scoped>
.gid {
  /* 日间：暖纸色；夜间：深空蓝。与相册画布右下角的调参条同一套观感 */
  --g-bg: #f3f0ea;
  --g-text: #1a1814;
  --g-muted: #6f695c;
  --g-line: rgba(26, 24, 20, 0.2);
  --g-accent: #d6a254;

  position: fixed;
  right: calc(16px + var(--scrollbar-w, 0px));
  /* 抬到 Mapbox 右下角版权条上方，两者不叠在一起 */
  bottom: 44px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: auto;
}

.gid.night {
  --g-bg: #0e1626;
  --g-text: #e6eaf2;
  --g-muted: #9aa5ba;
  --g-line: rgba(230, 234, 242, 0.22);
}

.gid-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--g-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--g-bg) 84%, transparent);
  backdrop-filter: blur(10px);
  color: var(--g-muted);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease, background-color 0.2s ease;
}

.gid-trigger svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}

.gid-trigger svg circle {
  fill: var(--g-bg);
}

.gid-trigger:hover,
.gid.open .gid-trigger {
  color: var(--g-text);
  border-color: color-mix(in srgb, var(--g-text) 40%, transparent);
}

.gid-trigger:focus-visible,
.gid-close:focus-visible,
.gid-tab:focus-visible,
.gid-switch:focus-visible,
.gid-btn:focus-visible,
.gid-range:focus-visible {
  outline: 2px solid var(--g-text);
  outline-offset: 2px;
}

.gid-panel {
  width: 288px;
  padding: 12px 14px;
  border: 1px solid var(--g-line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--g-bg) 90%, transparent);
  backdrop-filter: blur(14px);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
  color: var(--g-text);
}

.gid-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--g-line);
}

.gid-tabs {
  display: flex;
  gap: 4px;
  padding: 2px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--g-text) 7%, transparent);
}

.gid-tab {
  min-width: 56px;
  height: 28px;
  padding: 0 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--g-muted);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.gid-tab:hover {
  color: var(--g-text);
}

.gid-tab.on {
  background: color-mix(in srgb, var(--g-accent) 28%, var(--g-bg));
  color: var(--g-text);
  font-weight: 600;
}

.gid-switch-row .gid-row:lang(en) { grid-template-columns: 86px minmax(0, 1fr) 52px; }

.gid-label {
  grid-column: 1;
}

.gid-switch {
  position: relative;
  justify-self: start;
  width: 40px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--g-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--g-text) 10%, transparent);
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.gid-switch.on {
  border-color: var(--g-accent);
  background: color-mix(in srgb, var(--g-accent) 55%, transparent);
}

.gid-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--g-text);
  transition: transform 0.2s ease;
}

.gid-switch.on .gid-knob {
  transform: translateX(18px);
}

.gid-hint {
  margin: 2px 0 0;
  color: var(--g-muted);
  font-size: 11px;
  line-height: 1.4;
}

.gid-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin: -6px -8px -6px 0;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--g-muted);
  cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.gid-close svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
}

.gid-close:hover {
  color: var(--g-text);
  background: color-mix(in srgb, var(--g-text) 9%, transparent);
}

.gid-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.gid-row {
  display: grid;
  grid-template-columns: 58px 1fr 52px;
  align-items: center;
  gap: 8px;
  min-height: 32px;
}

.gid-label {
  font-size: 12px;
  color: var(--g-muted);
  white-space: nowrap;
}

.gid-range {
  min-width: 0;
  width: 100%;
  height: 18px;
  margin: 0;
  accent-color: var(--g-accent);
  cursor: pointer;
}

.gid-val {
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}

.gid-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--g-line);
}

.gid-actions {
  display: flex;
  gap: 6px;
  flex: none;
}

.gid-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--g-line);
  border-radius: 8px;
  background: transparent;
  color: var(--g-text);
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.gid-btn svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.gid-btn svg .solid {
  fill: currentColor;
  stroke-width: 0.8;
}

.gid-btn:hover {
  background: color-mix(in srgb, var(--g-text) 9%, transparent);
}

.gid-btn.primary {
  border-color: color-mix(in srgb, var(--g-accent) 60%, var(--g-line));
  background: color-mix(in srgb, var(--g-accent) 18%, transparent);
}

.gid-btn.primary:hover {
  background: color-mix(in srgb, var(--g-accent) 30%, transparent);
}

.gid-status {
  min-width: 0;
  font-size: 11px;
  line-height: 1.35;
  color: var(--g-muted);
  text-align: right;
}

html[data-motion='low'] .gid-trigger,
html[data-motion='low'] .gid-close,
html[data-motion='low'] .gid-tab,
html[data-motion='low'] .gid-switch,
html[data-motion='low'] .gid-knob,
html[data-motion='low'] .gid-btn {
  transition: none;
}
</style>
