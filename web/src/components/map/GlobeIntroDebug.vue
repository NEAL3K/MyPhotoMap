<template>
  <!-- 足迹页入场参数调试：右下角收起的小按钮，展开后调参数、重播入场；参数写入本地，刷新保留 -->
  <div class="gid" :class="{ open, night }">
    <div v-if="open" id="globe-intro-panel" class="gid-panel" role="region" aria-label="入场动画参数">
      <div class="gid-head">
        <span class="gid-title">入场调参</span>
        <button type="button" class="gid-close" aria-label="收起入场调参面板" v-tooltip="'收起（Esc）'" @click="open = false">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>

      <div class="gid-body">
        <label v-for="f in INTRO_FIELDS" :key="f.key" class="gid-row">
          <span class="gid-label" v-tooltip.left="f.hint">{{ f.label }}</span>
          <input class="gid-range" type="range" :min="f.min" :max="f.max" :step="f.step"
            :value="modelValue[f.key]" :aria-label="`${f.label}：${f.hint}`" @input="onInput(f, $event)" />
          <span class="gid-val">{{ format(f, modelValue[f.key]) }}</span>
        </label>
      </div>

      <div class="gid-foot">
        <div class="gid-actions">
          <button type="button" class="gid-btn primary" aria-label="重播入场" v-tooltip="'重播入场（R）'" @click="replay">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="7.2" />
              <path class="solid" d="M8.4 7.1v5.8l4.9-2.9z" />
            </svg>
          </button>
          <button type="button" class="gid-btn" aria-label="恢复默认参数" v-tooltip="'恢复默认（D）'" @click="reset">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4.6 10a5.4 5.4 0 1 0 1.7-3.9" />
              <path d="M4.2 3.6v3.2h3.2" />
            </svg>
          </button>
          <button type="button" class="gid-btn" aria-label="复制参数" v-tooltip="'复制参数（C）'" @click="copy">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect x="7.2" y="7.2" width="9" height="9" rx="1.8" />
              <path d="M12.8 7.2V5a1.8 1.8 0 0 0-1.8-1.8H5A1.8 1.8 0 0 0 3.2 5v6A1.8 1.8 0 0 0 5 12.8h2.2" />
            </svg>
          </button>
        </div>
        <span class="gid-status" role="status" aria-live="polite">{{ status }}</span>
      </div>
    </div>

    <button type="button" class="gid-trigger" :aria-expanded="open" aria-controls="globe-intro-panel"
      aria-label="调整入场动画参数" v-tooltip.left="'调整入场动画参数'" @click="open = !open">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 6h14M3 10h14M3 14h14" />
        <circle cx="7" cy="6" r="1.8" />
        <circle cx="13" cy="10" r="1.8" />
        <circle cx="9" cy="14" r="1.8" />
      </svg>
      <span>入场调参</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useColorMode } from '../../composables/colorMode'
import { INTRO_FIELDS, sanitizeIntroParams, type IntroField, type IntroParams } from '../../utils/globeIntro'

const props = defineProps<{
  modelValue: IntroParams
  lowMotion: boolean // 低动效下重播只直接定位，面板据此给出提示
}>()
const emit = defineEmits<{
  'update:modelValue': [value: IntroParams]
  replay: []
  reset: []
}>()

const open = ref(false)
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

const replay = () => {
  emit('replay')
  say(props.lowMotion ? '低动效模式：已直接定位，不播放动画' : '已重播入场')
}

const reset = () => {
  emit('reset')
  say('已恢复默认')
}

const copy = async () => {
  const text = JSON.stringify(props.modelValue, null, 2)
  let ok = false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      ok = true
    }
  } catch { /* 退回下面的方式 */ }
  if (!ok) {
    // 非安全上下文（如局域网 http）没有 clipboard API，用临时文本框兜底
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:-100px;opacity:0'
    document.body.appendChild(ta)
    ta.select()
    try { ok = document.execCommand('copy') } catch { ok = false }
    ta.remove()
  }
  say(ok ? '已复制参数' : '复制失败，请手动选取')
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
  const k = e.key.toLowerCase()
  if (k === 'r') { e.preventDefault(); replay() }
  else if (k === 'd') { e.preventDefault(); reset() }
  else if (k === 'c') { e.preventDefault(); void copy() }
  else if (k === 'escape') { open.value = false }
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

.gid-title {
  font-size: 13px;
  font-weight: 600;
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
html[data-motion='low'] .gid-btn {
  transition: none;
}
</style>
