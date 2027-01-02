<template>
  <div class="pm-layer">
    <div class="pm-backdrop" aria-hidden="true" @click="request({ kind: 'close' })"></div>
    <div ref="dialogRef" class="pm" role="dialog" aria-modal="true" aria-labelledby="pm-title" tabindex="-1">
      <header class="pm-head">
        <div>
          <h2 id="pm-title">{{ ui('管理预设') }}</h2>
          <p class="pm-sub">{{ ui('每个预设是一套识别规则，决定什么样的照片算「一次经历」') }}</p>
        </div>
        <button type="button" class="sg-icon" :aria-label="ui('关闭管理预设')" @click="request({ kind: 'close' })">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>

      <div class="pm-main">
        <!-- 左：全部预设 -->
        <nav class="pm-list" :aria-label="ui('预设')">
          <p v-if="listError" class="pm-err">{{ listError }}</p>
          <ul>
            <li v-for="p in presets" :key="p.id" class="pm-row" :class="{ on: selectedId === p.id, off: !p.enabled }">
              <button type="button" class="pm-row-main" :aria-current="selectedId === p.id ? 'true' : undefined" @click="request({ kind: 'select', id: p.id })">
                <span class="pm-row-name">{{ p.builtin ? uiLabel(p.name) : p.name }}</span>
                <span class="pm-row-meta">
                  {{ p.builtin ? ui('内置') : ui('自定义') }}
                  <template v-if="!p.enabled"> {{ ui('· 已停用') }}</template>
                  <template v-else-if="p.draftCount != null"> · <span class="num">{{ p.draftCount }}</span> {{ isEnglish && p.draftCount === 1 ? 'event' : ui('次经历') }}</template>
                </span>
              </button>
              <button type="button" class="pm-switch" role="switch" :aria-checked="p.enabled" :aria-label="ui('启用「{0}」', p.builtin ? uiLabel(p.name) : p.name)"
                v-tooltip="p.enabled ? ui('停用：不再用它给出建议') : ui('启用')" :disabled="busy" @click="toggleEnabled(p)">
                <span class="pm-knob"></span>
              </button>
            </li>
            <li v-if="selectedId === NEW" class="pm-row on">
              <span class="pm-row-main static">
                <span class="pm-row-name">{{ form.name.trim() || ui('新预设') }}</span>
                <span class="pm-row-meta">{{ ui('尚未保存') }}</span>
              </span>
            </li>
          </ul>
          <button type="button" class="sg-btn ghost small pm-new" @click="request({ kind: 'new' })">{{ ui('新建预设') }}</button>
        </nav>

        <!-- 右：表单 -->
        <section v-if="current || selectedId === NEW" class="pm-form" aria-labelledby="pm-form-title">
          <div class="pm-form-head">
            <h3 v-if="current?.builtin" id="pm-form-title">{{ uiLabel(current.name) }}</h3>
            <template v-else>
              <h3 id="pm-form-title" class="sr-only">{{ form.name || ui('新预设') }}</h3>
              <label class="pm-field">
                <span class="pm-label">{{ ui('名称') }}</span>
                <input v-model="form.name" class="sg-input" type="text" maxlength="50" :placeholder="ui('如：周末短途')" />
              </label>
              <label class="pm-field">
                <span class="pm-label">{{ ui('说明') }}<span class="field-optional">{{ ui('选填') }}</span></span>
                <input v-model="form.description" class="sg-input" type="text" maxlength="500" />
              </label>
            </template>
          </div>

          <!-- 实时预览 -->
          <div class="pm-preview" :class="{ dim: previewing }" aria-live="polite">
            <p v-if="invalid" class="pm-preview-main warn">{{ invalid }}</p>
            <template v-else-if="preview">
              <p class="pm-preview-main">{{ ui('按这套规则可找到') }} <b class="num">{{ preview.draftCount }}</b> {{ isEnglish && preview.draftCount === 1 ? 'event' : ui('次经历') }}</p>
              <p v-if="preview.hidden.coveredByAlbums || preview.hidden.dismissed" class="pm-preview-sub">
                <template v-if="preview.hidden.coveredByAlbums">{{ ui('另有 {0} 次已收进相册', preview.hidden.coveredByAlbums) }}</template>
                <template v-if="preview.hidden.coveredByAlbums && preview.hidden.dismissed">{{ isEnglish ? ', ' : '，' }}</template>
                <template v-if="preview.hidden.dismissed">{{ ui('{0} 次已忽略', preview.hidden.dismissed) }}</template>
              </p>
              <p v-if="NO_RESIDENCE(preview.notice)" class="pm-preview-sub">{{ ui('未设置常驻地，「只找外地」暂无结果；可在 设置 → 图库 → 常驻地 添加。') }}</p>
              <ul v-if="preview.drafts.length" class="pm-preview-list">
                <li v-for="d in preview.drafts.slice(0, 4)" :key="d.draftId">
                  <span class="pm-pv-title">{{ d.title }}</span>
                  <span class="pm-pv-meta num">{{ ui('{0} · {1} 张', formatRange(d.dateFrom, d.dateTo), d.photoCount) }}</span>
                </li>
                <li v-if="preview.drafts.length > 4" class="pm-pv-more">{{ ui('还有 {0} 次…', preview.drafts.length - 4) }}</li>
              </ul>
            </template>
            <p v-else class="pm-preview-main">{{ ui('正在估算…') }}</p>
          </div>

          <PresetParamsFields v-model="form.params" show-naming />

          <p v-if="actionError" class="pm-err" role="alert">{{ actionError }}</p>

          <!-- 未保存时切换 / 关闭的确认 -->
          <div v-if="pending" class="pm-confirm" role="alertdialog" aria-labelledby="pm-confirm-text">
            <span id="pm-confirm-text">{{ ui('还没有保存，要放弃这些修改吗？') }}</span>
            <span class="sg-spacer"></span>
            <button type="button" class="sg-btn ghost small" @click="pending = null">{{ ui('继续编辑') }}</button>
            <button type="button" class="sg-btn small" @click="discardAndGo">{{ ui('放弃修改') }}</button>
          </div>
          <div v-else-if="confirmDelete" class="pm-confirm" role="alertdialog" aria-labelledby="pm-del-text">
            <span id="pm-del-text">{{ ui('确定删除「{0}」？它的已忽略记录会一起删除。', current?.name) }}</span>
            <span class="sg-spacer"></span>
            <button type="button" class="sg-btn ghost small" @click="confirmDelete = false">{{ ui('取消') }}</button>
            <button type="button" class="sg-btn small danger" :disabled="busy" @click="doDelete">{{ ui('删除') }}</button>
          </div>

          <footer class="pm-actions">
            <template v-if="current">
              <span class="tip-host" v-tooltip="dirty ? ui('先保存或放弃修改再复制') : ui('复制成一个自定义预设，原来的不变')">
                <button type="button" class="sg-btn ghost small" :disabled="busy || dirty" @click="doDuplicate">{{ ui('复制一份') }}</button>
              </span>
              <button v-if="current.builtin" type="button" class="sg-btn ghost small" :disabled="busy || (!current.modified && !dirty)" @click="doReset">{{ ui('恢复默认') }}</button>
              <button v-else type="button" class="sg-btn ghost small danger" :disabled="busy" @click="confirmDelete = true">{{ ui('删除') }}</button>
            </template>
            <span class="sg-spacer"></span>
            <button v-if="dirty" type="button" class="sg-btn ghost small" @click="discard">{{ ui('放弃修改') }}</button>
            <button type="button" class="sg-btn small primary" :disabled="!canSave" @click="save">{{ selectedId === NEW ? ui('创建') : ui('保存') }}</button>
          </footer>
        </section>
        <p v-else class="pm-empty">{{ loaded ? ui('从左边选一个预设') : ui('读取中…') }}</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish, uiLabel } from '../../composables/uiText'
