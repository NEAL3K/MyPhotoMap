<template>
  <div ref="rootRef" class="lgv" :class="{ 'is-all': mode === 'all' }">
    <!-- 顶部栏 -->
    <div v-if="mode === 'all'" class="lgv-all-head">
      <div class="lgv-all-top">
        <button type="button" class="lgv-back" :aria-label="ui('返回图库详情')" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <h2 class="lgv-all-title">{{ ui('全部图库 · {0} 个', libs.length) }}</h2>
      </div>
      <p class="lgv-all-sub">
        {{ ui('{0} 张 · 原图 {1}', agg.photos.toLocaleString(), formatSize(agg.origBytes)) }}
      </p>
        <button ref="scopeBtnRef" type="button" class="lgv-scope-btn" :class="{ open: scopeOpen }"
          aria-haspopup="dialog" :aria-expanded="scopeOpen" :aria-label="scopeLabelText"
          @click.stop="scopeOpen = !scopeOpen">
          <span class="lgv-scope-k">{{ ui('范围：') }}</span>
          <span class="lgv-scope-v">{{ scopeValueText }}</span>
          <svg class="lgv-scope-caret" :class="{ open: scopeOpen }" viewBox="0 0 16 16" width="12" height="12"
            fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
            aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
        </button>
        <HelpTip :text="hint" />
        <GraphLegend />

      <!-- 范围选择浮层（样式沿用 RowMenu / 弹窗规范） -->
      <Teleport to="body">
        <div v-if="scopeOpen" ref="scopePopRef" class="settings-dialog lgv-pop lgv-scope-pop" :class="pageText"
          role="dialog" :aria-label="ui('选择统计和操作的图库范围')" @click.stop>
          <div class="lgv-scope-top">
            <span class="lgv-scope-count">{{ ui('已选 {0} / {1}', selectedKeys.size, libs.length) }}</span>
            <div class="lgv-scope-acts">
              <button type="button" class="lgv-scope-act" :disabled="selectedKeys.size === libs.length"
                @click="selectAllScope">{{ ui('全选') }}</button>
              <span class="lgv-scope-dot" aria-hidden="true">·</span>
              <button type="button" class="lgv-scope-act" :disabled="selectedKeys.size === 0"
                @click="clearScope">{{ ui('清空') }}</button>
            </div>
          </div>
          <div class="lgv-scope-list" role="group" :aria-label="ui('图库列表')">
            <button v-for="l in libs" :key="keyOf(l)" type="button" class="lgv-scope-item"
              role="checkbox" :aria-checked="selectedKeys.has(keyOf(l)) ? 'true' : 'false'"
              @click="toggleChip(keyOf(l))">
              <span class="lgv-scope-box" :class="{ on: selectedKeys.has(keyOf(l)) }" aria-hidden="true">
                <svg v-if="selectedKeys.has(keyOf(l))" viewBox="0 0 16 16" width="11" height="11" fill="none"
                  stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3.5 8.5l3 3 6-6.5" />
                </svg>
              </span>
              <span class="lgv-scope-name" v-tooltip.overflow="nameOf(l)">{{ nameOf(l) }}</span>
              <span class="lgv-scope-num">{{ ui('{0} 张', l.photoCount.toLocaleString()) }}</span>
            </button>
          </div>
        </div>
      </Teleport>
    </div>
    <MaintHead v-else :bytes="totalCacheBytes" :ready="cacheReady">
      <template #help><HelpTip :text="hint" /></template>
      <GraphLegend />
    </MaintHead>

    <!-- 空间条：悬停或选中节点时对应色块提亮、其他压暗；点某一段等于点对应节点 -->
    <div class="lgv-cap-wrap">
      <CacheTotal v-if="mode === 'all'" class="lgv-cap-total" :bytes="totalCacheBytes" :ready="cacheReady" />
      <LibraryStorageBar slim :items="barItems" :cache-ready="cacheReady"
        :wait-text="waitText" :selected-key="barKeyOf(selectedNode)" :lit-key="litKey"
        @select="toggleNode" @hover="hoverBarKey = $event" />
    </div>

    <!-- 派生关系树（从「原图」开始，节点固定，拖圆点连线或断开开关功能） -->
    <div class="lgv-stage">
    <div ref="canvasRef" class="lgv-canvas" :class="{ 'is-dragging': !!dragState }">
      <svg v-if="size.width" ref="svgRef" class="lgv-svg" :width="geo.width" :height="geo.height" :viewBox="`0 0 ${geo.width} ${geo.height}`"
        :aria-label="mode === 'all' ? ui('全部图库派生关系图') : ui('派生关系图')"
        @pointermove="onSvgPointerMove"
        @pointerup="onSvgPointerUp"
        @pointercancel="onSvgPointerCancel">
        <defs>
          <!-- 黑白球右半黑（左半白、右半黑） -->
          <clipPath id="lgv-half-right">
            <rect x="0" y="-12" width="12" height="24" />
          </clipPath>
        </defs>

        <!-- ===== 连线层（断开、分支为空、或高像素预览关闭时的常驻/按需不画） ===== -->
        <template v-for="e in visibleEdges" :key="e.key">
          <template v-if="e.wire.tailDashed && e.split">
            <path class="lgv-edge"
              :class="[e.accent, edgeCls(e.key), { run: e.running }]"
              :d="e.split.first" />
            <path class="lgv-edge is-partial-tail"
              :class="[e.accent, edgeCls(e.key), { run: e.running }]"
              :d="e.split.second" />
          </template>
          <path v-else class="lgv-edge"
            :class="[e.accent, edgeCls(e.key), { run: e.running }]"
            :d="curve(e.x1, e.y1, e.x2, e.y2)" />
        </template>

        <!-- ===== 拖线临时路径（拖动中或松手缩回动画中） ===== -->
        <path v-if="activeWirePath"
          class="lgv-drag-wire"
          :class="{ snapped: !!dragState?.snapTarget, 'snap-flash': snapFlashOn }"
          :d="activeWirePath" />

        <!-- ===== 节点层（管文件；悬停预览整条分支，点击选中并展开维护卡片） ===== -->
        <g v-for="n in nodes" :key="n.key" class="lgv-node"
          :class="[n.accent, nodeCls(n.key), { off: n.off, manual: n.manual, 'is-shaking': shakingNode === n.key, 'is-snap-target': dragState?.snapTarget === n.key }]"
          role="button" tabindex="0" :aria-pressed="selectedNode === n.key" :aria-label="n.aria"
          @mouseenter="hoverNodeKey = n.key" @mouseleave="hoverNodeKey = null"
          @click.stop="onNodeClick(n.key)" @keydown.enter.prevent="toggleNode(n.key)" @keydown.space.prevent="toggleNode(n.key)">
          <rect :x="n.x" :y="n.y" :width="n.w" :height="n.h" rx="11" />
          <rect class="lgv-accent" :x="n.x" :y="n.cy - n.h * 0.29" width="4" :height="n.h * 0.58" rx="2" />
          <text class="lgv-title" :x="n.x + 19 * geo.mark" :y="n.cy - 4 * geo.mark">{{ n.title }}</text>
          <text class="lgv-sub" :x="n.x + 19 * geo.mark" :y="n.cy + 17 * geo.mark">{{ n.sub }}</text>
          <g v-if="n.ring.on" :transform="`translate(${n.r - 22 * geo.mark}, ${n.cy})`">
            <circle class="lgv-ring-bg" :r="n.dotR + 4" />
            <circle class="lgv-ring-fg run" :r="n.dotR + 4" :stroke-dasharray="ringDash(n.ring.progress, n.dotR + 4)" transform="rotate(-90)" />
          </g>
          <circle v-else-if="n.dot" class="lgv-dot" :class="n.dot" :cx="n.r - 20 * geo.mark" :cy="n.cy" :r="n.dotR" />
        </g>

        <!-- ===== 黑白球（多图库部分开启时，沿同一条曲线中点切开，左白右黑） ===== -->
        <g v-for="e in halfBallEdges" :key="`half-${e.key}`"
          class="lgv-half-ball" :class="{ dimmed: hlState(e.key) === 'dim' }"
          :transform="mark(e.split!.point.x, e.split!.point.y)"
          role="button" tabindex="0"
          :aria-label="ui('{0}已开启 {1} / {2} 个图库，拖到节点可全部开启', nodeTitleOf(e.key), e.wire.onCount, e.wire.total)"
          v-tooltip="ui('部分图库已开启；从这里连线到节点可全部开启')"
          @pointerdown.stop.prevent="startPartialDrag($event, e)">
          <circle r="18" fill="transparent" />
          <text class="lgv-half-count" y="-14" text-anchor="middle">{{ e.wire.onCount }}/{{ e.wire.total }}</text>
          <circle class="lgv-hb-base" r="9" />
          <circle class="lgv-hb-dark" r="9" clip-path="url(#lgv-half-right)" />
          <circle class="lgv-hb-stroke" r="9" />
        </g>

        <!-- ===== 高像素预览分支个数小标签（多图库且分支非空时显示，不用黑白球） ===== -->
        <g v-for="e in branchLabelEdges" :key="`br-${e.key}`"
          class="lgv-branch-pill" :class="{ dimmed: hlState(e.key) === 'dim' }"
          :transform="mark(e.split!.point.x, e.split!.point.y)">
          <rect x="-18" y="-9.5" width="36" height="19" rx="9.5" class="lgv-branch-pill-bg" />
          <text class="lgv-branch-pill-txt" y="3.5" text-anchor="middle">{{ ui('{0} 个', e.wire.onCount) }}</text>
        </g>

        <!-- ===== 输出圆点（节点右边缘中间） ===== -->
        <g v-for="p in outputPorts" :key="`out-${p.key}`"
          class="lgv-port lgv-port-out" :class="{ disabled: p.disabled, dragging: dragState?.source === p.key }"
          :transform="mark(p.x, p.y)"
          @pointerdown.stop.prevent="startOutputDrag($event, p)">
          <circle r="15" fill="transparent" />
          <circle class="lgv-port-dot is-on" r="5" />
        </g>

        <!-- ===== 输入圆点 / 锁图标（节点左边缘中间） ===== -->
        <g v-for="p in inputPorts" :key="`in-${p.key}`"
          class="lgv-port lgv-port-in"
          :class="{
            locked: p.locked,
            connected: p.connected,
            off: !p.connected && !p.locked,
            'is-candidate': dragTargets.has(p.key),
            'is-snapped': dragState?.snapTarget === p.key,
          }"
          :transform="mark(p.x, p.y)"
          @pointerdown.stop.prevent="onInputPortPointerDown($event, p)">
          <circle r="15" fill="transparent" />
          <circle v-if="dragTargets.has(p.key)" class="lgv-port-pulse" r="10.5" />
          <template v-if="p.locked">
            <circle class="lgv-lock-bg" r="8.5" />
            <g transform="translate(-4.6, -4.8)">
              <rect x="1.8" y="4.2" width="5.6" height="4.2" rx="0.9" class="lgv-lock-ico" />
              <path d="M3.1 4.2V3a1.5 1.5 0 0 1 3 0v1.2" class="lgv-lock-ico" />
            </g>
          </template>
          <circle v-else class="lgv-port-dot" :class="p.connected ? 'is-on' : 'is-off'" r="5" />
        </g>

      </svg>

    </div>

    <!-- 节点详情：在图的左下角、「原图」的下面 -->
    <Transition name="lgv-card">
        <DuplicatesCard
          v-if="selectedNode === 'dup'"
          ref="cardRef"
          class="lgv-card"
          :style="{ top: `${cardTop}px`, maxHeight: `${canvasHeight - cardTop - 16}px`, maxWidth: `${Math.max(300, geo.col2.x - 22)}px` }"
          :libs="targetLibs"
          :all="mode === 'all'"
          @auto="(ls, on) => emit('dup-auto', ls, on)"
          @close="selectedNode = null"
        />
        <RecognitionCard
          v-else-if="selectedNode && isAiNode(selectedNode)"
          ref="cardRef"
          class="lgv-card"
          :style="{ top: `${cardTop}px`, maxHeight: `${canvasHeight - cardTop - 16}px`, maxWidth: `${Math.max(300, geo.col2.x - 22)}px` }"
          :node="selectedNode"
          :libs="targetLibs"
          :all="mode === 'all'"
          @select="selectNode"
          @close="selectedNode = null"
        />
        <LibraryGraphCard
          v-else-if="selectedNode && !isAiNode(selectedNode)"
          ref="cardRef"
          class="lgv-card" :class="{ wide: mode === 'all' && detailOpen }"
          :style="{ top: `${cardTop}px`, maxHeight: `${canvasHeight - cardTop - 16}px` }"
          :node-key="selectedNode"
          :mode="mode"
          :all-libs="libs"
          :single-lib="singleLib"
          :selected-libs="targetLibs"
          :rows-by-key="rowsByKey"
          :summaries="summaries"
          :storage-by-key="storageByKey"
          :active-tasks="activeTasks"
          :open-disabled="openDisabled"
          :open-tip="openTip"
          :batch-busy="batchBusy"
          v-model:detail-open="detailOpen"
          v-model:limit-open="limitOpen"
          @close="selectedNode = null"
          @select-node="selectNode"
          @select-lib="emit('select-lib', $event)"
          @open-folder="emit('open-folder', $event)"
          @set-preview-mode="(m, ts) => emit('set-preview-mode', m, ts)"
          @batch-kind-fill="(k, ts) => emit('batch-kind-fill', k, ts)"
          @batch-kind-rebuild="(k, ts) => emit('batch-kind-rebuild', k, ts)"
          @batch-kind-delete="(k, ts, scope) => emit('batch-kind-delete', k, ts, scope)"
          @limit-saved="emit('limit-saved')"
        />
    </Transition>
    </div>

    <OrphanCacheRow v-if="mode === 'all'" ref="orphanRef" class="lgv-orphan"
      :files="otherCacheFiles ?? 0" :bytes="otherCacheBytes ?? 0"
      :has-active-task="hasActiveTask" :busy="batchBusy"
      @clean="emit('clean-other-cache')" />

  </div>
