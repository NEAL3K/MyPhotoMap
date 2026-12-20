<template>
  <div class="af" :class="{ 'is-split': !!baseFilter && !compact, 'is-compact': compact, 'is-meta-only': !baseFilter }">
    <!-- 左栏：名称、说明、一句话条件 -->
    <div class="af-left">
      <div class="af-meta">
        <label class="af-field">
          <span class="af-label">相册名称</span>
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
          <span class="af-label">一句话说明</span>
          <input
            v-model="description"
            class="sc-input af-input"
            type="text"
            maxlength="500"
            placeholder="可以不写"
          />
        </label>
      </div>

      <!-- 一句话拼出的收纳范围 -->
      <section v-if="baseFilter" class="sf" aria-labelledby="sf-title">
        <div class="sf-head">
          <h3 id="sf-title">收纳范围</h3>
          <button v-if="changed" type="button" class="sf-reset" @click="resetRange">{{ resetLabel }}</button>
        </div>

        <div ref="sentenceEl" class="sf-sentence" role="group" aria-label="收纳条件">
          <!-- 每个条件块和它前面的「收进 / 、 / 拍的 / 在 / 用」同组，换行时一起走，不会把连接词或顿号孤零零留在行尾 -->
          <template v-for="(item, idx) in sentence.items" :key="item.dim">
            <span class="sf-seg">
              <span v-if="idx === 0 && sentence.lead" class="sf-lead">{{ sentence.lead }}</span>
              <span
                v-if="idx > 0 && sentence.items[idx - 1].suffix"
                :class="sentence.items[idx - 1].suffix === '、' ? 'sf-punc' : 'sf-conn'"
              >{{ sentence.items[idx - 1].suffix }}</span>
              <span v-if="item.prefix" class="sf-conn">{{ item.prefix }}</span>

              <span class="sf-chip-wrap" :data-fx="`chip:${item.dim}`" :class="{ open: openDim === item.dim }">
                <button
                  :ref="(el) => setChipRef(item.dim, el)"
                  type="button"
                  class="sf-chip"
                  :class="{ 'is-toggle': item.dim === 'edited', 'is-open': openDim === item.dim }"
                  :aria-haspopup="item.dim === 'edited' ? undefined : 'dialog'"
                  :aria-expanded="item.dim === 'edited' ? undefined : openDim === item.dim"
                  :aria-label="item.dim === 'edited' ? '只收成片，点击或按退格移除' : `${DIM_LABELS[item.dim]}：${chipText(item.dim)}，点击编辑，按退格移除`"
                  @click="onChipClick(item.dim)"
                  @keydown="onChipKey($event, item.dim)"
                >
                  <span class="sf-chip-txt">{{ chipText(item.dim) }}</span>
                </button>
                <button
                  type="button"
                  class="sf-chip-x"
                  :aria-label="`移除${DIM_LABELS[item.dim]}条件`"
                  tabindex="-1"
                  @click.stop="onRemoveDim(item.dim)"
                >
                  <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
                    <path d="M3 3l6 6M9 3l-6 6" />
                  </svg>
                </button>
              </span>

              <!-- 句尾「照片」没有后一块可跟，粘在最后一个条件块后面 -->
              <span v-if="idx === sentence.items.length - 1 && sentence.tail" class="sf-tail">{{ sentence.tail }}</span>
            </span>
          </template>

          <span v-if="!activeDims.length && sentence.lead" class="sf-lead">{{ sentence.lead }}</span>
          <span v-if="!activeDims.length" class="sf-placeholder">还没选条件，点下面拼出范围</span>

          <!-- 尚未使用的维度：点一下加上并直接打开浮层 -->
          <span v-if="unusedDims.length" class="sf-adds">
            <button
              v-for="dim in unusedDims"
              :key="`add-${dim}`"
              :ref="(el) => setAddRef(dim, el)"
              type="button"
              class="sf-add"
              :data-fx="`add:${dim}`"
              :aria-haspopup="dim === 'edited' ? undefined : 'dialog'"
              :aria-expanded="dim === 'edited' ? undefined : openDim === dim"
              @click="onAddClick(dim)"
            >
              <span>+ {{ DIM_LABELS[dim] }}</span>
            </button>
          </span>
        </div>

        <p v-if="hasHiddenEditedFalse" class="sf-note">当前限定了「只收未识别为成片的」，这里保持不变。</p>
        <p v-if="changed && rangeHint" class="sf-note">{{ rangeHint }}</p>
        <p v-if="!dateOk" class="sf-note is-error">开始日期要早于结束日期。</p>
        <p v-else-if="isEmpty" class="sf-note" :class="{ 'is-error': !emptySoft }">{{ emptyHint }}</p>
      </section>
    </div>

    <!-- 右栏：实时预览（大数字滚动过渡 + 12 张均匀取样拼贴 + 零匹配诊断） -->
    <aside v-if="baseFilter" class="pv" :class="{ dim: previewing }" aria-live="polite">
      <div class="pv-head">
        <template v-if="!dateOk">
          <p class="pv-count is-muted">日期范围有误</p>
        </template>
        <template v-else-if="isEmpty">
          <p class="pv-count is-muted">{{ previewEmptyText }}</p>
        </template>
        <template v-else-if="previewError">
          <p class="pv-count is-err">{{ previewError }}</p>
        </template>
        <template v-else>
          <p class="pv-count">
            <span class="pv-lead">将收进</span>
            <b class="pv-num">{{ formattedCount }}</b>
            <span class="pv-unit">张</span>
          </p>
          <p v-if="previewMeta" class="pv-sub">{{ previewMeta }}</p>
        </template>
      </div>

      <p v-if="previewNote" class="pv-note">{{ previewNote }}</p>

      <!-- 零匹配诊断：告诉人是哪一个条件筛没了，并可一键去掉 -->
      <div v-if="!isEmpty && dateOk && preview && preview.total === 0" class="pv-zero">
        <template v-if="preview.zeroHint">
          <span>去掉「{{ preview.zeroHint.label }}」后有 <b>{{ preview.zeroHint.count.toLocaleString() }}</b> 张</span>
          <button type="button" class="pv-zero-btn" @click="onRemoveDim(preview.zeroHint.dim)">去掉「{{ preview.zeroHint.label }}」</button>
        </template>
        <span v-else>当前条件组合没有匹配到照片，试试放宽或移除某个条件。</span>
      </div>

      <!-- 均匀取样迷你缩略图拼贴，切换时交叉淡入；有条件但 0 张时留空，只保留上方提示 -->
      <div v-if="!(preview && preview.total === 0 && !isEmpty && dateOk)" class="pv-grid-wrap">
        <Transition name="pv-fade" mode="out-in">
          <div v-if="preview && preview.sample.length && !isEmpty && dateOk" :key="sampleKey" class="pv-grid">
            <div v-for="p in preview.sample" :key="p.id" class="pv-tile">
              <img :src="p.miniThumbnailUrl || p.thumbnailUrl || ''" alt="" loading="lazy" decoding="async" draggable="false" />
            </div>
          </div>
          <div v-else key="blank" class="pv-grid pv-blanks" aria-hidden="true">
            <span v-for="i in (compact ? 8 : 12)" :key="i" class="pv-blank"></span>
          </div>
        </Transition>
      </div>
    </aside>

    <!-- 原地编辑浮层（Teleport 到 body，避免被对话框滚动容器裁剪） -->
    <Teleport to="body">
      <Transition name="fp-pop">
        <div
          v-if="openDim && openDim !== 'edited'"
          ref="popoverEl"
          class="fp-panel"
          :style="popoverStyle"
          role="dialog"
          :aria-label="`编辑${DIM_LABELS[openDim]}`"
        >
          <p v-if="facetsError" class="fp-err">{{ facetsError }}</p>
          <DateHeatmapPopover
            v-else-if="openDim === 'date'"
            :filter="currentObj"
            :dates="facets?.dates ?? []"
            @change="applyNextFilter"
          />
          <PlaceTreePopover
            v-else-if="openDim === 'place'"
            :filter="currentObj"
            :countries="facets?.countries ?? []"
            :place-groups="facets?.placeGroups ?? []"
            :default-tab="placeDefaultTab"
            @change="applyNextFilter"
          />
          <GearPopover
            v-else-if="openDim === 'gear'"
            :filter="currentObj"
            :cameras="facets?.cameras ?? []"
            :lenses="facets?.lenses ?? []"
            @change="applyNextFilter"
          />
          <FocalPopover
            v-else-if="openDim === 'focal'"
            :filter="currentObj"
            :bands="facets?.focalBands ?? []"
            :histogram="facets?.focalHistogram ?? []"
            :bounds="facets?.focalBounds ?? null"
            @change="applyNextFilter"
          />
          <TimeSlotPopover
            v-else-if="openDim === 'slot'"
            :filter="currentObj"
            :slots="facets?.timeSlots ?? []"
            :hour-histogram="facets?.hourHistogram ?? Array(24).fill(0)"
            @change="applyNextFilter"
          />
          <OrientationPopover
            v-else-if="openDim === 'orientation'"
            :filter="currentObj"
            :options="facets?.orientations ?? []"
            @change="applyNextFilter"
          />
          <span v-if="facetsLoading" class="fp-loading" aria-hidden="true">更新计数…</span>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册名称、说明与「一句话」收纳范围表单，带右侧实时预览（大数字滚动 + 均匀取样拼贴 + 零匹配诊断）。
 * 由 AlbumCreateDialog、AlbumSettingsDialog、SuggestionConfirm、AlbumSplitDialog（baseFilter=null）共用。
 * - 不同维度之间是「并且」，同一维度内部（含地点跨层级）是「或者」。
 * - 条件块通过 FLIP 平滑让位，点它弹出 Teleport 到 body 的浮层原地编辑。
 * - 浮层候选项使用分面计数（排除自身维度），0 张变灰不可选。
 */