/**
 * 「管理预设」：列出全部预设（内置「多日旅行」「展会活动」与自定义），可启用 / 停用。
 * 表单只编辑固定的几项参数，任何改动都会（防抖后）实时预览「按这套规则可找到 N 次经历」。
 * 内置预设可改参数、复制、恢复默认，不能改名或删除；自定义预设可新建、修改、复制、删除。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import PresetParamsFields from './PresetParamsFields.vue'
import { formatRange } from '../../utils/albumsApi'
import {
  BLANK_PARAMS,
  checkParams,
  createPreset,
  deletePreset,
  diffParams,
  duplicatePreset,
  fetchPresets,
  NO_RESIDENCE,
  previewPreset,
  resetPreset,
  updatePreset,
  useSuggestionEvents,
  type Preset,
  type PresetParams,
  type PresetPreview,
} from '../../utils/suggestionsApi'

const emit = defineEmits<{ (e: 'close'): void }>()

const NEW = '\u0000new'

const presets = ref<Preset[]>([])
const loaded = ref(false)
const listError = ref('')
const selectedId = ref<string | null>(null)
const busy = ref(false)
const actionError = ref('')
const confirmDelete = ref(false)

const form = reactive<{ name: string; description: string; params: PresetParams }>({ name: '', description: '', params: { ...BLANK_PARAMS } })

const current = computed(() => presets.value.find((p) => p.id === selectedId.value) ?? null)

let listCtrl: AbortController | null = null
async function load() {
  listCtrl?.abort()
  const mine = (listCtrl = new AbortController())
  try {
    const list = await fetchPresets(true, mine.signal)
    if (mine.signal.aborted) return
    presets.value = list
    listError.value = ''
    loaded.value = true
    if (selectedId.value !== NEW && !list.some((p) => p.id === selectedId.value)) select(list[0]?.id ?? null)
    else if (current.value && !dirty.value) fillForm(current.value) // 别处改动了正在看的预设：没改过就跟着更新
  } catch (e: any) {
    if (mine.signal.aborted) return
    listError.value = e?.message || String(e)
  }
}

function fillForm(p: Preset | null) {
  form.name = p?.name ?? ''
  form.description = p?.description ?? ''
  form.params = p ? { ...p.params } : { ...BLANK_PARAMS }
}

function select(id: string | null) {
  selectedId.value = id
  confirmDelete.value = false
  actionError.value = ''
  fillForm(id === NEW ? null : presets.value.find((p) => p.id === id) ?? null)
}

const dirty = computed(() => {
  if (selectedId.value === NEW) return true
  const p = current.value
  if (!p) return false
  return !!diffParams(p.params, form.params) || (!p.builtin && (form.name.trim() !== p.name || (form.description.trim() || null) !== p.description))
})

const invalid = computed(() => checkParams(form.params))
const canSave = computed(() => !busy.value && dirty.value && !invalid.value && (current.value?.builtin || !!form.name.trim()))

// ---- 实时预览 ----
const preview = ref<PresetPreview | null>(null)
const previewing = ref(false)
let timer: number | null = null
let ctrl: AbortController | null = null

function schedulePreview(delay = 350) {
  if (timer != null) clearTimeout(timer)
  if (invalid.value || (!current.value && selectedId.value !== NEW)) return
  previewing.value = true
  timer = window.setTimeout(async () => {
    timer = null
    ctrl?.abort()
    const mine = (ctrl = new AbortController())
    const p = current.value
    const body = p ? { presetId: p.id, params: diffParams(p.params, form.params) ?? undefined } : { params: { ...form.params } }
    try {
      const r = await previewPreset(body, mine.signal)
      if (mine !== ctrl) return
      preview.value = r
    } catch (e: any) {
      if (mine !== ctrl || e?.name === 'AbortError') return
      preview.value = null
      actionError.value = e?.message || ui('估算失败')
    } finally {
      if (mine === ctrl) previewing.value = false
    }
  }, delay)
}

watch(() => [selectedId.value, JSON.stringify(form.params), current.value?.updatedAt], (now, before) => {
  if (before && now[0] !== before[0]) preview.value = null
  schedulePreview(before && now[0] !== before[0] ? 0 : 350)
})

// ---- 切换 / 关闭前确认未保存的修改 ----
type Pending = { kind: 'select'; id: string } | { kind: 'new' } | { kind: 'close' }
const pending = ref<Pending | null>(null)

function go(p: Pending) {
  if (p.kind === 'close') emit('close')
  else select(p.kind === 'new' ? NEW : p.id)
}

function request(p: Pending) {
  if (p.kind === 'select' && p.id === selectedId.value) return
  const hasEdits = selectedId.value === NEW ? !!form.name.trim() || !!diffParams(BLANK_PARAMS, form.params) : dirty.value
  if (hasEdits) pending.value = p
  else go(p)
}

function discardAndGo() {
  const p = pending.value
  pending.value = null
  if (p) go(p)
}

function discard() {
  if (selectedId.value === NEW) select(presets.value[0]?.id ?? null)
  else fillForm(current.value)
}

// ---- 操作 ----
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  actionError.value = ''
  try {
    await fn()
  } catch (e: any) {
    actionError.value = e?.message || ui('操作没有成功')
  } finally {
    busy.value = false
  }
}

function save() {
  if (!canSave.value) return
  run(async () => {
    const p = current.value
    if (!p) {
      const created = await createPreset({ name: form.name.trim(), description: form.description.trim() || null, params: { ...form.params } })
      await load()
      select(created.id)
      return
    }
    const body: Parameters<typeof updatePreset>[1] = {}
    const d = diffParams(p.params, form.params)
    if (d) body.params = d
    if (!p.builtin) {
      if (form.name.trim() !== p.name) body.name = form.name.trim()
      const desc = form.description.trim() || null
      if (desc !== p.description) body.description = desc
    }
    const saved = await updatePreset(p.id, body)
    presets.value = presets.value.map((x) => (x.id === saved.id ? { ...saved, draftCount: x.draftCount } : x))
    fillForm(saved)
    load()
  })
}

function toggleEnabled(p: Preset) {
  run(async () => {
    const saved = await updatePreset(p.id, { enabled: !p.enabled })
    presets.value = presets.value.map((x) => (x.id === saved.id ? { ...saved, draftCount: x.draftCount } : x))
    load()
  })
}

function doDuplicate() {
  const p = current.value
  if (!p || dirty.value) return
  run(async () => {
    const copy = await duplicatePreset(p.id)
    await load()
    select(copy.id)
  })
}

function doReset() {
  const p = current.value
  if (!p?.builtin) return
  run(async () => {
    const saved = await resetPreset(p.id)
    presets.value = presets.value.map((x) => (x.id === saved.id ? { ...saved, draftCount: x.draftCount } : x))
    fillForm(saved)
    load()
  })
}

function doDelete() {
  const p = current.value
  if (!p || p.builtin) return
  run(async () => {
    await deletePreset(p.id)
    confirmDelete.value = false
    presets.value = presets.value.filter((x) => x.id !== p.id)
    select(presets.value[0]?.id ?? null)
    load()
  })
}

// ---- 键盘与焦点 ----
const dialogRef = ref<HTMLElement>()

/** Esc：先收起确认条，再关闭（有未保存的修改时先问） */
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (document.querySelector('.help-tip-bubble')) return // 条件说明开着：这次 Esc 只收起它（HelpTip 自己处理）
  e.preventDefault()
  e.stopPropagation()
  if (pending.value) pending.value = null
  else if (confirmDelete.value) confirmDelete.value = false
  else request({ kind: 'close' })
}

