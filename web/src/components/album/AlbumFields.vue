<template>
  <div class="af" :class="{ 'is-split': hasPreview && !compact, 'is-compact': compact, 'is-meta-only': !hasPreview }">
    <!-- 紧凑版把预览排在最前面（文档顺序即 Tab 顺序） -->
    <template v-for="part in compact ? ['preview', 'fields'] : ['fields', 'preview']" :key="part">
      <!-- 封面、名称、说明、一句话条件 -->
      <div v-if="part === 'fields'" class="af-left">
        <slot name="intro" />
        <AlbumCoverPick v-if="coverFor && !compact" :urls="coverUrls" :state="coverState" :hint="coverHint" :can-reset="!!coverId" :repick="!!albumId" :disabled="(!coverId && !cover?.coverPhotoId && !coverError) || (coverPending && !coverError)" @reset="repickCover" />
        <div class="af-meta">
          <label class="af-field">
            <span class="af-label">{{ ui('相册名称') }}</span>
            <input
              v-model="name"
              class="sc-input af-input"
              type="text"
              maxlength="100"
              spellcheck="false"
              :placeholder="namePlaceholder || undefined"
            />
          </label>
          <label class="af-field">
            <span class="af-label">{{ ui('一句话说明') }}<span class="af-opt">{{ ui('选填') }}</span></span>
            <input
              v-model="description"
              class="sc-input af-input"
              type="text"
              maxlength="500"
            />
          </label>
        </div>

        <!-- 一句话拼出的收纳范围 -->
        <section v-if="baseFilter" class="sf" aria-labelledby="sf-title">
          <div class="sf-head">
            <h3 id="sf-title">{{ ui('收纳范围') }}</h3>
            <button type="button" class="sf-reset" :class="{ 'is-hidden': !changed }" :tabindex="changed ? 0 : -1" @click="resetRange">{{ resetLabel ?? ui('回到原来的范围') }}</button>
          </div>

          <!-- 固定版式：每个条件有固定的位置，空位用占位块占着，填上值后值留在原位，其余成分不重新排序 -->
          <FilterSentence
            :ref="setSentence"
            :filter="currentObj"
            :facets="facets"
            :facets-loading="facetsLoading"
            :facets-error="facetsError"
            :suggested-places-text="suggestedPlacesText"
            :place-default-tab="placeDefaultTab"
            variant="dialog"
            :aria-label="ui('收纳条件')"
            @change="onSentenceChange"
            @request-facets="ensureFacets(0)"
          />

          <!-- 提示区预留两行高度，提示出现或消失不挤动下面的内容 -->
          <div class="sf-notes">
            <p v-if="hasHiddenEditedFalse" class="sf-note">{{ ui('当前限定了「只收未识别为成片的」，此项保持不变。') }}</p>
            <p v-if="changed && rangeHint" class="sf-note">{{ rangeHint }}</p>
            <p v-if="!dateOk" class="sf-note is-error">{{ ui('开始日期要早于结束日期。') }}</p>
            <p v-else-if="isEmpty" class="sf-note" :class="{ 'is-error': !emptySoft }">{{ emptyHint ?? ui('至少要保留一项收纳条件，否则相册会失去按条件收进的照片。') }}</p>
          </div>
        </section>
      </div>

      <!-- 实时预览（宽版在右栏，紧凑版在最顶部）。摘要区与照片网格的高度固定，任何状态下下面的内容都不动 -->
      <aside v-else-if="hasPreview" class="pv" :class="{ dim: previewing, 'is-compact': compact }">
        <div class="pv-head" aria-live="polite">
          <p v-if="!dateOk" class="pv-count is-muted">{{ ui('日期范围有误') }}</p>
          <p v-else-if="isEmpty" class="pv-count is-muted">{{ previewEmptyText ?? ui('还没有设置范围') }}</p>
          <p v-else-if="previewError" class="pv-count is-err">{{ previewError }}</p>
          <p v-else class="pv-count">
            <span class="pv-lead">{{ coverFor?.albumId ? ui('相册共') : ui('将收进') }}</span>
            <b class="pv-num">{{ formattedCount }}</b>
            <span class="pv-unit">{{ photoUnit(displayCount) }}</span>
          </p>
          <p class="pv-sub">{{ previewMeta || '\u00a0' }}</p>
        </div>

        <AlbumCoverPick v-if="coverFor && compact" :urls="coverUrls" :state="coverState" :hint="coverHint" :can-reset="!!coverId" @reset="coverId = null" />

        <p v-if="coverFor" class="pv-note">{{ ui('点一张照片，设为封面') }}</p>

        <!-- 照片网格：高度固定，在内部滚动看完全部命中的照片，到底再分批取 -->
        <div :ref="setGrid" class="pv-grid-wrap">
          <!-- 零匹配诊断：告诉人是哪一个条件筛没了，并可一键去掉 -->
          <div v-if="showZero" class="pv-zero">
            <template v-if="preview?.zeroHint">
              <span>{{ ui('去掉「{0}」后有', zeroLabel) }} <b>{{ preview.zeroHint.count.toLocaleString() }}</b> {{ photoUnit(preview.zeroHint.count) }}</span>
              <button type="button" class="pv-zero-btn" @click="onRemoveDim(preview.zeroHint.dim, preview.zeroHint.value)">{{ ui('去掉「{0}」', zeroLabel) }}</button>
            </template>
            <span v-else>{{ ui('当前条件组合没有匹配的照片，请放宽或移除某个条件。') }}</span>
          </div>
          <div v-else-if="tiles.length && !isEmpty && dateOk" class="pv-grid">
            <component
              :is="coverFor ? 'button' : 'div'"
              v-for="p in tiles"
              :key="p.id"
              :type="coverFor ? 'button' : undefined"
              class="pv-tile"
              :class="{ 'is-pick': coverFor, 'is-cover': p.id === cover?.coverPhotoId, 'is-auto': p.id === cover?.coverPhotoId && p.id !== coverId }"
              :aria-label="coverFor ? ui('设为封面{0}', p.localDay ? isEnglish ? ` (${p.localDay})` : `（${p.localDay}）` : '') : undefined"
              :aria-pressed="coverFor ? p.id === coverId : undefined"
              @click="coverFor && selectCover(p.id)"
            >
              <img :src="p.miniThumbnailUrl || p.thumbnailUrl || ''" alt="" loading="lazy" decoding="async" draggable="false" />
              <span v-if="coverFor" class="pv-badge" aria-hidden="true">{{ p.id === cover?.coverPhotoId ? ui('封面') : ui('设为封面') }}</span>
            </component>
            <div v-if="hasMore" :ref="setSentinel" class="pv-more" aria-hidden="true"></div>
          </div>
          <div v-else-if="isEmpty || !dateOk || previewing" class="pv-grid pv-blanks" aria-hidden="true">
            <span v-for="i in 12" :key="i" class="pv-blank"></span>
          </div>
        </div>
      </aside>
    </template>

  </div>
