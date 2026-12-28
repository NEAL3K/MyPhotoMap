<template>
  <div class="gf-bar">
    <div class="gf-sent">
      <FilterSentence
        ref="sentenceRef"
        :filter="filter"
        :facets="facets"
        :facets-loading="facetsLoading"
        :facets-error="facetsError"
        date-connector=""
        disable-empty-edited
        :flip="false"
        variant="bar"
        :aria-label="ui('画廊筛选条件')"
        @change="onSentenceChange"
        @open-dim="onOpenDim"
        @request-facets="emit('request-facets')"
      />

      <div ref="searchBoxRef" class="gf-sbox">
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          class="gf-input"
          :placeholder="ui('搜文件名、地点、器材、日期…')"
          :aria-label="ui('搜文件名、地点、器材、日期')"
          maxlength="255"
          role="combobox"
          aria-autocomplete="list"
          :aria-expanded="popupVisible"
          :aria-controls="listboxId"
          :aria-activedescendant="activeOptionId"
          autocomplete="off"
          spellcheck="false"
          @focus="onFocus"
          @input="onInput"
          @keydown="onKeydown"
        />
      </div>
    </div>

    <div class="gf-side">
      <template v-if="hasCondition">
        <button type="button" class="gf-btn primary" @click="emit('save-album')">{{ ui('存成相册') }}</button>
        <button type="button" class="gf-btn ghost" @click="onClear">{{ ui('清空') }}</button>
      </template>
      <button v-else type="button" class="gf-btn ghost" @click="onClose">{{ ui('收起筛选') }}</button>
    </div>

    <!-- 搜索建议浮层（Teleport 到 body，避免被父容器裁剪） -->
    <Teleport to="body">
      <Transition name="gf-pop">
        <div
          v-if="popupVisible"
          ref="suggEl"
          class="gf-sg"
          :style="suggStyle"
        >
          <div v-if="suggestions.length" :id="listboxId" class="gf-opts" role="listbox" :aria-label="ui('搜索建议')">
            <div
              v-for="(s, i) in suggestions"
              :id="`${listboxId}-opt-${i}`"
              :key="s.id"
              class="gf-opt"
              :class="{ act: i === activeIdx }"
              role="option"
              :aria-selected="i === activeIdx"
              @mouseenter="activeIdx = i"
              @mousedown.prevent="pickSuggestion(s)"
            >
              <span class="gf-k">{{ ui(s.kind) }}</span>
              <span class="gf-lbl" v-tooltip.overflow="s.label">{{ s.label }}</span>
              <span v-if="s.path" class="gf-path" v-tooltip.overflow="s.path">{{ s.path }}</span>
              <span class="gf-n">{{ s.count }}</span>
            </div>
          </div>
          <div v-else class="gf-empty-s">{{ ui('没有匹配的文件名、地点、器材或日期。') }}</div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 画廊筛选栏：
 * - 固定两行：第一行只放一句话条件（复用 FilterSentence.vue），第二行单独放搜索输入框；
 *   窗口较窄时第一行句子自然换行，输入框仍单独占一行。输入框最宽 320px、靠左，窄到不足时与这一行同宽；
 *   建议浮层以输入框为锚点左对齐，宽度按内容，不受输入框宽度限制。
 * - 搜索框从当前分面结果中就地匹配国家、城市、地名、地点组、相机、镜头、文件夹、RAW、年、月、日期。
 * - 「文件名」一行固定排在最后，有没有匹配、有几张由服务端按同一套筛选条件判断。
 * - 右侧有条件时显示「存成相册」「清空」，没条件时显示「收起」。
 */
import { computePosition, offset, shift, size, type Placement } from '@floating-ui/dom'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { DIM_ORDER, hasDim, isFilterEmpty, removeDim, type SentenceDim } from '../../utils/filterSummary'
import {
  applySearchSuggestion,
  buildSearchCandidates,
  matchSearchSuggestions,
  withFileNameSuggestion,
  type SearchSuggestion,
} from '../../utils/gallerySearch'
import { matchFileName, type AlbumFacetsResult, type PhotoFilter } from '../../utils/suggestionsApi'
import FilterSentence from '../album/filter/FilterSentence.vue'

const props = defineProps<{
  filter: PhotoFilter
  facets: AlbumFacetsResult | null
  facetsLoading: boolean
  facetsError: string
}>()

const emit = defineEmits<{
  (e: 'change', next: PhotoFilter): void
  (e: 'clear'): void
  (e: 'close'): void
  (e: 'save-album'): void
  (e: 'request-facets'): void
}>()

