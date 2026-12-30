<template>
  <section class="text-panel" @keydown.esc.stop.prevent="!$event.isComposing && escape()">
    <div class="row">
      <h2>{{ ui('图中文字') }}</h2>
      <button class="fold" :aria-label="ui('收起文字面板')" @click="emit('close')">×</button>
    </div>
    <template v-if="edit">
      <p class="hint">{{ ui('原识别结果') }}</p>
      <p class="original">{{ lines[edit.index].original }}</p>
      <input ref="field" v-model="edit.value" :aria-label="ui('订正文字')" maxlength="4096" autocomplete="off"
        :readonly="writing" @keydown.enter="!$event.isComposing && writeLine()" />
      <div class="row">
        <button v-if="lines[edit.index].original !== edit.initial" :disabled="writing" @click="restore">{{ ui('恢复识别结果') }}</button>
        <span class="spacer" />
        <button :disabled="writing" @click="escape">{{ ui('取消') }}</button>
        <button class="primary" :disabled="writing || !edit.value.trim()" @click="writeLine()">{{ ui('保存') }}</button>
      </div>
    </template>
    <template v-else-if="data">
      <template v-if="lines.length">
        <div class="row">
          <span class="hint">{{ query ? (hits ? ui('命中 {0} 行', hits) : ui('已不匹配当前搜索')) : temporary ? ui('临时提取，未保存') : ui('已保存在本机') }}</span>
          <button @click="selectAll">{{ selected.size === lines.length ? ui('取消全选') : ui('全选') }}</button>
        </div>
        <div v-for="(line, i) in lines" :key="i" :ref="el => { if (el) rows[i] = el as HTMLElement }" class="line" :class="{ marked: selected.has(i) }">
          <input type="checkbox" :checked="selected.has(i)" :aria-label="ui('选择第 {0} 行', i + 1)" @change="toggle(i)" />
          <span class="content" :class="{ hit: line.hit }" @click="pickText(i)">{{ line.text }}</span>
          <button v-if="!temporary && !readOnly" :disabled="writing" :aria-label="ui('订正第 {0} 行', i + 1)" @click="startEdit(i)">
            {{ line.original !== line.text ? ui('已订正') : ui('订正') }}
          </button>
        </div>
        <div class="row">
          <button @click="copy(false)">{{ ui('复制全部') }}</button>
          <button class="primary" :disabled="!selected.size" @click="copy(true)">{{ ui('复制所选') }}</button>
        </div>
      </template>
      <p v-else-if="temporary || data.lines">{{ ui('未发现文字') }}</p>
      <p v-else-if="!loading">{{ data.failure ? ui('文字识别失败') : ui('尚未识别') }}</p>
      <div v-if="data.retained.length">
        <p class="hint">{{ ui('保留的订正，未用于搜索') }}</p>
        <p v-for="(item, i) in data.retained" :key="i" class="original">{{ item }}</p>
      </div>
      <div v-if="blocked" class="row">
        <span class="hint">{{ blocked }}</span>
        <button @click="error = manage()">{{ ui('识别设置') }}</button>
      </div>
      <template v-if="!data.lines && !blocked && !loading">
        <div class="row">
          <button :disabled="writing" @click="extract">{{ temporary ? ui('重新提取') : ui('临时提取') }}</button>
          <button v-if="!readOnly" :disabled="writing" @click="savePhoto()">{{ ui('识别并保存') }}</button>
        </div>
        <p class="hint">{{ data.inScope ? ui('保存后可在所选相册中查找。') : ui('只保存这张，不加入相册搜索。') }}</p>
      </template>
      <button v-if="(data.lines || data.failure) && !readOnly" :disabled="writing" @click="error = ''; askClear = true">{{ ui('清除这张的文字…') }}</button>
    </template>
    <p v-if="error && !askClear && !leaving" role="alert">{{ error }}</p>
    <button v-if="error && !edit && !loading && !writing" @click="retry">{{ ui('重试') }}</button>
    <p v-if="writing || loading || message" role="status" class="hint">{{ writing || loading ? ui('处理中…') : message }}</p>
    <Teleport to="body">
      <ConfirmDialog v-if="leaving && edit" :title="ui('保存这次订正？')" :message="edit.initial + ' → ' + edit.value"
        :confirm-label="restoring ? ui('保存并留下') : ui('保存')" :cancel-label="ui('继续编辑')" :busy="writing" :disabled="!edit.value.trim()"
        :error="error" @cancel="stay" @confirm="writeLine()">
        <button class="discard" :disabled="writing" @click="discard">{{ restoring ? ui('放弃并恢复原文') : ui('放弃订正') }}</button>
      </ConfirmDialog>
      <ConfirmDialog v-if="askClear && data" :title="ui('清除这张照片的文字？')" :message="ui('所有相册都将移除这张的自动识别结果。保留手动订正，原图不受影响。')"
        :detail="data.inScope && data.eager ? ui('相册识别将暂停，继续后会重新识别这张照片。') : ''" :busy="writing" danger
        :confirm-label="ui('清除')" :error="error" @confirm="savePhoto(true)" @cancel="askClear = false; refresh()" />
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { ui } from '../../composables/uiText'
import { copyText } from '../../utils/copyText'
import { albumPhotoGuard } from '../../utils/albumsApi'
import { usePhotosStore } from '../../stores/photos'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { changed, manage, ocr, useTextEvents, type Line, type TextPhoto } from './api'