useSuggestionEvents(() => load())

onMounted(() => {
  load()
  window.addEventListener('keydown', onKey, true)
  nextTick(() => dialogRef.value?.focus())
})

onBeforeUnmount(() => {
  listCtrl?.abort()
  window.removeEventListener('keydown', onKey, true)
  if (timer != null) clearTimeout(timer)
  ctrl?.abort()
})
</script>

<style scoped>
.pm-layer {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.pm-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(20, 16, 10, 0.3);
}

:global(.dark .pm-backdrop) {
  background: rgba(0, 0, 0, 0.55);
}

.pm {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(900px, 100%);
  height: min(680px, 100%);
  color: var(--p-text);
  background: var(--sg-panel);
  border: 1px solid var(--p-line);
  border-radius: 14px;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.25);
  outline: none;
  overflow: hidden;
  animation: pm-in 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
}

@keyframes pm-in {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
  }
}

html[data-motion='low'] .pm {
  animation: none;
}

.pm-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 20px 18px 14px 26px;
  border-bottom: 1px solid var(--p-line);
}

.pm-head h2 {
  margin: 0;
  font-size: 21px;
  font-weight: 600;
}

.pm-sub {
  margin: 3px 0 0;
  font-size: 13px;
  color: var(--p-muted);
}

.pm-main {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 250px minmax(0, 1fr);
}