import { computePosition, flip, offset, shift } from '@floating-ui/dom'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatRange } from '../../utils/albumsApi'
import { playFlip, snapshotRects } from '../../utils/flipMove'
import {
  DIM_LABELS,
  DIM_ORDER,
  buildSentence,
  cleanFilter,
  filterSignature,
  formatDateChip,
  formatFocalChip,
  formatGearChip,
  formatOrientationChip,
  formatPlaceChip,
  formatSlotChip,
  hasDim,
  isDateValid,
  isFilterEmpty,
  removeDim,
  type SentenceDim,
} from '../../utils/filterSummary'
import {
  fetchAlbumFacets,
  previewFilter,
  type AlbumFacetsResult,
  type FacetDimKey,
  type FilterPreview,
  type PhotoFilter,
} from '../../utils/suggestionsApi'
import DateHeatmapPopover from './filter/DateHeatmapPopover.vue'
import FocalPopover from './filter/FocalPopover.vue'
import GearPopover from './filter/GearPopover.vue'
import OrientationPopover from './filter/OrientationPopover.vue'
import PlaceTreePopover from './filter/PlaceTreePopover.vue'
import TimeSlotPopover from './filter/TimeSlotPopover.vue'

const props = withDefaults(defineProps<{
  baseFilter: PhotoFilter | null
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
  previewNote?: string
  emptyHint?: string
  emptySoft?: boolean
  previewEmptyText?: string
  namePlaceholder?: string
}>(), {
  compact: false,
  requireDates: false,
  resetLabel: '回到原来的范围',
  emptyHint: '至少要保留一项收纳条件，否则相册会失去按条件收进的照片。',
  emptySoft: false,
  previewEmptyText: '还没有设置范围',
  namePlaceholder: '',
})

