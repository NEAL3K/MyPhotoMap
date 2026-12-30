<template>
  <div ref="sentenceEl" class="sf-sentence" :class="`is-${variant}`" role="group" :aria-label="ariaLabel || ui('筛选条件')">
    <span v-for="slot in SENTENCE_SLOTS" :key="slot.dim" class="sf-seg" :data-fx="`slot:${slot.dim}`">
      <span v-if="connectorOf(slot.dim, slot.before)" class="sf-conn">{{ connectorOf(slot.dim, slot.before) }}</span>

      <span
        v-if="slot.dim === 'edited' && isEditedDisabled"
        class="tip-host sf-chip-wrap is-empty is-disabled"
        v-tooltip="ui('当前条件下没有成片')"
      >
        <button
          :ref="(el) => setChipRef(slot.dim, el)"
          type="button"
          class="sf-chip is-empty is-toggle is-disabled"
          disabled
          :aria-label="ui('当前条件下没有成片')"
        >
          <span class="sf-plus" aria-hidden="true">+</span>
          <span class="sf-chip-txt">{{ DIM_LABELS.edited }}</span>
        </button>
      </span>

      <span v-else class="sf-chip-wrap" :class="{ open: openDim === slot.dim, 'is-empty': !filled(slot.dim), 'is-focal': slot.dim === 'focal' }">
        <button
          :ref="(el) => setChipRef(slot.dim, el)"
          type="button"
          class="sf-chip"
          :class="{ 'is-empty': !filled(slot.dim), 'is-toggle': slot.dim === 'edited', 'is-open': openDim === slot.dim }"
          :aria-haspopup="slot.dim === 'edited' ? undefined : 'dialog'"
          :aria-expanded="slot.dim === 'edited' ? undefined : openDim === slot.dim"
          :aria-pressed="slot.dim === 'edited' ? filled(slot.dim) : undefined"
          :aria-label="chipAria(slot.dim)"
          @click="onChipClick(slot.dim)"
          @keydown="onChipKey($event, slot.dim)"
        >
          <span v-if="!filled(slot.dim)" class="sf-plus" aria-hidden="true">+</span>
          <span class="sf-chip-txt" v-tooltip.overflow="filled(slot.dim) && slot.dim === 'focal' ? chipText(slot.dim) : ''">{{ filled(slot.dim) ? chipText(slot.dim) : DIM_LABELS[slot.dim] }}</span>
        </button>
        <button
          v-if="filled(slot.dim)"
          type="button"
          class="sf-chip-x"
          :aria-label="ui('移除{0}条件', DIM_LABELS[slot.dim])"
          tabindex="-1"
          @click.stop="onRemoveDim(slot.dim)"
        >
          <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <path d="M3 3l6 6M9 3l-6 6" />
          </svg>
        </button>
      </span>

      <!-- RAW 和文件名条件没有固定空位（只能从画廊搜索框加），有几个显示几个，排在句尾「照片」之前 -->
      <template v-if="slot.dim === 'edited'">
        <span v-for="c in extraChips" :key="c.key" class="sf-chip-wrap sf-name">
          <button
            type="button"
            class="sf-chip is-name"
            :aria-label="ui('{0}，按退格移除', c.label)"
            @keydown="onExtraKey($event, c)"
          >
            <span class="sf-chip-txt" v-tooltip.overflow="c.label">{{ c.label }}</span>
          </button>
          <button
            type="button"
            class="sf-chip-x"
            :aria-label="ui('移除条件：{0}', c.label)"
            tabindex="-1"
            @click.stop="removeExtra(c)"
          >
            <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M3 3l6 6M9 3l-6 6" />
            </svg>
          </button>
        </span>
      </template>

      <span v-if="slot.dim === 'edited'" class="sf-tail">{{ isEnglish ? 'photos' : SENTENCE_TAIL }}</span>
    </span>

    <slot name="tail" />

    <!-- 原地编辑浮层（Teleport 到 body，避免被对话框或筛选栏裁剪） -->
    <Teleport to="body">
      <Transition name="fp-pop">
        <div
          v-if="openDim && openDim !== 'edited'"
          ref="popoverEl"
          class="fp-panel"
          :class="{ 'fp-focal': openDim === 'focal', 'fp-bar': variant === 'bar' }"
          @focusin="focalDialog && focalKeys.remember($event)"
          :style="popoverStyle"
          role="dialog"
          :aria-label="ui('编辑{0}', DIM_LABELS[openDim])"
        >
          <p v-if="facetsError" class="fp-err">{{ facetsError }}</p>
          <FolderTreePopover
            v-else-if="openDim === 'folder'"
            :filter="filter"
            :folders="facets?.folders ?? []"
            @change="applyNextFilter"
          />
          <DateHeatmapPopover
            v-else-if="openDim === 'date'"
            :filter="filter"
            :dates="facets?.dates ?? []"
            @change="applyNextFilter"
          />
          <PlaceTreePopover
            v-else-if="openDim === 'place'"
            :filter="filter"
            :countries="facets?.countries ?? []"
            :place-groups="facets?.placeGroups ?? []"
            :default-tab="placeDefaultTab"
            @change="applyNextFilter"
          />
          <GearPopover
            v-else-if="openDim === 'gear'"
            :filter="filter"
            :gear="facets?.gear ?? []"
            @change="applyNextFilter"
          />
          <FocalPopover
            v-else-if="openDim === 'focal'"
            :filter="filter"
            :bands="facets?.focalBands ?? []"
            :super-tele-counts="facets?.superTeleCounts ?? []"
            :histogram="facets?.focalHistogram ?? []"
            @change="applyNextFilter"
          />
          <TimeSlotPopover
            v-else-if="openDim === 'slot'"
            :filter="filter"
            :slots="facets?.timeSlots ?? []"
            :hour-histogram="facets?.hourHistogram ?? Array(24).fill(0)"
            @change="applyNextFilter"
          />
          <OrientationPopover
            v-else-if="openDim === 'orientation'"
            :filter="filter"
            :options="facets?.orientations ?? []"
            @change="applyNextFilter"
          />
          <span v-if="facetsLoading" class="fp-loading" aria-hidden="true">{{ ui('更新计数…') }}</span>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../../composables/uiText'