</template>

<script setup lang="ts">
import { dimValueLabel } from '../../utils/galleryZeroAdvice'
import { ui, photoUnit, isEnglish } from '../../composables/uiText'
/**
 * 相册名称、说明、封面与「一句话」收纳范围表单，带右侧实时预览（大数字滚动 + 均匀取样拼贴 + 零匹配诊断）。
 * 由 AlbumCreateDialog、AlbumSettingsDialog、SuggestionConfirm、AlbumSplitDialog（baseFilter=null）共用。
 * - 封面只在传了 coverFor 时出现（相册设置、建议确认）；给了 albumId 时右侧列出实际成员，含手动加入、不含手动移出。
 * - 不同维度之间是「并且」，同一维度内部（含地点跨层级）是「或者」。
 * - 条件块与浮层复用 FilterSentence.vue，浮层候选项使用分面计数（排除自身维度），0 张变灰不可选。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatRange } from '../../utils/albumsApi'
import {
  cleanFilter,
  filterSignature,
  hasDim,
  isDateValid,
  isFilterEmpty,
  removeCondition,
} from '../../utils/filterSummary'
import {
  fetchAlbumFacets,
  previewCover,
  previewFilter,
  previewFilterPage,
  type AlbumFacetsResult,
  type CoverPreview,
  type FacetDimKey,
  type FilterPreview,
  type PhotoFilter,
  type PreviewTile,
} from '../../utils/suggestionsApi'
import { folderDisplayName } from '../../utils/folderSelection'
import AlbumCoverPick from './AlbumCoverPick.vue'
import FilterSentence from './filter/FilterSentence.vue'

const props = withDefaults(defineProps<{
  baseFilter: PhotoFilter | null
  /** 传了才能选封面；albumId 省略表示还没建的相册 */
  coverFor?: { albumId?: number } | null
  /** 初始填入的筛选条件（默认等于 baseFilter）；例如从画廊「存成相册」带入时，清空按钮仍能回到空范围 */
  initialFilter?: PhotoFilter | null
  /** 建议确认等较窄容器内使用单栏紧凑布局 */
  compact?: boolean
  /** 为 true 时起止日期必须都有（建议确认）；否则允许只填一端或用不连续日期 */
  requireDates?: boolean
  /** 建议确认里地点组的简短提示 */
  suggestedPlacesText?: string
  /** 打开地点浮层时默认切到哪个标签页 */
  placeDefaultTab?: 'tree' | 'groups'
  resetLabel?: string
  rangeHint?: string
  emptyHint?: string
  emptySoft?: boolean
  previewEmptyText?: string
  namePlaceholder?: string
}>(), {
  coverFor: null,
  compact: false,
  requireDates: false,
  emptySoft: false,
  namePlaceholder: '',
})