const name = defineModel<string>('name', { required: true })
const description = defineModel<string>('description', { required: true })
const filter = defineModel<PhotoFilter | null>('filter', { default: null })
const changed = defineModel<boolean>('changed', { default: false })
const valid = defineModel<boolean>('valid', { default: true })

const baseClean = cleanFilter(props.baseFilter)
const baseSig = props.baseFilter ? filterSignature(baseClean) : 'null'
const currentObj = ref<PhotoFilter>(props.baseFilter ? cleanFilter(props.baseFilter) : {})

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

// ---- 一句话条件块与 FLIP ----
const sentenceEl = ref<HTMLElement | null>(null)
const chipRefs = new Map<SentenceDim, HTMLElement>()
const addRefs = new Map<SentenceDim, HTMLElement>()
const setChipRef = (dim: SentenceDim, el: unknown) => {
  if (el instanceof HTMLElement) chipRefs.set(dim, el)
  else chipRefs.delete(dim)
}
const setAddRef = (dim: SentenceDim, el: unknown) => {
  if (el instanceof HTMLElement) addRefs.set(dim, el)
  else addRefs.delete(dim)
}

const activeDims = computed<SentenceDim[]>(() => DIM_ORDER.filter((d) => hasDim(currentObj.value, d)))
const unusedDims = computed<SentenceDim[]>(() => DIM_ORDER.filter((d) => !hasDim(currentObj.value, d)))
const sentence = computed(() => buildSentence(currentObj.value))