/**
 * 共用的「一句话」条件组件：新建相册、相册设置、建议确认（经 AlbumFields）与画廊筛选栏共用。
 * - 所有空位固定显示、留在原位，加条件不换版式。
 * - 点条件块弹出 Teleport 到 body 的维度浮层（文件夹树、日期热力图、地点两列浏览、器材两列浏览、焦段直方图、时段直方图、构图）；
 *   浮层候选项使用服务端分面计数（排除自身维度），0 张变灰不可选。
 * - 句尾提供 #tail 插槽（画廊在此接入搜索框）。
 */
import { computePosition, offset, shift, size, type Placement } from '@floating-ui/dom'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { dialogKeys } from '../../../composables/dialogKeys'
import { playFlip, snapshotRects } from '../../../utils/flipMove'
import {
  DIM_LABELS,
  SENTENCE_SLOTS,
  SENTENCE_TAIL,
  cleanFilter,
  formatDateChip,
  formatFocalChip,
  formatFolderChip,
  formatGearChip,
  formatNameChip,
  formatOrientationChip,
  formatPlaceChip,
  formatSlotChip,
  hasDim,
  removeCondition,
  removeDim,
  type SentenceDim,
} from '../../../utils/filterSummary'
import type { AlbumFacetsResult, PhotoFilter } from '../../../utils/suggestionsApi'
import DateHeatmapPopover from './DateHeatmapPopover.vue'
import FocalPopover from './FocalPopover.vue'
import FolderTreePopover from './FolderTreePopover.vue'
import GearPopover from './GearPopover.vue'
import OrientationPopover from './OrientationPopover.vue'
import PlaceTreePopover from './PlaceTreePopover.vue'
import TimeSlotPopover from './TimeSlotPopover.vue'