const sentenceRef = ref<InstanceType<typeof FilterSentence> | null>(null)
const searchBoxRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const suggEl = ref<HTMLElement | null>(null)
const listboxId = `gf-sg-${useId()}`

const query = ref('')
const suggOpen = ref(false)
const activeIdx = ref(0)
const suggStyle = ref<{ left: string; top: string }>({ left: '-9999px', top: '-9999px' })
let lockedPlacement: Placement | null = null

const hasCondition = computed(() => !isFilterEmpty(props.filter))

const candidates = computed(() => (props.facets ? buildSearchCandidates(props.facets) : []))

// 文件名匹配要问服务端。结果没回来之前：上一次有匹配就保留这一行（张数和例子留空），避免浮层忽高忽低
const nameMatch = shallowRef<{ text: string; count: number; examples: string[] } | null>(null)
const namePending = ref(false)
let nameTimer: number | null = null
let nameCtrl: AbortController | null = null

function cancelNameMatch() {
  if (nameTimer != null) clearTimeout(nameTimer)
  nameTimer = null
  nameCtrl?.abort()
  nameCtrl = null
}

function scheduleNameMatch() {
  cancelNameMatch()
  const text = query.value.trim()
  if (!text) {
    nameMatch.value = null
    namePending.value = false
    return
  }
  namePending.value = true
  nameTimer = window.setTimeout(async () => {
    nameTimer = null
    const mine = (nameCtrl = new AbortController())
    try {
      const r = await matchFileName(props.filter, text, mine.signal)
      if (mine !== nameCtrl) return
      nameMatch.value = { text, ...r }
    } catch {
      if (mine !== nameCtrl) return
      nameMatch.value = null
    }
    namePending.value = false
    // 后端查询是同步的，取消请求拦不住已经开始的计算：等手停一下再问，免得大图库里排队
  }, 150)
}

// facets 变化说明照片数据或条件变了，张数也要重读
watch([() => query.value.trim(), () => props.filter, () => props.facets], scheduleNameMatch)

const suggestions = computed(() => {
  const list = matchSearchSuggestions(query.value, candidates.value, props.filter, 8, 3, props.facets)
  return withFileNameSuggestion(list, query.value, nameMatch.value, namePending.value, props.filter)
})

// 只有文件名可能匹配、结果还没回来时先不弹，免得闪一下「没有匹配」
const popupVisible = computed(
  () => suggOpen.value && !!query.value.trim() && (suggestions.value.length > 0 || !namePending.value),
)


const activeOptionId = computed(() =>
  suggOpen.value && suggestions.value.length ? `${listboxId}-opt-${activeIdx.value}` : undefined,
)

watch(suggestions, (list) => {
  if (activeIdx.value >= list.length) activeIdx.value = 0
})

async function placeSugg() {
  const anchor = searchBoxRef.value
  const el = suggEl.value
  if (!anchor || !el || !suggOpen.value) return
  if (!lockedPlacement) {
    const r = anchor.getBoundingClientRect()
    const below = window.innerHeight - r.bottom
    lockedPlacement = below >= 260 || below >= r.top ? 'bottom-start' : 'top-start'
  }
  const pos = await computePosition(anchor, el, {
    placement: lockedPlacement,
    strategy: 'fixed',
    middleware: [
      offset(6),
      shift({ padding: 12 }),
      size({
        padding: 12,
        apply({ availableHeight, elements }) {
          // 保留本次展开的方向，短窗口里让建议列表自己滚动。
          elements.floating.style.setProperty('--gf-available', `${Math.floor(availableHeight)}px`)
        },
      }),
    ],
  })
  suggStyle.value = { left: `${Math.round(pos.x)}px`, top: `${Math.round(pos.y)}px` }
}

function openSugg() {
  if (!query.value.trim()) {
    suggOpen.value = false
    return
  }
  sentenceRef.value?.closePopover(false)
  if (!suggOpen.value) lockedPlacement = null
  suggOpen.value = true
  emit('request-facets')
  void nextTick(placeSugg)
}

function closeSugg() {
  suggOpen.value = false
  lockedPlacement = null
}

function onFocus() {
  if (query.value.trim()) openSugg()
}

function onInput() {
  activeIdx.value = 0
  openSugg()
}

function onOpenDim(dim: SentenceDim | null) {
  if (dim) closeSugg()
}

function onSentenceChange(next: PhotoFilter) {
  emit('change', next)
}

