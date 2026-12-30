<template>
  <div v-if="layer" class="find-photos">
    <!-- 状态放进条件行：按相似程度排列时那里没有日期 -->
    <Teleport v-if="host" :to="host">
    <div class="find-row">
      <BackPill @click="finder.back()">{{ missing || from === 'results' ? ui('返回搜索') : reference && !from ? ui('返回大图') : ui('返回画廊') }}</BackPill>
      <template v-if="missing">
        <template v-if="coverage">
          <template v-for="group in groups" :key="group">
            <button v-if="coverage.groups[group]" class="pill" :class="{ active: missing === group }"
              :aria-pressed="missing === group" @click="finder.inspect(group)">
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
        <span class="kind">{{ ui(layer.source.kind === 'image' ? '以图搜图' : '以文搜图') }}</span>
        <span class="subtle">{{ capped ? ui('最相似的 {0} 张', ranked.length) : ui('按相似程度排列') }}</span>
      </template>
      <div class="find-row status" role="status">
        <template v-if="busy">{{ missing ? ui('加载中…') : ui('查找中…') }}</template>
        <template v-else-if="coverage">
          <span>{{ ui('已识别 {0} / {1} 张', coverage.analysed.toLocaleString(), coverage.total.toLocaleString()) }}</span>
          <button v-if="!missing && coverage.unanalysed" class="pill" @click="finder.inspect('pending')">
            {{ ui('未识别 {0} 张', coverage.unanalysed.toLocaleString()) }}
          </button>
          <button v-if="!missing && coverage.failed" class="pill" @click="finder.inspect('failed')">
            {{ ui('识别失败 {0} 张', coverage.failed.toLocaleString()) }}
          </button>
          <button class="pill" @click="openRecognition('clip')">{{ ui('搜图设置') }}</button>
        </template>
      </div>
    </div>
    </Teleport>
    <div v-if="error" class="find-row problem" role="alert">
      <span>{{ problemText(error) }}</span>
      <span v-if="ranked.length">{{ ui('仍显示上次结果') }}</span>
      <button v-if="!busy" class="pill" :disabled="disabled" @click="finder.retry">{{ ui('重试') }}</button>
    </div>
    <p v-else-if="missing && !busy && coverage && !coverage.groups[missing] && hasPhotosInScope" class="zero">
      {{ ui('当前范围没有此状态的照片') }}
    </p>
    <p v-else-if="!missing && !busy && coverage && !ranked.length && !disabled && (coverage.total || hasPhotosInScope)" class="zero">
      {{ !coverage.total ? ui('当前范围没有可识别的照片') : coverage.analysed ? ui('没有其他已识别的照片') : ui('当前范围的照片尚未识别') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { openRecognition } from '../../../composables/settingsControl'
import { ui } from '../../../composables/uiText'
import type { Photo } from '../../../stores/photos'
import type { useFindPhotos } from './useFindPhotos'
import { searchKind } from '../../nav/searchBox'
import { problemText, type MissingGroup } from './api'
import BackPill from './BackPill.vue'

const props = defineProps<{
  finder: ReturnType<typeof useFindPhotos>; photos: Photo[]; hasPhotosInScope: boolean; disabled: boolean
  /** 状态行放在哪里 */
  host: HTMLElement | null
}>()
const { draft, layer, coverage, busy, error, ranked, missing, capped } = props.finder
const groupLabels = {
  pending: '未识别 {0} 张', failed: '识别失败 {0} 张',
} as const satisfies Record<MissingGroup, string>
const groups = Object.keys(groupLabels) as MissingGroup[]
const reference = computed(() => {
  const source = layer.value?.source
  return source?.kind === 'photo' ? props.photos.find(p => p.id === source.photoId) : null
})
/** 从底部操作条找相似时，返回的是画廊或另一次查找的结果，而不是大图 */
const from = computed(() => layer.value?.source.kind === 'photo' ? layer.value.source.from : undefined)
function submit() {
  if (draft.value.trim() && !props.disabled) props.finder.start({ kind: 'text', text: draft.value.trim() })
}
function searchDescription(e: Event) {
  const text = (e as CustomEvent).detail?.text
  if (!e.cancelable || props.disabled || typeof text !== 'string' || !text.trim() || text.length > 512) return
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
</script>

<style scoped src="../galleryPills.css"></style>
<style scoped>
.find-photos { max-width: 1400px; margin: 0 auto; padding: 0 4px; }
.find-row { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
.pill { flex: none; padding-block: 3px; }
.kind { font-size: 17px; }
.ref-photo { width: 36px; height: 28px; border-radius: 4px; object-fit: contain; }
.status, .subtle { color: var(--g-text-muted); font-size: 15px; font-variant-numeric: tabular-nums; }
.problem { flex-wrap: wrap; white-space: normal; padding: 10px 0; }
.zero { padding: 36px 0; text-align: center; color: var(--g-text-muted); }
@media (max-width: 640px) {
  .pill { padding-inline: 10px; }
}
</style>