const props = withDefaults(defineProps<{
  filter: PhotoFilter
  facets: AlbumFacetsResult | null
  facetsLoading?: boolean
  facetsError?: string
  /** 日期前的连接词：新建相册默认「收进」，画廊传空串 */
  dateConnector?: string
  /** 建议确认里地点组的简短提示 */
  suggestedPlacesText?: string
  /** 打开地点浮层时默认切到哪个标签页 */
  placeDefaultTab?: 'tree' | 'groups'
  /** 画廊开启：当前条件下没有成片时，「成片」块灰掉不可点 */
  disableEmptyEdited?: boolean
  /** 条件变更时是否播放 FLIP 位移（对话框保持 true；画廊固定版式传 false） */
  flip?: boolean
  /** 样式形态：dialog（AlbumFields 独立卡片）或 bar（嵌入画廊筛选栏） */
  variant?: 'dialog' | 'bar'
  ariaLabel?: string
}>(), {
  facetsLoading: false,
  facetsError: '',
  dateConnector: '收进',
  flip: true,
  variant: 'dialog',
  disableEmptyEdited: false,
})

const emit = defineEmits<{
  (e: 'change', next: PhotoFilter): void
  (e: 'open-dim', dim: SentenceDim | null): void
  (e: 'request-facets'): void
}>()

const sentenceEl = ref<HTMLElement | null>(null)
const chipRefs = new Map<SentenceDim, HTMLElement>()
const setChipRef = (dim: SentenceDim, el: unknown) => {
  if (el instanceof HTMLElement) chipRefs.set(dim, el)
  else chipRefs.delete(dim)
}

function connectorOf(dim: SentenceDim, fallback: string): string {
  if (isEnglish.value) return dim === 'folder' ? 'From' : dim === 'date' && props.dateConnector ? 'include' : dim === 'place' ? 'in' : dim === 'gear' ? 'with' : ''
  return dim === 'date' ? props.dateConnector : fallback
}

const filled = (dim: SentenceDim) => hasDim(props.filter, dim)

const isEditedDisabled = computed(() =>
  props.disableEmptyEdited && !filled('edited') && !!props.facets && props.facets.edited.yes === 0,
)

function chipAria(dim: SentenceDim): string {
  if (dim === 'edited') return filled(dim) ? ui('只看成片，点击或按退格移除') : ui('添加成片条件')
  return filled(dim)
    ? ui('{0}：{1}，点击编辑，按退格移除', DIM_LABELS[dim], chipText(dim))
    : ui('添加{0}条件', DIM_LABELS[dim])
}

function chipText(dim: SentenceDim): string {
  const f = props.filter
  switch (dim) {
    case 'folder': return formatFolderChip(f)
    case 'date': return formatDateChip(f)
    case 'place': return formatPlaceChip(f, props.facets, props.suggestedPlacesText)
    case 'gear': return formatGearChip(f, props.facets)
    case 'focal': return formatFocalChip(f)
    case 'slot': return formatSlotChip(f)
    case 'orientation': return formatOrientationChip(f)
    case 'edited': return ui('成片')
    case 'raw': return DIM_LABELS.raw
    case 'name': return (f.fileNames ?? []).map(formatNameChip).join('、')
  }
}

async function applyNextFilter(next: PhotoFilter) {
  const low = document.documentElement.dataset.motion === 'low'
  const root = sentenceEl.value
  const before = props.flip && root && !low ? snapshotRects(root) : null
  emit('change', cleanFilter(next))
  if (props.flip && root && before && !low) {
    await nextTick()
    playFlip(root, before, { duration: 280, stagger: 12, maxStagger: 80 })
  }
}

function onRemoveDim(dim: SentenceDim) {
  if (openDim.value === dim) closePopover(false)
  applyNextFilter(removeDim(props.filter, dim))
}

/** 没有固定空位的条件块：只能移除，不能点开编辑。value 仅文件名，是那一个文字 */
type ExtraChip = { key: string; dim: 'raw' | 'name'; label: string; value?: string }
const extraChips = computed<ExtraChip[]>(() => [
  ...(filled('raw') ? [{ key: 'raw', dim: 'raw' as const, label: DIM_LABELS.raw }] : []),
  ...(props.filter.fileNames ?? []).map((x) => ({ key: `name:${x}`, dim: 'name' as const, label: formatNameChip(x), value: x })),
])

