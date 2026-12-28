<template>
  <DialogShell class="pick-shell" :title="ui('放入 picked')" :width="440" :busy="busy" initial-focus=".seg-btn.active" @close="emit('close')">
    <div class="settings-dialog">
      <SegmentedControl :aria-label="ui('格式偏好')" :options="options" v-model="mode" :disabled="busy" @keydown="move" />
    </div>
    <div role="status">
      <template v-if="preview">
        <p>{{ ui('{0} 张 · {1} 个文件', photos.length, preview.files.length) }}</p>
        <p v-if="fallback.length" class="hint">{{ fallback }}</p>
        <details v-if="preview.files.length">
          <summary>{{ ui('查看文件') }}</summary>
          <div v-for="f in preview.files" :key="f.id+f.kind">{{ f.name }}</div>
        </details>
      </template>
      <p v-else-if="!error">{{ ui('正在核对…') }}</p>
      <p v-if="result">{{ ui('新放入 {0} 个文件，已有 {1} 个', result.added, result.existing) }}</p>
      <p v-for="(p,i) in result?.problems ?? preview?.problems" :key="i" class="problem">{{ p.name }} · {{ displayError(p.reason) }}</p>
      <p v-if="error" role="alert" class="problem">{{ displayError(error) }}</p>
    </div>
    <p class="hint">{{ ui('硬链接与原片共用文件内容。') }}</p>
    <template #footer>
      <button ref="closeButton" class="ds-btn" :disabled="busy" @click="emit('close')">{{ ui(result ? '完成' : '取消') }}</button>
      <button class="ds-btn primary" :disabled="busy || !preview?.files.length || !!result && !result.problems.length" @click="put">
        {{ ui(busy ? '正在放入…' : result?.problems.length ? '重试' : '放入 picked') }}
      </button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { ref, watch, computed, nextTick, onBeforeUnmount } from 'vue'
import { ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import SegmentedControl from '../settings/SegmentedControl.vue'
import DialogShell from '../album/DialogShell.vue'
import { pickRequest, type PickMode, type PickPhoto, type Preview, type Result } from '../../composables/picks'

const props = defineProps<{ photos: PickPhoto[] }>()
const emit = defineEmits<{ close: []; refresh: [] }>()
const mode = defineModel<PickMode>('mode', { required: true })
const options = computed(() => [
  { value: 'raw', label: ui('优先 RAW') }, { value: 'jpeg', label: ui('优先 JPEG') }, { value: 'both', label: ui('两种都要') },
] as const)
const preview = ref<Preview>()
const result = ref<Result>()
const busy = ref(false)
const closeButton = ref<HTMLButtonElement>()
const error = ref('')
const fallback = computed(() => {
  const a = preview.value?.files.filter(f => f.fallback) ?? []
  if (!a.length) return ''
  return a.length === 1 ? ui('{0} 只有 {1}', a[0].name, a[0].kind) : ui('{0} 张只有 {1}', a.length, a[0].kind)
})
const photos = props.photos
const current = computed(() => JSON.stringify(photos) === JSON.stringify(props.photos))
function move(e: KeyboardEvent) {
  if (busy.value || !['ArrowLeft','ArrowRight'].includes(e.key)) return
  e.preventDefault()
  const i = options.value.findIndex(o => o.value === mode.value)
  const btn = (e.currentTarget as HTMLElement).querySelectorAll('button')[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3]
  btn.focus()
  btn.click()
}
watch([mode, current], async (_, __, cleanup) => {
  const check = new AbortController()
  let stale = false
  cleanup(() => { stale = true; check.abort() })
  preview.value = undefined
  result.value = undefined
  error.value = ''
  if (!current.value || !photos.length) { error.value = '选择或图库已变化，请重新选择'; return }
  try {
    const r = await pickRequest<Preview>('preview', { mode: mode.value, photos }, check)
    if (!check.signal.aborted) preview.value = r
  } catch (e) {
    if (!stale) error.value = e instanceof Error && !(e instanceof TypeError) ? e.message : '无法核对照片，请重试'
  }
}, { immediate: true })
let write: AbortController | undefined
onBeforeUnmount(() => write?.abort())
async function put() {
  if (busy.value || !current.value || !preview.value?.files.length) return
  busy.value = true
  result.value = undefined
  error.value = ''
  try {
    write = new AbortController()
    const response = await pickRequest<Result>('put', { mode: mode.value, photos }, write)
    if (current.value) result.value = response
  } catch (e) {
    error.value = e instanceof Error && !(e instanceof TypeError) ? e.message : '未收到结果，请核对 picked 后重试'
  } finally {
    emit('refresh')
    write = undefined
    busy.value = false
    await nextTick()
    closeButton.value?.focus({ preventScroll: true })
  }
}
</script>
<style scoped>
.pick-shell {
  position: fixed; inset: 0; z-index: 1200;
  --p-text: var(--ui-text-highlighted);
  --p-line: var(--ui-border-accented);
  font: 16px/1.5 var(--font-kaiti);
  overflow-wrap: anywhere;
}
.pick-shell :deep(.ds-body) { scrollbar-gutter: stable; }
.pick-shell :deep(.seg) { width: 100%; height: 38px; }
.pick-shell :deep(.seg-btn) { flex: 1; height: 34px; padding: 0 2px; white-space: nowrap; }
.pick-shell :deep(.seg-btn.active) { color: var(--sg-accent); }
.pick-shell :deep(.ds-btn:focus-visible),summary:focus-visible { outline: 2px solid var(--sg-accent); }
p,details { margin: 10px 0 0; }
.hint,details { color: var(--ui-text-muted); font-size: 14px; }
summary { cursor: pointer; color: var(--sg-accent); }
.problem { color: var(--sd-warn, var(--ui-text-highlighted)); }
@media(max-width: 420px) {
  .pick-shell :deep(.ds-body),.pick-shell :deep(.ds-foot),.pick-shell :deep(.ds-title) { padding-inline: 12px; }
  .pick-shell :deep(.seg-btn) { font-size: 13px; }
}
</style>
