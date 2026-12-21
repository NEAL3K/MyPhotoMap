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
          <span class="af-label">一句话说明<span class="af-opt">选填</span></span>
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
          <h3 id="sf-title">收纳范围</h3>
          <button type="button" class="sf-reset" :class="{ 'is-hidden': !changed }" :tabindex="changed ? 0 : -1" @click="resetRange">{{ resetLabel }}</button>
        </div>

        <!-- 固定版式：每个条件有固定的位置，空位用占位块占着，填上值后值留在原位，其余成分不重新排序 -->
        <div ref="sentenceEl" class="sf-sentence" role="group" aria-label="收纳条件">
          <span v-for="slot in SENTENCE_SLOTS" :key="slot.dim" class="sf-seg" :data-fx="`slot:${slot.dim}`">
            <span v-if="slot.before" class="sf-conn">{{ slot.before }}</span>

            <span class="sf-chip-wrap" :class="{ open: openDim === slot.dim, 'is-empty': !filled(slot.dim) }">
              <button
                :ref="(el) => setChipRef(slot.dim, el)"
                type="button"
                class="sf-chip"
                :class="{ 'is-empty': !filled(slot.dim), 'is-toggle': slot.dim === 'edited', 'is-open': openDim === slot.dim }"
                :aria-haspopup="slot.dim === 'edited' ? undefined : 'dialog'"
                :aria-expanded="slot.dim === 'edited' ? undefined : openDim === slot.dim"
                :aria-label="chipAria(slot.dim)"
                @click="onChipClick(slot.dim)"
                @keydown="onChipKey($event, slot.dim)"
              >
                <span v-if="!filled(slot.dim)" class="sf-plus" aria-hidden="true">+</span>
                <span class="sf-chip-txt">{{ filled(slot.dim) ? chipText(slot.dim) : DIM_LABELS[slot.dim] }}</span>
              </button>
              <button
                v-if="filled(slot.dim)"
                type="button"
                class="sf-chip-x"
                :aria-label="`移除${DIM_LABELS[slot.dim]}条件`"
                tabindex="-1"
                @click.stop="onRemoveDim(slot.dim)"
              >
                <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
                  <path d="M3 3l6 6M9 3l-6 6" />
                </svg>
              </button>
            </span>

            <span v-if="slot.dim === 'edited'" class="sf-tail">{{ SENTENCE_TAIL }}</span>
          </span>
        </div>

        <!-- 提示区预留两行高度，提示出现或消失不挤动下面的内容 -->
        <div class="sf-notes">
          <p v-if="hasHiddenEditedFalse" class="sf-note">当前限定了「只收未识别为成片的」，此项保持不变。</p>
          <p v-if="changed && rangeHint" class="sf-note">{{ rangeHint }}</p>
          <p v-if="!dateOk" class="sf-note is-error">开始日期要早于结束日期。</p>
          <p v-else-if="isEmpty" class="sf-note" :class="{ 'is-error': !emptySoft }">{{ emptyHint }}</p>
        </div>
      </section>
    </div>

    <!-- 右栏：实时预览。摘要区与照片网格的高度固定，任何状态下网格的起点都不动 -->
    <aside v-if="baseFilter" class="pv" :class="{ dim: previewing, 'is-compact': compact }" aria-live="polite">
      <div class="pv-head">
        <p v-if="!dateOk" class="pv-count is-muted">日期范围有误</p>
        <p v-else-if="isEmpty" class="pv-count is-muted">{{ previewEmptyText }}</p>
        <p v-else-if="previewError" class="pv-count is-err">{{ previewError }}</p>
        <p v-else class="pv-count">
          <span class="pv-lead">将收进</span>
          <b class="pv-num">{{ formattedCount }}</b>
          <span class="pv-unit">张</span>
        </p>
        <p class="pv-sub">{{ previewMeta || '\u00a0' }}</p>
      </div>

      <p v-if="previewNote" class="pv-note">{{ previewNote }}</p>

      <!-- 照片网格：高度固定，在内部滚动看完全部命中的照片，到底再分批取 -->
      <div ref="gridEl" class="pv-grid-wrap">
        <!-- 零匹配诊断：告诉人是哪一个条件筛没了，并可一键去掉 -->
        <div v-if="showZero" class="pv-zero">
          <template v-if="preview?.zeroHint">
            <span>去掉「{{ preview.zeroHint.label }}」后有 <b>{{ preview.zeroHint.count.toLocaleString() }}</b> 张</span>
            <button type="button" class="pv-zero-btn" @click="onRemoveDim(preview.zeroHint.dim)">去掉「{{ preview.zeroHint.label }}」</button>
          </template>
          <span v-else>当前条件组合没有匹配的照片，请放宽或移除某个条件。</span>
        </div>
        <div v-else-if="tiles.length && !isEmpty && dateOk" class="pv-grid">
          <div v-for="p in tiles" :key="p.id" class="pv-tile">
            <img :src="p.miniThumbnailUrl || p.thumbnailUrl || ''" alt="" loading="lazy" decoding="async" draggable="false" />
          </div>
          <div v-if="hasMore" ref="sentinelEl" class="pv-more" aria-hidden="true"></div>
        </div>
        <div v-else-if="isEmpty || !dateOk || previewing" class="pv-grid pv-blanks" aria-hidden="true">
          <span v-for="i in 12" :key="i" class="pv-blank"></span>
        </div>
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
          <FolderTreePopover
            v-else-if="openDim === 'folder'"
            :filter="currentObj"
            :folders="facets?.folders ?? []"
            @change="applyNextFilter"
          />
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
            :gear="facets?.gear ?? []"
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
import { computePosition, offset, shift, size, type Placement } from '@floating-ui/dom'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatRange } from '../../utils/albumsApi'
import { playFlip, snapshotRects } from '../../utils/flipMove'
import {
  DIM_LABELS,
  SENTENCE_SLOTS,
  SENTENCE_TAIL,
  cleanFilter,
  filterSignature,
  formatDateChip,
  formatFocalChip,
  formatFolderChip,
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
  previewFilterPage,
  type AlbumFacetsResult,
  type FacetDimKey,
  type FilterPreview,
  type PhotoFilter,
  type PreviewTile,
} from '../../utils/suggestionsApi'
import { folderDisplayName } from '../../utils/folderSelection'
import DateHeatmapPopover from './filter/DateHeatmapPopover.vue'
import FocalPopover from './filter/FocalPopover.vue'
import FolderTreePopover from './filter/FolderTreePopover.vue'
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
const setChipRef = (dim: SentenceDim, el: unknown) => {
  if (el instanceof HTMLElement) chipRefs.set(dim, el)
  else chipRefs.delete(dim)
}

