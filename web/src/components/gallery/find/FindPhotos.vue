<template>
  <div v-if="layer" class="find-photos">
    <!-- 状态放进条件行：按相关性排序时那里没有日期 -->
    <Teleport v-if="host" :to="host">
    <div class="find-row">
      <button type="button" class="pill" @click="leaving ? emit('leave') : finder.back()">
        <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M7 2 1 8l6 6M1 8h14" />
        </svg>
        {{ missing || from === 'results' ? ui('返回搜索') : reference && !from ? ui('返回大图') : backLabel ?? ui('返回画廊') }}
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
        <span class="subtle">{{ temporary ? ui('仅临时分析这张照片，不保存结果') : ui('已排除参考图') }}</span>
      </template>
      <img v-else-if="imageUrl" class="ref-photo" :src="imageUrl" alt="" />
      <div class="find-row status" role="status">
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
    </Teleport>
    <div v-if="error || noSettings" class="find-row problem" role="alert">
      <span v-if="error">{{ problemText(error) }}</span>
      <span v-if="error && ranked.length">{{ ui('仍显示上次结果') }}</span>
      <button v-if="error && !busy" class="pill" :disabled="blocked" @click="finder.retry">{{ ui('重试') }}</button>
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
import { searchKind } from '../../nav/searchBox'
import { problemText, type MissingGroup } from './api'

const props = defineProps<{
  finder: ReturnType<typeof useFindPhotos>; photos: Photo[]; filtered: boolean; hasPhotosInScope: boolean; disabled: boolean
  /** 状态行放在哪里 */
  host: HTMLElement | null
  /** 从相册、足迹搜过来时，返回按钮写去哪里 */
  backLabel?: string
}>()
const emit = defineEmits<{ leave: [] }>()
const { draft, layer, coverage, busy, progress, error, confirm, ranked, missing } = props.finder
const groupLabels = {
  pending: '计划内待分析 {0} 张', outside: '计划外未分析 {0} 张',
  failedInside: '计划内分析失败 {0} 张', failedOutside: '计划外分析失败 {0} 张',
} as const satisfies Record<MissingGroup, string>
const groups = Object.keys(groupLabels) as MissingGroup[]
const outside = computed(() => missing.value === 'outside' || missing.value === 'failedOutside')
const blocked = computed(() => props.disabled || !!progress.value)
const reference = computed(() => {
  const source = layer.value?.source
  return source?.kind === 'photo' ? props.photos.find(p => p.id === source.photoId) : null
})
/** 从底部操作条找相似时，返回的是画廊或另一次查找的结果，而不是大图 */
const from = computed(() => layer.value?.source.kind === 'photo' ? layer.value.source.from : undefined)
const temporary = computed(() => layer.value?.source.kind === 'photo' && layer.value.source.temporary)
const leaving = computed(() => !!props.backLabel && !missing.value && !reference.value)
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
function searchDescription(e: Event) {
  const text = (e as CustomEvent).detail?.text
  if (!e.cancelable || blocked.value || typeof text !== 'string' || !text.trim() || text.length > 512) return
  e.preventDefault()
  searchKind.value = 'clip'
  draft.value = text
  submit()
}
onMounted(() => {
  window.addEventListener('mpm-search-description', searchDescription)
  document.documentElement.dataset.mpmSearchDescription = 'ready'
})
onUnmounted(() => {
  window.removeEventListener('mpm-search-description', searchDescription)
  delete document.documentElement.dataset.mpmSearchDescription
})
function settings() {
  noSettings.value = window.dispatchEvent(new CustomEvent('mpm-open-ai-settings', { cancelable: true, detail: { task: 'clip' } }))
}
</script>

<style scoped src="../galleryPills.css"></style>
<style scoped>
.find-photos { max-width: 1400px; margin: 0 auto; padding: 0 4px; }
.find-row { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
.pill { flex: none; padding-block: 3px; }
.ref-photo { width: 36px; height: 28px; border-radius: 4px; object-fit: contain; }
.status, .subtle { color: var(--g-text-muted); font-size: 15px; font-variant-numeric: tabular-nums; }
.problem { flex-wrap: wrap; white-space: normal; padding: 10px 0; }
.zero { padding: 36px 0; text-align: center; color: var(--g-text-muted); }
@media (max-width: 640px) {
  .pill { padding-inline: 10px; }
}
</style>