const props = defineProps<{ photoId: string; query?: string; readOnly?: boolean; autoExtract: boolean }>()
const emit = defineEmits<{ close: [] }>()
const guard = albumPhotoGuard(usePhotosStore())
const data = shallowRef<TextPhoto>()
const blocked = computed(() => {
  if (!data.value?.enabled) return ui('文字识别已关闭')
  if (data.value.paused) return ui('文字识别已暂停')
  return data.value.switching ? ui('正在切换文字识别模型') : ''
})
const temporary = shallowRef<Line[] | null>(null)
const lines = computed(() => data.value?.lines ?? temporary.value ?? [])
const hits = computed(() => lines.value.filter(l => l.hit).length)
const selected = ref(new Set<number>())
const rows: HTMLElement[] = []
const error = ref('')
const message = ref('')
const loading = ref(false)
const writing = ref(false)
const askClear = ref(false)
const field = ref<HTMLInputElement>()
const edit = ref<{ index: number; initial: string; value: string }>()
const leaving = shallowRef<((allow: boolean) => void) | null>(null)
const payload = () => ({ photoId: props.photoId, query: props.query, version: data.value?.version })
let sequence = 0
let stale = false

function apply(next: TextPhoto) {
  const reset = next.version !== data.value?.version
  data.value = next
  if (next.lines) temporary.value = null
  if (reset) selected.value = new Set(lines.value.flatMap((l, i) => l.hit ? [i] : []))
}
async function refresh() {
  if (edit.value || writing.value || askClear.value || loading.value) { stale = true; return }
  stale = false
  const n = ++sequence
  try {
    const next = await ocr<TextPhoto>('photo', payload())
    if (n !== sequence) return
    if (edit.value || askClear.value) { stale = true; return }
    apply(next)
    error.value = ''
  } catch (e) {
    if (n === sequence && !edit.value) error.value = (e as Error).message
  }
}
async function retry() {
  await refresh()
  if (data.value && !data.value.lines && !blocked.value && !error.value) await extract()
}
async function extract() {
  const n = ++sequence
  loading.value = true
  message.value = error.value = ''
  try {
    const result = await ocr<{ lines: Line[] }>('extract', payload(), guard.check)
    if (n === sequence) {
      temporary.value = result.lines
      selected.value.clear()
    }
  } catch (e) {
    if (n === sequence) error.value = (e as Error).message
  } finally {
    loading.value = false
    if (stale && n === sequence) void refresh()
  }
}
void refresh().then(() => {
  if (props.autoExtract && data.value && !blocked.value && !data.value.lines && !data.value.failure) void extract()
})
useTextEvents(refresh)
function toggle(i: number) {
  if (edit.value) return
  if (!selected.value.delete(i)) selected.value.add(i)
  message.value = ''
}
function pick(i: number) {
  toggle(i)
  rows[i]?.scrollIntoView({ block: 'nearest' })
}
function pickText(i: number) {
  if (window.getSelection()?.isCollapsed) toggle(i)
}
function selectAll() {
  selected.value = new Set(selected.value.size === lines.value.length ? [] : lines.value.map((_, i) => i))
}
async function copy(part: boolean) {
  const text = lines.value.filter((_, i) => !part || selected.value.has(i)).map(line => line.text).join('\n')
  message.value = await copyText(text) ? ui('已复制') : ui('复制失败，请手动选取')
}
async function write(path: 'line' | 'save' | 'clear', extra: object = {}) {
  if (writing.value || props.readOnly) return false
  ++sequence
  writing.value = true
  error.value = message.value = ''
  try {
    apply(await ocr<TextPhoto>(path, { ...payload(), ...extra }, guard.check))
    changed()
    return true
  } catch (e) {
    error.value = (e as Error).message
    return false
  } finally {
    writing.value = false
  }
}
async function savePhoto(clear = false) {
  if (await write(clear ? 'clear' : 'save', { confirm: true })) {
    askClear.value = false
    temporary.value = null
    message.value = clear ? ui('已清除') : ''
  }
}
function startEdit(index: number) {
  const value = lines.value[index].text
  edit.value = { index, initial: value, value }
  selected.value = new Set([index])
  error.value = message.value = ''
  void nextTick(() => { field.value?.focus(); field.value?.select() })
}
function finish() {
  edit.value = undefined
  restoring = undefined
  const done = leaving.value
  leaving.value = null
  done?.(true)
  if (stale) void refresh()
}
async function writeLine(value = edit.value?.value) {
  if (!edit.value || !value?.trim()) return
  if (await write('line', { index: edit.value.index, value })) finish()
}
async function restore() {
  if (!edit.value) return
  const index = edit.value.index
  const run = async () => { if (await write('line', { index, value: null })) finish() }
  if (!dirty()) return run()
  // 保存新输入后留在当前照片，不再用原文覆盖刚保存的订正。
  restoring = run
  leave(() => {})
}
let restoring: (() => Promise<void>) | undefined
function dirty() { return edit.value && edit.value.value !== edit.value.initial }
function leave(next: () => void, cancel?: () => void) {
  if (writing.value || leaving.value || askClear.value) { cancel?.(); return }
  if (!dirty()) { edit.value = undefined; next(); return }
  leaving.value = allow => allow ? next() : cancel?.()
}
function stay() {
  leaving.value?.(false)
  leaving.value = null
  restoring = undefined
  void nextTick(() => field.value?.focus())
}
function discard() {
  error.value = ''
  if (restoring) {
    const run = restoring
    stay()
    void run()
  } else finish()
}
function escape() {
  if (edit.value) leave(() => { error.value = ''; if (stale) void refresh() })
  else emit('close')
}
function unload(e: BeforeUnloadEvent) {
  if (dirty() || writing.value) { e.preventDefault(); e.returnValue = true }
}
window.addEventListener('beforeunload', unload)
const stopRouting = useRouter().beforeEach(() => new Promise<boolean>(resolve => leave(() => resolve(true), () => resolve(false))))
onUnmounted(() => {
  ++sequence
  guard.stop()
  stopRouting()
  leaving.value?.(false)
  window.removeEventListener('beforeunload', unload)
})
defineExpose({ leave, escape, selected, lines, pick, editing: computed(() => !!edit.value), modal: computed(() => !!leaving.value || askClear.value) })
</script>

