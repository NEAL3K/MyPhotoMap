<template>
  <div class="find-photos">
    <div class="find-row">
      <button v-if="layer" type="button" class="pill" @click="finder.back">
        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M7 2 1 8l6 6M1 8h14" />
        </svg>
        {{ missing ? ui('返回搜索') : reference ? ui('返回大图') : ui('返回画廊') }}
      </button>
      <template v-if="missing">
        <template v-if="coverage">
          <template v-for="group in groups" :key="group">
            <button v-if="coverage.groups[group]" class="pill" :class="{ active: missing === group }"
              :aria-pressed="missing === group" :disabled="!!progress" @click="finder.inspect(group)">
              {{ ui(groupLabels[group], coverage.groups[group].toLocaleString()) }}
            </button>
          </template>
        </template>
      </template>
      <template v-else-if="reference">
        <img v-if="reference.thumbnailUrl" :src="reference.thumbnailUrl" alt="" class="ref-photo" />
        <span>{{ ui('找相似') }}</span>
        <span class="subtle">{{ ui('已排除参考图') }}</span>
      </template>
      <template v-else>
        <form class="description" :class="{ 'with-ocr': ocrReady }" role="search" @submit.prevent="submit">
          <label>
            <span v-if="!ocrReady">{{ ui('按画面找图') }}</span>
            <input v-model="draft" type="search" maxlength="512" autocomplete="off" :disabled="!!progress" :aria-label="ui('按画面找图')"
              :placeholder="ui('如傍晚在海边散步的人')" @keydown.esc.stop="escape" />
          </label>
          <button class="pill" type="submit" :disabled="blocked || !draft.trim()">{{ ocrReady ? ui('按画面找图') : ui('查找') }}</button>
          <button v-if="ocrReady" class="pill" type="button" :disabled="blocked" v-tooltip="ui('查找照片中识别出的文字')"
            @click="searchOcr">{{ ui('按字找图') }}</button>
        </form>
        <input ref="upload" hidden type="file" accept="image/jpeg,image/png,image/webp" @change="choose" />
        <button class="pill" type="button" :disabled="blocked" v-tooltip="ui('仅用于本次查找，不加入图库')" @click="upload?.click()">
          <img v-if="imageUrl" class="ref-photo" :src="imageUrl" alt="" />
          {{ ui('以图搜图') }}
        </button>
      </template>
      <div v-if="layer" class="find-row status" role="status">
        <template v-if="progress">
          <span>{{ ui('已处理 {0} / {1} 张', progress.done, progress.total) }}</span>
          <button class="pill" @click="finder.stop">{{ ui('停止分析') }}</button>
        </template>
        <template v-else-if="busy">{{ missing ? ui('加载中…') : ui('查找中…') }}</template>
        <template v-else-if="coverage">
          <span>{{ ui('已分析 {0} / {1} 张', coverage.analysed.toLocaleString(), coverage.total.toLocaleString()) }}</span>
          <button v-if="!missing && coverage.unanalysed" class="pill" @click="finder.inspect(coverage.groups.pending ? 'pending' : 'outside')">
            {{ ui('未分析 {0} 张', coverage.unanalysed.toLocaleString()) }}
          </button>
          <button v-if="!missing && coverage.failed" class="pill" @click="finder.inspect(coverage.groups.failedInside ? 'failedInside' : 'failedOutside')">
            {{ ui('分析失败 {0} 张', coverage.failed.toLocaleString()) }}
          </button>
          <button v-if="coverage.fillable && !outside" class="pill" :disabled="blocked"
            @click="confirm = coverage">{{ ui('继续分析') }}</button>
          <button class="pill" @click="settings">{{ outside ? ui('调整分析范围') : ui('搜图设置') }}</button>
        </template>
      </div>
    </div>
    <div v-if="error || noSettings" class="find-row problem" role="alert">
      <span v-if="error">{{ problemText(error) }}</span>
      <span v-if="error && ranked.length">{{ ui('仍显示上次结果') }}</span>
      <button v-if="error === 'scope' && !busy" class="pill" :disabled="blocked" @click="finder.temporary">{{ ui('仅本次查找') }}</button>
      <button v-else-if="error && !busy" class="pill" :disabled="blocked" @click="finder.retry">{{ ui('重试') }}</button>
      <span v-if="noSettings">{{ ui('此版本暂未提供搜图设置') }}</span>
    </div>
    <p v-else-if="missing && !busy && coverage && !coverage.groups[missing] && hasPhotosInScope" class="zero">
      {{ ui('当前范围没有此状态的照片') }}
    </p>
    <p v-else-if="!missing && !busy && coverage && !ranked.length && !blocked && (coverage.total || hasPhotosInScope)" class="zero">
      {{ !coverage.total ? ui('当前范围没有可分析的照片') : coverage.analysed ? ui('没有其他已分析的照片') : ui('当前范围尚未分析') }}
    </p>
    <ConfirmDialog v-if="confirm" :title="ui('补齐搜图所需的分析？')" :confirm-label="ui('继续分析')"
      :message="ui(filtered ? '仅分析当前筛选中计划内剩余的 {0} 张照片，包括失败的照片。' : '仅分析画廊中计划内剩余的 {0} 张照片，包括失败的照片。', confirm.fillable)"
      @cancel="confirm = null" @confirm="finder.fill" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { ui } from '../../../composables/uiText'
