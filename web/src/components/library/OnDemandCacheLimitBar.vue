<template>
  <!-- 「按需」分支卡片里的「缓存上限」栏：进度条与说明常驻显示，点标题行展开/收起修改上限 -->
  <div class="ocl" :class="{ open }">
    <button type="button" class="ocl-toggle" :aria-expanded="open" @click="open = !open">
      <span class="ocl-title">{{ ui('按需缓存上限') }}</span>
      <span class="ocl-val">
        <template v-if="limitLoaded">{{ ui('共占用 {0} / {1}', formatBytes(totalDisplayBytes), formatLimitMb(limitSavedMb)) }}</template>
        <template v-else>{{ ui('读取中…') }}</template>
      </span>
      <svg class="ocl-chev" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
        stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6 4l4 4-4 4" />
      </svg>
    </button>

    <!-- 占用进度条（收起与展开都可见；高像素预览橙色色阶） -->
    <div class="ocl-bar-wrap">
      <div class="ocl-bar" role="progressbar" :aria-label="barAriaLabel"
        :aria-valuenow="usedPct" aria-valuemin="0" aria-valuemax="100">
        <template v-if="mode === 'single' && plan.focus">
          <div v-for="seg in plan.focus.segments" :key="seg.key" class="ocl-seg"
            :class="{ muted: !seg.active }"
            :style="{ width: `${seg.widthPct.toFixed(3)}%`, background: seg.active ? seg.color : undefined }"
            v-tooltip="`${seg.label} · ${formatBytes(seg.bytes)}`"></div>
        </template>
        <template v-else>
          <div v-for="seg in plan.segments" :key="seg.key" class="ocl-seg"
            :style="{ width: `${seg.widthPct.toFixed(3)}%`, background: seg.color }"
            v-tooltip="`${seg.label} · ${formatBytes(seg.bytes)}`"></div>
        </template>
      </div>
      <p class="ocl-hint">{{ ui('所有按需图库共用；超出后先清掉最久没看的') }}</p>
    </div>

    <div v-if="open" class="ocl-body">
      <!-- 图例 -->
      <div v-if="mode === 'single' && plan.focus" class="ocl-legend">
        <span><i :style="{ background: plan.focus.color }"></i><b>{{ ui('本图库 {0}', formatBytes(plan.focus.bytes)) }}</b></span>
        <span><i class="is-grey"></i>{{ ui('其他按需图库 {0}', formatBytes(plan.focus.otherBytes)) }}</span>
        <span><i class="is-free"></i>{{ ui('剩余 {0}', formatBytes(plan.freeBytes)) }}</span>
      </div>
      <div v-else class="ocl-legend">
        <span v-for="seg in plan.segments" :key="seg.key">
          <i :style="{ background: seg.color }"></i>{{ seg.label }} {{ formatBytes(seg.bytes) }}
        </span>
        <span><i class="is-free"></i>{{ ui('剩余 {0}', formatBytes(plan.freeBytes)) }}</span>
      </div>

      <!-- 快捷档位与自定义 MB 输入 -->
      <div class="ocl-ctls">
        <div class="ocl-presets" role="group" :aria-label="ui('按需缓存上限快捷档位')">
          <button v-for="p in CACHE_PRESETS" :key="p.mb" type="button" class="ocl-chip"
            :class="{ on: limitInputMb === String(p.mb) }" :aria-pressed="limitInputMb === String(p.mb)"
            :disabled="limitBusy" @click="pickPreset(p.mb)">{{ p.label }}</button>
        </div>
        <div class="ocl-custom">
          <input v-model="limitInputMb" class="ocl-input" type="number" min="16" step="64"
            :aria-label="ui('自定义按需缓存上限（MB）')" :disabled="limitBusy"
            @blur="saveLimit" @keydown.enter.prevent="saveLimit" />
          <span class="ocl-unit">MB</span>
        </div>
      </div>

      <p v-if="limitMsg" class="ocl-msg" :class="{ 'is-err': limitErr }">{{ limitMsg }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { StorageParts } from '../../composables/libraryStorage'
import { onDemandCachePlan } from './libraryCachePlan'
import { subscribeLibraryEvents } from '../../composables/appEvents'
import { formatLimitMb } from '../../utils/fileSize'
import { formatBytes, keyOf, type LibraryInfo, type LibraryMaintSummary } from './types'

const props = defineProps<{
  mode: 'single' | 'all'
  allLibs: LibraryInfo[]
  focusLib?: LibraryInfo | null
  summaries: Record<string, LibraryMaintSummary>
  storageByKey: Record<string, StorageParts>
}>()

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  (e: 'limit-saved', limitMb: number): void
}>()

const CACHE_PRESETS = [
  { mb: 256, label: '256 MB' },
  { mb: 512, label: '512 MB' },
  { mb: 1024, label: '1 GB' },
  { mb: 2048, label: '2 GB' },
  { mb: 5120, label: '5 GB' },
]

const limitLoaded = ref(false)
const limitSavedMb = ref(1024)
const limitInputMb = ref('1024')
const limitBusy = ref(false)
const limitMsg = ref('')
const limitErr = ref(false)

const limitBytes = computed(() => limitSavedMb.value * 1024 * 1024)

// 占用字节只从 onDemandCachePlan 取数，与节点、卡片右上角、明细表同源
const plan = computed(() =>
  onDemandCachePlan(
    props.allLibs,
    props.summaries,
    props.storageByKey,
    limitBytes.value,
    props.mode === 'single' ? props.focusLib : null,
  ),
)

const totalDisplayBytes = computed(() => plan.value.totalBytes)

const usedPct = computed(() => {
  if (limitBytes.value <= 0) return 0
  return Math.min(100, Math.round((totalDisplayBytes.value / limitBytes.value) * 100))
})