/* ---- 列表 ---- */
.pm-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px 10px;
  overflow-y: auto;
  border-right: 1px solid var(--p-line);
}

.pm-list ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.pm-row {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px 2px 2px;
  border-radius: 8px;
}

.pm-row.on {
  background: var(--sg-accent-soft);
}

.pm-row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-height: 48px;
  justify-content: center;
  padding: 4px 10px;
  color: inherit;
  text-align: left;
  background: none;
  border: none;
  border-radius: 8px;
  cursor: pointer;
}

.pm-row-main.static {
  cursor: default;
}

.pm-row-main:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.pm-row-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
}

.pm-row.off .pm-row-name {
  color: var(--p-muted);
}

.pm-row-meta {
  font-size: 12px;
  color: var(--p-muted);
}

.pm-new {
  align-self: flex-start;
  margin: 10px 0 0 8px;
}

/* 开关：32px 高的可点区域里画一个小滑块 */
.pm-switch {
  position: relative;
  flex: none;
  width: 40px;
  height: 32px;
  padding: 0;
  background: none;
  border: none;
  cursor: pointer;
}

.pm-switch::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 8px;
  width: 32px;
  height: 16px;
  background: color-mix(in srgb, var(--p-muted) 35%, transparent);
  border-radius: 999px;
  transition: background-color 0.18s;
}

