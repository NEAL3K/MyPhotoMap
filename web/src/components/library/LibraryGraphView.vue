<template>
  <div ref="rootRef" class="lgv" :class="{ 'is-all': mode === 'all' }">
    <!-- 顶部栏 -->
    <div v-if="mode === 'all'" class="lgv-all-head">
      <div class="lgv-all-top">
        <button type="button" class="lgv-back" aria-label="返回图库详情" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <h3 class="lgv-all-title">全部图库 · {{ libs.length }} 个</h3>
      </div>
      <p class="lgv-all-sub">
        已选 {{ selectedLibs.length }} 个 · {{ agg.photos.toLocaleString() }} 张 · 原图 {{ formatSize(agg.origBytes) }}
        <template v-if="cacheReady"> · 缓存 {{ formatBytes(totalCacheBytes) }}</template>
      </p>
      <div class="lgv-scope-bar">
        <button ref="scopeBtnRef" type="button" class="lgv-scope-btn" :class="{ open: scopeOpen }"
          aria-haspopup="dialog" :aria-expanded="scopeOpen" :aria-label="scopeLabelText"
          @click.stop="scopeOpen = !scopeOpen">
          <span class="lgv-scope-k">范围：</span>
          <span class="lgv-scope-v">{{ scopeValueText }}</span>
          <svg class="lgv-scope-caret" :class="{ open: scopeOpen }" viewBox="0 0 16 16" width="12" height="12"
            fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
            aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
        </button>
      </div>

      <!-- 范围选择浮层（样式沿用 RowMenu / 弹窗规范） -->
      <Teleport to="body">
        <div v-if="scopeOpen" ref="scopePopRef" class="settings-dialog lgv-pop lgv-scope-pop"
          role="dialog" aria-label="选择统计和操作的图库范围" @click.stop>
          <div class="lgv-scope-top">
            <span class="lgv-scope-count">已选 {{ selectedKeys.size }} / {{ libs.length }}</span>
            <div class="lgv-scope-acts">
              <button type="button" class="lgv-scope-act" :disabled="selectedKeys.size === libs.length"
                @click="selectAllScope">全选</button>
              <span class="lgv-scope-dot" aria-hidden="true">·</span>
              <button type="button" class="lgv-scope-act" :disabled="selectedKeys.size === 0"
                @click="clearScope">清空</button>
            </div>
          </div>
          <div class="lgv-scope-list" role="group" aria-label="图库列表">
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
              <span class="lgv-scope-num">{{ l.photoCount.toLocaleString() }} 张</span>
            </button>
          </div>
        </div>
      </Teleport>
    </div>
    <div v-else ref="singleHeadRef" class="lgv-single-head">
      <h4 class="lgv-single-title">空间与维护</h4>
      <span class="lgv-single-tot">
        原图 <b>{{ formatSize(agg.origBytes) }}</b>
        <template v-if="cacheReady"> · 缓存 <b>{{ formatBytes(totalCacheBytes) }}</b></template>
      </span>
    </div>

    <!-- 细容量条（原图 ≈ 压缩；悬停或选中节点时对应色块提亮、其他压暗） -->
    <div ref="capRef" class="lgv-cap-wrap">
      <div class="lgv-cap-bar" aria-label="空间占比">
        <button type="button" class="lgv-seg is-orig" :class="segClass('orig')"
          v-tooltip="`原图：${formatSize(agg.origBytes)}（不按比例）`"
          @mouseenter="hoverBarKey = 'orig'" @mouseleave="hoverBarKey = null"
          @click.stop="toggleNode('orig')">
          <span>{{ formatSize(agg.origBytes) }}</span>
        </button>
        <span class="lgv-brk" aria-hidden="true">≈</span>
        <div v-if="barSegments.length" class="lgv-cache-track">
          <button v-for="s in barSegments" :key="s.key" type="button" class="lgv-seg"
            :class="[s.tone, segClass(s.key), { run: s.running }]"
            :style="{ flex: `${s.weight} 0 5px` }"
            v-tooltip="`${s.label}：${formatBytes(s.bytes)}${s.running ? '（运行中）' : ''}`"
            :aria-label="`${s.label}：${formatBytes(s.bytes)}`"
            @mouseenter="hoverBarKey = s.key" @mouseleave="hoverBarKey = null"
            @click.stop="toggleNode(s.key)"></button>
        </div>
        <div v-else class="lgv-cap-empty">{{ cacheReady ? '暂无缓存' : waitText }}</div>
      </div>
    </div>

    <!-- 派生关系树（从「原图」开始，无图库根节点，不能增删图库） -->
    <div ref="canvasRef" class="lgv-canvas" :class="{ 'has-card': !!selectedNode }">
      <svg class="lgv-svg" :style="treeMax ? { maxHeight: `${treeMax}px` } : undefined" :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
        :aria-label="mode === 'all' ? '全部图库派生关系图' : '派生关系图'">
        <defs>
          <!-- 半实心圆点（全部图库状态不一致时使用） -->
          <clipPath id="lgv-half-left">
            <rect x="-12" y="-12" width="12" height="24" />
          </clipPath>
        </defs>

        <!-- ===== 连线层（整条线不响应点击，只有中点圆点能点；悬停/钉住时整条分支亮起） ===== -->
        <template v-for="e in edges" :key="e.key">
          <path v-if="!e.off" class="lgv-edge" :class="[e.accent, hlCls(e.key), { dashed: e.dashed, run: e.running }]"
            :d="curve(e.x1, e.y1, e.x2, e.y2)" />
          <g v-else>
            <path class="lgv-edge off-seg" :class="[e.accent, hlCls(e.key)]" :d="curveStartHalf(e.x1, e.y1, e.x2, e.y2)" />
            <path class="lgv-edge off-seg" :class="[e.accent, hlCls(e.key)]" :d="curveEndHalf(e.x1, e.y1, e.x2, e.y2)" />
          </g>
        </template>

        <!-- ===== 节点层（管文件；悬停预览整条分支，点击钉住并展开维护卡片） ===== -->
        <g v-for="n in nodes" :key="n.key" class="lgv-node" :class="[n.accent, nodeCls(n.key), { off: n.off }]"
          role="button" tabindex="0" :aria-pressed="selectedNode === n.key" :aria-label="n.aria"
          @mouseenter="hoverNodeKey = n.key" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode(n.key)" @keydown.enter.prevent="toggleNode(n.key)" @keydown.space.prevent="toggleNode(n.key)">
          <rect :x="n.x" :y="n.y" :width="n.w" :height="n.h" rx="11" />
          <rect class="lgv-accent" :x="n.x" :y="n.y + 14" width="4" :height="n.h - 28" rx="2" />
          <text class="lgv-title" :x="n.x + 18" :y="n.cy - 3">{{ n.title }}</text>
          <text class="lgv-sub" :x="n.x + 18" :y="n.cy + 17">{{ n.sub }}</text>
          <g v-if="n.ring.on" :transform="`translate(${n.r - 22}, ${n.cy})`">
            <circle class="lgv-ring-bg" :r="n.dotR + 4" />
            <circle class="lgv-ring-fg run" :r="n.dotR + 4" :stroke-dasharray="ringDash(n.ring.progress, n.dotR + 4)" transform="rotate(-90)" />
          </g>
          <circle v-else-if="n.dot" class="lgv-dot" :class="n.dot" :cx="n.r - 19" :cy="n.cy" :r="n.dotR" />
        </g>

        <!-- ===== 线中点圆点开关层（只有圆点响应点击） ===== -->

        <!-- 锁：原图 → 缩略图 -->
        <g class="lgv-lock" :class="dotCls('thumb')" :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posThumb.cy)})`"
          v-tooltip="'相册墙离不开缩略图，无法停用'">
          <circle class="lgv-lock-bg" r="9.5" />
          <g transform="translate(-5.5, -5.5)">
            <rect x="2.2" y="5" width="6.6" height="4.8" rx="1" class="lgv-lock-ico" />
            <path d="M3.7 5V3.7a1.8 1.8 0 0 1 3.6 0V5" class="lgv-lock-ico" />
          </g>
        </g>

        <!-- 圆点：原图 → HEIC 转换 -->
        <g class="lgv-dot-ctl" :class="dotCls('heic')" :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posHeic.cy)})`"
          role="button" tabindex="0" :aria-label="featureAria('heic', agg.heic.state)"
          v-tooltip="edgeTip('heic', agg.heic.state, agg.heic.countText)"
          @click.stop="onFeatureDotClick($event, 'heic', agg.heic.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'heic', agg.heic.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'heic', agg.heic.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.heic.state" r="8" />
          <circle v-if="agg.heic.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.heic.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：原图 → 高像素预览 -->
        <g class="lgv-dot-ctl" :class="dotCls('preview')" :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posPreview.cy)})`"
          role="button" tabindex="0" aria-label="切换高像素预览生成方式"
          v-tooltip="previewTip"
          @click.stop="openPreviewPop($event)"
          @keydown.enter.prevent="openPreviewPop($event)"
          @keydown.space.prevent="openPreviewPop($event)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.preview.mode" r="8.5" />
          <circle v-if="agg.preview.mode === 'eager'" class="lgv-sw-fill" r="3.5" />
          <path v-else-if="agg.preview.mode === 'on-demand'" class="lgv-sw-dash-ico" d="M-4 0h2.4M1.6 0h2.4" />
          <circle v-else-if="agg.preview.mode === 'mixed'" class="lgv-sw-half" r="6.8" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：缩略图 → 迷你缩略图 -->
        <g class="lgv-dot-ctl" :class="dotCls('mini-thumb')" :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posMini.cy)})`"
          role="button" tabindex="0" :aria-label="featureAria('mini-thumb', agg.mini.state)"
          v-tooltip="edgeTip('mini-thumb', agg.mini.state, agg.mini.countText)"
          @click.stop="onFeatureDotClick($event, 'mini-thumb', agg.mini.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'mini-thumb', agg.mini.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'mini-thumb', agg.mini.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.mini.state" r="8" />
          <circle v-if="agg.mini.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.mini.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：缩略图 → 占位图 -->
        <g class="lgv-dot-ctl" :class="dotCls('thumbhash')" :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posHash.cy)})`"
          role="button" tabindex="0" :aria-label="featureAria('thumbhash', agg.hash.state)"
          v-tooltip="edgeTip('thumbhash', agg.hash.state, agg.hash.countText)"
          @click.stop="onFeatureDotClick($event, 'thumbhash', agg.hash.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'thumbhash', agg.hash.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'thumbhash', agg.hash.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.hash.state" r="8" />
          <circle v-if="agg.hash.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.hash.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：位置 GPS → 地名 -->
        <g class="lgv-dot-ctl" :class="dotCls('geocode')" :transform="`translate(${midX(C2_R, C3_X)}, ${posGeo.cy})`"
          role="button" tabindex="0" :aria-label="featureAria('geocode', agg.geo.state)"
          v-tooltip="edgeTip('geocode', agg.geo.state, agg.geo.countText)"
          @click.stop="onFeatureDotClick($event, 'geocode', agg.geo.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'geocode', agg.geo.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'geocode', agg.geo.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.geo.state" r="8" />
          <circle v-if="agg.geo.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.geo.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- ===== 全部图库状态不一致时的计数小标签（避免使用含糊的「混合」） ===== -->
        <g v-if="agg.heic.state === 'mixed'" class="lgv-cnt-tag" :class="dotCls('heic')"
          :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posHeic.cy) - 16})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.heic.countText }}</text>
        </g>
        <g v-if="agg.preview.mode === 'mixed'" class="lgv-cnt-tag" :class="dotCls('preview')"
          :transform="`translate(${C2_X + C2_W / 2}, ${posPreview.y - 8})`">
          <rect :x="-pvTagW / 2" y="-7.5" :width="pvTagW" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.preview.countText }}</text>
        </g>
        <g v-if="agg.mini.state === 'mixed'" class="lgv-cnt-tag" :class="dotCls('mini-thumb')"
          :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posMini.cy) - 16})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.mini.countText }}</text>
        </g>
        <g v-if="agg.hash.state === 'mixed'" class="lgv-cnt-tag" :class="dotCls('thumbhash')"
          :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posHash.cy) + 17})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.hash.countText }}</text>
        </g>
        <g v-if="agg.geo.state === 'mixed'" class="lgv-cnt-tag" :class="dotCls('geocode')"
          :transform="`translate(${midX(C2_R, C3_X)}, ${posGeo.cy - 17})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.geo.countText }}</text>
        </g>
      </svg>

      <!-- 图例 -->
      <div class="lgv-legend" aria-hidden="true">
        <span><i class="sw solid"></i>已开启</span>
        <span><i class="sw dashed"></i>查看时生成</span>
        <span><i class="sw off"></i>已停用</span>
        <span><i class="sw run"></i>运行中</span>
        <span><i class="sw lock"></i>不可停用</span>
        <span class="lgv-legend-hint">点节点管文件 · 点圆点管开关</span>
      </div>
    </div>

    <!-- 节点详情卡片（单图库完整维护操作 / 全部图库明细与预览上限）。
         外面套一层高度动画：展开 / 收起时下面的内容平滑让位，不会瞬间跳动 -->
    <div class="lgv-card-wrap" :class="{ open: !!selectedNode }">
      <div class="lgv-card-clip">
        <LibraryGraphCard
          v-if="cardNode"
          ref="cardRef"
          :node-key="cardNode"
          :mode="mode"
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
          @close="selectedNode = null"
          @select-lib="emit('select-lib', $event)"
          @open-folder="emit('open-folder', $event)"
          @set-preview-mode="(m, ts) => emit('set-preview-mode', m, ts)"
          @batch-kind-fill="(k, ts) => emit('batch-kind-fill', k, ts)"
          @batch-kind-rebuild="(k, ts) => emit('batch-kind-rebuild', k, ts)"
          @batch-kind-delete="(k, ts) => emit('batch-kind-delete', k, ts)"
        />
      </div>
    </div>

    <!-- 高像素预览三选一气泡 -->
    <Teleport to="body">
      <div v-if="pvPopOpen" ref="pvPopRef" class="settings-dialog lgv-pop" role="menu" :style="pvPopStyle" @click.stop>
        <button type="button" role="menuitem" class="lgv-pop-item" :class="{ on: agg.preview.mode === 'eager' }"
          @click="pickPreviewMode('eager')">
          <span class="lgv-line-swatch solid"></span>
          <span>预先生成</span>
          <span class="lgv-pop-sub">扫描时生成</span>
        </button>
        <button type="button" role="menuitem" class="lgv-pop-item" :class="{ on: agg.preview.mode === 'on-demand' }"
          @click="pickPreviewMode('on-demand')">
          <span class="lgv-line-swatch dashed"></span>
          <span>查看时生成</span>
          <span class="lgv-pop-sub">打开时生成</span>
        </button>
        <div class="lgv-pop-sep"></div>
        <button type="button" role="menuitem" class="lgv-pop-item danger" :class="{ on: agg.preview.mode === 'off' }"
          @click="pickPreviewMode('off')">
          <span class="lgv-line-swatch off"></span>
          <span>不生成</span>
          <span class="lgv-pop-sub">退回原图</span>
        </button>
      </div>
    </Teleport>

    <!-- 全部图库状态不一致时的二选一气泡 -->
    <Teleport to="body">
      <div v-if="featPopKey" ref="featPopRef" class="settings-dialog lgv-pop" role="menu" :style="featPopStyle" @click.stop>
        <button type="button" role="menuitem" class="lgv-pop-item" @click="pickFeatureState(false)">
          <span class="lgv-line-swatch solid"></span>
          <span>全部开启「{{ featName(featPopKey) }}」</span>
        </button>
        <button type="button" role="menuitem" class="lgv-pop-item danger" @click="pickFeatureState(true)">
          <span class="lgv-line-swatch off"></span>
          <span>全部停用「{{ featName(featPopKey) }}」</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import LibraryGraphCard, { type CacheKind, type GraphNodeKey } from './LibraryGraphCard.vue'