const name = defineModel<string>('name', { required: true })
const description = defineModel<string>('description', { required: true })
const filter = defineModel<PhotoFilter | null>('filter', { default: null })
const changed = defineModel<boolean>('changed', { default: false })
const valid = defineModel<boolean>('valid', { default: true })
const autoCoverId = defineModel<string | null>('autoCoverId', { default: null })
const coverFailed = defineModel<boolean>('coverFailed', { default: false })
const coverPending = defineModel<boolean>('coverPending', { default: false })
const coverId = defineModel<string | null>('coverId', { default: null })

const hasPreview = computed(() => !!props.baseFilter || !!props.coverFor)
const albumId = props.coverFor?.albumId

const baseClean = cleanFilter(props.baseFilter)
const baseSig = props.baseFilter ? filterSignature(baseClean) : 'null'
const currentObj = ref<PhotoFilter>(props.baseFilter ? cleanFilter(props.initialFilter ?? props.baseFilter) : {})

const isEmpty = computed(() => !!props.baseFilter && isFilterEmpty(currentObj.value))
const dateOk = computed(() => {
  if (!props.baseFilter) return true
  if (props.requireDates && !hasDim(currentObj.value, 'date')) return false
  return isDateValid(currentObj.value)
})
const hasHiddenEditedFalse = computed(() => currentObj.value.edited === false)
const isChanged = computed(() => !!props.baseFilter && filterSignature(currentObj.value) !== baseSig)

watch(currentObj, (f) => {
  filter.value = props.baseFilter ? cleanFilter(f) : null
}, { immediate: true, deep: true })
watch(isChanged, (v) => { changed.value = v }, { immediate: true })
watch([dateOk, isEmpty], () => { valid.value = dateOk.value && !isEmpty.value }, { immediate: true })

// ---- 一句话条件组件 ----
const sentenceComp = ref<InstanceType<typeof FilterSentence> | null>(null)
defineExpose({ closePopover: () => sentenceComp.value?.closePopover() })
// 模板里这几处在 v-for 之内，字符串 ref 会变成数组，所以用函数 ref
const setSentence = (el: unknown) => { sentenceComp.value = el as InstanceType<typeof FilterSentence> | null }
const setGrid = (el: unknown) => { gridEl.value = el as HTMLElement | null }
const setSentinel = (el: unknown) => { sentinelEl.value = el as HTMLElement | null }

// 只选一个文件夹且名称未填写（或仍是上一次自动填入的值）时，默认用文件夹名作为相册名；用户手动改过后不再覆盖
let autoFolderName = ''