.pm-switch[aria-checked='true']::before {
  background: var(--sg-accent);
}

.pm-knob {
  position: absolute;
  left: 6px;
  top: 10px;
  width: 12px;
  height: 12px;
  background: #fff;
  border-radius: 50%;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
  transition: transform 0.18s;
}

.pm-switch[aria-checked='true'] .pm-knob {
  transform: translateX(16px);
}

.pm-switch:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
  border-radius: 8px;
}

.pm-switch:disabled {
  cursor: default;
}

html[data-motion='low'] .pm-switch::before,
html[data-motion='low'] .pm-knob {
  transition: none;
}

/* ---- 表单 ---- */
.pm-form {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 18px 26px 0;
  overflow-y: auto;
}

.pm-form-head {
  display: grid;
  gap: 10px;
}

.pm-form-head h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.pm-field {
  display: grid;
  grid-template-columns: 5em minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}

.pm-label {
  font-size: 14px;
}

.pm-preview {
  padding: 14px 16px;
  background: var(--sg-accent-soft);
  border-radius: 10px;
  transition: opacity 0.2s;
}

.pm-preview.dim {
  opacity: 0.65;
}

.pm-preview-main {
  margin: 0;
  font-size: 16px;
}

.pm-preview-main b {
  margin: 0 2px;
  font-size: 22px;
  font-weight: 600;
  color: var(--sg-accent);
}

.pm-preview-main.warn {
  font-size: 14px;
  color: #b4472c;
}

:global(.dark .pm-preview-main.warn) {
  color: #e48a6c;
}

.pm-preview-sub {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--p-muted);
}

.pm-preview-list {
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
  font-size: 13px;
}

.pm-preview-list li {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 3px 0;
  border-top: 1px solid var(--p-line);
}

.pm-pv-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pm-pv-meta {
  flex: none;
  color: var(--p-muted);
}

.pm-pv-more {
  color: var(--p-muted);
}

.pm-err {
  margin: 0;
  font-size: 13px;
  color: #b4472c;
}

:global(.dark .pm-err) {
  color: #e48a6c;
}

.pm-confirm {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  font-size: 13px;
  border: 1px solid var(--sg-accent);
  border-radius: 10px;
}

.pm-actions {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: auto -26px 0;
  padding: 12px 26px 16px;
  background: var(--sg-panel);
  border-top: 1px solid var(--p-line);
}

.pm-empty {
  margin: 40px 26px;
  color: var(--p-muted);
}

.num {
  font-variant-numeric: tabular-nums;
}

.sg-spacer {
  flex: 1;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* ---- 窄屏：列表在上，表单在下，整体滚动 ---- */
@media (max-width: 720px) {
  .pm-layer {
    z-index: 610; /* 整屏时盖过左下角的设置按钮 */
    padding: 0;
  }
  .pm {
    width: 100%;
    height: 100%;
    border-radius: 0;
  }
  .pm-main {
    display: block;
    overflow-y: auto;
  }
  .pm-list {
    border-right: none;
    border-bottom: 1px solid var(--p-line);
    overflow: visible;
  }
  .pm-form {
    overflow: visible;
    padding: 16px 18px 0;
  }
  .pm-actions {
    margin: 0 -18px;
    padding: 12px 18px 16px;
  }
  .pm-actions:lang(en) {
    padding-left: 64px;
  }
}
</style>