const filled = (dim: SentenceDim) => hasDim(currentObj.value, dim)

function chipAria(dim: SentenceDim): string {
  if (dim === 'edited') return filled(dim) ? '只收成片，点击或按退格移除' : '添加成片条件'
  return filled(dim)
    ? `${DIM_LABELS[dim]}：${chipText(dim)}，点击编辑，按退格移除`
    : `添加${DIM_LABELS[dim]}条件`
}

function chipText(dim: SentenceDim): string {
  const f = currentObj.value
  switch (dim) {
    case 'folder': return formatFolderChip(f)
    case 'date': return formatDateChip(f)
    case 'place': return formatPlaceChip(f, facets.value, props.suggestedPlacesText)
    case 'gear': return formatGearChip(f, facets.value)
    case 'focal': return formatFocalChip(f)
    case 'slot': return formatSlotChip(f)
    case 'orientation': return formatOrientationChip(f)
    case 'edited': return '成片'
  }
}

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

async function applyNextFilter(next: PhotoFilter) {
  const low = document.documentElement.dataset.motion === 'low'
  const root = sentenceEl.value
  const before = root && !low ? snapshotRects(root) : null
  const cleaned = cleanFilter(next)
  currentObj.value = cleaned
  syncAutoFolderName(cleaned)
  await nextTick()
  if (root && before && !low) {
    playFlip(root, before, { duration: 280, stagger: 12, maxStagger: 80 })
  }
  // 浮层打开期间位置不随句子重排而动：它停在打开时的位置，关闭后再打开才重新定位
}

function resetRange() {
  closePopover()
  applyNextFilter(cleanFilter(props.baseFilter))
}

function onRemoveDim(dim: SentenceDim | FacetDimKey) {
  if (openDim.value === dim) {
    closePopover(false)
  }
  applyNextFilter(removeDim(currentObj.value, dim))
}

// ---- 浮层打开 / 定位 / Esc / 点击外部 ----
const openDim = ref<SentenceDim | null>(null)
const popoverEl = ref<HTMLElement | null>(null)
const popoverStyle = ref<{ left: string; top: string }>({ left: '-9999px', top: '-9999px' })
let anchorEl: HTMLElement | null = null
// 打开时记下锚点的位置与朝向，之后句子怎么重排浮层都不动；只在窗口缩放、页面滚动时才重新取锚点位置
let anchorRect: { x: number; y: number; width: number; height: number } | null = null
let lockedPlacement: Placement | null = null
let popoverRo: ResizeObserver | null = null

function readAnchorRect() {
  if (!anchorEl) return
  const r = anchorEl.getBoundingClientRect()
  anchorRect = { x: r.x, y: r.y, width: r.width, height: r.height }
}