function syncAutoFolderName(next: PhotoFilter) {
  const onlyOne = next.folders?.length === 1 ? folderDisplayName(next.folders[0]) : ''
  const curName = name.value
  if (onlyOne) {
    if (!curName.trim() || curName === autoFolderName) {
      name.value = onlyOne
      autoFolderName = onlyOne
    }
  } else if (autoFolderName && curName === autoFolderName) {
    name.value = ''
    autoFolderName = ''
  }
}

function onSentenceChange(next: PhotoFilter) {
  const cleaned = cleanFilter(next)
  currentObj.value = cleaned
  syncAutoFolderName(cleaned)
}

function resetRange() {
  sentenceComp.value?.closePopover()
  onSentenceChange(cleanFilter(props.baseFilter))
}

function onRemoveDim(dim: FacetDimKey, value?: string) {
  if (sentenceComp.value?.openDim === dim) {
    sentenceComp.value.closePopover(false)
  }
  onSentenceChange(removeCondition(currentObj.value, dim, value))
}

onMounted(() => {
  if (props.baseFilter) {
    ensureFacets(0)
  }
})

onBeforeUnmount(() => {
  if (previewTimer != null) clearTimeout(previewTimer)
  if (facetsTimer != null) clearTimeout(facetsTimer)
  if (coverTimer != null) clearTimeout(coverTimer)
  coverCtrl?.abort()
  if (countRaf != null) cancelAnimationFrame(countRaf)
  previewCtrl?.abort()
  pageCtrl?.abort()
  facetsCtrl?.abort()
  moreObserver?.disconnect()
})

// ---- 分面计数（150ms 防抖 + 过期取消） ----
const facets = ref<AlbumFacetsResult | null>(null)
const facetsLoading = ref(false)
const facetsError = ref('')
let facetsTimer: number | null = null
let facetsCtrl: AbortController | null = null

function ensureFacets(delay = 150) {
  if (!props.baseFilter) return
  if (facetsTimer != null) clearTimeout(facetsTimer)
  if (!dateOk.value) return
  facetsLoading.value = true
  facetsError.value = ''
  facetsTimer = window.setTimeout(async () => {
    facetsTimer = null
    facetsCtrl?.abort()
    const mine = (facetsCtrl = new AbortController())
    try {
      const r = await fetchAlbumFacets(cleanFilter(currentObj.value), mine.signal)
      if (mine !== facetsCtrl) return
      facets.value = r
      facetsLoading.value = false
    } catch (e: any) {
      if (mine !== facetsCtrl || e?.name === 'AbortError') return
      facetsError.value = e?.message || ui('无法读取可选条件')
      facetsLoading.value = false
    }
  }, delay)
}

// ---- 右侧实时预览（150ms 防抖 + 过期取消 + 数字滚动过渡） ----
const preview = ref<FilterPreview | null>(null)
const zeroLabel = computed(() => {
  const hint = preview.value?.zeroHint
  if (!hint) return ''
  return isEnglish.value
    ? dimValueLabel(hint.dim, currentObj.value, facets.value, hint.value)
    : hint.label
})
const previewing = ref(false)
const previewError = ref('')
const displayCount = ref(0)
let countRaf: number | null = null
let previewTimer: number | null = null
let previewCtrl: AbortController | null = null

function animateCountTo(target: number) {
  if (countRaf != null) cancelAnimationFrame(countRaf)
  const low = document.documentElement.dataset.motion === 'low'
  const from = displayCount.value
  if (low || from === target) {
    displayCount.value = target
    return
  }
  const start = performance.now()
  const dur = 320
  const tick = (now: number) => {
    const p = Math.min(1, (now - start) / dur)
    const eased = 1 - Math.pow(1 - p, 3)
    displayCount.value = Math.round(from + (target - from) * eased)
    if (p < 1) countRaf = requestAnimationFrame(tick)
    else countRaf = null
  }
  countRaf = requestAnimationFrame(tick)
}

const formattedCount = computed(() => displayCount.value.toLocaleString())
const previewMeta = computed(() => {
  const p = preview.value
  if (!p || isEmpty.value || !dateOk.value || previewError.value || p.total === 0) return ''
  const parts: string[] = []
  if (p.editedCount > 0) parts.push(ui('其中成片 {0} 张', p.editedCount.toLocaleString()))
  const range = formatRange(p.dateFrom, p.dateTo)
  if (range) parts.push(range)
  return parts.join(' · ')
})

