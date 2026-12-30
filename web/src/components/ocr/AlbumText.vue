<template>
  <div ref="root" class="words">
    <button ref="trigger" class="tool-btn" :class="{ active: query.trim() }" aria-haspopup="dialog" :aria-expanded="open" @click="toggle">
      {{ ui('按字找图') }}<span v-if="query.trim()"> · {{ query }}</span>
    </button>
    <div v-if="open" class="panel" role="dialog" :aria-label="ui('按字找图')">
      <div class="row" @keydown.enter="!$event.isComposing && refresh()">
        <FilterSearch v-model="query" :placeholder="ui('输入照片上的文字')" :label="ui('输入照片上的文字')" />
        <button :disabled="!query" @click="query = ''">{{ ui('清空') }}</button>
      </div>
      <p aria-live="polite">
        <template v-if="search?.coverage">
          {{ ui('已识别 {0} / {1} 张', search.coverage.analysed, search.coverage.total) }}
          <span v-if="search.coverage.failed"> · {{ ui('{0} 张失败', search.coverage.failed) }}</span>
          <span v-if="search.coverage.pending"> · {{ ui('{0} 张待识别', search.coverage.pending) }}</span>
        </template>
        <template v-else>{{ search ? ui('这本相册未加入文字搜索') : ui('读取中…') }}</template>
      </p>
      <p v-if="search?.switching">{{ ui('切换模型中，当前查找使用 {0}', search.active ?? '') }}</p>
      <p v-if="status?.status === 'paused'">{{ ui('文字识别已暂停') }}</p>
      <p v-else-if="status?.status === 'failed'" role="alert">{{ ui('文字识别失败') }}</p>
      <p v-if="status?.mode === 'off'">{{ ui('文字识别已关闭') }}</p>
      <p v-if="search?.ids && search.coverage">{{ ui('本相册命中 {0} 张', search.ids.length) }}</p>
      <p v-if="error && !confirm" role="alert">{{ error }}</p>
      <div v-if="status && search" class="row">
        <button v-if="status.mode !== 'off' && !search.switching && (!search.coverage || search.coverage.pending) && !running && status.status !== 'paused' && status.status !== 'failed'"
          class="strong" :disabled="busy" @click="preview('start')">{{ search.coverage ? ui('继续识别') : ui('识别本相册') }}</button>
        <button v-if="search.coverage" :disabled="busy" @click="preview('clear')">{{ ui('清除本相册…') }}</button>
        <button @click="error = manage()">{{ ui('识别设置') }}</button>
        <button @click="refresh">{{ ui('刷新') }}</button>
      </div>
      <template v-if="search?.albums.length && status">
        <p class="scope">{{ ui('文字搜索范围') }} · {{ names }}</p>
        <div v-if="status.mode === 'eager' && (running || status.status !== 'idle')" class="row">
          <span>{{ ui('全部所选相册 {0} / {1}', status.coverage.analysed, status.coverage.total) }}</span>
          <button v-if="running" :disabled="busy" @click="pause">{{ ui('暂停') }}</button>
          <button v-else-if="status.coverage.failed || status.error" :disabled="busy" @click="preview('retry')">{{ ui('重试失败项') }}</button>
          <button v-else :disabled="busy" @click="preview('resume')">{{ ui('继续识别') }}</button>
          <button :disabled="busy" @click="preview('cancel')">{{ ui('取消任务') }}</button>
        </div>
      </template>
    </div>
    <Teleport to="body">
      <ConfirmDialog v-if="confirm" :title="confirm.title" :message="confirm.message" :detail="confirm.detail"
        :danger="confirm.action === 'clear'" :confirm-label="confirm.label" :error="error" :busy="busy" @confirm="execute" @cancel="dismiss" />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { ui } from '../../composables/uiText'
import { albumPhotoGuard } from '../../utils/albumsApi'
import { usePhotosStore } from '../../stores/photos'
import FilterSearch from '../album/filter/FilterSearch.vue'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { ai, changed, manage, ocr, task, useTextEvents, type Plan, type Search, type Status } from './api'

const props = defineProps<{ albumId: number; title: string }>()
const emit = defineEmits<{ result: [query: string, ids: Set<string> | null, incomplete: boolean | null] }>()
const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLElement | null>(null)
const open = ref(false)
usePopoverDismiss(open, root, trigger)
const status = shallowRef<Status>()
const search = shallowRef<Search>()
const query = ref('')
const error = ref('')
const busy = ref(false)
const running = computed(() => status.value?.status === 'queued' || status.value?.status === 'running')
const names = computed(() => search.value?.albums.map(a => a.name).join(' · ') ?? '')
const scope = computed(() => ({ kind: 'album' as const, albumId: props.albumId }))
const store = usePhotosStore()
let request = 0
let timer: number | undefined
async function toggle() {
  open.value = !open.value
  if (!open.value) return
  void refresh()
  await nextTick()
  root.value?.querySelector('input')?.focus()
}
async function refresh() {
  clearTimeout(timer)
  if ((!open.value && !query.value.trim()) || confirm.value || busy.value) return
  const seq = ++request
  const q = query.value.trim()
  try {
    const [results, state] = await Promise.all([
      ocr<Search>('search', { query: q, albumId: props.albumId, databaseId: store.databaseId }, () => {
        if (seq !== request || store.writesInvalid) throw new Error(ui('无法确认照片仍在当前图库'))
      }), open.value ? task() : undefined,
    ])
    if (seq !== request) return
    if (state) status.value = state
    search.value = results
    error.value = ''
    const c = results.coverage
    emit('result', q, results.ids && new Set(results.ids), c ? !!(c.failed || c.pending) : null)
  } catch (e) {
    if (seq === request) {
      error.value = (e as Error).message
      if (q) emit('result', q, new Set(), true)
    }
  }
}
watch(query, v => {
  ++request
  clearTimeout(timer)
  if (!v.trim()) emit('result', '', null, false)
  timer = window.setTimeout(refresh, 220)
}, { flush: 'sync' })
useTextEvents(refresh)
function openWith(value: string) {
  query.value = value
  void toggle()
}
function reset() {
  ++request
  query.value = ''
  open.value = false
  clearTimeout(timer)
  search.value = status.value = undefined
  error.value = ''
}
watch(() => [store.libraryRevision, store.databaseId, store.writesInvalid], reset, { flush: 'sync' })
defineExpose({ reset, openWith })
onUnmounted(() => { ++request; clearTimeout(timer) })