</template>

<script setup lang="ts">
import { isEnglish, ui } from '../../composables/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import LibraryGraphCard, { type CacheKind, type GraphNodeKey } from './LibraryGraphCard.vue'
import DuplicatesCard from './DuplicatesCard.vue'
import { dupViews } from '../../composables/duplicates'
import RecognitionCard from './RecognitionCard.vue'
import {
  aiTargetsFrom, aiWireStates, isAiNode, planAiWire,
  type AiNode, type AiPlan, type AiRow, type AiWire, type MainLines,
} from './aiWires'
import { useAi } from '../../composables/ai'
import type { AiTask } from '../../utils/aiApi'
import { taskNames } from '../ai/models'
import { AI_TASKS, featureOf, modelView, rowOf, serviceProblem, totalsOf } from '../ai/status'
import OrphanCacheRow from './OrphanCacheRow.vue'
import CacheTotal from './CacheTotal.vue'
import GraphLegend from './GraphLegend.vue'
import MaintHead from './MaintHead.vue'
import HelpTip from '../settings/HelpTip.vue'
import { usePageText } from '../page/pageText'
import { graphGeometry, scrollParentOf } from './graphLayout'
import {
  computeWireStates,
  isPreviewParentOff,
  isWireDisconnected,
  planConnect,
  planConnectPartial,
  planDisconnect,
  planLockedPress,
  planRewire,
  splitCubicBezier,
  validTargetsFrom,
  WIRE_BY_TARGET,
  type RememberedPreviewModes,
  type WirePlan,
  type WireState,
} from './graphWires'
import { batchPlan, blockedLabel, blockedNote, cacheBytesOf, kindState, previewSplitOf, type PreviewScope } from './libraryCachePlan'
import { placeTotals } from './placeTotals'
import LibraryStorageBar, { type StorageBarItem } from './LibraryStorageBar.vue'
import type { MaintRowSpec } from './LibraryMaintPanel.vue'
import type { TaskInfo } from '../../composables/tasks'
import type { StorageParts } from '../../composables/libraryStorage'
import { pathCompareKey } from '../../utils/folderPath'
import { formatBytes, formatSize, keyOf, nameOf, type CacheSpaceKey, type FeatureKey, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'

const props = defineProps<{
  mode: 'single' | 'all'
  libs: LibraryInfo[]
  singleLib: LibraryInfo | null
  rowsByKey: Partial<Record<string, MaintRowSpec>>
  summaries: Record<string, LibraryMaintSummary>
  storageByKey: Record<string, StorageParts>
  activeTasks: TaskInfo[]
  cacheReady: boolean
  waitText: string
  openDisabled?: boolean
  openTip?: string
  batchBusy?: boolean
  otherCacheBytes?: number
  otherCacheFiles?: number
  hasActiveTask?: boolean
  resetKey?: string | null
  rememberedPreviewModes?: RememberedPreviewModes
  /** 「原图」到「智能识别」的线连着哪些图库 */
  mainLines: MainLines
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select-lib', lib: LibraryInfo): void
  (e: 'open-folder', lib: LibraryInfo): void
  (e: 'wire-plan', plan: WirePlan): void
  (e: 'ai-wire', plan: Extract<AiPlan, { type: 'apply' }>, wire: { from?: AiNode; to?: AiNode }): void
  (e: 'wire-notice', message: string): void
  /** 改「扫描后更新」 */
  (e: 'dup-auto', libs: LibraryInfo[], on: boolean): void
  (e: 'set-preview-mode', mode: PreviewMode, targets: LibraryInfo[]): void
  (e: 'batch-kind-fill', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-rebuild', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-delete', kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', targets: LibraryInfo[], scope?: PreviewScope): void
  (e: 'clean-other-cache'): void
  (e: 'limit-saved'): void
}>()

/** dup 是「重复与相似」：原图到它的线就是「扫描后更新」，断开是手动更新，功能和结果都还在 */
type NodeKey = GraphNodeKey | AiNode | 'dup'
type TargetKey = Exclude<NodeKey, 'orig'>

const hint = computed(() => ui('点方框看详情，拖线上的圆点开启或关闭'))
const pageText = usePageText()

// ===== 全部图库模式下的范围选择器（默认全选） =====
const selectedKeys = ref<Set<string>>(new Set(props.libs.map(keyOf)))
const scopeOpen = ref(false)
const scopeBtnRef = ref<HTMLButtonElement>()
const scopePopRef = ref<HTMLElement>()
let stopScopeFloat: (() => void) | undefined

const scopeValueText = computed(() => {
  const n = selectedKeys.value.size
  const total = props.libs.length
  if (n === 0) return ui('未选择图库')
  if (n === total) return ui('全部 {0} 个图库', total)
  return ui('{0} / {1} 个图库', n, total)
})
const scopeLabelText = computed(() => ui('范围：{0}，点击切换选择的图库', scopeValueText.value))

async function placeScopePop() {
  const anchor = scopeBtnRef.value
  const pop = scopePopRef.value
  if (!anchor || !pop) return
  const { x, y } = await computePosition(anchor, pop, {
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [offset(5), flip({ padding: 10 }), shift({ padding: 10 })],
  })
  Object.assign(pop.style, { left: `${x}px`, top: `${y}px` })
}

watch(scopeOpen, async (v) => {
  stopScopeFloat?.()
  stopScopeFloat = undefined
  if (!v) return
  await nextTick()
  if (scopeBtnRef.value && scopePopRef.value) {
    stopScopeFloat = autoUpdate(scopeBtnRef.value, scopePopRef.value, placeScopePop)
  }
})

watch(
  () => props.libs.map(keyOf),
  (keys) => {
    const valid = new Set(keys)
    const next = new Set([...selectedKeys.value].filter((k) => valid.has(k)))
    selectedKeys.value = next.size === 0 && keys.length > 0 && props.mode === 'all' ? new Set(keys) : next
  },
)
watch(
  () => props.mode,
  (m) => {
    selectedNode.value = null
    scopeOpen.value = false
    if (m === 'all') selectedKeys.value = new Set(props.libs.map(keyOf))
  },
)
watch(() => props.resetKey, () => {
  selectedNode.value = null
})

function toggleChip(k: string) {
  const next = new Set(selectedKeys.value)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  selectedKeys.value = next
}
function selectAllScope() {
  selectedKeys.value = new Set(props.libs.map(keyOf))
}
function clearScope() {
  selectedKeys.value = new Set()
}

const selectedLibs = computed(() => props.libs.filter((l) => selectedKeys.value.has(keyOf(l))))
const targetLibs = computed(() => (props.mode === 'all' ? selectedLibs.value : props.singleLib ? [props.singleLib] : []))

// ===== 节点选中 & 容量条联动 =====
const selectedNode = ref<NodeKey | null>(null)
const hoverNodeKey = ref<NodeKey | null>(null)
const hoverBarKey = ref<CacheSpaceKey | null>(null)
const cardRef = ref<{ $el?: HTMLElement } | null>(null)

const detailOpen = ref(false)
const limitOpen = ref(false)

function toggleNode(k: NodeKey) {
  if (selectedNode.value === k) selectedNode.value = null
  else selectNode(k)
}

function selectNode(k: NodeKey) {
  selectedNode.value = k
  // 窗口矮时图比屏幕高，详情可能在屏幕外
  void nextTick(() => cardRef.value?.$el?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'instant' : 'smooth' }))
}