// ---- 照片网格：按拍摄时间分批取，网格内部滚动到底再取下一批 ----
const PAGE_SIZE = 60
const tiles = ref<PreviewTile[]>([])
const hasMore = ref(false)
const gridEl = ref<HTMLElement | null>(null)
const sentinelEl = ref<HTMLElement | null>(null)
let pageCtrl: AbortController | null = null
let moreObserver: IntersectionObserver | null = null
let loadingMore = false
let gridGen = 0 // 条件变了就加一，过期的分批结果丢弃

const showZero = computed(() => !!preview.value && preview.value.total === 0 && !isEmpty.value && dateOk.value && !previewError.value)

async function loadMore() {
  if (loadingMore || !hasMore.value || !hasPreview.value) return
  loadingMore = true
  const gen = gridGen
  const ctrl = (pageCtrl = new AbortController())
  try {
    const r = await previewFilterPage(cleanFilter(currentObj.value), tiles.value.length, PAGE_SIZE, ctrl.signal, albumId)
    if (gen !== gridGen) return
    tiles.value = tiles.value.concat(r.photos)
    hasMore.value = r.photos.length === PAGE_SIZE && tiles.value.length < (preview.value?.total ?? 0)
  } catch {
    /* 取消或失败：保留已有的，滚动时还会再试 */
  } finally {
    if (gen === gridGen) loadingMore = false
  }
}

function observeSentinel() {
  moreObserver?.disconnect()
  if (!sentinelEl.value || !gridEl.value) return
  moreObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore()
    },
    { root: gridEl.value, rootMargin: '240px' },
  )
  moreObserver.observe(sentinelEl.value)
}

watch([sentinelEl, () => tiles.value.length], () => nextTick(observeSentinel), { flush: 'post' })

function schedulePreview(delay = 150) {
  if (!hasPreview.value) return
  if (previewTimer != null) clearTimeout(previewTimer)
  if (!dateOk.value || isEmpty.value) {
    previewCtrl?.abort()
    pageCtrl?.abort()
    gridGen++
    loadingMore = false
    preview.value = null
    tiles.value = []
    hasMore.value = false
    previewing.value = false
    previewError.value = ''
    animateCountTo(0)
    return
  }
  previewError.value = ''
  previewing.value = true
  previewTimer = window.setTimeout(async () => {
    previewTimer = null
    previewCtrl?.abort()
    pageCtrl?.abort()
    const mine = (previewCtrl = new AbortController())
    const gen = ++gridGen
    loadingMore = false
    try {
      const f = cleanFilter(currentObj.value)
      const [r, page] = await Promise.all([
        previewFilter(f, 0, mine.signal, albumId),
        previewFilterPage(f, 0, PAGE_SIZE, mine.signal, albumId),
      ])
      if (mine !== previewCtrl || gen !== gridGen) return
      preview.value = r
      tiles.value = page.photos
      hasMore.value = page.photos.length === PAGE_SIZE && page.photos.length < r.total
      if (gridEl.value) gridEl.value.scrollTop = 0
      previewing.value = false
      animateCountTo(r.total)
    } catch (e: any) {
      if (mine !== previewCtrl || e?.name === 'AbortError') return
      previewError.value = e?.message || ui('估算失败')
      previewing.value = false
    }
  }, delay)
}

watch(
  () => filterSignature(currentObj.value),
  () => {
    schedulePreview(150)
    ensureFacets(150)
  },
)
if (hasPreview.value) {
  schedulePreview(0)
}

// ---- 封面预览：范围或所选封面变了就重新问服务端，实际用哪张、叠放哪几张都由它决定 ----
const cover = ref<CoverPreview | null>(null)
const coverError = ref('')
let coverTimer: number | null = null
let coverCtrl: AbortController | null = null