function removeExtra(c: ExtraChip) {
  applyNextFilter(removeCondition(props.filter, c.dim, c.value))
}

function onExtraKey(e: KeyboardEvent, c: ExtraChip) {
  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault()
    removeExtra(c)
  }
}

// ---- 浮层打开 / 定位 / Esc / 点击外部 ----
const openDim = ref<SentenceDim | null>(null)
const popoverEl = ref<HTMLElement | null>(null)
const popoverStyle = ref<{ left: string; top: string }>({ left: '-9999px', top: '-9999px' })
let anchorEl: HTMLElement | null = null
let anchorRect: { x: number; y: number; width: number; height: number } | null = null
let lockedPlacement: Placement | null = null
let popoverRo: ResizeObserver | null = null

watch(openDim, (v) => emit('open-dim', v))

// 焦距输入框通过 Teleport 挂在相册对话框外，需作为上层接收 Tab 和 Esc。
const focalDialog = computed(() => props.variant === 'dialog' && openDim.value === 'focal')
const focalKeys = dialogKeys(() => popoverEl.value, () => closePopover(true))
watch(focalDialog, (open, _, onCleanup) => {
  if (!open) return
  focalKeys.open()
  onCleanup(focalKeys.close)
}, { flush: 'sync' })

function readAnchorRect() {
  if (!anchorEl) return
  const r = anchorEl.getBoundingClientRect()
  anchorRect = { x: r.x, y: r.y, width: r.width, height: r.height }
}