import type { Photo } from '../../../stores/photos'
import ConfirmDialog from '../../album/ConfirmDialog.vue'
import type { useFindPhotos } from './useFindPhotos'
import { problemText, type MissingGroup } from './api'

const props = defineProps<{ finder: ReturnType<typeof useFindPhotos>; photos: Photo[]; filtered: boolean; hasPhotosInScope: boolean; disabled: boolean }>()
const { draft, layer, coverage, busy, progress, error, confirm, ranked, missing } = props.finder
const groupLabels = {
  pending: '计划内待分析 {0} 张', outside: '计划外未分析 {0} 张',
  failedInside: '计划内分析失败 {0} 张', failedOutside: '计划外分析失败 {0} 张',
} as const satisfies Record<MissingGroup, string>
const groups = Object.keys(groupLabels) as MissingGroup[]
const outside = computed(() => missing.value === 'outside' || missing.value === 'failedOutside')
const upload = ref<HTMLInputElement>()
const blocked = computed(() => props.disabled || !!progress.value)
const reference = computed(() => {
  const source = layer.value?.source
  return source?.kind === 'photo' ? props.photos.find(p => p.id === source.photoId) : null
})
const imageUrl = ref('')
const noSettings = ref(false)
watch(() => layer.value?.source, (source, _, cleanup) => {
  noSettings.value = false
  const url = imageUrl.value = source?.kind === 'image' ? URL.createObjectURL(source.file) : ''
  if (url) cleanup(() => URL.revokeObjectURL(url))
}, { immediate: true })
function submit() {
  if (draft.value.trim() && !blocked.value) props.finder.start({ kind: 'text', text: draft.value.trim() })
}
const ocrReady = ref(false)
function syncOcr() {
  ocrReady.value = document.documentElement.dataset.mpmSearchOcr === 'ready'
}
const readiness = new MutationObserver(syncOcr)
function searchOcr() {
  syncOcr()
  if (!ocrReady.value || blocked.value) return
  const event = new CustomEvent('mpm-search-ocr', { cancelable: true, detail: { query: draft.value } })
  if (window.dispatchEvent(event)) ocrReady.value = false
}
function searchDescription(e: Event) {
  const text = (e as CustomEvent).detail?.text
  if (!e.cancelable || blocked.value || typeof text !== 'string' || !text.trim() || text.length > 512) return
  e.preventDefault()
  draft.value = text
  submit()
}
onMounted(() => {
  readiness.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mpm-search-ocr'] })
  syncOcr()
  window.addEventListener('mpm-search-description', searchDescription)
  document.documentElement.dataset.mpmSearchDescription = 'ready'
})
onUnmounted(() => {
  readiness.disconnect()
  window.removeEventListener('mpm-search-description', searchDescription)
  delete document.documentElement.dataset.mpmSearchDescription
})
function choose() {
  const file = upload.value?.files?.[0]
  if (!file || blocked.value) return
  upload.value!.value = ''
  props.finder.start({ kind: 'image', file })
}
function settings() {
  noSettings.value = window.dispatchEvent(new CustomEvent('mpm-open-ai-settings', { cancelable: true, detail: { task: 'clip' } }))
}
function escape(e: KeyboardEvent) {
  if (e.isComposing || e.repeat || !layer.value) return
  e.preventDefault()
  void props.finder.back()
}
</script>

<style scoped src="../galleryPills.css"></style>
<style scoped>
.find-photos { max-width: 1400px; margin: 0 auto 14px; padding: 0 4px; }
.find-row, .description, label { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.description { flex: 1 1 360px; max-width: 610px; flex-wrap: nowrap; }
.description.with-ocr { flex-basis: 460px; }
.description .pill { white-space: nowrap; }
label { flex: 1; min-width: 0; flex-wrap: nowrap; white-space: nowrap; }
input[type="search"] {
  flex: 1; min-width: 0; width: 100%; padding: 7px 14px; border-radius: 999px;
  background: var(--g-panel); border: 1px solid var(--g-border); color: var(--g-text); font: inherit;
}
input::placeholder { color: var(--g-text-muted); }
input:focus-visible { outline: 2px solid var(--g-accent); outline-offset: 1px; }
.ref-photo { width: 36px; height: 28px; border-radius: 4px; object-fit: contain; }
.status, .subtle { color: var(--g-text-muted); font-size: 15px; font-variant-numeric: tabular-nums; }
.status { margin-left: auto; }
.problem { margin-top: 8px; }
.zero { padding: 36px 0; text-align: center; color: var(--g-text-muted); }
@media (max-width: 640px) {
  label { display: grid; gap: 4px; }
  .description { align-items: flex-end; }
  .description.with-ocr { flex-wrap: wrap; }
  .with-ocr label { flex-basis: 100%; }
  .status { margin-left: 0; }
  .pill { padding-inline: 10px; }
}
</style>