// ===== 图的大小：宽按图框，高按图框下面还剩多少 =====
const rootRef = ref<HTMLElement>()
const canvasRef = ref<HTMLElement>()
const orphanRef = ref<{ $el?: HTMLElement } | null>(null)
const size = ref({ width: 0, room: 0, big: false })
const geo = computed(() => graphGeometry(size.value.width, size.value.room, size.value.big))
/** 图框上下、左右的留白，和样式里的一致 */
const PAD_Y = 12
const PAD_X = 22
const canvasHeight = computed(() => geo.value.height + PAD_Y * 2)
const cardTop = computed(() => Math.round(PAD_Y + geo.value.orig.cy + geo.value.orig.h / 2 + 28 * geo.value.mark))
const mark = (x: number, y: number) => `translate(${x}, ${y}) scale(${geo.value.mark})`

const scroller = () => (props.mode === 'all' ? rootRef.value : scrollParentOf(rootRef.value?.parentElement ?? null)) ?? null

function measure() {
  const sc = scroller()
  const canvas = canvasRef.value
  if (!sc || !canvas) return
  const top = canvas.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop
  const below = parseFloat(getComputedStyle(sc).paddingBottom) + (orphanRef.value?.$el?.offsetHeight ? orphanRef.value.$el.offsetHeight + 14 : 0)
  const next = { width: canvas.clientWidth - PAD_X * 2, room: sc.clientHeight - top - below - PAD_Y * 2, big: window.innerWidth >= 1700 }
  const now = size.value
  if (next.width !== now.width || Math.abs(next.room - now.room) >= 1 || next.big !== now.big) size.value = next
}
let observer: ResizeObserver | null = null

// 节点对应空间条上的哪一段；原图、位置和地名不在条上
function barKeyOf(k: NodeKey | null): CacheSpaceKey | null {
  if (!k || k === 'orig' || k === 'gps' || k === 'geocode' || k === 'dup' || isAiNode(k)) return null
  return k === 'preview-eager' || k === 'preview-on-demand' ? 'preview' : k
}

const litKey = computed(() => barKeyOf(hoverNodeKey.value ?? hoverBarKey.value ?? selectedNode.value))

// ===== 分支高亮：悬停预览整条路径，点击钉住（再点同一个取消，点另一个切换） =====
// 每个节点的上一级；从「原图」到某节点的路径 = 该节点 + 所有祖先；连线以它指向的子节点命名
const PARENT: Record<NodeKey, NodeKey | null> = {
  orig: null,
  thumb: 'orig',
  heic: 'orig',
  preview: 'orig',
  'preview-eager': 'preview',
  'preview-on-demand': 'preview',
  gps: 'orig',
  'mini-thumb': 'thumb',
  thumbhash: 'thumb',
  geocode: 'gps',
  ai: 'orig',
  dup: 'orig',
  'facial-recognition': 'ai',
  clip: 'ai',
  ocr: 'ai',
}

function pathOf(k: NodeKey): Set<NodeKey> {
  const out = new Set<NodeKey>()
  for (let c: NodeKey | null = k; c; c = PARENT[c]) out.add(c)
  return out
}

// 悬停的节点（含从容量条反向悬停）
const hoverKey = computed<NodeKey | null>(() => hoverNodeKey.value ?? hoverBarKey.value)
const pinnedPath = computed(() => (selectedNode.value ? pathOf(selectedNode.value) : null))
// 钉住时悬停到别的分支：作为预览；悬停的就是钉住的节点则无需另外显示
const hoverPath = computed(() =>
  hoverKey.value && hoverKey.value !== selectedNode.value ? pathOf(hoverKey.value) : null,
)

type HlState = '' | 'on' | 'prev' | 'dim'
// on：当前生效的分支（钉住的，或没钉住时悬停的）；prev：钉住后悬停别处的临时预览；dim：其余压暗
/** 选中「智能识别」时，它下面的三项和连线一起亮着 */
const underPinned = (k: NodeKey) => selectedNode.value === 'ai' && k !== 'ai' && isAiNode(k)
function hlState(k: NodeKey): HlState {
  const pin = pinnedPath.value
  const hov = hoverPath.value
  if (!pin && !hov) return ''
  if (pin?.has(k)) return 'on'
  if (underPinned(k)) return ''
  if (!pin) return hov!.has(k) ? 'on' : 'dim'
  return hov?.has(k) ? 'prev' : 'dim'
}
const hlCls = (k: NodeKey) => (hlState(k) ? `hl-${hlState(k)}` : '')

function edgeCls(k: TargetKey) {
  const inPinned = !!pinnedPath.value?.has(k) || underPinned(k)
  const isDetaching = dragState.value?.mode === 'detach' && dragState.value.fromTarget === k
  return [
    hlCls(k),
    {
      'is-selected-route': inPinned,
      'is-detaching': isDetaching,
    },
  ]
}

function nodeCls(k: NodeKey) {
  const st = hlState(k)
  const endKey = selectedNode.value ?? hoverKey.value
  return [
    st ? `hl-${st}` : '',
    {
      'is-end': st === 'on' && endKey === k,
      'is-pinned': selectedNode.value === k,
      'is-prev-end': st === 'prev' && hoverKey.value === k,
    },
  ]
}

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const cx = (x1 + x2) / 2
  return `M${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`
}
const ringDash = (ratio: number, r: number) => {
  const c = 2 * Math.PI * r
  const v = Math.max(0.12, Math.min(1, ratio)) * c
  return `${v.toFixed(1)} ${c.toFixed(1)}`
}

// ===== 聚合统计 =====
type EdgeState = 'on' | 'off' | 'mixed'

function taskProgress(kind: TaskInfo['kind'], roots: Set<string | null>) {
  const rootKeys = new Set([...roots].map((r) => (r === null ? null : pathCompareKey(r))))
  const running = props.activeTasks.filter((t) => t.kind === kind && t.status === 'running' && rootKeys.has(t.target === null ? null : pathCompareKey(t.target)))
  if (!running.length) return { running: false, progress: 0 }
  let p = 0
  let n = 0
  for (const t of running) {
    if (t.total > 0) {
      p += Math.min(t.processed, t.total)
      n += t.total
    }
  }
  return { running: true, progress: n > 0 ? p / n : 0.28 }
}

const wireStates = computed(() => computeWireStates(targetLibs.value))

// ===== 智能识别：开关和进度来自 aiState，主线由上层记着 =====
const { state: ai } = useAi()
const aiRows = computed<AiRow[]>(() => targetLibs.value.flatMap((l) => {
  const on = new Set<AiTask>()
  const saved = new Set<AiTask>()
  let known = false
  for (const task of AI_TASKS) {
    const f = featureOf(ai.value, task)
    const row = f && rowOf(f, l)
    if (row) known = true
    if (row?.enabled) on.add(task)
    if (row?.saved) saved.add(task)
  }
  return known ? [{ key: keyOf(l), root: l.root, on, saved }] : []
}))
const noModel = computed(() => new Set(ai.value?.features.filter(modelView).map((f) => f.task)))
const aiWires = computed(() => aiWireStates(aiRows.value, props.mainLines))
const dups = computed(() => dupViews(targetLibs.value))
const dupWire = computed<AiWire>(() => {
  const total = dups.value.length
  const onCount = dups.value.filter((v) => v.auto).length
  const part = onCount > 0 && onCount < total
  return { visible: onCount > 0, onCount, total, showHalfBall: part, tailDashed: part, showBranchCount: false }
})
const dupNode = computed(() => {
  const list = dups.value
  const busy = list.filter((v) => v.task)
  const left = list.reduce((s, v) => s + v.left, 0)
  const sum = (k: 'processed' | 'total') => busy.reduce((s, v) => s + v.task![k], 0)
  const running = busy.some((v) => v.state === 'running')
  const byHand = list.length && !list.some((v) => v.auto) ? ui('手动更新') + ' · ' : ''
  const sub = running ? ui('正在核对 {0}%', Math.floor((sum('processed') / Math.max(1, sum('total'))) * 100)) : busy.length ? ui('排队中')
    : byHand + (!left ? ui('已完成') : !list.some(v => v.actionable) ? ui('等待搜图') : list.length === 1 ? list[0].short : ui('{0} 张未核对', left.toLocaleString()))
  return { sub, running, progress: sum('total') ? sum('processed') / sum('total') : 0, dot: !list.length ? null : !left ? 'ok' : list.some((v) => v.tone === 'warn') ? 'warn' : 'muted' }
})
const setDup = (on: boolean) => emit('dup-auto', targetLibs.value, on)
const wireOf = (k: TargetKey) => (k === 'dup' ? dupWire.value : isAiNode(k) ? aiWires.value[k] : wireStates.value[k])
const sourceOf = (k: TargetKey): NodeKey => (k === 'ai' || k === 'dup' ? 'orig' : isAiNode(k) ? 'ai' : WIRE_BY_TARGET[k].source)

