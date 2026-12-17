<template>
  <div class="sc">
    <p class="sc-reason">{{ reasonText }}</p>

    <!-- 实时预览：按现在的收纳范围会收进多少张 -->
    <div class="sc-preview" :class="{ dim: previewing }" aria-live="polite">
      <div class="sc-thumbs">
        <template v-if="preview && preview.sample.length">
          <img v-for="p in preview.sample" :key="p.id" :src="p.thumbnailUrl ?? ''" alt="" loading="lazy" decoding="async" draggable="false" />
        </template>
        <span v-else v-for="i in 4" :key="i" class="sc-blank"></span>
      </div>
      <p class="sc-count">
        <template v-if="previewError">{{ previewError }}</template>
        <template v-else-if="preview">
          将收进 <b class="n">{{ preview.total }}</b> 张<template v-if="preview.editedCount">，其中成片 <span class="n">{{ preview.editedCount }}</span> 张</template>
        </template>
        <template v-else>正在估算…</template>
      </p>
    </div>

    <label class="sc-field">
      <span class="sc-label">相册名称</span>
      <input v-model="name" class="sc-input" type="text" maxlength="100" spellcheck="false" />
    </label>
    <label class="sc-field">
      <span class="sc-label">一句话说明</span>
      <input v-model="description" class="sc-input" type="text" maxlength="500" placeholder="可以不写" />
    </label>

    <section class="sc-range" aria-labelledby="sc-range-title">
      <div class="sc-range-head">
        <h3 id="sc-range-title">收纳范围</h3>
        <button v-if="changed" type="button" class="sc-link" @click="resetRange">回到建议的范围</button>
      </div>
      <div class="sc-dates">
        <label class="sc-date">
          <span class="sc-sub">从</span>
          <input v-model="dateFrom" type="date" class="sc-input date" :max="dateTo || undefined" aria-label="开始日期" />
        </label>
        <label class="sc-date">
          <span class="sc-sub">到</span>
          <input v-model="dateTo" type="date" class="sc-input date" :min="dateFrom || undefined" aria-label="结束日期" />
        </label>
      </div>
      <label class="sc-check">
        <input v-model="editedOnly" type="checkbox" />
        <span>只收成片</span>
      </label>
      <div class="sc-places">
        <span class="sc-sub">地点</span>
        <span class="sc-place-text">{{ placesText }}</span>
      </div>
      <p v-if="changed" class="sc-hint">改了范围后，会按你定的范围单独建一本相册，不影响这条建议所在的预设。</p>
    </section>

    <p v-if="error" class="sc-error" role="alert">{{ error }}</p>

    <div class="sc-actions">
      <button type="button" class="sg-btn" @click="emit('back')">返回</button>
      <button type="button" class="sg-btn primary" :disabled="!canSubmit" @click="submit">{{ busy ? '正在收入…' : '收入相册' }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 单条建议「收入相册」前的确认与微调：改名称、写一句说明、微调收纳范围（起止日期、只收成片），
 * 实时预览会收进多少张。没改范围时按建议确认；改了范围就按自定义的范围新建相册，不改动预设。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { AlbumSummary } from '../../utils/albumsApi'
import {
  confirmSuggestion,
  createAlbumWithFilter,
  previewFilter,
  type Draft,
  type DraftScope,
  type FilterPreview,
  type PhotoFilter,
} from '../../utils/suggestionsApi'

const props = defineProps<{ draft: Draft; scope: DraftScope }>()
const emit = defineEmits<{ (e: 'back'): void; (e: 'done', album: AlbumSummary): void }>()

const name = ref(props.draft.title)
const description = ref('')
const dateFrom = ref(props.draft.dateFrom)
const dateTo = ref(props.draft.dateTo)
const editedOnly = ref(false)
const busy = ref(false)
const error = ref('')

const reasonText = computed(() => props.draft.reason.replace(/^按「[^」]*」识别[：:]\s*/, ''))

const changed = computed(
  () => dateFrom.value !== props.draft.dateFrom || dateTo.value !== props.draft.dateTo || editedOnly.value,
)

function resetRange() {
  dateFrom.value = props.draft.dateFrom
  dateTo.value = props.draft.dateTo
  editedOnly.value = false
}

const rangeOk = computed(() => !!dateFrom.value && !!dateTo.value && dateFrom.value <= dateTo.value)

const filter = computed<PhotoFilter>(() => {
  const f: PhotoFilter = { ...props.draft.suggestedFilter, dateFrom: dateFrom.value, dateTo: dateTo.value }
  if (editedOnly.value) f.edited = true
  else delete f.edited
  return f
})

const placesText = computed(() => {
  const f = props.draft.suggestedFilter
  const places = props.draft.metrics.topPlaces.map((p) => p.name)
  if (f.placeGroupIds?.length) {
    const head = places.slice(0, 3).join('、')
    return f.placeGroupIds.length > 3 || places.length > 3 ? `${head} 等 ${f.placeGroupIds.length} 处` : head || `${f.placeGroupIds.length} 处地点`
  }
  if (f.cities?.length) return f.cities.join('、')
  const went = props.draft.cities.slice(0, 4).join('、')
  return went ? `不限地点，按日期收纳（去过 ${went}）` : '不限地点，按日期收纳'
})

// ---- 实时预览 ----
const preview = ref<FilterPreview | null>(null)
const previewing = ref(false)
const previewError = ref('')
let timer: number | null = null
let ctrl: AbortController | null = null

function schedulePreview(delay = 300) {
  if (timer != null) clearTimeout(timer)
  if (!rangeOk.value) {
    previewError.value = '开始日期要早于结束日期'
    return
  }
  previewError.value = ''
  previewing.value = true
  timer = window.setTimeout(async () => {
    timer = null
    ctrl?.abort()
    const mine = (ctrl = new AbortController())
    try {
      const r = await previewFilter(filter.value, 8, mine.signal)
      if (mine !== ctrl) return
      preview.value = r
      previewing.value = false
    } catch (e: any) {
      if (mine !== ctrl || e?.name === 'AbortError') return
      previewError.value = e?.message || '估算失败'
      previewing.value = false
    }
  }, delay)
}

watch(filter, () => schedulePreview(), { immediate: false })
schedulePreview(0)

onBeforeUnmount(() => {
  if (timer != null) clearTimeout(timer)
  ctrl?.abort()
})

const canSubmit = computed(() => !busy.value && !!name.value.trim() && rangeOk.value)

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  error.value = ''
  try {
    const desc = description.value.trim()
    let album: AlbumSummary
    if (!changed.value) {
      const r = await confirmSuggestion({ ...props.scope, draftId: props.draft.draftId, name: name.value.trim(), ...(desc ? { description: desc } : {}) })
      album = r.album
    } else {
      album = await createAlbumWithFilter({ name: name.value.trim(), description: desc || null, filter: filter.value })
    }
    emit('done', album)
  } catch (e: any) {
    error.value = e?.message || '没能收入相册'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.sc {
  display: grid;
  gap: 16px;
}

.sc-reason {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--p-muted);
}

.sc-preview {
  transition: opacity 0.2s;
}

.sc-preview.dim {
  opacity: 0.6;
}

.sc-thumbs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.sc-thumbs img,
.sc-blank {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 3px;
  background: var(--sg-field);
}

.sc-count {
  margin: 8px 0 0;
  font-size: 14px;
  color: var(--p-text);
}

.n {
  font-variant-numeric: tabular-nums;
}

b.n {
  font-size: 18px;
  font-weight: 600;
  color: var(--sg-accent);
}

.sc-field {
  display: grid;
  gap: 6px;
}

.sc-label,
.sc-range h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text);
}