type Action = 'start' | 'resume' | 'retry' | 'cancel' | 'clear'
type Confirmation = {
  action: Action; title: string; message: string; detail: string; label: string
  plan?: Plan; previous: string; check: () => void; stop: () => void
}
const confirm = shallowRef<Confirmation>()
const identity = (s: Status) => JSON.stringify([s.mode, s.scopes, s.model, s.status === 'paused'])
function dismiss() {
  confirm.value?.stop()
  confirm.value = undefined
  error.value = ''
  open.value = true
  if (!busy.value) void refresh()
}
onUnmounted(() => confirm.value?.stop())
async function preview(action: Action) {
  if (busy.value) return
  busy.value = true
  ++request
  error.value = ''
  const guard = albumPhotoGuard(store)
  try {
    const state = await task()
    guard.check()
    if (!status.value || identity(state) !== identity(status.value)) throw new Error(ui('识别范围已变化，请刷新'))
    const c = { action, previous: identity(state), check: guard.check, stop: guard.stop }
    if (action === 'clear') {
      confirm.value = { ...c, title: ui('清除本相册的文字？'), label: ui('清除'),
        message: ui('「{0}」将退出文字搜索。已识别 {1} 张。', props.title, search.value?.coverage?.analysed ?? 0),
        detail: ui('其他所选相册共用的结果和手动订正会保留。原图和相册成员不变。') }
    } else if (action === 'cancel') {
      confirm.value = { ...c, title: ui('取消文字识别任务？'), label: ui('取消任务'), message: names.value,
        detail: ui('关闭新识别，保留当前可查的结果和订正。未完成的模型切换将取消。') }
    } else {
      const add = action === 'start' && !state.scopes.some(s => s.albumId === props.albumId)
      const plan: Plan = { task: 'ocr', mode: 'eager', model: state.model, scopes: add ? [...state.scopes, scope.value] : state.scopes }
      const { coverage } = await ai<Status>('preview', plan, guard.check)
      const all = [names.value, add ? props.title : ''].filter(Boolean).join(' · ')
      confirm.value = { ...c, plan, title: ui('在本机识别所选相册？'), label: action === 'retry' ? ui('重试失败项') : ui('开始识别'),
        message: ui('{0} · 共 {1} 张，待识别 {2} 张，失败 {3} 张', all, coverage.total, coverage.pending, coverage.failed),
        detail: ui('使用 {0}。仅补齐所选范围，之后自动识别新增照片。保留手动订正，不改原图。', plan.model?.modelName ?? '') }
    }
    open.value = false
  } catch (e) {
    guard.stop()
    error.value = (e as Error).message
  } finally { busy.value = false }
}
async function execute() {
  const c = confirm.value
  if (!c || busy.value) return
  busy.value = true
  try {
    if (identity(await task()) !== c.previous) throw new Error(ui('识别范围已变化，请刷新'))
    if (c.action === 'clear') {
      await ai('clear', { task: 'ocr', scopes: [scope.value], confirm: true }, c.check)
      reset()
    } else if (c.action === 'start') await ai('plan', c.plan, c.check)
    else await ai('action', { task: 'ocr', action: c.action }, c.check)
    dismiss()
    busy.value = false
    changed()
  } catch (e) { error.value = (e as Error).message }
  finally { busy.value = false }
}
async function pause() {
  busy.value = true
  try {
    await ai('action', { task: 'ocr', action: 'pause' })
    busy.value = false
    changed()
  } catch (e) { error.value = (e as Error).message }
  finally { busy.value = false }
}
</script>

<style scoped>
button { cursor: pointer; color: var(--ui-link); font: inherit; background: none; border: none; padding: 4px 0; white-space: nowrap; }
button:hover { text-decoration: underline; }
button:disabled { opacity: .48; cursor: default; }
.tool-btn {
  height: 32px; padding: 0 12px; border: 1px solid var(--p-line); border-radius: 16px;
  color: var(--p-text); font-size: 13px; max-width: 12em; overflow: hidden; text-overflow: ellipsis;
}
.tool-btn:hover, .tool-btn[aria-expanded=true], .active { background: color-mix(in srgb, var(--p-text) 6%, transparent); text-decoration: none; }
.panel {
  position: absolute; right: 0; top: calc(100% + 8px); z-index: 20;
  box-sizing: border-box; width: min(410px, 100%); max-height: calc(100vh - var(--bar-h) - 180px);
  padding: 16px; overflow-y: auto; scrollbar-gutter: stable;
  background: var(--p-bg); border: 1px solid var(--p-line); border-radius: 12px;
  box-shadow: 0 14px 40px rgba(40,30,10,.18); font-size: 14px; font-variant-numeric: tabular-nums;
}
.row { display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; }
.row :deep(input) { flex: 1; min-width: 0; }
.strong { font-weight: 600; }
p { margin: 12px 0; overflow-wrap: anywhere; }
.scope { color: var(--p-muted); }
[role=alert] { color: #b4472c; }
</style>