/** 从某个输出圆点能连到哪些。detach 是拉开一条线后改连到同一处的另一个 */
function targetsFrom(source: NodeKey, detach?: TargetKey): TargetKey[] {
  if (source === 'ai') return aiTargetsFrom('ai', aiRows.value, props.mainLines).filter((k) => !detach || (k !== detach && !noModel.value.has(k as AiTask)))
  if (isAiNode(source) || source === 'dup' || detach === 'dup' || (detach && isAiNode(detach))) return []
  const own: TargetKey[] = validTargetsFrom(source, targetLibs.value, detach ? { excludeTarget: detach as GraphNodeKey } : undefined)
  return source === 'orig' && !detach ? [...own, ...(dups.value.some((v) => !v.auto) ? ['dup' as const] : []), ...aiTargetsFrom('orig', aiRows.value, props.mainLines)] : own
}

const previewParentOff = computed(() => isPreviewParentOff(wireStates.value))

function featureEdgeState(key: FeatureKey): EdgeState {
  const s = wireStates.value[key === 'mini-thumb' ? 'mini-thumb' : key === 'thumbhash' ? 'thumbhash' : key === 'heic' ? 'heic' : 'geocode'].state
  if (s === 'disconnected') return 'off'
  if (s === 'partial') return 'mixed'
  return 'on'
}

const agg = computed(() => {
  const ts = targetLibs.value
  const rootSet = new Set<string | null>(ts.map((l) => l.root))
  let photos = 0
  let origBytes = 0
  let gpsCount = 0
  let thumbBytes = 0
  let miniBytes = 0
  let hashBytes = 0
  let heicBytes = 0
  let pvBytes = 0

  for (const l of ts) {
    const k = keyOf(l)
    const s = props.summaries[k]
    const st = props.storageByKey[k]
    photos += l.photoCount
    origBytes += l.totalSize
    gpsCount += l.gpsCount
    if (s) {
      hashBytes += s.thumbhashBytes
    }
    if (st) {
      thumbBytes += st.thumbs.bytes
      miniBytes += st.miniThumbs.bytes
      heicBytes += st.previews.bytes
    }
    pvBytes += cacheBytesOf('preview', l, props.summaries, props.storageByKey)
  }

  const { named: namedGroups, groups: placeGroups } = placeTotals(ts)

  // 各类「已完成 X / 总数」：和卡片顶部、补齐按钮、批量表共用 libraryCachePlan 的同一份计划，只算会生成的图库
  const plan = batchPlan(ts, props.summaries)
  const pk = (k: CacheKind) => plan.kinds.find((x) => x.key === k)!
  const thumb = pk('thumb')
  const mini = pk('mini-thumb')
  const hash = pk('thumbhash')
  const heic = pk('heic')
  const pvSplit = previewSplitOf(ts, props.summaries, props.storageByKey)

  const miniState = featureEdgeState('mini-thumb')
  const hashState = featureEdgeState('thumbhash')
  const heicState = featureEdgeState('heic')
  const geoState = featureEdgeState('geocode')
  const pvState = wireStates.value.preview.state
  const pvOff = previewParentOff.value

  const gpsPctVal = photos && gpsCount ? Math.floor((gpsCount * 1000) / photos) / 10 : 0
  const gpsPct = gpsPctVal === 0 && gpsCount > 0 ? '<0.1' : String(gpsPctVal)

  const dotOf = (state: EdgeState, done: number, total: number) => {
    if (state === 'off') return 'off'
    if (total === 0) return 'muted'
    return done >= total ? 'ok' : 'warn'
  }
  // 缓存节点的圆点和进度文字：都从同一份计划取，补齐不了的（缺原图 / 缺缩略图）不标黄
  const cacheDot = (state: EdgeState, p: typeof thumb) => {
    if (state === 'off') return 'off'
    if (p.total === 0) return 'muted'
    const s = kindState(p)
    return s === 'gap' ? 'warn' : s === 'done' ? 'ok' : 'muted'
  }
  const progress = (p: typeof thumb, gap = ui('差 {0}', p.fill.toLocaleString())) => {
    const s = kindState(p)
    if (s === 'counting') return p.busy ?? ui('统计中…')
    if (s === 'gap') return gap
    return s === 'blocked' ? `${blockedLabel(p.key)} ${p.blocked.toLocaleString()}` : ui('已完成')
  }

  return {
    photos,
    origBytes,
    gpsPct,
    scan: taskProgress('scan', rootSet),
    thumb: {
      bytes: thumbBytes,
      ...taskProgress('thumb', rootSet),
      dotTone: cacheDot('on', thumb),
      desc: thumb.busy ?? `${formatBytes(thumbBytes)} · ${thumb.total === 0 ? ui('无照片') : progress(thumb)}`,
    },
    mini: {
      state: miniState,
      bytes: miniBytes,
      ...taskProgress('mini-thumb', rootSet),
      dotTone: cacheDot(miniState, mini),
      desc: miniState === 'off'
        ? ui('已关闭')
        : mini.busy ?? `${formatBytes(miniBytes)} · ${mini.total === 0 ? ui('无照片') : progress(mini)}`,
    },
    hash: {
      state: hashState,
      bytes: hashBytes,
      ...taskProgress('thumbhash', rootSet),
      dotTone: cacheDot(hashState, hash),
      desc: hashState === 'off'
        ? ui('已关闭')
        : hash.busy ?? `${formatBytes(hashBytes)} · ${hash.total === 0 ? ui('无照片') : progress(hash)}`,
    },
    heic: {
      state: heicState,
      bytes: heicBytes,
      ...taskProgress('heic', rootSet),
      dotTone: cacheDot(heicState, heic),
      desc: heicState === 'off'
        ? ui('已关闭')
        : heic.total === 0
          ? ui('无 HEIC 照片')
          : heic.busy ?? `${formatBytes(heicBytes)} · ${progress(heic, `${heic.done}/${heic.total}`)}`,
    },
    preview: {
      state: pvState,
      /** 顶部「缓存 xx MB」与容量条用含已关闭图库的全部字节；节点与卡片用常驻+按需之和 */
      bytes: pvBytes,
      branchBytes: pvSplit.totalBytes,
      activeCount: pvSplit.activeCount,
      ...taskProgress('preview', rootSet),
      dotTone: null,
      desc: pvOff
        ? ui('已关闭')
        : ui('{0} · {1} 个图库', formatBytes(pvSplit.totalBytes), pvSplit.activeCount),
    },
    pvEager: {
      empty: pvSplit.eagerLibs.length === 0,
      count: pvSplit.eagerLibs.length,
      bytes: pvSplit.eagerBytes,
      done: pvSplit.eagerDone,
      total: pvSplit.eagerTotal,
      gapLibs: pvSplit.eagerGapLibs,
      dotTone: pvOff || pvSplit.eagerLibs.length === 0 ? null : pvSplit.eagerGapLibs > 0 ? 'warn' : 'ok',
      desc: pvOff
        ? '—'
        : pvSplit.eagerLibs.length === 0
          ? ui('暂无图库')
          : pvSplit.eagerBusy ?? `${formatBytes(pvSplit.eagerBytes)} · ${pvSplit.eagerCounting ? ui('统计中…') : `${pvSplit.eagerDone.toLocaleString()}/${pvSplit.eagerTotal.toLocaleString()}${blockedNote('preview', pvSplit.eagerBlocked)}`}`,
    },
    pvOnDemand: {
      empty: pvSplit.onDemandLibs.length === 0,
      count: pvSplit.onDemandLibs.length,
      bytes: pvSplit.onDemandBytes,
      done: pvSplit.onDemandDone,
      dotTone: pvOff || pvSplit.onDemandLibs.length === 0 ? null : 'ok',
      desc: pvOff
        ? '—'
        : pvSplit.onDemandLibs.length === 0
          ? ui('暂无图库')
          : pvSplit.onDemandBusy ?? `${formatBytes(pvSplit.onDemandBytes)} · ${pvSplit.onDemandCounting ? ui('统计中…') : ui('{0} 张', pvSplit.onDemandDone.toLocaleString())}`,
    },
    geo: {
      state: geoState,
      ...taskProgress('geocode', rootSet),
      dotTone: dotOf(geoState, namedGroups, placeGroups),
      desc: geoState === 'off'
        ? ui('已关闭')
        : placeGroups === 0
          ? ui('无 GPS 地点')
          : ui('已有 {0}/{1}', namedGroups, placeGroups),
    },
  }
})

// ===== 连线与节点数据（模板用 v-for 渲染，高亮状态与拖线状态共用 wireStates） =====
type EdgeSpec = {
  key: TargetKey
  accent: string
  x1: number
  y1: number
  x2: number
  y2: number
  running: boolean
  wire: WireState | AiWire
  split: { first: string; second: string; point: { x: number; y: number } } | null
}

/** 三项合起来的情况，范围和其他方块一致 */
const aiNodes = computed(() => AI_TASKS.map((task) => {
  const f = featureOf(ai.value, task)
  const rows = f ? targetLibs.value.flatMap((l) => rowOf(f, l) ?? []) : []
  const none = f && modelView(f)
  const t = f && totalsOf(f, rows)
  const n = (x: number) => x.toLocaleString()
  const sub = !f || !t ? ui('加载中…') : none ? none.text : !t.on ? ui('已关闭')
    : !t.left ? (t.failed ? ui('{0} 张失败', n(t.failed)) : ui('已识别 {0} 张', n(t.analysed)))
      : rows.some((l) => l.state === 'waiting') && serviceProblem(f) ? serviceProblem(f)
      : `${t.running ? ui('正在识别') : ui('已识别')} ${n(t.analysed)} / ${n(t.photos)}`
  return {
    task, sub, off: !t?.on, running: !!t?.running, progress: t?.photos ? t.analysed / t.photos : 0,
    tone: !t?.on ? 'off' : t.left || t.failed ? 'warn' : 'ok',
  }
}))