import { scrollParentOf, smoothScrollTo } from './graphLayout'
import { skipReasonOf } from './libraryCachePlan'
import type { MaintRowSpec } from './LibraryMaintPanel.vue'
import type { TaskInfo } from '../../composables/tasks'
import type { StorageParts } from '../../composables/libraryStorage'
import { formatBytes, formatSize, keyOf, nameOf, type FeatureKey, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'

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
  resetKey?: string | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select-lib', lib: LibraryInfo): void
  (e: 'open-folder', lib: LibraryInfo): void
  (e: 'disconnect-feature', feature: FeatureKey, targets: LibraryInfo[]): void
  (e: 'reconnect-feature', feature: FeatureKey, targets: LibraryInfo[]): void
  (e: 'set-preview-mode', mode: PreviewMode, targets: LibraryInfo[]): void
  (e: 'batch-kind-fill', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-rebuild', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-delete', kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', targets: LibraryInfo[]): void
}>()

// ===== 全部图库模式下的范围选择器（默认全选） =====
const selectedKeys = ref<Set<string>>(new Set(props.libs.map(keyOf)))
const scopeOpen = ref(false)
const scopeBtnRef = ref<HTMLButtonElement>()
const scopePopRef = ref<HTMLElement>()
let stopScopeFloat: (() => void) | undefined

const scopeValueText = computed(() => {
  const n = selectedKeys.value.size
  const total = props.libs.length
  if (n === 0) return '未选择图库'
  if (n === total) return `全部 ${total} 个图库`
  return `${n} / ${total} 个图库`
})
const scopeLabelText = computed(() => `范围：${scopeValueText.value}，点击切换选择的图库`)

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
const selectedNode = ref<GraphNodeKey | null>(null)
const hoverNodeKey = ref<GraphNodeKey | null>(null)
const hoverBarKey = ref<GraphNodeKey | null>(null)
const cardRef = ref<{ $el?: HTMLElement } | null>(null)

// 卡片内容比选中状态多留一会儿：收起时先让高度动画走完，再把卡片摘掉，下面的内容不会突然上跳
const cardNode = ref<GraphNodeKey | null>(null)
const detailOpen = ref(false)
let cardHideTimer: ReturnType<typeof setTimeout> | null = null
watch(selectedNode, (v) => {
  if (cardHideTimer) clearTimeout(cardHideTimer)
  cardHideTimer = null
  if (v) {
    cardNode.value = v
  } else {
    // 树先平滑长回自然高度，卡片摘掉后再解除限制，前后没有突变
    const svg = canvasRef.value?.querySelector<SVGSVGElement>('.lgv-svg')
    if (svg) treeMax.value = Math.ceil((svg.getBoundingClientRect().width * VIEW_H) / VIEW_W)
    cardHideTimer = setTimeout(() => {
      cardNode.value = null
      treeMax.value = null
    }, 300)
  }
})

function toggleNode(k: GraphNodeKey) {
  selectedNode.value = selectedNode.value === k ? null : k
  if (selectedNode.value) {
    void nextTick(() => fitLayout(true))
  }
}

// ===== 展开卡片时的布局：树和卡片同屏，只有一个滚动容器（外层面板），需要时平滑滚动 =====
const rootRef = ref<HTMLElement>()
const singleHeadRef = ref<HTMLElement>()
const capRef = ref<HTMLElement>()
const canvasRef = ref<HTMLElement>()
// 树（svg）的最大高度（px）：给卡片让出空间；null 表示不限（没有卡片时）
const treeMax = ref<number | null>(null)
const TREE_MIN_H = 236
const EDGE_PAD = 14

function scrollerEl(): HTMLElement | null {
  const root = rootRef.value
  if (!root) return null
  return props.mode === 'all' ? root : scrollParentOf(root.parentElement)
}

/**
 * 计算树的最大高度，使「顶部标题 / 容量条 + 树 + 卡片主要内容」刚好放进可视区域；
 * scroll 为 true 时（刚选中节点或切换节点），若卡片底部仍在可视区域外，平滑滚动把它带进来，
 * 但滚动不会超过「容量条在可视区域顶部」这个位置，树不会被滚出去。
 */
function fitLayout(scroll: boolean, allowGrow = false) {
  const sc = scrollerEl()
  const canvas = canvasRef.value
  const card = cardRef.value?.$el
  const svg = canvas?.querySelector<SVGSVGElement>('.lgv-svg')
  const keepTop = props.mode === 'all' ? capRef.value : singleHeadRef.value
  if (!sc || !canvas || !card || !svg || !keepTop || !selectedNode.value) return

  const scRect = sc.getBoundingClientRect()
  const toContent = (r: DOMRect) => r.top - scRect.top + sc.scrollTop
  const canvasTop = toContent(canvas.getBoundingClientRect())
  const keepTopC = toContent(keepTop.getBoundingClientRect())
  const svgBox = svg.getBoundingClientRect()
  // 画布里除了树以外的部分（内边距、图例）
  const chrome = canvas.offsetHeight - svgBox.height
  // 卡片的「核心」高度：不含可展开的明细（展开明细只会往下长，不让树再缩）
  const detail = card.querySelector<HTMLElement>('.lgc-detail-body')
  const cardH = card.getBoundingClientRect().height - (detail?.offsetHeight ?? 0) + 10
  const head = canvasTop - keepTopC
  const V = sc.clientHeight
  const avail = V - EDGE_PAD - 8 - head - chrome - cardH
  // 不限高时的自然高度（宽度决定）
  const natural = (svgBox.width * VIEW_H) / VIEW_W
  let target = Math.max(TREE_MIN_H, Math.floor(avail))
  // 卡片开着时树只会缩、不会再长回去：在节点之间切换不会反复伸缩（关掉卡片或改变窗口大小才重新计算）
  if (!allowGrow && treeMax.value !== null) target = Math.min(target, treeMax.value)
  if (treeMax.value === null) {
    // 从「不限高」到有上限不会产生过渡：先固定在当前高度，下一帧再缩到目标，高度才会平滑变化
    treeMax.value = Math.ceil(natural)
    void nextTick(() => {
      void svg.getBoundingClientRect() // 强制排版，让浏览器记下「当前高度」作为过渡起点
      treeMax.value = target
    })
  } else {
    treeMax.value = target
  }
  if (!scroll) return

  const treeH = Math.min(natural, target)
  const bottom = canvasTop + chrome + treeH + cardH + (detail?.offsetHeight ?? 0)
  const t1 = bottom - V + EDGE_PAD
  const t2 = keepTopC - 8
  const cur = sc.scrollTop
  if (t1 <= cur) return
  smoothScrollTo(sc, Math.max(cur, Math.min(t1, t2)))
}

let fitRaf = 0
function scheduleFit(e?: Event) {
  cancelAnimationFrame(fitRaf)
  const grow = e?.type === 'resize'
  fitRaf = requestAnimationFrame(() => fitLayout(false, grow))
}
let cardRo: ResizeObserver | null = null
watch(
  () => cardRef.value?.$el,
  (el) => {
    cardRo?.disconnect()
    cardRo = null
    if (el && typeof ResizeObserver !== 'undefined') {
      cardRo = new ResizeObserver(() => scheduleFit())
      cardRo.observe(el)
    }
  },
)
// 展开 / 收起明细：新长出来的部分平滑带进视野（同样不把树滚出去）
watch(detailOpen, () => {
  void nextTick(() => fitLayout(true))
})

const focusKey = computed<GraphNodeKey | null>(() => {
  const k = hoverNodeKey.value ?? hoverBarKey.value ?? selectedNode.value
  if (!k || k === 'gps' || k === 'geocode') return null
  return k
})

function segClass(k: GraphNodeKey) {
  if (!focusKey.value) return ''
  return focusKey.value === k ? 'on' : 'dim'
}

// ===== 分支高亮：悬停预览整条路径，点击钉住（再点同一个取消，点另一个切换） =====
// 每个节点的上一级；从「原图」到某节点的路径 = 该节点 + 所有祖先；连线以它指向的子节点命名
const PARENT: Record<GraphNodeKey, GraphNodeKey | null> = {
  orig: null,
  thumb: 'orig',
  heic: 'orig',
  preview: 'orig',
  gps: 'orig',
  'mini-thumb': 'thumb',
  thumbhash: 'thumb',
  geocode: 'gps',
}

function pathOf(k: GraphNodeKey): Set<GraphNodeKey> {
  const out = new Set<GraphNodeKey>()
  for (let c: GraphNodeKey | null = k; c; c = PARENT[c]) out.add(c)
  return out
}

// 悬停的节点（含从容量条反向悬停）
const hoverKey = computed<GraphNodeKey | null>(() => hoverNodeKey.value ?? hoverBarKey.value)
const pinnedPath = computed(() => (selectedNode.value ? pathOf(selectedNode.value) : null))
// 钉住时悬停到别的分支：作为预览；悬停的就是钉住的节点则无需另外显示
const hoverPath = computed(() =>
  hoverKey.value && hoverKey.value !== selectedNode.value ? pathOf(hoverKey.value) : null,
)

type HlState = '' | 'on' | 'prev' | 'dim'
// on：当前生效的分支（钉住的，或没钉住时悬停的）；prev：钉住后悬停别处的临时预览；dim：其余压暗
function hlState(k: GraphNodeKey): HlState {
  const pin = pinnedPath.value
  const hov = hoverPath.value
  if (!pin && !hov) return ''
  if (pin?.has(k)) return 'on'
  if (!pin) return hov!.has(k) ? 'on' : 'dim'
  return hov?.has(k) ? 'prev' : 'dim'
}
const hlCls = (k: GraphNodeKey) => (hlState(k) ? `hl-${hlState(k)}` : '')
const dotCls = (k: GraphNodeKey) => (hlState(k) === 'dim' ? 'hl-dim' : '')

function nodeCls(k: GraphNodeKey) {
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

// ===== SVG 布局常量（节点之间横纵间距都留足，整棵树舒展） =====
const VIEW_W = 806
const VIEW_H = 396
const ORIG_X = 8
const ORIG_W = 158
const ORIG_H = 68
const ORIG_CY = 214
const ORIG_Y = ORIG_CY - ORIG_H / 2
const ORIG_R = ORIG_X + ORIG_W

const C2_X = 282
const C2_W = 210
const C2_H = 60
const C2_R = C2_X + C2_W

const C3_X = 616
const C3_W = 188
const C3_H = 54
const C3_R = C3_X + C3_W

const rowAt = (cy: number, h: number) => ({ y: cy - h / 2, cy })
const posMini = rowAt(42, C3_H)
const posThumb = rowAt(80, C2_H)
const posHash = rowAt(118, C3_H)
const posHeic = rowAt(176, C2_H)
const posPreview = rowAt(262, C2_H)
const posGps = rowAt(348, C2_H)
const posGeo = rowAt(348, C3_H)

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const cx = (x1 + x2) / 2
  return `M${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`
}
const midX = (x1: number, x2: number) => (x1 + x2) / 2
const midY = (y1: number, y2: number) => (y1 + y2) / 2
// 断线两半（在圆点周围留出缺口）
function bezierPoint(x1: number, y1: number, x2: number, y2: number, t: number) {
  const cx = (x1 + x2) / 2
  const mt = 1 - t
  const x = mt * mt * mt * x1 + 3 * mt * mt * t * cx + 3 * mt * t * t * cx + t * t * t * x2
  const y = mt * mt * mt * y1 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y2
  return { x, y }
}
const curveStartHalf = (x1: number, y1: number, x2: number, y2: number) => {
  const p = bezierPoint(x1, y1, x2, y2, 0.36)
  return `M${x1} ${y1} L${p.x.toFixed(1)} ${p.y.toFixed(1)}`
}
const curveEndHalf = (x1: number, y1: number, x2: number, y2: number) => {
  const p = bezierPoint(x1, y1, x2, y2, 0.64)
  return `M${p.x.toFixed(1)} ${p.y.toFixed(1)} L${x2} ${y2}`
}
const plusPath = (x: number, y: number, r: number) => `M${x - r} ${y}h${r * 2}M${x} ${y - r}v${r * 2}`
const ringDash = (ratio: number, r: number) => {
  const c = 2 * Math.PI * r
  const v = Math.max(0.12, Math.min(1, ratio)) * c
  return `${v.toFixed(1)} ${c.toFixed(1)}`
}

// ===== 聚合统计 =====
type EdgeState = 'on' | 'off' | 'mixed'
type PreviewAggMode = PreviewMode | 'mixed'

function taskProgress(kind: TaskInfo['kind'], roots: Set<string | null>) {
  const running = props.activeTasks.filter((t) => t.kind === kind && t.status === 'running' && roots.has(t.target))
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

function featureAgg(targets: LibraryInfo[], key: FeatureKey): { state: EdgeState; countText: string } {
  if (!targets.length) return { state: 'on', countText: '' }
  const onCount = targets.filter((l) => !l.disabledFeatures?.[key]).length
  if (onCount === targets.length) return { state: 'on', countText: '' }
  if (onCount === 0) return { state: 'off', countText: '' }
  return { state: 'mixed', countText: `${onCount}/${targets.length} 已开` }
}

const agg = computed(() => {
  const ts = targetLibs.value
  const rootSet = new Set<string | null>(ts.map((l) => l.root))
  let photos = 0
  let origBytes = 0
  let gpsCount = 0
  let namedGroups = 0
  let placeGroups = 0
  let thumbDone = 0
  let thumbBytes = 0
  let miniDone = 0
  let miniPhotos = 0
  let hashPhotos = 0
  let miniBytes = 0
  let hashDone = 0
  let hashBytes = 0
  let heicEligible = 0
  let heicDone = 0
  let heicBytes = 0
  let pvEligible = 0
  let pvDone = 0
  let pvBytes = 0

  for (const l of ts) {
    const k = keyOf(l)
    const s = props.summaries[k]
    const st = props.storageByKey[k]
    photos += l.photoCount
    origBytes += l.totalSize
    gpsCount += l.gpsCount
    namedGroups += l.namedGroups
    placeGroups += l.placeGroups
    if (s) {
      thumbDone += s.thumbDone
      // 「差 N / 已完成」只算会生成的图库：已停用的项、查看时生成 / 停用的预览不在此列（与补齐按钮、卡片顶部同一套规则）
      if (!skipReasonOf('mini-thumb', l)) {
        miniDone += s.miniDone
        miniPhotos += l.photoCount
      }
      if (!skipReasonOf('thumbhash', l)) {
        hashDone += s.thumbhashDone
        hashPhotos += l.photoCount
      }
      hashBytes += s.thumbhashBytes
      if (!skipReasonOf('heic', l)) {
        heicEligible += s.heicEligible
        heicDone += s.heicDone
      }
      if (!skipReasonOf('preview', l)) {
        pvEligible += s.previewEligible
        pvDone += s.previewDone
      }
      pvBytes += s.previewBytes
    }
    if (st) {
      thumbBytes += st.thumbs.bytes
      miniBytes += st.miniThumbs.bytes
      heicBytes += st.previews.bytes
      if (st.screenPreviews.bytes > 0) {
        pvBytes += st.screenPreviews.bytes - (s?.previewBytes ?? 0)
      }
    }
  }
  pvBytes = Math.max(0, pvBytes)

  const miniA = featureAgg(ts, 'mini-thumb')
  const hashA = featureAgg(ts, 'thumbhash')
  const heicA = featureAgg(ts, 'heic')
  const geoA = featureAgg(ts, 'geocode')

  // 高像素预览三态分布（避免含糊的「混合」）
  let pvMode: PreviewAggMode = 'eager'
  let pvCountText = ''
  if (ts.length > 0) {
    let eager = 0
    let onDemand = 0
    let off = 0
    for (const l of ts) {
      if (l.previewMode === 'eager') eager++
      else if (l.previewMode === 'on-demand') onDemand++
      else off++
    }
    const kinds = [eager > 0, onDemand > 0, off > 0].filter(Boolean).length
    if (kinds === 1) {
      pvMode = eager > 0 ? 'eager' : onDemand > 0 ? 'on-demand' : 'off'
    } else {
      pvMode = 'mixed'
      const parts: string[] = []
      if (eager > 0) parts.push(`预先 ${eager}`)
      if (onDemand > 0) parts.push(`查看时 ${onDemand}`)
      if (off > 0) parts.push(`停用 ${off}`)
      pvCountText = parts.join(' · ')
    }
  }

  const gpsPctVal = photos && gpsCount ? Math.floor((gpsCount * 1000) / photos) / 10 : 0
  const gpsPct = gpsPctVal === 0 && gpsCount > 0 ? '<0.1' : String(gpsPctVal)

  const dotOf = (state: EdgeState, done: number, total: number) => {
    if (state === 'off') return 'off'
    if (total === 0) return 'muted'
    return done >= total ? 'ok' : 'warn'
  }

  return {
    photos,
    origBytes,
    gpsPct,
    scan: taskProgress('scan', rootSet),
    thumb: {
      bytes: thumbBytes,
      ...taskProgress('thumb', rootSet),
      dotTone: dotOf('on', thumbDone, photos),
      desc: `${formatBytes(thumbBytes)} · ${photos === 0 ? '无照片' : thumbDone >= photos ? '已完成' : `差 ${(photos - thumbDone).toLocaleString()}`}`,
    },
    mini: {
      ...miniA,
      bytes: miniBytes,
      ...taskProgress('mini-thumb', rootSet),
      dotTone: dotOf(miniA.state, miniDone, miniPhotos),
      desc: miniA.state === 'off'
        ? `已停用${miniBytes > 0 ? ` · ${formatBytes(miniBytes)}` : ''}`
        : `${formatBytes(miniBytes)} · ${miniPhotos === 0 ? '无照片' : miniDone >= miniPhotos ? '已完成' : `差 ${(miniPhotos - miniDone).toLocaleString()}`}`,
    },
    hash: {
      ...hashA,
      bytes: hashBytes,
      ...taskProgress('thumbhash', rootSet),
      dotTone: dotOf(hashA.state, hashDone, hashPhotos),
      desc: hashA.state === 'off'
        ? `已停用${hashBytes > 0 ? ` · ${formatBytes(hashBytes)}` : ''}`
        : `${formatBytes(hashBytes)} · ${hashPhotos === 0 ? '无照片' : hashDone >= hashPhotos ? '已完成' : `差 ${(hashPhotos - hashDone).toLocaleString()}`}`,
    },
    heic: {
      ...heicA,
      bytes: heicBytes,
      ...taskProgress('heic', rootSet),
      dotTone: dotOf(heicA.state, heicDone, heicEligible),
      desc: heicA.state === 'off'
        ? `已停用${heicBytes > 0 ? ` · ${formatBytes(heicBytes)}` : ''}`
        : heicEligible === 0
          ? '无 HEIC 照片'
          : `${formatBytes(heicBytes)} · ${heicDone >= heicEligible ? '已完成' : `${heicDone}/${heicEligible}`}`,
    },
    preview: {
      mode: pvMode,
      countText: pvCountText,
      bytes: pvBytes,
      ...taskProgress('preview', rootSet),
      dotTone: dotOf(pvMode === 'off' ? 'off' : 'on', pvDone, pvEligible),
      desc: pvMode === 'off'
        ? `已停用${pvBytes > 0 ? ` · ${formatBytes(pvBytes)}` : ''}`
        : pvMode === 'on-demand'
          ? `${formatBytes(pvBytes)} · 查看时生成`
          : pvEligible === 0
            ? pvMode === 'mixed' ? `${formatBytes(pvBytes)} · 无需补齐` : '无高像素图片'
            : pvMode === 'mixed'
              ? `${formatBytes(pvBytes)} · ${pvDone}/${pvEligible}`
              : `${formatBytes(pvBytes)} · ${pvDone >= pvEligible ? '已完成' : `${pvDone}/${pvEligible}`}`,
    },
    geo: {
      ...geoA,
      ...taskProgress('geocode', rootSet),
      dotTone: dotOf(geoA.state, namedGroups, placeGroups),
      desc: geoA.state === 'off'
        ? `已停用自动 · ${namedGroups}/${placeGroups}`
        : placeGroups === 0
          ? '无 GPS 地点'
          : `已有 ${namedGroups}/${placeGroups}`,
    },
  }
})

// ===== 连线与节点数据（模板用 v-for 渲染，高亮状态按 key 统一计算） =====
type EdgeSpec = {
  key: GraphNodeKey
  accent: string
  x1: number
  y1: number
  x2: number
  y2: number
  off: boolean
  dashed: boolean
  running: boolean
}

const edges = computed<EdgeSpec[]>(() => {
  const a = agg.value
  return [
    { key: 'thumb', accent: 'sc-thumb', x1: ORIG_R, y1: ORIG_CY, x2: C2_X, y2: posThumb.cy, off: false, dashed: false, running: a.thumb.running },
    { key: 'heic', accent: 'sc-heic', x1: ORIG_R, y1: ORIG_CY, x2: C2_X, y2: posHeic.cy, off: a.heic.state === 'off', dashed: false, running: a.heic.running },
    {
      key: 'preview', accent: 'sc-preview', x1: ORIG_R, y1: ORIG_CY, x2: C2_X, y2: posPreview.cy,
      off: a.preview.mode === 'off', dashed: a.preview.mode === 'on-demand' || a.preview.mode === 'mixed', running: a.preview.running,
    },
    { key: 'gps', accent: 'sc-gps', x1: ORIG_R, y1: ORIG_CY, x2: C2_X, y2: posGps.cy, off: false, dashed: false, running: false },
    { key: 'mini-thumb', accent: 'sc-mini', x1: C2_R, y1: posThumb.cy, x2: C3_X, y2: posMini.cy, off: a.mini.state === 'off', dashed: false, running: a.mini.running },
    { key: 'thumbhash', accent: 'sc-hash', x1: C2_R, y1: posThumb.cy, x2: C3_X, y2: posHash.cy, off: a.hash.state === 'off', dashed: false, running: a.hash.running },
    { key: 'geocode', accent: 'sc-info', x1: C2_R, y1: posGps.cy, x2: C3_X, y2: posGeo.cy, off: a.geo.state === 'off', dashed: false, running: a.geo.running },
  ]
})

type NodeSpec = {
  key: GraphNodeKey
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
  ring: { on: boolean; progress: number }
  dot: string | null
}

const nodes = computed<NodeSpec[]>(() => {
  const a = agg.value
  const c2 = { x: C2_X, w: C2_W, h: C2_H, r: C2_R, dotR: 4 }
  const c3 = { x: C3_X, w: C3_W, h: C3_H, r: C3_R, dotR: 3.8 }
  return [
    {
      key: 'orig', accent: 'sc-orig', x: ORIG_X, y: ORIG_Y, w: ORIG_W, h: ORIG_H, cy: ORIG_CY, r: ORIG_R, dotR: 4.5,
      title: '原图', sub: `${formatSize(a.origBytes)} · ${a.photos.toLocaleString()} 张`,
      aria: '原图：点击查看详情与扫描', off: false, ring: { on: a.scan.running, progress: a.scan.progress }, dot: null,
    },
    {
      key: 'thumb', accent: 'sc-thumb', ...c2, ...posThumb, title: '缩略图', sub: a.thumb.desc,
      aria: '缩略图：点击管理文件', off: false, ring: { on: a.thumb.running, progress: a.thumb.progress }, dot: a.thumb.dotTone,
    },
    {
      key: 'heic', accent: 'sc-heic', ...c2, ...posHeic, title: 'HEIC 转换', sub: a.heic.desc,
      aria: 'HEIC 转换：点击管理文件', off: a.heic.state === 'off', ring: { on: a.heic.running, progress: a.heic.progress }, dot: a.heic.dotTone,
    },
    {
      key: 'preview', accent: 'sc-preview', ...c2, ...posPreview, title: '高像素预览', sub: a.preview.desc,
      aria: '高像素预览：点击管理文件', off: a.preview.mode === 'off', ring: { on: a.preview.running, progress: a.preview.progress }, dot: a.preview.dotTone,
    },
    {
      key: 'gps', accent: 'sc-gps', ...c2, ...posGps, title: '位置 GPS', sub: `带 GPS ${a.gpsPct}%`,
      aria: '位置 GPS：点击查看详情', off: false, ring: { on: false, progress: 0 }, dot: null,
    },
    {
      key: 'mini-thumb', accent: 'sc-mini', ...c3, ...posMini, title: '迷你缩略图', sub: a.mini.desc,
      aria: '迷你缩略图：点击管理文件', off: a.mini.state === 'off', ring: { on: a.mini.running, progress: a.mini.progress }, dot: a.mini.dotTone,
    },
    {
      key: 'thumbhash', accent: 'sc-hash', ...c3, ...posHash, title: '占位图', sub: a.hash.desc,
      aria: '占位图：点击管理文件', off: a.hash.state === 'off', ring: { on: a.hash.running, progress: a.hash.progress }, dot: a.hash.dotTone,
    },
    {
      key: 'geocode', accent: 'sc-info', ...c3, ...posGeo, title: '地名', sub: a.geo.desc,
      aria: '地名：点击管理查询', off: a.geo.state === 'off', ring: { on: a.geo.running, progress: a.geo.progress }, dot: a.geo.dotTone,
    },
  ]
})

const pvTagW = computed(() => Math.max(76, agg.value.preview.countText.length * 7 + 16))

const totalCacheBytes = computed(
  () => agg.value.thumb.bytes + agg.value.mini.bytes + agg.value.hash.bytes + agg.value.heic.bytes + agg.value.preview.bytes,
)

const barSegments = computed(() => {
  const raw: { key: GraphNodeKey; label: string; tone: string; bytes: number; running: boolean }[] = [
    { key: 'thumb', label: '缩略图', tone: 'sc-thumb', bytes: agg.value.thumb.bytes, running: agg.value.thumb.running },
    { key: 'mini-thumb', label: '迷你缩略图', tone: 'sc-mini', bytes: agg.value.mini.bytes, running: agg.value.mini.running },
    { key: 'thumbhash', label: '占位图', tone: 'sc-hash', bytes: agg.value.hash.bytes, running: agg.value.hash.running },
    { key: 'heic', label: 'HEIC 转换', tone: 'sc-heic', bytes: agg.value.heic.bytes, running: agg.value.heic.running },
    { key: 'preview', label: '高像素预览', tone: 'sc-preview', bytes: agg.value.preview.bytes, running: agg.value.preview.running },
  ]
  return raw
    .filter((s) => s.bytes > 0 || s.running)
    .map((s) => ({ ...s, weight: Math.max(s.bytes, s.running ? 64 * 1024 : 1) }))
})

// ===== 圆点开关操作与气泡菜单 =====
const FEAT_NAMES: Record<FeatureKey, string> = {
  'mini-thumb': '迷你缩略图',
  thumbhash: '占位图',
  heic: 'HEIC 转换',
  geocode: '自动查地名',
}
const featName = (k: FeatureKey) => FEAT_NAMES[k]

function featureAria(key: FeatureKey, state: EdgeState) {
  if (state === 'off') return `开启${FEAT_NAMES[key]}`
  if (state === 'mixed') return `统一设置${FEAT_NAMES[key]}`
  return `停用${FEAT_NAMES[key]}`
}

function edgeTip(key: FeatureKey, state: EdgeState, countText: string) {
  if (state === 'off') return `已停用，点圆点重新开启「${FEAT_NAMES[key]}」`
  if (state === 'mixed') return `${countText}，点圆点统一开启或停用`
  return `已开启，点圆点停用「${FEAT_NAMES[key]}」`
}

const previewTip = computed(() => {
  const m = agg.value.preview.mode
  if (m === 'eager') return '预先生成（点圆点切换）'
  if (m === 'on-demand') return '查看时生成（点圆点切换）'
  if (m === 'off') return '已停用（点圆点重新开启）'
  return `${agg.value.preview.countText}（点圆点统一设置）`
})

const pvPopOpen = ref(false)
const pvPopRef = ref<HTMLElement>()
const pvPopStyle = ref<Record<string, string>>({})

function openPreviewPop(e: Event) {
  if (!targetLibs.value.length) return
  featPopKey.value = null
  const rect = (e.currentTarget as Element).getBoundingClientRect()
  const left = Math.min(window.innerWidth - 220, Math.max(12, rect.left + rect.width / 2 - 102))
  const top = Math.min(window.innerHeight - 150, Math.max(12, rect.bottom + 8))
  pvPopStyle.value = { left: `${left}px`, top: `${top}px` }
  pvPopOpen.value = !pvPopOpen.value
}
function pickPreviewMode(mode: PreviewMode) {
  pvPopOpen.value = false
  if (!targetLibs.value.length) return
  emit('set-preview-mode', mode, targetLibs.value)
}

const featPopKey = ref<FeatureKey | null>(null)
const featPopRef = ref<HTMLElement>()
const featPopStyle = ref<Record<string, string>>({})

function onFeatureDotClick(e: Event, feature: FeatureKey, state: EdgeState) {
  const targets = targetLibs.value
  if (!targets.length) return
  if (state === 'off') {
    emit('reconnect-feature', feature, targets)
  } else if (state === 'on') {
    emit('disconnect-feature', feature, targets)
  } else {
    pvPopOpen.value = false
    const rect = (e.currentTarget as Element).getBoundingClientRect()
    const left = Math.min(window.innerWidth - 220, Math.max(12, rect.left + rect.width / 2 - 102))
    const top = Math.min(window.innerHeight - 110, Math.max(12, rect.bottom + 8))
    featPopStyle.value = { left: `${left}px`, top: `${top}px` }
    featPopKey.value = featPopKey.value === feature ? null : feature
  }
}

function pickFeatureState(disabled: boolean) {
  const k = featPopKey.value
  featPopKey.value = null
  if (!k || !targetLibs.value.length) return
  if (disabled) emit('disconnect-feature', k, targetLibs.value)
  else emit('reconnect-feature', k, targetLibs.value)
}

function onDocPointer(e: PointerEvent) {
  const t = e.target as Node
  if (scopeOpen.value && !scopeBtnRef.value?.contains(t) && !scopePopRef.value?.contains(t)) scopeOpen.value = false
  if (pvPopOpen.value && !pvPopRef.value?.contains(t)) pvPopOpen.value = false
  if (featPopKey.value && !featPopRef.value?.contains(t)) featPopKey.value = null
}

function onDocKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (scopeOpen.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    scopeOpen.value = false
    scopeBtnRef.value?.focus()
  } else if (pvPopOpen.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    pvPopOpen.value = false
  } else if (featPopKey.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    featPopKey.value = null
  } else if (selectedNode.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    selectedNode.value = null
  }
}

onMounted(() => {
  window.addEventListener('resize', scheduleFit)
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', scheduleFit)
  cardRo?.disconnect()
  cancelAnimationFrame(fitRaf)
  if (cardHideTimer) clearTimeout(cardHideTimer)
  stopScopeFloat?.()
  document.removeEventListener('pointerdown', onDocPointer)
  document.removeEventListener('keydown', onDocKey, true)
})
</script>

<style scoped>
.lgv {
  margin-top: 28px;
}

.lgv.is-all {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  margin-top: 0;
  padding: 18px 36px 24px;
  box-sizing: border-box;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

/* 单图库头部 */
.lgv-single-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.lgv-single-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--ui-text-muted);
}

