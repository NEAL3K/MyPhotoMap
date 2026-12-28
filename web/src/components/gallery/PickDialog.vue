<template>
  <DialogShell class="pick-shell" :title="ui('加入选片夹')" :width="420" :busy="busy" initial-focus=".seg-btn.active" @close="emit('close')">
    <template #title><HelpTip :text="pickHelp()" /></template>
    <p class="count">{{ photoCountText(photos.length) }}</p>
    <div class="settings-dialog">
      <SegmentedControl :aria-label="ui('格式偏好')" :options="options" v-model="mode" :disabled="busy" @keydown="move" />
    </div>
    <div v-if="failed || error" class="problems" role="alert">
      <p v-if="error">{{ ui('加入失败：{0}', displayError(error)) }}</p>
      <template v-else>
        <p>{{ failed === total ? ui('加入失败') : ui('已加入 {0} 张，{1} 张失败', total - failed, failed) }}</p>
        <p v-for="(p, i) in problems" :key="i" class="problem">{{ p.name }} · {{ displayError(p.reason) }}</p>
      </template>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ failed ? ui('关闭') : ui('取消') }}</button>
      <button type="button" class="ds-btn primary" :disabled="busy || !photos.length" @click="add">
        {{ busy ? ui('加入中…') : failed || error ? ui('重试') : ui('加入') }}
      </button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { photoCountText, ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import { addPicks, pickHelp, pickMode, type PickMode, type PickProblem } from '../../composables/picks'
import type { Photo } from '../../stores/photos'
import SegmentedControl from '../settings/SegmentedControl.vue'
import HelpTip from '../settings/HelpTip.vue'
import DialogShell from '../album/DialogShell.vue'

const props = defineProps<{ photos: Photo[] }>()
const emit = defineEmits<{ close: []; done: [] }>()

const options = computed(() => [
  { value: 'raw', label: ui('优先 RAW') }, { value: 'jpeg', label: ui('优先 JPEG') }, { value: 'both', label: ui('两种都要') },
] as const)
const mode = ref<PickMode>(pickMode.value)
const busy = ref(false)
const error = ref('')
const problems = ref<PickProblem[]>([])
const total = ref(0)
// 两种格式都要时一张照片可能有两条原因，张数只算一次
const failed = computed(() => new Set(problems.value.map((p) => p.id)).size)

function reset() {
  error.value = ''
  problems.value = []
}
watch(mode, reset)

function move(e: KeyboardEvent) {
  if (busy.value || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
  e.preventDefault()
  const i = options.value.findIndex((o) => o.value === mode.value)
  const btn = (e.currentTarget as HTMLElement).querySelectorAll('button')[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3]
  btn.focus()
  btn.click()
}

// 离开页面时停止发送后面的文件
let write: AbortController | undefined
onBeforeUnmount(() => write?.abort())
async function add() {
  if (busy.value || !props.photos.length) return
  busy.value = true
  reset()
  total.value = props.photos.length
  write = new AbortController()
  try {
    problems.value = (await addPicks(props.photos, mode.value, write)).problems
    if (!problems.value.length) emit('done')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    write = undefined
    busy.value = false
  }
}
</script>

<style scoped src="./pickShell.css"></style>
<style scoped>
.pick-shell :deep(.seg) { width: 100%; height: 38px; }
.pick-shell :deep(.seg-btn) { flex: 1; height: 34px; padding: 0 2px; white-space: nowrap; }
.pick-shell :deep(.seg-btn.active) { color: var(--sg-accent); }
p { margin: 0; }
.count { margin-bottom: 12px; font-variant-numeric: tabular-nums; }
.problems { margin-top: 14px; font-size: 14px; color: #b4472c; }
.problem { margin-top: 4px; color: var(--ui-text-muted); }
:global(html.dark .pick-shell .problems) { color: #e48a6c; }
@media (max-width: 420px) {
  .pick-shell :deep(.seg-btn) { flex: 1 1 auto; font-size: 14px; } /* 按文字长短分宽，英文选项不挤在一起 */
}
</style>