const allEdges = computed<EdgeSpec[]>(() => {
  const a = agg.value
  const mk = (
    key: TargetKey,
    accent: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    running: boolean,
  ): EdgeSpec => {
    const wire = wireOf(key)
    const needSplit = wire.showHalfBall || wire.showBranchCount
    return {
      key,
      accent,
      x1,
      y1,
      x2,
      y2,
      running,
      wire,
      split: needSplit ? splitCubicBezier(x1, y1, x2, y2, key === 'dup' ? 0.86 : isAiNode(key) ? 0.72 : 0.5) : null,
    }
  }
  const { orig, col2, col3, row } = geo.value
  return [
    mk('thumb', 'sc-thumb', orig.r, orig.cy, col2.x, row(1), a.thumb.running),
    mk('heic', 'sc-heic', orig.r, orig.cy, col2.x, row(2), a.heic.running),
    mk('preview', 'sc-preview', orig.r, orig.cy, col2.x, row(3), a.preview.running),
    mk('preview-eager', 'sc-preview', col2.r, row(3), col3.x, row(2.5), a.preview.running && !a.pvEager.empty),
    mk('preview-on-demand', 'sc-preview', col2.r, row(3), col3.x, row(3.5), false),
    mk('gps', 'sc-gps', orig.r, orig.cy, col2.x, row(4.5), false),
    mk('mini-thumb', 'sc-mini', col2.r, row(1), col3.x, row(0.5), a.mini.running),
    mk('thumbhash', 'sc-hash', col2.r, row(1), col3.x, row(1.5), a.hash.running),
    mk('geocode', 'sc-info', col2.r, row(4.5), col3.x, row(4.5), a.geo.running),
    mk('dup', 'sc-dup', orig.r, orig.cy, col2.x, row(5.5), dupNode.value.running),
    mk('ai', 'sc-info', orig.r, orig.cy, col2.x, row(6.5), aiNodes.value.some((n) => n.running)),
    // 三项挨得近，半圆放在靠近方块的地方，不会叠在一起
    ...aiNodes.value.map((n, i) => mk(n.task, 'sc-info', col2.r, row(6.5), col3.x, row(5.5 + i), n.running)),
  ]
})

const visibleEdges = computed(() => allEdges.value.filter((e) => e.wire.visible))
const halfBallEdges = computed(() => allEdges.value.filter((e) => e.wire.visible && e.wire.showHalfBall && e.split))
const branchLabelEdges = computed(() => allEdges.value.filter((e) => e.wire.visible && e.wire.showBranchCount && e.split))

type NodeSpec = {
  key: NodeKey
  accent: string
  x: number
  y: number
  w: number
  h: number
  cy: number
  r: number
  dotR: number
  title: string
  sub: string
  aria: string
  off: boolean
  /** 没连线、只能手动更新：虚线框，但不压暗 */
  manual?: boolean
  ring: { on: boolean; progress: number }
  dot: string | null
}

const aiSub = computed(() => {
  const on = aiNodes.value.filter((n) => !n.off).length
  return !ai.value ? ui('加载中…') : on ? ui('已开启 {0} / 3 项', on) : ui('已关闭')
})

const nodes = computed<NodeSpec[]>(() => {
  const a = agg.value
  const ws = wireStates.value
  const { orig, col2, col3, row, mark: k } = geo.value
  const at = (col: typeof col2, n: number) => ({ ...col, y: row(n) - col.h / 2, cy: row(n), dotR: 4.2 * k })
  return [
    {
      key: 'orig', accent: 'sc-orig', ...orig, y: orig.cy - orig.h / 2, dotR: 4.5 * k,
      title: ui('原图'), sub: ui('{0} · {1} 张', formatSize(a.origBytes), a.photos.toLocaleString()),
      aria: ui('原图：点击查看详情与扫描'), off: false, ring: { on: a.scan.running, progress: a.scan.progress }, dot: null,
    },
    {
      key: 'thumb', accent: 'sc-thumb', ...at(col2, 1), title: ui('缩略图'), sub: a.thumb.desc,
      aria: ui('缩略图：点击管理文件'), off: false, ring: { on: a.thumb.running, progress: a.thumb.progress }, dot: a.thumb.dotTone,
    },
    {
      key: 'heic', accent: 'sc-heic', ...at(col2, 2), title: ui('HEIC 转换'), sub: a.heic.desc,
      aria: ui('HEIC 转换：点击管理文件'), off: isWireDisconnected('heic', ws), ring: { on: a.heic.running, progress: a.heic.progress }, dot: a.heic.dotTone,
    },
    {
      key: 'preview', accent: 'sc-preview', ...at(col2, 3), title: ui('高像素预览'), sub: a.preview.desc,
      aria: ui('高像素预览：点击管理文件'), off: isWireDisconnected('preview', ws), ring: { on: a.preview.running, progress: a.preview.progress }, dot: null,
    },
    {
      key: 'preview-eager', accent: 'sc-preview', ...at(col3, 2.5), title: ui('常驻'), sub: a.pvEager.desc,
      aria: ui('常驻高像素预览：点击管理常驻图库'), off: isWireDisconnected('preview-eager', ws), ring: { on: a.preview.running && !a.pvEager.empty, progress: a.preview.progress }, dot: a.pvEager.dotTone,
    },
    {
      key: 'preview-on-demand', accent: 'sc-preview', ...at(col3, 3.5), title: ui('按需'), sub: a.pvOnDemand.desc,
      aria: ui('按需高像素预览：点击管理按需图库与缓存上限'), off: isWireDisconnected('preview-on-demand', ws), ring: { on: false, progress: 0 }, dot: a.pvOnDemand.dotTone,
    },
    {
      key: 'gps', accent: 'sc-gps', ...at(col2, 4.5), title: ui('位置 GPS'), sub: ui('带 GPS {0}%', a.gpsPct),
      aria: ui('位置 GPS：点击查看详情'), off: false, ring: { on: false, progress: 0 }, dot: null,
    },
    {
      key: 'mini-thumb', accent: 'sc-mini', ...at(col3, 0.5), title: ui('迷你缩略图'), sub: a.mini.desc,
      aria: ui('迷你缩略图：点击管理文件'), off: isWireDisconnected('mini-thumb', ws), ring: { on: a.mini.running, progress: a.mini.progress }, dot: a.mini.dotTone,
    },
    {
      key: 'thumbhash', accent: 'sc-hash', ...at(col3, 1.5), title: ui('占位图'), sub: a.hash.desc,
      aria: ui('占位图：点击管理文件'), off: isWireDisconnected('thumbhash', ws), ring: { on: a.hash.running, progress: a.hash.progress }, dot: a.hash.dotTone,
    },
    {
      key: 'geocode', accent: 'sc-info', ...at(col3, 4.5), title: ui('地名'), sub: a.geo.desc,
      aria: ui('地名：点击管理查询'), off: isWireDisconnected('geocode', ws), ring: { on: a.geo.running, progress: a.geo.progress }, dot: a.geo.dotTone,
    },
    {
      key: 'dup', accent: 'sc-dup', ...at(col2, 5.5), title: ui('重复与相似'), sub: dupNode.value.sub,
      aria: dupWire.value.visible ? ui('重复与相似，{0}，扫描后更新', dupNode.value.sub) : ui('重复与相似，{0}', dupNode.value.sub), off: false, manual: !dupWire.value.visible,
      ring: { on: dupNode.value.running, progress: dupNode.value.progress }, dot: dupNode.value.dot,
    },
    {
      key: 'ai', accent: 'sc-info', ...at(col2, 6.5), title: ui('智能识别'), sub: aiSub.value,
      aria: `${ui('智能识别')}${isEnglish.value ? ', ' : '，'}${aiSub.value}`, off: aiNodes.value.every((n) => n.off), ring: { on: false, progress: 0 }, dot: null,
    },
    ...aiNodes.value.map((n, i) => ({
      key: n.task, accent: 'sc-info', ...at(col3, 5.5 + i), title: ui(taskNames[n.task]), sub: n.sub,
      aria: `${ui(taskNames[n.task])}${isEnglish.value ? ', ' : '，'}${n.sub}`, off: n.off, ring: { on: n.running, progress: n.progress }, dot: n.tone,
    })),
  ]
})

const nodeByKey = computed<Record<NodeKey, NodeSpec>>(() =>
  Object.fromEntries(nodes.value.map((n) => [n.key, n])) as Record<NodeKey, NodeSpec>,
)
const nodeTitleOf = (k: NodeKey) => nodeByKey.value[k]?.title ?? k

// 端口圆点坐标
type OutputPort = { key: NodeKey; x: number; y: number; disabled: boolean }
const outputPorts = computed<OutputPort[]>(() => {
  const byKey = nodeByKey.value
  const list: NodeKey[] = ['orig', 'thumb', 'preview', 'gps', 'ai']
  return list.map((k) => {
    const n = byKey[k]
    const disabled = k === 'preview' ? previewParentOff.value : k === 'ai' && !aiRows.value.length
    return { key: k, x: n.r, y: n.cy, disabled: disabled || !targetLibs.value.length }
  })
})

type InputPort = {
  key: TargetKey
  x: number
  y: number
  locked: boolean
  connected: boolean
}
const inputPorts = computed<InputPort[]>(() => {
  const byKey = nodeByKey.value
  const ws = wireStates.value
  const list: TargetKey[] = [
    'thumb', 'heic', 'preview', 'gps', 'mini-thumb', 'thumbhash', 'geocode', 'preview-eager', 'preview-on-demand',
    'dup', 'ai', ...AI_TASKS,
  ]
  return list.map((k) => {
    const n = byKey[k]
    const state = k === 'dup' || isAiNode(k) ? (wireOf(k).visible ? 'connected' : 'disconnected') : ws[k].state
    return {
      key: k,
      x: n.x,
      y: n.cy,
      locked: state === 'locked',
      connected: state === 'connected' || state === 'partial',
    }
  })
})

const totalCacheBytes = computed(
  () => agg.value.thumb.bytes + agg.value.mini.bytes + agg.value.hash.bytes + agg.value.heic.bytes + agg.value.preview.bytes,
)