function chipText(dim: SentenceDim): string {
  const f = currentObj.value
  switch (dim) {
    case 'date': return formatDateChip(f)
    case 'place': return formatPlaceChip(f, facets.value, props.suggestedPlacesText)
    case 'gear': return formatGearChip(f, facets.value)
    case 'focal': return formatFocalChip(f)
    case 'slot': return formatSlotChip(f)
    case 'orientation': return formatOrientationChip(f)
    case 'edited': return '成片'
  }
}

async function applyNextFilter(next: PhotoFilter) {
  const low = document.documentElement.dataset.motion === 'low'
  const root = sentenceEl.value
  const before = root && !low ? snapshotRects(root) : null
  currentObj.value = cleanFilter(next)
  await nextTick()
  if (root && before && !low) {
    playFlip(root, before, { duration: 280, stagger: 12, maxStagger: 80 })
  }
  if (openDim.value) {
    anchorEl = chipRefs.get(openDim.value) ?? addRefs.get(openDim.value) ?? null
    if (anchorEl) updatePopoverPos()
  }
}

function resetRange() {
  closePopover()
  applyNextFilter(cleanFilter(props.baseFilter))
}

function onRemoveDim(dim: SentenceDim | FacetDimKey) {
  if (openDim.value === dim || (openDim.value === 'gear' && (dim === 'camera' || dim === 'lens'))) {
    closePopover(false)
  }
  applyNextFilter(removeDim(currentObj.value, dim))
}

// ---- 浮层打开 / 定位 / Esc / 点击外部 ----
const openDim = ref<SentenceDim | null>(null)
const popoverEl = ref<HTMLElement | null>(null)
const popoverStyle = ref<{ left: string; top: string }>({ left: '-9999px', top: '-9999px' })
let anchorEl: HTMLElement | null = null

async function updatePopoverPos() {
  if (!anchorEl || !popoverEl.value) return
  const pos = await computePosition(anchorEl, popoverEl.value, {
    placement: 'bottom-start',
    strategy: 'fixed',
    middleware: [offset(8), flip({ padding: 12 }), shift({ padding: 12 })],
  })
  popoverStyle.value = { left: `${Math.round(pos.x)}px`, top: `${Math.round(pos.y)}px` }
}

async function openPopover(dim: SentenceDim, el: HTMLElement | undefined) {
  if (dim === 'edited') {
    applyNextFilter({ ...currentObj.value, edited: currentObj.value.edited === true ? undefined : true })
    return
  }
  if (openDim.value === dim) {
    closePopover(true)
    return
  }
  anchorEl = el ?? null
  openDim.value = dim
  ensureFacets(0)
  await nextTick()
  await updatePopoverPos()
}

function closePopover(restoreFocus = false) {
  const prevAnchor = anchorEl
  openDim.value = null
  anchorEl = null
  if (restoreFocus && prevAnchor && prevAnchor.isConnected) {
    prevAnchor.focus({ preventScroll: true })
  }
}