// 记录只随本次设置窗口存在，上限由预览接口给出。
let seenCovers: string[] = []
let repicking = false
let restoreAuto = false
function selectCover(id: string) {
  repicking = false
  restoreAuto = false
  autoCoverId.value = null
  coverId.value = id
  scheduleCover(0)
}
function repickCover() {
  if (!albumId) { coverId.value = null; return }
  restoreAuto = !!coverId.value
  repicking = !restoreAuto
  const current = cover.value?.coverPhotoId
  if (current && repicking) {
    if (seenCovers.length >= (cover.value?.historyLimit ?? 1)) seenCovers = []
    seenCovers = [...seenCovers.filter(id => id !== current), current]
  }
  coverId.value = null
  scheduleCover(0)
}

function scheduleCover(delay = 150) {
  if (!props.coverFor) return
  if (coverTimer != null) clearTimeout(coverTimer)
  coverCtrl?.abort()
  coverCtrl = null
  coverPending.value = repicking || restoreAuto
  coverError.value = ''
  if (!dateOk.value || isEmpty.value) {
    cover.value = null
    return
  }
  coverTimer = window.setTimeout(async () => {
    coverTimer = null
    const mine = (coverCtrl = new AbortController())
    try {
      const r = await previewCover({ filter: cleanFilter(currentObj.value), albumId, coverPhotoId: coverId.value,
        excludeCoverIds: repicking ? seenCovers : undefined }, mine.signal)
      if (mine === coverCtrl) {
        cover.value = r
        coverFailed.value = false
        if (r.restarted) seenCovers = []
        autoCoverId.value = repicking ? r.coverPhotoId : null
        coverPending.value = false
      }
    } catch (e: any) {
      if (mine !== coverCtrl || e?.name === 'AbortError') return
      cover.value = null
      coverPending.value = false
      autoCoverId.value = null
      coverFailed.value = true
      coverError.value = e?.message || ui('读取封面失败')
    }
  }, delay)
}

watch(() => filterSignature(currentObj.value), () => scheduleCover())
watch(coverId, () => scheduleCover(0))
scheduleCover(0)

const coverUrls = computed(() => cover.value?.photos.map((p) => p.thumbnailUrl) ?? [])
const coverState = computed(() => (coverId.value && coverId.value === cover.value?.coverPhotoId ? ui('已选封面') : ui('自动')))
const coverHint = computed(() => {
  if (coverError.value) return coverError.value
  const c = cover.value
  if (!c) return ''
  if (c.reason === 'trash') return ui('所选封面在垃圾桶里，暂用自动封面')
  if (c.reason === 'removed') return ui('所选封面已移出相册，暂用自动封面')
  if (c.reason === 'outside') return ui('所选封面不在当前范围内，暂用自动封面')
  return c.coverPhotoId ? '' : ui('相册里还没有照片')
})
</script>

<style scoped>
.af {
  display: grid;
  gap: 24px;
}

.af.is-split {
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: 32px;
  align-items: start;
}

/* 窄窗口下右侧预览移到下方 */
@media (max-width: 860px) {
  .af.is-split {
    grid-template-columns: minmax(0, 1fr);
    gap: 22px;
  }
}

.af.is-compact {
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
}

.af-left {
  display: grid;
  gap: 22px;
  min-width: 0;
}

.af-meta {
  display: grid;
  gap: 14px;
}

.af-field {
  display: grid;
  gap: 6px;
}

.af-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--p-muted);
  letter-spacing: 0.04em;
}

.af-opt {
  margin-left: 6px;
  font-size: 12px;
  font-weight: 400;
  letter-spacing: 0;
  opacity: 0.8;
}

.af-input {
  box-sizing: border-box;
  height: 38px;
  padding: 0 12px;
  font-size: 15px;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 10px;
  outline: none;
}

.af-input::placeholder {
  color: var(--p-muted);
  opacity: 0.72;
}

.af-input:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

/* ---- 一句话收纳范围 ---- */
.sf {
  display: grid;
  gap: 12px;
}

.sf-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sf-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--p-muted);
}

.sf-reset {
  min-height: 28px;
  padding: 0 6px;
  font-size: 13px;
  color: var(--sg-accent);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.sf-reset.is-hidden {
  visibility: hidden;
}

.sf-reset:hover {
  text-decoration: underline;
}

.sf-reset:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.sf-notes {
  min-height: 40px;
  display: grid;
  align-content: start;
  gap: 2px;
}

.sf-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
}