async function placePopover() {
  const el = popoverEl.value
  if (!anchorRect || !el) return
  const rect = anchorRect
  const below = window.innerHeight - (rect.y + rect.height)
  const above = rect.y
  const focal = openDim.value === 'focal'
  // 焦段尽量留出原条件块。只有两侧都放不下基本编辑区时才允许跨过锚点。
  const minEditorSpace = 260
  const compact = focal && Math.max(above, below) < minEditorSpace
  const room = lockedPlacement === 'bottom-start' ? below : above
  if (!lockedPlacement || (focal && room < minEditorSpace)) {
    lockedPlacement = below >= 340 || below >= above ? 'bottom-start' : 'top-start'
  }
  const refObj = {
    getBoundingClientRect: () => ({ ...rect, top: rect.y, left: rect.x, right: rect.x + rect.width, bottom: rect.y + rect.height, toJSON: () => rect }),
  }
  const pos = await computePosition(refObj as unknown as Element, el, {
    placement: lockedPlacement,
    strategy: 'fixed',
    middleware: [
      offset(8),
      shift({ padding: 12, crossAxis: compact }),
      size({
        padding: 12,
        apply({ availableHeight, elements }) {
          const h = compact ? window.innerHeight - 24 : Math.max(180, Math.floor(availableHeight))
          elements.floating.style.maxHeight = `${h}px`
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
  emit('request-facets')
  await nextTick()
  await placePopover()
  popoverRo?.disconnect()
  if (popoverEl.value && typeof ResizeObserver !== 'undefined') {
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
    if (isEditedDisabled.value) return
    if (filled('edited')) onRemoveDim('edited')
    else applyNextFilter({ ...props.filter, edited: true })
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
    if (dim === 'focal') nextTick(() => popoverEl.value?.querySelector('input')?.focus({ preventScroll: true }))
  }
}

function onGlobalKey(e: KeyboardEvent) {
  if (focalDialog.value) {
    if (e.keyCode !== 229) focalKeys.onKey(e)
    return
  }
  if (e.key === 'Escape' && openDim.value && !e.isComposing && e.keyCode !== 229) {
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
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKey, true)
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
  window.removeEventListener('resize', onScrollOrResize)
  window.removeEventListener('scroll', onScrollOrResize, true)
  popoverRo?.disconnect()
})

defineExpose({ closePopover, openDim })
</script>

<style scoped>
.sf-sentence {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 6px;
  line-height: 2;
  font-size: 16px;
  color: var(--p-text);
  box-sizing: border-box;
  align-content: flex-start;
}

.sf-sentence.is-dialog {
  /* 固定版式的句子最多折三行，预留这个高度，填值时盒子不忽高忽低 */
  min-height: 144px;
  padding: 16px 18px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--p-text) 3.5%, transparent);
}

html.dark .sf-sentence.is-dialog {
  background: rgba(255, 255, 255, 0.035);
}

.sf-sentence.is-bar {
  /* 画廊筛选栏第一行：只放一句话条件，窄窗口下自然换行；第二行由搜索框独立占据 */
  min-height: 30px;
  row-gap: 8px;
  column-gap: 6px;
  line-height: 30px;
  font-size: 15px;
}

.sf-seg {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  max-width: 100%;
}

.sf-conn,
.sf-tail {
  color: var(--p-muted);
  font-size: 15px;
  white-space: nowrap;
}

.sf-tail {
  margin-left: 1px;
}

.sf-sentence.is-bar .sf-conn,
.sf-sentence.is-bar .sf-tail {
  font-size: 14px;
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

.sf-sentence.is-bar .sf-chip {
  min-height: 28px;
  padding: 0 11px;
  font-size: 14px;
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

.sf-chip.is-empty:hover:not(:disabled),
.sf-chip-wrap.open .sf-chip.is-empty {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}

.sf-chip.is-disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.sf-plus {
  margin-right: 4px;
}

.sf-chip:hover:not(:disabled),
.sf-chip-wrap.open .sf-chip {
  background: color-mix(in srgb, var(--sg-accent) 24%, transparent);
}

.sf-chip-wrap.is-focal,
.sf-chip-wrap.is-focal .sf-chip { max-width: 100%; }

.sf-chip-txt {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* RAW 和文件名条件只能移除、不能点开编辑；长文件名省略，窄窗口下不超出这一行 */
.sf-chip.is-name {
  max-width: 100%;
  min-width: 0;
  cursor: default;
}

.sf-name,
.sf-name .sf-chip-txt {
  min-width: 0;
  max-width: min(280px, 100%);
}

.sf-chip-x {
  /* 小叉叠在条件块右上角，绝对定位、不占排版宽度：悬停或聚焦只改透明度，条件块尺寸不变 */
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

.sf-chip:focus-visible,
.sf-chip-x:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

/* ---- Teleport 浮层（挂在 body 下，自带 --p-* 变量供各浮层背景、边框与直方图使用） ---- */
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
  scrollbar-gutter: stable;
  padding: 16px 18px;
  color: var(--p-text);
  background: var(--sg-panel);
  border: 1px solid var(--p-line);
  border-radius: 14px;
  box-shadow: 0 18px 48px rgba(30, 24, 12, 0.2);
}

/* 窄屏多行编辑会和画廊时间轴及设置入口重合。 */
.fp-panel.fp-focal { z-index: 501; }
.fp-panel:lang(en) > * { max-width: 100%; }

html.dark .fp-panel {
  --p-bg: #0e0e0d;
  --p-text: #ece8df;
  --p-muted: #8f897c;
  --p-line: rgba(236, 232, 223, 0.18);

  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.62);
}

/* 从画廊筛选栏展开的，跟随画廊的中性灰 */
.fp-panel.fp-bar {
  --p-bg: var(--gray-panel);
  --p-text: var(--gray-text);
  --p-muted: var(--gray-muted);
  --p-line: var(--gray-line);

  background: var(--gray-panel);
}

html.dark .fp-panel.fp-bar {
  --p-bg: var(--gray-panel);
  --p-text: var(--gray-text);
  --p-muted: var(--gray-muted);
  --p-line: var(--gray-line);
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
html[data-motion='low'] .fp-pop-enter-active,
html[data-motion='low'] .fp-pop-leave-active {
  transition: none;
}
</style>