function onChipClick(dim: SentenceDim) {
  if (dim === 'edited') {
    onRemoveDim('edited')
    return
  }
  openPopover(dim, chipRefs.get(dim))
}

function onAddClick(dim: SentenceDim) {
  if (dim === 'edited') {
    applyNextFilter({ ...currentObj.value, edited: true })
    return
  }
  openPopover(dim, addRefs.get(dim))
}

function onChipKey(e: KeyboardEvent, dim: SentenceDim) {
  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault()
    onRemoveDim(dim)
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    onChipClick(dim)
  }
}

function onGlobalKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && openDim.value) {
    e.stopImmediatePropagation()
    e.stopPropagation()
    e.preventDefault()
    closePopover(true)
  }
}

function onGlobalPointerDown(e: PointerEvent) {
  if (!openDim.value) return
  const t = e.target as Node | null
  if (!t) return
  if (popoverEl.value?.contains(t)) return
  if (anchorEl?.contains(t)) return
  if (t instanceof Element && t.closest('.app-tooltip')) return
  closePopover(false)
}

function onScrollOrResize() {
  if (openDim.value) updatePopoverPos()
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKey, true)
  window.addEventListener('pointerdown', onGlobalPointerDown, true)
  window.addEventListener('resize', onScrollOrResize)
  window.addEventListener('scroll', onScrollOrResize, true)
  if (props.baseFilter) {
    ensureFacets(0)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKey, true)
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
  window.removeEventListener('resize', onScrollOrResize)
  window.removeEventListener('scroll', onScrollOrResize, true)
  if (previewTimer != null) clearTimeout(previewTimer)
  if (facetsTimer != null) clearTimeout(facetsTimer)
  if (countRaf != null) cancelAnimationFrame(countRaf)
  previewCtrl?.abort()
  facetsCtrl?.abort()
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
      facetsError.value = e?.message || '没能读取可选条件'
      facetsLoading.value = false
    }
  }, delay)
}

// ---- 右侧实时预览（150ms 防抖 + 过期取消 + 数字滚动过渡） ----
const preview = ref<FilterPreview | null>(null)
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
const sampleKey = computed(() => (preview.value?.sample ?? []).map((p) => p.id).join(','))
const previewMeta = computed(() => {
  const p = preview.value
  if (!p) return ''
  const parts: string[] = []
  if (p.editedCount > 0) parts.push(`其中成片 ${p.editedCount.toLocaleString()} 张`)
  const range = formatRange(p.dateFrom, p.dateTo)
  if (range) parts.push(range)
  return parts.join(' · ')
})