.sc-input {
  box-sizing: border-box;
  height: 36px;
  padding: 0 10px;
  font-size: 15px;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 6px;
  outline: none;
}

.sc-input::placeholder {
  color: var(--p-muted);
  opacity: 0.8;
}

.sc-input:focus-visible,
.sc-check input:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.sc-input.date {
  height: 34px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.sc-range {
  display: grid;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--p-line);
  border-radius: 10px;
}

.sc-range-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sc-dates {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 16px;
}

.sc-date {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.sc-sub {
  font-size: 13px;
  color: var(--p-muted);
  white-space: nowrap;
}

.sc-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  font-size: 14px;
  cursor: pointer;
  justify-self: start;
}

.sc-check input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--sg-accent);
}

.sc-places {
  display: flex;
  gap: 8px;
  font-size: 13px;
  line-height: 1.6;
}

.sc-place-text {
  color: var(--p-text);
}

.sc-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
}

.sc-link {
  min-height: 32px;
  padding: 0 4px;
  font-size: 13px;
  color: var(--sg-accent);
  background: none;
  border: none;
  cursor: pointer;
}

.sc-link:hover {
  text-decoration: underline;
}

.sc-link:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
  border-radius: 4px;
}

.sc-error {
  margin: 0;
  font-size: 13px;
  color: var(--ui-error, #c2410c);
}

.sc-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

html[data-motion='low'] .sc-preview {
  transition: none;
}
</style>