const barAriaLabel = computed(() => ui('按需缓存共占用 {0}，上限 {1}', formatBytes(totalDisplayBytes.value), formatLimitMb(limitSavedMb.value)))

async function loadLimit() {
  try {
    const res = await fetch('/api/config/preview-cache-limit')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const d = await res.json()
    limitSavedMb.value = Number(d.limitMb ?? 1024)
    limitInputMb.value = String(limitSavedMb.value)
    limitLoaded.value = true
  } catch (e: any) {
    limitErr.value = true
    limitMsg.value = ui('读取上限失败：{0}', e?.message || e)
  }
}

async function pickPreset(mb: number) {
  limitInputMb.value = String(mb)
  await saveLimit()
}

async function saveLimit() {
  if (limitBusy.value) return
  const num = Math.round(Number(limitInputMb.value))
  if (!Number.isFinite(num) || num < 16) {
    limitErr.value = true
    limitMsg.value = ui('缓存上限至少为 16 MB')
    return
  }
  if (num === limitSavedMb.value) {
    limitInputMb.value = String(num)
    return
  }
  limitBusy.value = true
  limitErr.value = false
  limitMsg.value = ui('保存中…')
  try {
    const res = await fetch('/api/config/preview-cache-limit', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limitMb: num }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`)
    limitSavedMb.value = Number(d.limitMb ?? num)
    limitInputMb.value = String(limitSavedMb.value)
    const ev = Number(d.evicted ?? 0)
    const freed = Number(d.freedBytes ?? 0)
    limitMsg.value = ev > 0
      ? ui('已保存（已清理 {0} 张，腾出 {1}）', ev, formatBytes(freed))
      : ui('已保存')
    emit('limit-saved', limitSavedMb.value)
  } catch (e: any) {
    limitErr.value = true
    limitMsg.value = ui('保存失败：{0}', e?.message || e)
  } finally {
    limitBusy.value = false
  }
}

watch(
  () => props.allLibs.map((l) => `${keyOf(l)}:${l.previewMode}`).join('|'),
  () => {
    void loadLimit()
  },
)
onMounted(() => {
  void loadLimit()
})
// 别的窗口改了上限：跟着换；自己正在保存或输入框里有没保存的数字时不动
onBeforeUnmount(subscribeLibraryEvents(() => {
  if (!limitBusy.value && limitInputMb.value === String(limitSavedMb.value)) void loadLimit()
}))
</script>

<style scoped>
.ocl {
  --ocl-grey: #cfc9bc;
  --ocl-free: #dcd7cb;
  --ocl-sep: var(--ui-bg);
  margin-top: 10px;
  border-radius: 10px;
  background: var(--ui-bg-accented);
}

html.dark .ocl {
  --ocl-grey: #4d4a44;
  --ocl-free: #38383f;
  --ocl-sep: #252529;
}

.ocl-toggle {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 32px;
  padding: 6px 12px 4px;
  border: 0;
  border-radius: 10px 10px 0 0;
  background: transparent;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  text-align: left;
  cursor: pointer;
}

.ocl-toggle:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 2px;
}

.ocl-title {
  font-size: var(--sd-fs-body);
  font-weight: 500;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.ocl-val {
  margin-left: auto;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
  white-space: nowrap;
}

.ocl-chev {
  flex-shrink: 0;
  color: var(--ui-text-muted);
  transition: transform 0.15s ease;
}

.ocl.open .ocl-chev {
  transform: rotate(90deg);
}

.ocl-bar-wrap {
  padding: 2px 12px 10px;
}

.ocl.open .ocl-bar-wrap {
  padding-bottom: 6px;
}

.ocl-hint {
  margin: 6px 0 0;
  font-size: var(--sd-fs-cap);
  line-height: 1.4;
  color: var(--ui-text-muted);
}

.ocl-body {
  padding: 0 12px 12px;
}

.ocl-bar {
  display: flex;
  height: 10px;
  border-radius: 5px;
  overflow: hidden;
  background: var(--ocl-free);
}

.ocl-seg {
  height: 100%;
  min-width: 3px;
  border-right: 1px solid var(--ocl-sep);
  box-sizing: border-box;
  cursor: pointer;
  transition: filter 0.14s ease;
}

.ocl-seg:hover {
  filter: brightness(1.12);
}

.ocl-seg.muted {
  background: var(--ocl-grey);
}

.ocl-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-top: 8px;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.ocl-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.ocl-legend i {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 2px;
  flex-shrink: 0;
}

.ocl-legend i.is-grey {
  background: var(--ocl-grey);
}

.ocl-legend i.is-free {
  background: var(--ocl-free);
}

.ocl-legend b {
  font-weight: 500;
  color: var(--ui-text-highlighted);
}

.ocl-ctls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.ocl-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ocl-chip {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 999px;
  background: var(--ui-bg);
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
}

.ocl-chip:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
}

.ocl-chip.on {
  border-color: var(--ui-text-highlighted);
  color: var(--ui-text-highlighted);
}

html.dark .ocl-chip {
  background: #232327;
}

html.dark .ocl-chip.on {
  background: #35353c;
}

.ocl-chip:focus-visible,
.ocl-input:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.ocl-custom {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
}

.ocl-input {
  width: 78px;
  height: 26px;
  padding: 0 7px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 6px;
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
}

html.dark .ocl-input {
  background: #232327;
}

.ocl-unit {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.ocl-msg {
  margin: 6px 0 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.ocl-msg.is-err {
  color: #dc3b42;
}

html[data-motion='low'] .ocl-chev,
html[data-motion='low'] .ocl-seg {
  transition: none;
}
</style>