.sf-note.is-error {
  color: #b4472c;
}

html.dark .sf-note.is-error {
  color: #e48a6c;
}

/* ---- 右侧实时预览 ---- */
.pv {
  display: grid;
  gap: 12px;
  align-content: start;
  min-width: 0;
  transition: opacity 0.18s;
}

.pv.dim {
  opacity: 0.62;
}

.pv-head {
  display: grid;
  gap: 4px;
  /* 摘要区始终两行：数量 + 补充说明，任何状态下占同样高度 */
  min-height: 62px;
  align-content: start;
}

.pv-count {
  margin: 0;
  min-height: 36px;
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 15px;
  color: var(--p-text);
}

.pv-count.is-muted {
  color: var(--p-muted);
}

.pv-count.is-err {
  color: #b4472c;
}

html.dark .pv-count.is-err {
  color: #e48a6c;
}

.pv-lead,
.pv-unit {
  font-size: 14px;
  color: var(--p-muted);
}

.pv-num {
  font-size: 32px;
  line-height: 1.1;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--sg-accent);
}

.af.is-compact .pv-sub {
  /* 紧凑版下面还有整张表单：补充说明固定一行，不随条件换行把表单顶下去 */
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.pv-sub {
  margin: 0;
  min-height: 20px;
  line-height: 20px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.pv-note {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}

.pv-zero {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  padding: 10px 14px;
  font-size: 13px;
  color: var(--p-text);
  background: color-mix(in srgb, var(--sg-accent) 10%, transparent);
  border-radius: 10px;
}

.pv-zero b {
  font-variant-numeric: tabular-nums;
  color: var(--sg-accent);
}

.pv-zero-btn {
  min-height: 28px;
  padding: 0 11px;
  font-size: 12px;
  font-weight: 600;
  color: var(--sg-accent);
  background: var(--sg-panel);
  border: none;
  border-radius: 999px;
  cursor: pointer;
}

.pv-zero-btn:hover {
  background: var(--sg-accent-soft);
}

.pv-zero-btn:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.pv-grid-wrap {
  /* 网格区高度固定：命中再多也只在这里面滚动，不撑高对话框 */
  box-sizing: border-box;
  height: 340px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding-right: 2px;
}

.pv.is-compact .pv-grid-wrap {
  height: 228px;
}

@media (max-width: 860px) {
  .pv-grid-wrap {
    height: 260px;
  }
}

.pv-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.pv-more {
  grid-column: 1 / -1;
  height: 1px;
}

.pv-blanks {
  overflow: hidden;
}

.pv-tile,
.pv-blank {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.pv-tile.is-pick {
  position: relative;
  padding: 0;
  border: none;
  cursor: pointer;
}

/* 描边画在图片之上、缩在格子里面，不被网格的滚动区裁掉 */
.pv-tile.is-cover::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 3px var(--sg-accent);
}

.pv-tile.is-auto::after {
  box-shadow: inset 0 0 0 2px var(--p-muted);
}

.pv-tile.is-pick:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.pv-badge {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 14px 0 5px;
  font-size: 12px;
  color: #fff;
  background: linear-gradient(transparent, rgba(0, 0, 0, 0.72));
  opacity: 0;
  transition: opacity 0.15s;
}

.pv-tile.is-pick:hover .pv-badge,
.pv-tile.is-pick:focus-visible .pv-badge {
  opacity: 1;
}

.pv-tile.is-cover .pv-badge {
  left: 6px;
  right: auto;
  top: 6px;
  bottom: auto;
  padding: 1px 7px;
  border-radius: 5px;
  font-weight: 600;
  color: #fffaf0;
  background: var(--sg-accent);
  opacity: 1;
}

html.dark .pv-tile.is-cover .pv-badge {
  color: #1a1610;
}

.pv-tile.is-auto .pv-badge {
  color: var(--sg-panel);
  background: var(--p-muted);
}

html[data-motion='low'] .pv-badge {
  transition: none;
}

.pv-tile img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

html[data-motion='low'] .pv {
  transition: none;
}
</style>