function schedulePreview(delay = 150) {
  if (!props.baseFilter) return
  if (previewTimer != null) clearTimeout(previewTimer)
  if (!dateOk.value || isEmpty.value) {
    previewCtrl?.abort()
    preview.value = null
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
    const mine = (previewCtrl = new AbortController())
    try {
      const limit = props.compact ? 8 : 12
      const r = await previewFilter(cleanFilter(currentObj.value), limit, mine.signal)
      if (mine !== previewCtrl) return
      preview.value = r
      previewing.value = false
      animateCountTo(r.total)
    } catch (e: any) {
      if (mine !== previewCtrl || e?.name === 'AbortError') return
      previewError.value = e?.message || '估算失败'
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
if (props.baseFilter) {
  schedulePreview(0)
}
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

.sf-reset:hover {
  text-decoration: underline;
}

.sf-reset:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.sf-sentence {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 6px;
  line-height: 2;
  font-size: 16px;
  color: var(--p-text);
  padding: 16px 18px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--p-text) 3.5%, transparent);
}

html.dark .sf-sentence {
  background: rgba(255, 255, 255, 0.035);
}

.sf-lead {
  color: var(--p-muted);
  margin-right: 0;
}

.sf-seg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.sf-punc {
  color: var(--p-muted);
  font-size: 15px;
  margin-left: -4px;
}

.sf-conn,
.sf-tail {
  color: var(--p-muted);
  font-size: 15px;
}

.sf-tail {
  margin-left: 1px;
}

.sf-placeholder {
  font-size: 14px;
  color: var(--p-muted);
  opacity: 0.85;
}

/* 条件块：浅底圆角，无边框和分隔线 */
.sf-chip-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.sf-chip {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 12px;
  font-size: 15px;
  font-weight: 600;
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
  border: none;
  border-radius: 999px;
  cursor: pointer;
  transition: background-color 0.15s;
}

.sf-chip:hover,
.sf-chip-wrap.open .sf-chip {
  background: color-mix(in srgb, var(--sg-accent) 24%, transparent);
}

.sf-chip-txt {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sf-chip-x {
  /* 小叉叠在条件块右上角，绝对定位、不占排版宽度：悬停或聚焦只改透明度，条件块尺寸不变，不会被挤到下一行 */
  position: absolute;
  right: -6px;
  top: -6px;
  width: 18px;
  height: 18px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--sg-accent);
  background: var(--p-bg, #f3f0ea);
  border: 1px solid color-mix(in srgb, var(--sg-accent) 45%, transparent);
  border-radius: 50%;
  opacity: 0;
  pointer-events: none;
  cursor: pointer;
  transition: opacity 0.14s, background-color 0.14s;
}

.sf-chip-wrap:hover .sf-chip-x,
.sf-chip-wrap:focus-within .sf-chip-x {
  opacity: 1;
  pointer-events: auto;
}

.sf-chip-x:hover {
  background: color-mix(in srgb, var(--sg-accent) 22%, var(--p-bg, #f3f0ea));
}

.sf-adds {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-left: 2px;
}

.sf-add {
  display: inline-flex;
  align-items: center;
  min-height: 30px;
  padding: 0 11px;
  font-size: 13px;
  color: var(--p-muted);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
  border: none;
  border-radius: 999px;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.sf-add:hover {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 10%, transparent);
}

.sf-chip:focus-visible,
.sf-add:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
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
}

.pv-count {
  margin: 0;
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

.pv-sub {
  margin: 0;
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
  min-height: 120px;
}

.pv-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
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

.pv-tile img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pv-fade-enter-active,
.pv-fade-leave-active {
  transition: opacity 0.2s ease;
}

.pv-fade-enter-from,
.pv-fade-leave-to {
  opacity: 0;
}

/* ---- Teleport 浮层（挂在 body 下，需自带 --p-* 变量供各浮层背景、边框与直方图使用） ---- */
.fp-panel {
  --p-bg: #f3f0ea;
  --p-text: #1a1814;
  --p-muted: #7a7366;
  --p-line: rgba(26, 24, 20, 0.16);

  position: fixed;
  z-index: 80;
  box-sizing: border-box;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 24px);
  overflow: auto;
  padding: 16px 18px;
  color: var(--p-text);
  background: var(--sg-panel);
  border: 1px solid var(--p-line);
  border-radius: 14px;
  box-shadow: 0 18px 48px rgba(30, 24, 12, 0.2);
}

html.dark .fp-panel {
  --p-bg: #0e0e0d;
  --p-text: #ece8df;
  --p-muted: #8f897c;
  --p-line: rgba(236, 232, 223, 0.18);

  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.62);
}

.fp-err {
  margin: 0;
  font-size: 13px;
  color: #b4472c;
}

html.dark .fp-err {
  color: #e48a6c;
}

.fp-loading {
  position: absolute;
  top: 10px;
  right: 14px;
  font-size: 11px;
  color: var(--p-muted);
  opacity: 0.7;
  pointer-events: none;
}

.fp-pop-enter-active,
.fp-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.fp-pop-enter-from,
.fp-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

html[data-motion='low'] .sf-chip,
html[data-motion='low'] .sf-chip-x,
html[data-motion='low'] .sf-add,
html[data-motion='low'] .pv,
html[data-motion='low'] .pv-fade-enter-active,
html[data-motion='low'] .pv-fade-leave-active,
html[data-motion='low'] .fp-pop-enter-active,
html[data-motion='low'] .fp-pop-leave-active {
  transition: none;
}
</style>