const barItems = computed<StorageBarItem[]>(() => {
  const { thumb, mini, hash, heic, preview } = agg.value
  return [
    { key: 'thumb', label: ui('缩略图'), tone: 'sc-thumb', bytes: thumb.bytes, running: thumb.running },
    { key: 'mini-thumb', label: ui('迷你缩略图'), tone: 'sc-mini', bytes: mini.bytes, running: mini.running },
    { key: 'thumbhash', label: ui('占位图'), tone: 'sc-hash', bytes: hash.bytes, running: hash.running },
    { key: 'heic', label: ui('HEIC 转换'), tone: 'sc-heic', bytes: heic.bytes, running: heic.running },
    { key: 'preview', label: ui('高像素预览'), tone: 'sc-preview', bytes: preview.bytes, running: preview.running },
  ]
})

// ===== Pointer Events 拖线交互（鼠标与触屏通用） =====
const svgRef = ref<SVGSVGElement>()
const reducedMotion = () =>
  document.documentElement.dataset.motion === 'low' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

type DragState = {
  mode: 'connect' | 'detach' | 'partial'
  source: NodeKey
  fromTarget?: TargetKey
  fromX: number
  fromY: number
  curX: number
  curY: number
  snapTarget: TargetKey | null
  pointerId: number
}
const dragState = ref<DragState | null>(null)
const retractWire = ref<{ x1: number; y1: number; x2: number; y2: number } | null>(null)
let retractRaf = 0
let lastSnapTarget: TargetKey | null = null
const snapFlashOn = ref(false)
let snapFlashTimer: ReturnType<typeof setTimeout> | null = null
const shakingNode = ref<NodeKey | null>(null)
let shakeTimer: ReturnType<typeof setTimeout> | null = null
let suppressNextNodeClick = false

const dragTargets = computed<Set<TargetKey>>(() => {
  const d = dragState.value
  if (!d) return new Set()
  if (d.mode === 'partial' && d.fromTarget) return new Set([d.fromTarget])
  return new Set(targetsFrom(d.source, d.mode === 'detach' ? d.fromTarget : undefined))
})

const activeWirePath = computed(() => {
  const d = dragState.value
  if (d) {
    if (d.snapTarget) {
      const tn = nodeByKey.value[d.snapTarget]
      return curve(d.fromX, d.fromY, tn.x, tn.cy)
    }
    return curve(d.fromX, d.fromY, d.curX, d.curY)
  }
  const r = retractWire.value
  if (r) return curve(r.x1, r.y1, r.x2, r.y2)
  return ''
})

function cancelRetract() {
  if (retractRaf) cancelAnimationFrame(retractRaf)
  retractRaf = 0
  retractWire.value = null
}

function startRetract(x1: number, y1: number, x2: number, y2: number) {
  cancelRetract()
  if (reducedMotion() || (Math.abs(x2 - x1) < 1 && Math.abs(y2 - y1) < 1)) return
  const t0 = performance.now()
  const duration = 180
  retractWire.value = { x1, y1, x2, y2 }
  const step = (now: number) => {
    const p = Math.min(1, (now - t0) / duration)
    const eased = 1 - Math.pow(1 - p, 3)
    retractWire.value = {
      x1,
      y1,
      x2: x2 + (x1 - x2) * eased,
      y2: y2 + (y1 - y2) * eased,
    }
    if (p < 1) retractRaf = requestAnimationFrame(step)
    else cancelRetract()
  }
  retractRaf = requestAnimationFrame(step)
}

function triggerShake(nodeKey: NodeKey) {
  if (shakeTimer) clearTimeout(shakeTimer)
  shakeTimer = null
  if (reducedMotion()) return
  shakingNode.value = null
  void nextTick(() => {
    shakingNode.value = nodeKey
    shakeTimer = setTimeout(() => {
      shakingNode.value = null
    }, 360)
  })
}

function triggerSnapFlash() {
  if (reducedMotion()) return
  if (snapFlashTimer) clearTimeout(snapFlashTimer)
  snapFlashOn.value = false
  void nextTick(() => {
    snapFlashOn.value = true
    snapFlashTimer = setTimeout(() => {
      snapFlashOn.value = false
    }, 200)
  })
}

function svgPoint(clientX: number, clientY: number): { x: number; y: number } {
  const svg = svgRef.value
  if (!svg) return { x: 0, y: 0 }
  const ctm = svg.getScreenCTM()
  if (!ctm) return { x: 0, y: 0 }
  const pt = svg.createSVGPoint()
  pt.x = clientX
  pt.y = clientY
  const res = pt.matrixTransform(ctm.inverse())
  return { x: res.x, y: res.y }
}

const NODE_HIT_PAD = 14
const PORT_HIT_R = 28

function hitTestTarget(
  vx: number,
  vy: number,
  candidates: Set<TargetKey>,
  allowKey?: TargetKey,
): TargetKey | null {
  let best: TargetKey | null = null
  let bestDist = Infinity
  const keys = allowKey ? [...candidates, allowKey] : [...candidates]
  for (const k of keys) {
    const n = nodeByKey.value[k]
    const dx = vx - n.x
    const dy = vy - n.cy
    const portDist = Math.hypot(dx, dy)
    const inBox =
      vx >= n.x - NODE_HIT_PAD &&
      vx <= n.x + n.w + NODE_HIT_PAD &&
      vy >= n.y - NODE_HIT_PAD &&
      vy <= n.y + n.h + NODE_HIT_PAD
    if (portDist <= PORT_HIT_R || inBox) {
      if (portDist < bestDist) {
        bestDist = portDist
        best = k
      }
    }
  }
  return best
}

function emitPlan(plan: WirePlan) {
  if (plan.type === 'noop') return
  if (plan.type === 'blocked') {
    if (plan.shakeNode) triggerShake(plan.shakeNode)
    emit('wire-plan', plan)
    return
  }
  emit('wire-plan', plan)
}

/** 智能识别的线：连上、拉断或改连 */
function runAiWire(wire: { from?: AiNode; to?: AiNode }) {
  const plan = planAiWire(wire, aiRows.value, props.mainLines, noModel.value)
  if (plan.type === 'open') selectNode(plan.task)
  else emit('ai-wire', plan, wire)
}

function startOutputDrag(e: PointerEvent, port: OutputPort) {
  if (port.disabled || props.batchBusy) return
  if (!targetsFrom(port.key).length) return
  cancelRetract()
  const pt = svgPoint(e.clientX, e.clientY)
  lastSnapTarget = null
  dragState.value = {
    mode: 'connect',
    source: port.key,
    fromX: port.x,
    fromY: port.y,
    curX: pt.x,
    curY: pt.y,
    snapTarget: null,
    pointerId: e.pointerId,
  }
  svgRef.value?.setPointerCapture?.(e.pointerId)
}

function startPartialDrag(e: PointerEvent, edge: EdgeSpec) {
  if (props.batchBusy || !edge.split) return
  cancelRetract()
  const pt = svgPoint(e.clientX, e.clientY)
  lastSnapTarget = null
  dragState.value = {
    mode: 'partial',
    source: sourceOf(edge.key),
    fromTarget: edge.key,
    fromX: edge.split.point.x,
    fromY: edge.split.point.y,
    curX: pt.x,
    curY: pt.y,
    snapTarget: null,
    pointerId: e.pointerId,
  }
  svgRef.value?.setPointerCapture?.(e.pointerId)
}

function onInputPortPointerDown(e: PointerEvent, port: InputPort) {
  if (props.batchBusy) return
  if (port.locked) {
    emitPlan(planLockedPress(port.key as GraphNodeKey))
    return
  }
  if (!port.connected) return
  const source = sourceOf(port.key)
  const srcNode = nodeByKey.value[source]
  cancelRetract()
  const pt = svgPoint(e.clientX, e.clientY)
  lastSnapTarget = port.key
  dragState.value = {
    mode: 'detach',
    source,
    fromTarget: port.key,
    fromX: srcNode.r,
    fromY: srcNode.cy,
    curX: pt.x,
    curY: pt.y,
    snapTarget: port.key,
    pointerId: e.pointerId,
  }
  svgRef.value?.setPointerCapture?.(e.pointerId)
}

function onSvgPointerMove(e: PointerEvent) {
  const d = dragState.value
  if (!d || e.pointerId !== d.pointerId) return
  const pt = svgPoint(e.clientX, e.clientY)
  const snap = hitTestTarget(
    pt.x,
    pt.y,
    dragTargets.value,
    d.mode === 'detach' ? d.fromTarget : undefined,
  )
  d.curX = pt.x
  d.curY = pt.y
  d.snapTarget = snap
  if (snap && snap !== lastSnapTarget) {
    triggerSnapFlash()
  }
  lastSnapTarget = snap
}