function pickSuggestion(item: SearchSuggestion) {
  // 「文件名」一行的结果还没回来时不让选：加上后可能一张不剩。其他建议还没读到时也先不选，免得回车选错（如搜「raw」）
  if (item.payload.type === 'fileName' && (item.count === undefined || (!props.facets && !props.facetsError))) return
  const next = applySearchSuggestion(props.filter, item, props.facets)
  query.value = ''
  activeIdx.value = 0
  closeSugg()
  emit('change', next)
  void nextTick(() => inputRef.value?.focus({ preventScroll: true }))
}

function removeLastCondition(): boolean {
  // 文件名条件一个块一个，退格一次只删最后一个
  const names = props.filter.fileNames
  if (names?.length) {
    emit('change', names.length > 1 ? { ...props.filter, fileNames: names.slice(0, -1) } : removeDim(props.filter, 'name'))
    return true
  }
  for (let i = DIM_ORDER.length - 1; i >= 0; i--) {
    const d = DIM_ORDER[i]
    if (hasDim(props.filter, d)) {
      emit('change', removeDim(props.filter, d))
      return true
    }
  }
  return false
}

function onKeydown(e: KeyboardEvent) {
  // 输入法组字时的回车、方向键、退格交给输入法
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'ArrowDown' && suggOpen.value && suggestions.value.length) {
    e.preventDefault()
    activeIdx.value = (activeIdx.value + 1) % suggestions.value.length
    scrollActiveIntoView()
  } else if (e.key === 'ArrowUp' && suggOpen.value && suggestions.value.length) {
    e.preventDefault()
    activeIdx.value = (activeIdx.value - 1 + suggestions.value.length) % suggestions.value.length
    scrollActiveIntoView()
  } else if (e.key === 'Enter' && suggOpen.value && suggestions.value.length) {
    e.preventDefault()
    const item = suggestions.value[activeIdx.value]
    if (item) pickSuggestion(item)
  } else if (e.key === 'Escape') {
    if (suggOpen.value) {
      e.stopPropagation()
      e.preventDefault()
      closeSugg()
    } else if (!hasCondition.value) {
      e.stopPropagation()
      e.preventDefault()
      onClose()
    }
  } else if (e.key === 'Backspace' && !query.value) {
    if (removeLastCondition()) {
      e.preventDefault()
    }
  }
}

function scrollActiveIntoView() {
  void nextTick(() => {
    const el = document.getElementById(`${listboxId}-opt-${activeIdx.value}`)
    el?.scrollIntoView({ block: 'nearest' })
  })
}

function onClear() {
  query.value = ''
  closeSugg()
  sentenceRef.value?.closePopover(false)
  emit('clear')
  void nextTick(() => inputRef.value?.focus({ preventScroll: true }))
}

function onClose() {
  query.value = ''
  closeSugg()
  sentenceRef.value?.closePopover(false)
  emit('close')
}

function onGlobalPointerDown(e: PointerEvent) {
  if (!suggOpen.value) return
  const t = e.target as Node | null
  if (!t) return
  if (suggEl.value?.contains(t)) return
  if (searchBoxRef.value?.contains(t)) return
  closeSugg()
}

function onScrollOrResize(e: Event) {
  if (!suggOpen.value) return
  // 列表内部滚动不影响搜索框的位置。
  if (e.target instanceof Node && suggEl.value?.contains(e.target)) return
  void placeSugg()
}

function focusSearch() {
  void nextTick(() => inputRef.value?.focus({ preventScroll: true }))
}

function handleGlobalEsc(): boolean {
  if (suggOpen.value) {
    closeSugg()
    return true
  }
  if (sentenceRef.value?.openDim) {
    sentenceRef.value.closePopover(true)
    return true
  }
  if (!hasCondition.value) {
    onClose()
    return true
  }
  return false
}

watch(
  () => [suggestions.value.length, props.facets, popupVisible.value],
  () => {
    if (suggOpen.value) void nextTick(placeSugg)
  },
)

onMounted(() => {
  window.addEventListener('pointerdown', onGlobalPointerDown, true)
  window.addEventListener('resize', onScrollOrResize)
  window.addEventListener('scroll', onScrollOrResize, true)
})

onBeforeUnmount(() => {
  cancelNameMatch()
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
  window.removeEventListener('resize', onScrollOrResize)
  window.removeEventListener('scroll', onScrollOrResize, true)
})

defineExpose({ focusSearch, handleGlobalEsc, closePopovers: () => { closeSugg(); sentenceRef.value?.closePopover(false) } })
</script>

<style scoped>
.gf-bar {
  max-width: 1400px;
  margin: 0 auto 14px;
  padding: 10px 12px 10px 14px;
  border: 1px solid var(--g-border);
  border-radius: 14px;
  background: var(--g-surface);
  display: flex;
  gap: 10px;
  align-items: flex-start;
  box-sizing: border-box;
  transition: border-color 0.4s, background-color 0.4s;
}