<style scoped>
.text-panel { overflow-y: auto; scrollbar-gutter: stable; padding: 18px 14px 20px 20px; font: 15px/1.6 var(--font-kaiti); }
h2, p { margin: 0; }
h2 { font-size: 19px; }
.row, .line { display: flex; align-items: center; gap: 8px; }
.row { justify-content: space-between; flex-wrap: wrap; }
.row + *, .row:not(:first-child), p + *, .text-panel > input + * { margin-top: 12px; }
.spacer, .content { flex: 1; }
.hint, .line button { font-size: 13px; color: var(--v-text-muted); }
.original, .content { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; cursor: text; }
.line { padding: 6px; border-radius: 8px; }
.marked { background: var(--c-link-hover); }
.hit { font-weight: 600; }
input { accent-color: var(--v-accent); }
input:not([type]) { box-sizing: border-box; width: 100%; padding: 8px; color: inherit; font: inherit; background: var(--c-link-bg); border: 1px solid var(--v-border); border-radius: 8px; }
button { font: inherit; color: var(--v-accent); background: none; border: none; cursor: pointer; padding: 4px; }
button:hover { text-decoration: underline; }
.fold { color: inherit; font: 22px/1 sans-serif; }
.primary { border-radius: 18px; background: var(--v-text); color: var(--c-bg-top); padding: 5px 14px; }
button:disabled { opacity: .5; cursor: default; }
.discard, [role=alert] { color: #ba583b; }
</style>