function finishDrag(e: PointerEvent, cancelled = false) {
  const d = dragState.value
  if (!d || e.pointerId !== d.pointerId) return
  try {
    svgRef.value?.releasePointerCapture?.(e.pointerId)
  } catch { /* ignore */ }
  const endPt = d.snapTarget
    ? { x: nodeByKey.value[d.snapTarget].x, y: nodeByKey.value[d.snapTarget].cy }
    : { x: d.curX, y: d.curY }
  dragState.value = null
  lastSnapTarget = null
  suppressNextNodeClick = true
  setTimeout(() => {
    suppressNextNodeClick = false
  }, 60)

  if (cancelled) {
    startRetract(d.fromX, d.fromY, endPt.x, endPt.y)
    return
  }

  const memory = props.rememberedPreviewModes ?? {}

  if (d.mode === 'connect') {
    if (!d.snapTarget) {
      startRetract(d.fromX, d.fromY, endPt.x, endPt.y)
      return
    }
    if (d.snapTarget === 'dup') return setDup(true)
    if (isAiNode(d.snapTarget)) return runAiWire({ to: d.snapTarget })
    emitPlan(planConnect(d.source as GraphNodeKey, d.snapTarget, targetLibs.value, memory))
    return
  }

  if (d.mode === 'partial') {
    if (!d.snapTarget || d.snapTarget !== d.fromTarget) {
      startRetract(d.fromX, d.fromY, endPt.x, endPt.y)
      return
    }
    if (d.fromTarget === 'dup') return setDup(true)
    if (isAiNode(d.fromTarget)) return runAiWire({ to: d.fromTarget })
    emitPlan(planConnectPartial(d.fromTarget, targetLibs.value, memory))
    return
  }

  if (d.mode === 'detach' && d.fromTarget) {
    if (d.snapTarget === d.fromTarget) {
      // 松手回到原目标：什么都不改
      return
    }
    if (d.fromTarget === 'dup') {
      startRetract(d.fromX, d.fromY, endPt.x, endPt.y)
      return setDup(false)
    }
    if (isAiNode(d.fromTarget)) {
      if (!d.snapTarget) startRetract(d.fromX, d.fromY, endPt.x, endPt.y)
      return runAiWire({ from: d.fromTarget, to: d.snapTarget as AiNode ?? undefined })
    }
    if (d.snapTarget && d.snapTarget !== 'dup' && !isAiNode(d.snapTarget)) {
      // 改连到同一源节点的另一个可连目标
      emitPlan(planRewire(d.fromTarget, d.snapTarget, targetLibs.value, memory))
      return
    }
    // 松手在空白处：缩回并关闭
    const plan = planDisconnect(d.fromTarget, targetLibs.value)
    startRetract(d.fromX, d.fromY, endPt.x, endPt.y)
    emitPlan(plan)
  }
}

function onSvgPointerUp(e: PointerEvent) {
  finishDrag(e, false)
}
function onSvgPointerCancel(e: PointerEvent) {
  finishDrag(e, true)
}

function onNodeClick(k: NodeKey) {
  if (suppressNextNodeClick) return
  toggleNode(k)
}

function onDocPointer(e: PointerEvent) {
  const t = e.target as Node
  if (scopeOpen.value && !scopeBtnRef.value?.contains(t) && !scopePopRef.value?.contains(t)) scopeOpen.value = false
}

function onDocKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (dragState.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    const d = dragState.value
    dragState.value = null
    lastSnapTarget = null
    startRetract(d.fromX, d.fromY, d.curX, d.curY)
  } else if (scopeOpen.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    scopeOpen.value = false
    scopeBtnRef.value?.focus()
  } else if (selectedNode.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    selectedNode.value = null
  }
}

/** 从别处点过来：打开这一项的卡片 */
defineExpose({ showRecognition: (task?: AiTask) => { selectNode(task ?? 'ai'); return true } })

onMounted(() => {
  measure()
  observer = new ResizeObserver(measure)
  // 滚动区的大小，以及图上面各块的高度
  const sc = scroller()
  if (sc) for (const el of [sc, ...sc.children]) observer.observe(el)
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey, true)
})
onBeforeUnmount(() => {
  cancelRetract()
  observer?.disconnect()
  if (shakeTimer) clearTimeout(shakeTimer)
  if (snapFlashTimer) clearTimeout(snapFlashTimer)
  stopScopeFloat?.()
  document.removeEventListener('pointerdown', onDocPointer)
  document.removeEventListener('keydown', onDocKey, true)
})
</script>