async function placePopover() {
  const el = popoverEl.value
  if (!anchorRect || !el) return
  const rect = anchorRect
  if (!lockedPlacement) {
    // 下方放得下就放下方，否则放上方；只在打开时决定一次
    const below = window.innerHeight - (rect.y + rect.height)
    const above = rect.y
    lockedPlacement = below >= 340 || below >= above ? 'bottom-start' : 'top-start'
  }
  const ref = {
    getBoundingClientRect: () => ({ ...rect, top: rect.y, left: rect.x, right: rect.x + rect.width, bottom: rect.y + rect.height, toJSON: () => rect }),
  }
  const pos = await computePosition(ref as unknown as Element, el, {
    placement: lockedPlacement,
    strategy: 'fixed',
    middleware: [
      offset(8),
      shift({ padding: 12 }),
      size({
        padding: 12,
        apply({ availableHeight, elements }) {
          const h = Math.max(180, Math.floor(availableHeight))
          elements.floating.style.maxHeight = `${h}px`
          // 两列浏览的列表高度按可用高度缩放（见 CheckBrowser），内容不必在浮层里再滚一层
          elements.floating.style.setProperty('--fp-avail', `${h}px`)
        },
      }),
    ],
  })
  popoverStyle.value = { left: `${Math.round(pos.x)}px`, top: `${Math.round(pos.y)}px` }
}

async function openPopover(dim: SentenceDim, el: HTMLElement | undefined) {
  if (openDim.value === dim) {
    closePopover(true)
    return
  }
  anchorEl = el ?? null
  lockedPlacement = null
  readAnchorRect()
  openDim.value = dim
  ensureFacets(0)
  await nextTick()
  await placePopover()
  popoverRo?.disconnect()
  if (popoverEl.value && typeof ResizeObserver !== 'undefined') {
    // 浮层内容变高变矮（计数加载完、切换标签页）时按同一个锚点和朝向重新贴边，不会翻到另一侧
    popoverRo = new ResizeObserver(() => { void placePopover() })
    popoverRo.observe(popoverEl.value)
  }
}

function closePopover(restoreFocus = false) {
  const prevAnchor = anchorEl
  popoverRo?.disconnect()
  popoverRo = null
  openDim.value = null
  anchorEl = null
  anchorRect = null
  if (restoreFocus && prevAnchor && prevAnchor.isConnected) {
    prevAnchor.focus({ preventScroll: true })
  }
}

function onChipClick(dim: SentenceDim) {
  if (dim === 'edited') {
    // 成片没有浮层：空位点一下加上，已加上再点一下去掉
    if (filled('edited')) onRemoveDim('edited')
    else applyNextFilter({ ...currentObj.value, edited: true })
    return
  }
  openPopover(dim, chipRefs.get(dim))
}

function onChipKey(e: KeyboardEvent, dim: SentenceDim) {
  if ((e.key === 'Backspace' || e.key === 'Delete') && filled(dim)) {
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
  if (!openDim.value) return
  readAnchorRect()
  void placePopover()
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
  pageCtrl?.abort()
  facetsCtrl?.abort()
  moreObserver?.disconnect()
  popoverRo?.disconnect()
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
      facetsError.value = e?.message || '无法读取可选条件'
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
const previewMeta = computed(() => {
  const p = preview.value
  if (!p || isEmpty.value || !dateOk.value || previewError.value || p.total === 0) return ''
  const parts: string[] = []
  if (p.editedCount > 0) parts.push(`其中成片 ${p.editedCount.toLocaleString()} 张`)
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
  if (loadingMore || !hasMore.value || !props.baseFilter) return
  loadingMore = true
  const gen = gridGen
  const ctrl = (pageCtrl = new AbortController())
  try {
    const r = await previewFilterPage(cleanFilter(currentObj.value), tiles.value.length, PAGE_SIZE, ctrl.signal)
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
  if (!props.baseFilter) return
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
        previewFilter(f, 0, mine.signal),
        previewFilterPage(f, 0, PAGE_SIZE, mine.signal),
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

.sf-sentence {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 6px;
  line-height: 2;
  font-size: 16px;
  color: var(--p-text);
  /* 固定版式的句子最多折三行，预留这个高度，填值时盒子不忽高忽低 */
  min-height: 144px;
  box-sizing: border-box;
  align-content: flex-start;
  padding: 16px 18px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--p-text) 3.5%, transparent);
}

html.dark .sf-sentence {
  background: rgba(255, 255, 255, 0.035);
}

.sf-seg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.sf-conn,
.sf-tail {
  color: var(--p-muted);
  font-size: 15px;
}

.sf-tail {
  margin-left: 1px;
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

/* 空位：虚线外框的占位块，填上值后在原位变成实心条件块 */
.sf-chip.is-empty {
  font-weight: 400;
  font-size: 14px;
  color: var(--p-muted);
  background: transparent;
  border: 1px dashed color-mix(in srgb, var(--p-text) 28%, transparent);
  padding: 0 11px;
}

.sf-chip.is-empty:hover,
.sf-chip-wrap.open .sf-chip.is-empty {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}

.sf-plus {
  margin-right: 4px;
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

.sf-chip:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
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

.pv-tile img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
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
  overflow-x: hidden;
  overflow-y: auto;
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
html[data-motion='low'] .pv,
html[data-motion='low'] .fp-pop-enter-active,
html[data-motion='low'] .fp-pop-leave-active {
  transition: none;
}
</style>