.gf-sent {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.gf-sbox {
  position: relative;
  width: 100%;
  max-width: 320px;
  min-width: 0;
  display: flex;
  align-items: center;
}

.gf-input {
  width: 100%;
  box-sizing: border-box;
  height: 30px;
  padding: 0 2px;
  border: none;
  border-bottom: 1px solid var(--g-border);
  background: none;
  color: var(--g-text);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s;
}

.gf-input:focus {
  border-bottom-color: var(--sg-accent);
}

.gf-input::placeholder {
  color: var(--g-text-muted);
}

.gf-side {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: flex-end;
  padding-top: 1px;
  min-height: 70px;
  flex: none;
}

.gf-btn {
  min-height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--g-border);
  background: var(--g-surface);
  color: var(--g-text);
  font-size: 14px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.gf-btn:hover {
  border-color: var(--sg-accent);
  color: var(--sg-accent);
}

.gf-btn.primary {
  background: var(--sg-accent);
  border-color: var(--sg-accent);
  color: #fffaf0;
}

html.dark .gf-btn.primary {
  color: #1a1610;
}

.gf-btn.primary:hover {
  filter: brightness(1.06);
  color: #fffaf0;
}

html.dark .gf-btn.primary:hover {
  color: #1a1610;
}

.gf-btn.ghost {
  border-color: transparent;
  background: none;
  color: var(--g-text-muted);
}

.gf-btn.ghost:hover {
  color: var(--g-text);
}

.gf-btn:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

@media (max-width: 640px) {
  .gf-bar {
    flex-direction: column;
  }

  /* 竖排时句子要占满整行，否则按内容撑宽，长文件名条件会伸出屏幕 */
  .gf-sent {
    align-self: stretch;
  }

  .gf-side {
    flex-direction: row;
    align-self: flex-end;
    min-height: 0;
  }
}

/* 搜索建议浮层（Teleport 到 body） */
.gf-sg {
  --sg-p-bg: #fffdf8;
  --sg-p-text: #3a3225;
  --sg-p-muted: #8a7d66;
  --sg-p-line: rgba(120, 95, 40, 0.16);
  --sg-p-hover: rgba(120, 95, 40, 0.09);

  position: fixed;
  /* 盖过年份标尺（100）和左下齿轮（500），让重叠处的点击和滚轮交给建议。 */
  z-index: 505;
  width: max-content;
  /* 固定定位的百分比宽度已扣除页面滚动条，和定位时预留的两侧 12px 一致。 */
  min-width: min(280px, calc(100% - 24px));
  max-width: min(520px, calc(100% - 24px));
  box-sizing: border-box;
  background: var(--sg-p-bg);
  color: var(--sg-p-text);
  border: 1px solid var(--sg-p-line);
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(30, 24, 12, 0.2);
}

html.dark .gf-sg {
  --sg-p-bg: #151829;
  --sg-p-text: #e6e9f5;
  --sg-p-muted: #8d97b8;
  --sg-p-line: rgba(150, 170, 255, 0.16);
  --sg-p-hover: rgba(235, 230, 216, 0.1);

  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.56);
}

.gf-opts {
  /* 上下、左右留白也在滚动区内。原有 306px 的九行内容加 14px 内边距。 */
  max-height: min(320px, calc(var(--gf-available, 322px) - 2px));
  padding: 8px 6px 6px;
  border-radius: inherit;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.gf-opt {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 14px;
  cursor: pointer;
}

.gf-opt:hover,
.gf-opt.act {
  background: var(--sg-p-hover);
}

.gf-k {
  flex: none;
  min-width: 34px;
  padding: 0 4px;
  font-size: 11px;
  line-height: 18px;
  text-align: center;
  color: var(--sg-p-muted);
  border: 1px solid var(--sg-p-line);
  border-radius: 4px;
}

.gf-lbl {
  flex: none;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gf-path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--sg-p-muted);
}

.gf-n {
  margin-left: auto;
  flex: none;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--sg-p-muted);
}

.gf-empty-s {
  padding: 18px 18px 16px;
  font-size: 13px;
  color: var(--sg-p-muted);
}

.gf-pop-enter-active,
.gf-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.gf-pop-enter-from,
.gf-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

html[data-motion='low'] .gf-bar,
html[data-motion='low'] .gf-input,
html[data-motion='low'] .gf-btn,
html[data-motion='low'] .gf-pop-enter-active,
html[data-motion='low'] .gf-pop-leave-active {
  transition: none;
}
</style>