<style scoped src="./spaceTones.css"></style>
<style scoped>
.lgv.is-all {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 26px 36px 20px;
  box-sizing: border-box;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

/* 全部图库头部：标题、合计、范围、图例在同一行 */
.lgv-all-head {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 20px;
  min-height: 34px;
  margin-bottom: 14px;
}

.lgv-all-top {
  display: flex;
  align-items: center;
  gap: 14px;
}

.lgv-back {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.lgv-back:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.lgv-back:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgv-all-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.lgv-all-sub {
  margin: 0;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

/* 范围选择器（低调单行下拉按钮） */
.lgv-scope-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: var(--sd-ctl-h);
  padding: 0 12px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.lgv-scope-btn:hover,
.lgv-scope-btn.open {
  background: var(--ui-bg-accented);
  border-color: color-mix(in srgb, var(--ui-text-muted) 65%, transparent);
}

.lgv-scope-btn:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgv-scope-k {
  color: var(--ui-text-muted);
}

.lgv-scope-v {
  font-variant-numeric: tabular-nums;
}

.lgv-scope-caret {
  margin-left: 4px;
  color: var(--ui-text-muted);
  transition: transform 0.15s ease;
}

.lgv-scope-caret.open {
  transform: rotate(180deg);
}

/* 空间条 */
.lgv-cap-wrap {
  margin-bottom: 10px;
  flex-shrink: 0;
}

.lgv-cap-total {
  display: block;
  margin-bottom: 8px;
}

.lgv-stage {
  position: relative;
  flex-shrink: 0;
}

/* 关系树画布。宽度不够时三列先靠拢，再窄就在框内横向滚动 */
.lgv-canvas {
  min-height: 460px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--ui-bg-accented) 48%, var(--ui-bg));
  padding: 12px 22px;
  box-sizing: border-box;
  overflow-x: auto;
  scrollbar-width: thin;
}

html.dark .lgv-canvas {
  background: #181818;
}

/* 详情 */
.lgv-card {
  position: absolute;
  left: 27px;
  z-index: 5;
  box-sizing: border-box;
  width: min(465px, calc(100% - 54px));
  overflow-y: auto;
  scrollbar-width: thin;
}

.lgv-card.wide {
  width: min(760px, calc(100% - 54px));
}

.lgv-card-enter-active,
.lgv-card-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.lgv-card-enter-from,
.lgv-card-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

.lgv-canvas.is-dragging {
  user-select: none;
  cursor: grabbing;
}

.lgv-svg {
  display: block;
  overflow: visible;
}

/* 连线（不响应点击） */
.lgv-edge {
  fill: none;
  stroke: color-mix(in srgb, var(--ui-text-muted) 65%, transparent);
  stroke-width: 1.5;
  pointer-events: none;
  transition: stroke 0.18s ease, stroke-width 0.18s ease, opacity 0.18s ease;
}

.lgv-edge.is-partial-tail {
  stroke-dasharray: 5 4;
}

.lgv-edge.is-detaching {
  opacity: 0.22 !important;
}

/* 分支高亮：悬停预览 */
.lgv-edge.hl-on {
  stroke: var(--sc);
  stroke-width: 2.2;
}

.lgv-edge.hl-prev {
  stroke: color-mix(in srgb, var(--sc) 62%, transparent);
  stroke-width: 2;
}

.lgv-edge.hl-dim {
  opacity: 0.22;
}

/* 选中节点的整条路线：橙色高亮 + 缓慢流动的虚线动画 */
.lgv-edge.is-selected-route {
  stroke: #e59a24;
  stroke-width: 2.4;
  stroke-dasharray: 7 5;
  animation: lgv-flow 1.2s linear infinite;
}

@keyframes lgv-flow {
  to { stroke-dashoffset: -12; }
}

.lgv-edge.run {
  stroke: var(--sd-warn);
  stroke-width: 2;
  stroke-dasharray: 6 4;
  animation: lgv-dash 0.85s linear infinite;
}

@keyframes lgv-dash {
  to { stroke-dashoffset: -10; }
}

/* 临时拖线与缩回路径 */
.lgv-drag-wire {
  fill: none;
  stroke: #e59a24;
  stroke-width: 2.2;
  stroke-dasharray: 6 4;
  stroke-linecap: round;
  pointer-events: none;
}

.lgv-drag-wire.snapped {
  stroke-dasharray: none;
  stroke-width: 2.6;
}

.lgv-drag-wire.snap-flash {
  animation: lgv-snap-flash 0.2s ease-out;
}

@keyframes lgv-snap-flash {
  0% { stroke-width: 4.5; filter: drop-shadow(0 0 6px rgba(229, 154, 36, 0.7)); }
  100% { stroke-width: 2.6; filter: none; }
}

/* 端口圆点（输入 / 输出）与小锁 */
.lgv-port {
  touch-action: none;
  transition: opacity 0.18s ease;
}

.lgv-port-out {
  cursor: crosshair;
}

.lgv-port-out.disabled {
  opacity: 0.35;
  cursor: default;
}

.lgv-port-in.connected {
  cursor: grab;
}

.lgv-port-in.locked {
  cursor: pointer;
}

.lgv-port-in.off {
  cursor: default;
}

.lgv-port-dot {
  transition: transform 0.14s ease, stroke 0.14s ease, fill 0.14s ease;
}

.lgv-port-dot.is-on {
  fill: color-mix(in srgb, var(--ui-text-muted) 88%, var(--ui-text-highlighted));
  stroke: var(--ui-bg);
  stroke-width: 1.5;
}

html.dark .lgv-port-dot.is-on {
  fill: #a1a1aa;
  stroke: #232326;
}

.lgv-port-dot.is-off {
  fill: var(--ui-bg);
  stroke: var(--ui-text-muted);
  stroke-width: 1.4;
  stroke-dasharray: 2.4 2;
}

html.dark .lgv-port-dot.is-off {
  fill: #232326;
  stroke: #71717a;
}

.lgv-port-out:not(.disabled):hover .lgv-port-dot,
.lgv-port-in.connected:hover .lgv-port-dot,
.lgv-port-in.is-snapped .lgv-port-dot {
  transform: scale(1.22);
  fill: #e59a24;
  stroke-dasharray: none;
  stroke: var(--ui-bg);
}

.lgv-port-pulse {
  fill: none;
  stroke: #e59a24;
  stroke-width: 1.8;
  pointer-events: none;
  animation: lgv-pulse 1s ease-in-out infinite;
}

@keyframes lgv-pulse {
  0%, 100% { opacity: 0.9; transform: scale(0.92); }
  50% { opacity: 0.35; transform: scale(1.22); }
}

/* 锁定标记 */
.lgv-lock-bg {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.2;
}

html.dark .lgv-lock-bg {
  fill: #232326;
  stroke: #3f3f46;
}

.lgv-lock-ico {
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 1.3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 黑白球（部分图库开启） */
.lgv-half-ball {
  cursor: crosshair;
  touch-action: none;
  transition: opacity 0.18s ease;
}

.lgv-half-ball.dimmed,
.lgv-branch-pill.dimmed {
  opacity: 0.35;
}

.lgv-half-ball:focus-visible {
  outline: none;
}

.lgv-half-ball:focus-visible .lgv-hb-stroke {
  stroke: #e59a24;
  stroke-width: 2.2;
}

.lgv-half-ball:hover .lgv-hb-stroke {
  stroke: #e59a24;
  stroke-width: 2;
}

.lgv-hb-base {
  fill: #ffffff;
}

.lgv-hb-dark {
  fill: #27272a;
}

html.dark .lgv-hb-base {
  fill: #f4f4f5;
}

html.dark .lgv-hb-dark {
  fill: #18181b;
}

.lgv-hb-stroke {
  fill: none;
  stroke: #27272a;
  stroke-width: 1.5;
  pointer-events: none;
}

html.dark .lgv-hb-stroke {
  stroke: #d4d4d8;
}

.lgv-half-count {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

/* 高像素预览分支个数小标签 */
.lgv-branch-pill {
  pointer-events: none;
  transition: opacity 0.18s ease;
}

.lgv-branch-pill-bg {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1;
}

html.dark .lgv-branch-pill-bg {
  fill: #27272a;
  stroke: #3f3f46;
}

.lgv-branch-pill-txt {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

/* 手动更新：虚线框，内容照常 */
.lgv-node.manual rect:first-of-type {
  stroke-dasharray: 5 4;
}

/* 节点 */
.lgv-node {
  cursor: pointer;
  transition: opacity 0.18s ease, filter 0.18s ease;
}

.lgv-node rect:first-of-type {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.25;
  transition: stroke 0.18s ease, fill 0.18s ease, stroke-width 0.18s ease;
}

html.dark .lgv-node rect:first-of-type {
  fill: #232326;
  stroke: #36363d;
}

/* 悬停或钉住时，从原图到该节点的整条路径亮起：节点用自己的类别色描边并淡淡染底，色条加宽、文字提亮 */
.lgv-node.hl-on rect:first-of-type {
  fill: color-mix(in srgb, var(--sc) 7%, var(--ui-bg));
  stroke: color-mix(in srgb, var(--sc) 58%, var(--ui-border-accented));
}

html.dark .lgv-node.hl-on rect:first-of-type {
  fill: color-mix(in srgb, var(--sc) 13%, #232326);
  stroke: color-mix(in srgb, var(--sc) 62%, #36363d);
}

.lgv-node.hl-on.is-end rect:first-of-type {
  fill: color-mix(in srgb, var(--sc) 12%, var(--ui-bg));
  stroke: color-mix(in srgb, var(--sc) 78%, var(--ui-border-accented));
  stroke-width: 1.6;
}

html.dark .lgv-node.hl-on.is-end rect:first-of-type {
  fill: color-mix(in srgb, var(--sc) 20%, #232326);
  stroke: color-mix(in srgb, var(--sc) 80%, #36363d);
}

/* 钉住的节点再加一圈很淡的同色光晕，和单纯悬停区分 */
.lgv-node.is-pinned {
  filter: drop-shadow(0 0 7px color-mix(in srgb, var(--sc) 38%, transparent));
}

.lgv-node.hl-prev rect:first-of-type {
  fill: color-mix(in srgb, var(--sc) 4%, var(--ui-bg));
  stroke: color-mix(in srgb, var(--sc) 36%, var(--ui-border-accented));
}

html.dark .lgv-node.hl-prev rect:first-of-type {
  fill: color-mix(in srgb, var(--sc) 7%, #232326);
  stroke: color-mix(in srgb, var(--sc) 38%, #36363d);
}

.lgv-node.hl-dim {
  opacity: 0.4;
}

.lgv-node.off.hl-dim {
  opacity: 0.24;
}

/* 不用浏览器默认的聚焦描边（点击后会留下一圈框）；键盘聚焦时用下面的 :focus-visible 描边 */
.lgv-node,
.lgv-node:focus {
  outline: none;
}

.lgv-node:focus-visible rect:first-of-type {
  stroke: var(--ui-text-highlighted);
  stroke-width: 2.2;
}

.lgv-node.off {
  opacity: 0.4;
}

.lgv-node.off rect:first-of-type {
  stroke-dasharray: 4 3;
}

.lgv-node.is-snap-target rect:first-of-type {
  stroke: #e59a24;
  stroke-width: 2;
  stroke-dasharray: none;
}

.lgv-node.is-shaking {
  animation: lgv-shake 0.35s ease;
}

@keyframes lgv-shake {
  0%, 100% { transform: translateX(0); }
  20% { transform: translateX(-5px); }
  40% { transform: translateX(5px); }
  60% { transform: translateX(-3px); }
  80% { transform: translateX(3px); }
}

.lgv-accent {
  fill: var(--sc, #71717a);
  stroke: none;
  pointer-events: none;
  transition: width 0.18s ease;
}

.lgv-node.hl-on .lgv-accent {
  width: 5.5px;
}

.lgv-title {
  fill: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--pf-main, 14.5px);
  pointer-events: none;
  transition: fill 0.18s ease;
}

.lgv-sub {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--pf-sub, 12px);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  transition: fill 0.18s ease;
}

.lgv-node.hl-on .lgv-sub {
  fill: var(--ui-text);
}

.lgv-dot {
  fill: var(--ui-text-muted);
  pointer-events: none;
}

.lgv-dot.ok { fill: var(--sd-ok); }
.lgv-dot.warn { fill: var(--sd-warn); }
.lgv-dot.off,
.lgv-dot.muted { fill: color-mix(in srgb, var(--ui-text-muted) 45%, transparent); }

.lgv-ring-bg {
  fill: none;
  stroke: color-mix(in srgb, var(--sd-warn) 25%, transparent);
  stroke-width: 2.6;
}

.lgv-ring-fg.run {
  fill: none;
  stroke: var(--sd-warn);
  stroke-width: 2.6;
  stroke-linecap: round;
}

html[data-motion='low'] .lgv-edge.run,
html[data-motion='low'] .lgv-edge.is-selected-route,
html[data-motion='low'] .lgv-port-pulse,
html[data-motion='low'] .lgv-drag-wire.snap-flash,
html[data-motion='low'] .lgv-node.is-shaking {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .lgv-edge.run,
  .lgv-edge.is-selected-route,
  .lgv-port-pulse,
  .lgv-drag-wire.snap-flash,
  .lgv-node.is-shaking {
    animation: none;
  }

  .lgv-edge,
  .lgv-port,
  .lgv-port-dot,
  .lgv-half-ball,
  .lgv-branch-pill,
  .lgv-node,
  .lgv-node rect:first-of-type,
  .lgv-accent,
  .lgv-title,
  .lgv-sub,
  .lgv-scope-btn,
  .lgv-scope-caret,
  .lgv-card-enter-active,
  .lgv-card-leave-active {
    transition: none !important;
  }
}

html[data-motion='low'] .lgv-edge,
html[data-motion='low'] .lgv-port,
html[data-motion='low'] .lgv-port-dot,
html[data-motion='low'] .lgv-half-ball,
html[data-motion='low'] .lgv-branch-pill,
html[data-motion='low'] .lgv-node,
html[data-motion='low'] .lgv-node rect:first-of-type,
html[data-motion='low'] .lgv-accent,
html[data-motion='low'] .lgv-title,
html[data-motion='low'] .lgv-sub,
html[data-motion='low'] .lgv-scope-btn,
html[data-motion='low'] .lgv-scope-caret,
html[data-motion='low'] .lgv-card-enter-active,
html[data-motion='low'] .lgv-card-leave-active {
  transition: none !important;
}
</style>

<style>
.lgv-pop {
  position: fixed;
  z-index: 1250;
  min-width: 204px;
  padding: 5px;
  border-radius: 10px;
  border: 1px solid #d6d0c3;
  background: #faf8f3;
  color: var(--ui-text);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2);
  font-family: var(--sd-font, var(--font-kaiti));
}

html.dark .lgv-pop {
  border-color: #3d3d42;
  background: #28282c;
  color: #ececee;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.52);
}

/* 范围选择浮层 */
.lgv-scope-pop {
  width: 280px;
  padding: 6px;
}

.lgv-scope-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px 6px;
  border-bottom: 1px solid rgba(127, 127, 127, 0.16);
}

.lgv-scope-count {
  font-size: var(--pf-sub, 11px);
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lgv-scope-acts {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.lgv-scope-act {
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-highlighted);
  font-family: inherit;
  font-size: var(--pf-sub, 12px);
  cursor: pointer;
}

.lgv-scope-act:hover:not(:disabled) {
  background: rgba(127, 127, 127, 0.14);
}

.lgv-scope-act:disabled {
  opacity: 0.35;
  cursor: default;
}

.lgv-scope-act:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgv-scope-dot {
  font-size: var(--pf-sub, 12px);
  color: var(--ui-text-muted);
}

.lgv-scope-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 312px;
  margin-top: 4px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.lgv-scope-item {
  display: grid;
  grid-template-columns: 15px 1fr auto;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 32px;
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: var(--pf-btn, 13px);
  text-align: left;
  cursor: pointer;
}

.lgv-scope-item:hover {
  background: rgba(127, 127, 127, 0.12);
}

.lgv-scope-item:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.lgv-scope-box {
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  box-sizing: border-box;
  border: 1.5px solid var(--ui-text-muted);
  border-radius: 4px;
  color: #faf8f3;
}

html.dark .lgv-scope-box {
  color: #1f1f22;
}

.lgv-scope-box.on {
  border-color: var(--ui-text-highlighted);
  background: var(--ui-text-highlighted);
}

html.dark .lgv-scope-box.on {
  border-color: #f4f4f5;
  background: #f4f4f5;
}

.lgv-scope-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lgv-scope-num {
  font-size: var(--pf-sub, 11px);
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.lgv.is-all .lgv-orphan {
  margin: 14px 0 0;
  flex-shrink: 0;
}
</style>