.lgv-single-tot {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lgv-single-tot b {
  font-weight: 600;
  color: var(--ui-text-highlighted);
}

/* 全部图库头部 */
.lgv-all-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  margin-bottom: 14px;
  flex-shrink: 0;
}

/* 返回箭头的尖端、副标题、范围按钮、容量条和树的外框共用同一条左边线（箭头图标在 32px 按钮里居中、自带留白，用负外边距抵消） */
.lgv-all-top {
  display: flex;
  align-items: center;
  gap: 0;
}

.lgv-back {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin-left: -14px;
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
.lgv-scope-bar {
  display: flex;
  align-items: center;
  margin-top: 12px;
}

.lgv-scope-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 30px;
  padding: 0 10px 0 10px;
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

/* 细容量条 */
.lgv-cap-wrap {
  margin-bottom: 10px;
  flex-shrink: 0;
}

.lgv-cap-bar {
  display: flex;
  align-items: stretch;
  height: 12px;
  gap: 4px;
}

.lgv-cache-track {
  display: flex;
  flex: 1;
  min-width: 0;
  gap: 2px;
}

.lgv-cap-empty {
  display: grid;
  flex: 1;
  place-items: center;
  border-radius: 4px;
  background: var(--ui-bg-accented);
  font-size: 10px;
  color: var(--ui-text-muted);
}

.lgv-seg {
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: var(--sc, #888);
  cursor: pointer;
  transition: opacity 0.15s ease, transform 0.15s ease, filter 0.15s ease;
}

.lgv-seg:hover,
.lgv-seg.on {
  opacity: 1;
  filter: brightness(1.1);
  transform: scaleY(1.25);
}

.lgv-seg.dim {
  opacity: 0.24;
}

.lgv-seg.is-orig {
  flex: 0 0 88px;
  display: grid;
  place-items: center;
  padding: 0 6px;
  background: repeating-linear-gradient(135deg, rgba(113, 113, 122, 0.28) 0 5px, rgba(113, 113, 122, 0.18) 5px 10px);
  font-size: 10px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

html.dark .lgv-seg.is-orig {
  background: repeating-linear-gradient(135deg, #4b4b54 0 5px, #5a5a64 5px 10px);
  color: #f0f0f2;
}

.lgv-seg.run {
  background-image: repeating-linear-gradient(
    135deg,
    var(--sc, #888) 0 5px,
    color-mix(in srgb, var(--sc, #888) 60%, #000) 5px 10px
  );
  background-size: 14px 14px;
  animation: lgv-stripe 1s linear infinite;
}

@keyframes lgv-stripe {
  to { background-position: 14px 0; }
}

.lgv-brk {
  display: grid;
  place-items: center;
  width: 11px;
  font-size: 12px;
  line-height: 1;
  color: var(--ui-text-muted);
}

/* 关系树画布 */
.lgv-canvas {
  border-radius: 14px;
  background: color-mix(in srgb, var(--ui-bg-accented) 48%, var(--ui-bg));
  padding: 24px 22px 14px;
  box-sizing: border-box;
  flex-shrink: 0;
  /* 对话框变窄时树等比缩小，窄到不能再小（svg 最小宽度）才在框内横向滚动，不溢出、不压到别的东西 */
  overflow-x: auto;
  scrollbar-width: thin;
}

html.dark .lgv-canvas {
  background: #17171a;
}

.lgv-svg {
  width: 100%;
  min-width: 480px;
  height: auto;
  display: block;
  overflow: visible;
  /* 展开卡片时给卡片让出高度（max-height 由脚本按可视区域计算），变化是平滑的 */
  transition: max-height 0.26s cubic-bezier(0.3, 0.7, 0.2, 1);
}

/* 连线（不响应点击） */
.lgv-edge {
  fill: none;
  stroke: color-mix(in srgb, var(--ui-text-muted) 65%, transparent);
  stroke-width: 1.5;
  pointer-events: none;
  transition: stroke 0.18s ease, stroke-width 0.18s ease, opacity 0.18s ease;
}

.lgv-edge.dashed {
  stroke-dasharray: 5 4;
}

.lgv-edge.off-seg {
  stroke: color-mix(in srgb, var(--ui-text-muted) 38%, transparent);
  stroke-dasharray: 2 4;
}

/* 分支高亮：连线随目标节点的类别色亮起并加粗，其余压暗 */
.lgv-edge.hl-on {
  stroke: var(--sc);
  stroke-width: 2.8;
}

.lgv-edge.hl-prev {
  stroke: color-mix(in srgb, var(--sc) 62%, transparent);
  stroke-width: 2.2;
}

.lgv-edge.hl-dim {
  opacity: 0.22;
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

/* 圆点开关（唯一响应连线点击的地方；点它不改变钉住的分支） */
.lgv-dot-ctl {
  cursor: pointer;
}

.lgv-dot-ctl,
.lgv-lock,
.lgv-cnt-tag {
  transition: opacity 0.18s ease;
}

.lgv-dot-ctl.hl-dim,
.lgv-lock.hl-dim,
.lgv-cnt-tag.hl-dim {
  opacity: 0.35;
}

.lgv-dot-ctl.hl-dim:hover {
  opacity: 1;
}

.lgv-dot-ctl:focus-visible {
  outline: none;
}

.lgv-dot-ctl:focus-visible .lgv-sw-ring {
  stroke: var(--ui-text-highlighted);
  stroke-width: 2.2;
}

.lgv-sw-ring {
  fill: var(--ui-bg);
  stroke: var(--ui-text-muted);
  stroke-width: 1.4;
  transition: transform 0.14s ease, stroke 0.14s ease, fill 0.14s ease;
}

html.dark .lgv-sw-ring {
  fill: #232326;
}

.lgv-sw-ring.off {
  stroke: var(--sd-ok);
}

.lgv-sw-ring.on-demand {
  stroke-dasharray: 3 2;
}

.lgv-dot-ctl:hover .lgv-sw-ring {
  transform: scale(1.18);
  stroke: var(--ui-text-highlighted);
  fill: var(--ui-bg-accented);
}

.lgv-dot-ctl:hover .lgv-sw-ring.off {
  stroke: var(--sd-ok);
  fill: color-mix(in srgb, var(--sd-ok) 18%, var(--ui-bg));
}

.lgv-sw-fill {
  fill: var(--ui-text-highlighted);
  transition: transform 0.14s ease;
}

.lgv-sw-half {
  fill: var(--ui-text-highlighted);
}

.lgv-sw-dash-ico {
  fill: none;
  stroke: var(--ui-text-highlighted);
  stroke-width: 1.6;
  stroke-linecap: round;
}

.lgv-sw-plus {
  fill: none;
  stroke: var(--sd-ok);
  stroke-width: 1.7;
  stroke-linecap: round;
}

/* 状态不一致计数标签 */
.lgv-cnt-tag {
  pointer-events: none;
}

.lgv-cnt-tag rect {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1;
}

html.dark .lgv-cnt-tag rect {
  fill: #26262a;
  stroke: #404048;
}

.lgv-cnt-tag text {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 9.5px;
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
.lgv-node:focus,
.lgv-dot-ctl:focus {
  outline: none;
}

.lgv-node:focus-visible rect:first-of-type {
  stroke: var(--ui-text-highlighted);
  stroke-width: 2.2;
}

.lgv-node.off {
  opacity: 0.56;
}

.lgv-node.off rect:first-of-type {
  stroke-dasharray: 4 3;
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
  font-size: 14.5px;
  pointer-events: none;
  transition: fill 0.18s ease;
}

.lgv-sub {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 12px;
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

/* 图例 */
.lgv-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 6px;
  padding: 2px 4px;
  font-size: 11px;
  color: var(--ui-text-muted);
}

.lgv-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.lgv-legend-hint {
  margin-left: auto;
  opacity: 0.8;
}

.lgv-legend .sw {
  display: inline-block;
  width: 14px;
  height: 0;
  border-top: 1.8px solid var(--ui-text-muted);
}

.lgv-legend .sw.dashed { border-top-style: dashed; }
.lgv-legend .sw.off { border-top-style: dotted; opacity: 0.6; }
.lgv-legend .sw.run { border-top-color: var(--sd-warn); border-top-style: dashed; }
.lgv-legend .sw.lock {
  width: 8px;
  height: 8px;
  border: 1.3px solid var(--ui-text-muted);
  border-radius: 2px;
}

/* 卡片过渡 */
.lgv-card-wrap {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.26s cubic-bezier(0.3, 0.7, 0.2, 1);
}

/* 展开时直接占好位置（树不动，滚动动画才能一步到位）；只有收起时高度才平滑回落，避免滚动位置被突然截断 */
.lgv-card-wrap.open {
  grid-template-rows: 1fr;
  transition: none;
}

/* 动画期间需要裁剪；上下左右多留出的空间（负 margin 抵消）让卡片阴影不被裁掉 */
.lgv-card-clip {
  min-height: 0;
  overflow: hidden;
  padding: 0 8px 24px;
  margin: 0 -8px -24px;
}

.lgv-card-wrap:not(.open) .lgv-card-clip {
  opacity: 0;
  transition: opacity 0.16s ease;
}

.lgv-card-wrap.open .lgv-card-clip {
  opacity: 1;
  transition: opacity 0.2s ease 0.04s;
}

/* 类别色 */
.sc-orig { --sc: #71717a; }
.sc-thumb { --sc: #4f8ef7; }
.sc-mini { --sc: #8b76e8; }
.sc-hash { --sc: #2fb3a3; }
.sc-heic { --sc: #d96ea6; }
.sc-preview { --sc: #e59a24; }
.sc-gps { --sc: #4f8ef7; }
.sc-info { --sc: #5ba972; }

html[data-motion='low'] .lgv-edge.run,
html[data-motion='low'] .lgv-seg.run {
  animation: none;
}

html[data-motion='low'] .lgv-edge,
html[data-motion='low'] .lgv-seg,
html[data-motion='low'] .lgv-sw-ring,
html[data-motion='low'] .lgv-node,
html[data-motion='low'] .lgv-node rect:first-of-type,
html[data-motion='low'] .lgv-accent,
html[data-motion='low'] .lgv-title,
html[data-motion='low'] .lgv-sub,
html[data-motion='low'] .lgv-dot-ctl,
html[data-motion='low'] .lgv-lock,
html[data-motion='low'] .lgv-cnt-tag,
html[data-motion='low'] .lgv-scope-btn,
html[data-motion='low'] .lgv-scope-caret,
html[data-motion='low'] .lgv-card-wrap,
html[data-motion='low'] .lgv-card-clip,
html[data-motion='low'] .lgv-svg {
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

.lgv-pop-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.lgv-pop-item:hover {
  background: rgba(127, 127, 127, 0.14);
}

.lgv-pop-item.on {
  background: rgba(127, 127, 127, 0.18);
  font-weight: 600;
}

.lgv-pop-item.danger {
  color: #b4472c;
}

html.dark .lgv-pop-item.danger {
  color: #e48a6c;
}

.lgv-pop-item.danger:hover {
  background: rgba(180, 71, 44, 0.1);
}

html.dark .lgv-pop-item.danger:hover {
  background: rgba(228, 138, 108, 0.14);
}

.lgv-pop-sub {
  margin-left: auto;
  font-size: 11px;
  color: var(--ui-text-muted);
  font-weight: 400;
}

.lgv-pop-sep {
  height: 1px;
  margin: 4px 6px;
  background: rgba(127, 127, 127, 0.22);
}

.lgv-line-swatch {
  display: inline-block;
  width: 14px;
  height: 0;
  flex-shrink: 0;
  border-top: 2px solid currentColor;
}

.lgv-line-swatch.dashed { border-top-style: dashed; }
.lgv-line-swatch.off { border-top-style: dotted; }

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
  font-size: 11px;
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
  font-size: 12px;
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
  font-size: 12px;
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
  font-size: 13px;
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
  font-size: 11px;
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
