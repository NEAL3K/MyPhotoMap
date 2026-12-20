<template>
  <div class="af">
    <!-- 实时预览：按现在的收纳范围会收进多少张 -->
    <div v-if="baseFilter" class="sc-preview" :class="{ dim: previewing }" aria-live="polite">
      <div class="sc-thumbs">
        <template v-if="preview && preview.sample.length">
          <img v-for="p in preview.sample" :key="p.id" :src="p.thumbnailUrl ?? ''" alt="" loading="lazy" decoding="async" draggable="false" />
        </template>
        <span v-else v-for="i in 4" :key="i" class="sc-blank"></span>
      </div>
      <p class="sc-count">
        <template v-if="previewError">{{ previewError }}</template>
        <template v-else-if="preview">
          将收进 <b class="n">{{ preview.total }}</b> 张<template v-if="preview.editedCount">，其中成片 <span class="n">{{ preview.editedCount }}</span> 张</template><template v-if="showDateSpan && previewRange"> · <span class="n">{{ previewRange }}</span></template>
        </template>
        <template v-else>正在估算…</template>
      </p>
      <p v-if="previewNote" class="sc-hint">{{ previewNote }}</p>
    </div>

    <label class="sc-field">
      <span class="sc-label">相册名称</span>
      <input v-model="name" class="sc-input" type="text" maxlength="100" spellcheck="false" :placeholder="namePlaceholder || undefined" />
    </label>
    <label class="sc-field">
      <span class="sc-label">一句话说明</span>
      <input v-model="description" class="sc-input" type="text" maxlength="500" placeholder="可以不写" />
    </label>

    <section v-if="baseFilter" class="sc-range" aria-labelledby="sc-range-title">
      <div class="sc-range-head">
        <h3 id="sc-range-title">收纳范围</h3>
        <button v-if="changed" type="button" class="sc-link" @click="resetRange">{{ resetLabel }}</button>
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
      <div class="sc-places">
        <div class="sc-places-head">
          <span class="sc-sub" id="sc-place-label">地点</span>
          <div class="sc-modes" role="radiogroup" aria-labelledby="sc-place-label">
            <button
              v-if="hasKeptPlaces"
              type="button"
              role="radio"
              class="sc-mode-btn"
              :class="{ active: placeMode === 'kept' }"
              :aria-checked="placeMode === 'kept'"
              @click="placeMode = 'kept'"
            >
              {{ keptLabel }}
            </button>
            <button
              type="button"
              role="radio"
              class="sc-mode-btn"
              :class="{ active: placeMode === 'all' }"
              :aria-checked="placeMode === 'all'"
              @click="placeMode = 'all'"
            >
              不限地点
            </button>
            <button
              type="button"
              role="radio"
              class="sc-mode-btn"
              :class="{ active: placeMode === 'cities' }"
              :aria-checked="placeMode === 'cities'"
              @click="placeMode = 'cities'"
            >
              指定城市
            </button>
          </div>
        </div>

        <p v-if="placeMode === 'kept'" class="sc-place-note">{{ keptText }}</p>
        <p v-else-if="placeMode === 'all'" class="sc-place-note">{{ allText }}</p>
        <div v-else class="sc-cities">
          <p v-if="!rangeOk" class="sc-place-note">请先选择有效的起止日期。</p>
          <p v-else-if="cityLoading" class="sc-place-note">正在查找这段时间去过的城市…</p>
          <p v-else-if="cityError" class="sc-place-note is-error">{{ cityError }}</p>
          <p v-else-if="!cityOptions.length" class="sc-place-note">{{ hasDate ? '这段时间里的照片都没有城市信息，将按日期收纳全部照片。' : '照片库里还没有城市信息。' }}</p>
          <template v-else>
            <div class="sc-city-list" role="group" aria-label="选择要收纳的城市">
              <button
                v-for="c in cityOptions"
                :key="c.city"
                type="button"
                class="sc-city"
                :class="{ active: selectedCities.includes(c.city) }"
                :aria-pressed="selectedCities.includes(c.city)"
                @click="toggleCity(c.city)"
              >
                <span>{{ c.city }}</span>
                <span class="sc-city-n n">{{ c.count }}</span>
              </button>
            </div>
            <p v-if="!selectedCities.length" class="sc-place-note">{{ hasDate ? '未选城市时，将按日期收纳全部照片（含无定位照片）。' : '请至少选择一个城市，或填写起止日期 / 勾选「只收成片」。' }}</p>
          </template>
        </div>
      </div>
      <label class="sc-check">
        <input v-model="editedOnly" type="checkbox" />
        <span>只收成片</span>
      </label>
      <p v-if="extrasText" class="sc-hint">{{ extrasText }}</p>
      <p v-if="changed && rangeHint" class="sc-hint">{{ rangeHint }}</p>
      <p v-if="rangeOk && isEmpty" class="sc-place-note" :class="{ 'is-error': !emptySoft }">{{ emptyHint }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册的名称、说明和收纳范围（起止日期、地点范围、只收成片）这一组表单，带实时预览会收进多少张。
 * 「收入相册」前的确认（SuggestionConfirm）、已有相册的设置（AlbumSettingsDialog）、新建相册（AlbumCreateDialog）和拆分（AlbumSplitDialog）共用。
 * baseFilter 是起点：建议确认时是建议的范围，相册设置时是相册现有的范围，新建时是空对象 {}；为 null 时不显示收纳范围，只剩名称和说明。
 * 当前范围通过 v-model:filter 交给上层；相机、镜头这类这里不提供编辑的条件原样带着走。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { formatRange } from '../../utils/albumsApi'
import {
  fetchCityStats,
  previewFilter,
  type CityStat,
  type FilterPreview,
  type PhotoFilter,
} from '../../utils/suggestionsApi'

type PlaceMode = 'kept' | 'all' | 'cities'

const props = withDefaults(defineProps<{
  baseFilter: PhotoFilter | null
  /** 为 true 时起止日期必须都填（建议确认）；否则允许只填一端或都不填（已有相册） */
  requireDates?: boolean
  keptLabel?: string // 沿用起点里的地点范围时，按钮上的文字
  keptText?: string // 沿用时下面的一句说明
  allText?: string
  resetLabel?: string
  rangeHint?: string // 改了范围后的提醒
  previewNote?: string // 预览张数下面的补充说明
  /** 预览张数旁显示实际收进照片的日期跨度（新建模式启用） */
  showDateSpan?: boolean
  /** 未设任何条件时的提示文案 */
  emptyHint?: string
  /** 为 true 时未设条件提示用次要色而非错误色（新建模式打开时默认空范围） */
  emptySoft?: boolean
  /** 未设条件时预览区域的提示文字 */
  previewEmptyText?: string
  /** 名称输入框占位文字 */
  namePlaceholder?: string
}>(), {
  requireDates: false,
  keptLabel: '原有的地点',
  keptText: '沿用相册原有的地点范围',
  allText: '按日期收，含无定位照片',
  resetLabel: '回到原来的范围',
  showDateSpan: false,
  emptyHint: '至少要保留一项收纳条件，否则相册会失去按条件收进的照片。',
  emptySoft: false,
  previewEmptyText: '还没有任何收纳条件',
  namePlaceholder: '',
})

const name = defineModel<string>('name', { required: true })
const description = defineModel<string>('description', { required: true })
/** 当前的收纳范围（baseFilter 为 null 时恒为 null） */
const filter = defineModel<PhotoFilter | null>('filter', { default: null })
/** 范围是否和起点不同 */
const changed = defineModel<boolean>('changed', { default: false })
/** 范围是否可以保存：起止日期合法，且至少有一项条件 */
const valid = defineModel<boolean>('valid', { default: true })

const base = props.baseFilter
const hasKeptPlaces = !!(base?.placeGroupIds?.length || base?.placeNames?.length)
const initialMode: PlaceMode = hasKeptPlaces ? 'kept' : base?.cities?.length ? 'cities' : 'all'
const initialCities = base?.cities ? [...base.cities] : []
const initialEditedOnly = base?.edited === true

const dateFrom = ref(base?.dateFrom ?? '')
const dateTo = ref(base?.dateTo ?? '')
const placeMode = ref<PlaceMode>(initialMode)
const selectedCities = ref<string[]>([...initialCities])
const editedOnly = ref(initialEditedOnly)

function sameList(a: string[], b: string[]) {
  if (a.length !== b.length) return false
  const sa = [...a].sort()
  const sb = [...b].sort()
  return sa.every((v, i) => v === sb[i])
}

const isChanged = computed(
  () =>
    dateFrom.value !== (base?.dateFrom ?? '') ||
    dateTo.value !== (base?.dateTo ?? '') ||
    editedOnly.value !== initialEditedOnly ||
    placeMode.value !== initialMode ||
    (placeMode.value === 'cities' && !sameList(selectedCities.value, initialCities)),
)

function resetRange() {
  dateFrom.value = base?.dateFrom ?? ''
  dateTo.value = base?.dateTo ?? ''
  placeMode.value = initialMode
  selectedCities.value = [...initialCities]
  editedOnly.value = initialEditedOnly
}

const rangeOk = computed(() => {
  if (props.requireDates && (!dateFrom.value || !dateTo.value)) return false
  return !dateFrom.value || !dateTo.value || dateFrom.value <= dateTo.value
})

const current = computed<PhotoFilter | null>(() => {
  if (!base) return null
  const f: PhotoFilter = {}
  if (dateFrom.value) f.dateFrom = dateFrom.value
  if (dateTo.value) f.dateTo = dateTo.value
  if (placeMode.value === 'kept') {
    if (base.placeGroupIds?.length) f.placeGroupIds = [...base.placeGroupIds]
    if (base.placeNames?.length) f.placeNames = [...base.placeNames]
    if (base.cities?.length) f.cities = [...base.cities]
  } else if (placeMode.value === 'cities' && selectedCities.value.length) {
    f.cities = [...selectedCities.value]
  }
  if (editedOnly.value) f.edited = true
  else if (base.edited === false) f.edited = false
  if (base.cameras?.length) f.cameras = [...base.cameras]
  if (base.lenses?.length) f.lenses = [...base.lenses]
  return f
})

const isEmpty = computed(() => !!current.value && Object.keys(current.value).length === 0)
const hasDate = computed(() => !!(dateFrom.value || dateTo.value))
const previewRange = computed(() => (preview.value ? formatRange(preview.value.dateFrom, preview.value.dateTo) : ''))

watch(current, (f) => { filter.value = f }, { immediate: true })
watch(isChanged, (v) => { changed.value = v }, { immediate: true })
watch([rangeOk, isEmpty], () => { valid.value = rangeOk.value && !isEmpty.value }, { immediate: true })

// 相机、镜头这里不提供编辑，原样保留；告诉人有这回事，免得以为范围只有看到的这些
const extrasText = computed(() => {
  const parts: string[] = []
  if (base?.cameras?.length) parts.push(`${base.cameras.length} 款相机`)
  if (base?.lenses?.length) parts.push(`${base.lenses.length} 支镜头`)
  if (base?.edited === false && !editedOnly.value) parts.push('只收未识别为成片的')
  return parts.length ? `另外限定了${parts.join('、')}，这里不能修改，保持不变。` : ''
})

// ---- 可选城市列表（按当前日期范围查询） ----
const cityOptions = ref<CityStat[]>([])
const cityLoading = ref(false)
const cityError = ref('')
let lastCityRange = ''
let cityTimer: number | null = null
let cityCtrl: AbortController | null = null

function loadCities(delay = 200) {
  if (cityTimer != null) clearTimeout(cityTimer)
  if (placeMode.value !== 'cities' || !rangeOk.value) {
    cityCtrl?.abort()
    cityLoading.value = false
    return
  }
  const rangeKey = `${dateFrom.value}..${dateTo.value}`
  if (rangeKey === lastCityRange && !cityError.value) return
  cityLoading.value = true
  cityError.value = ''
  cityTimer = window.setTimeout(async () => {
    cityTimer = null
    cityCtrl?.abort()
    const mine = (cityCtrl = new AbortController())
    try {
      const range: PhotoFilter = {}
      if (dateFrom.value) range.dateFrom = dateFrom.value
      if (dateTo.value) range.dateTo = dateTo.value
      const found = await fetchCityStats(range, mine.signal)
      if (mine !== cityCtrl) return
      // 起点里已有的城市即使这段时间里没有照片也留着（张数 0），不要一打开就被悄悄去掉
      const list = [...found, ...initialCities.filter((c) => !found.some((f) => f.city === c)).map((city) => ({ city, count: 0 }))]
      cityOptions.value = list
      lastCityRange = rangeKey
      cityLoading.value = false
      const valid = new Set(list.map((c) => c.city))
      const kept = selectedCities.value.filter((c) => valid.has(c))
      if (kept.length !== selectedCities.value.length) selectedCities.value = kept
    } catch (e: any) {
      if (mine !== cityCtrl || e?.name === 'AbortError') return
      cityError.value = e?.message || '没能查到这段时间的城市'
      cityLoading.value = false
    }
  }, delay)
}

watch(placeMode, (m) => {
  if (m === 'cities') loadCities(0)
  else {
    if (cityTimer != null) clearTimeout(cityTimer)
    cityCtrl?.abort()
    cityLoading.value = false
  }
}, { immediate: true })

watch([dateFrom, dateTo], () => {
  if (placeMode.value === 'cities') loadCities(200)
})

function toggleCity(city: string) {
  const idx = selectedCities.value.indexOf(city)
  if (idx >= 0) selectedCities.value = selectedCities.value.filter((c) => c !== city)
  else selectedCities.value = [...selectedCities.value, city]
}

// ---- 实时预览 ----
const preview = ref<FilterPreview | null>(null)
const previewing = ref(false)
const previewError = ref('')
let timer: number | null = null
let ctrl: AbortController | null = null

function schedulePreview(delay = 300) {
  if (timer != null) clearTimeout(timer)
  if (!current.value) return
  if (!rangeOk.value) {
    ctrl?.abort()
    preview.value = null
    previewing.value = false
    previewError.value = '开始日期要早于结束日期'
    return
  }
  if (isEmpty.value) {
    ctrl?.abort()
    preview.value = null
    previewing.value = false
    previewError.value = props.previewEmptyText
    return
  }
  previewError.value = ''
  previewing.value = true
  timer = window.setTimeout(async () => {
    timer = null
    ctrl?.abort()
    const mine = (ctrl = new AbortController())
    try {
      const r = await previewFilter(current.value as PhotoFilter, 8, mine.signal)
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

watch(current, () => schedulePreview(), { immediate: false })
schedulePreview(0)

onBeforeUnmount(() => {
  if (timer != null) clearTimeout(timer)
  if (cityTimer != null) clearTimeout(cityTimer)
  ctrl?.abort()
  cityCtrl?.abort()
})
</script>

<style scoped>
.af {
  display: grid;
  gap: 16px;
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
  display: grid;
  gap: 8px;
}

.sc-places-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
}

.sc-modes {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sc-mode-btn,
.sc-city {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 11px;
  font-size: 13px;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 999px;
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.sc-mode-btn:hover,
.sc-city:hover {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.sc-mode-btn.active,
.sc-city.active {
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
  border-color: color-mix(in srgb, var(--sg-accent) 55%, transparent);
}

.sc-mode-btn:focus-visible,
.sc-city:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.sc-cities {
  display: grid;
  gap: 8px;
}

.sc-city-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 180px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.sc-city-n {
  font-size: 12px;
  color: var(--p-muted);
}

.sc-city.active .sc-city-n {
  color: var(--sg-accent);
}

.sc-place-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
}

.sc-place-note.is-error {
  color: #b4472c;
}

:global(.dark .sc-place-note.is-error) {
  color: #e48a6c;
}

.sc-hint {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
}

.sc-range .sc-hint {
  margin: 0;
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

:global(.dark .af input[type='date']),
:global(.dark .af input[type='checkbox']) {
  color-scheme: dark;
}

html[data-motion='low'] .sc-preview,
html[data-motion='low'] .sc-mode-btn,
html[data-motion='low'] .sc-city {
  transition: none;
}
</style>
