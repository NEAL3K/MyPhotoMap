<template>
  <section class="lgc" role="region" :aria-label="`${nodeTitle} 维护详情`">
    <header class="lgc-head">
      <div class="lgc-head-main">
        <button v-if="nodeKey === 'preview-eager' || nodeKey === 'preview-on-demand'"
          type="button" class="lgc-back" aria-label="返回高像素预览" @click="emit('select-node', 'preview')">
          ‹ 高像素预览
        </button>
        <div class="lgc-title-wrap">
          <span class="lgc-sw" :class="toneClass" aria-hidden="true"></span>
          <h5 class="lgc-title">{{ nodeTitle }}</h5>
          <span v-if="badgeText" class="lgc-tag" :class="[badgeTone, { 'has-tip': !!badgeTip }]"
            v-tooltip="badgeTip">{{ badgeText }}</span>
        </div>
      </div>
      <div class="lgc-head-right">
        <span v-if="headerSize" class="lgc-size">{{ headerSize }}</span>
        <button type="button" class="lgc-close" aria-label="收起详情卡片" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </header>

    <!-- ===== 高像素预览三张卡片：总卡片 / 常驻 / 按需（单图库与全部图库同一结构） ===== -->
    <template v-if="isPreviewCard">
      <!-- 总卡片：高像素预览 -->
      <template v-if="nodeKey === 'preview'">
        <template v-if="previewAllOff">
          <p v-if="pvAllOffBytes > 0" class="lgc-desc">已有缓存 {{ formatBytes(pvAllOffBytes) }}</p>
          <div v-if="mode === 'single' && pvAllOffBytes > 0" class="lgc-actions">
            <div class="lgc-acts-right">
              <button type="button" class="lib-danger-link" :disabled="batchBusy"
                @click="onPreviewOffClean">清理缓存</button>
            </div>
          </div>
        </template>
        <template v-else>
          <div class="lgc-pv-rows">
            <button type="button" class="lgc-pv-row"
              v-tooltip="PREVIEW_MODE_COPY.eager.tip"
              @click="emit('select-node', 'preview-eager')">
              <span class="lgc-pv-line solid" aria-hidden="true"></span>
              <span class="lgc-pv-name">常驻</span>
              <span v-if="pvSplit.eagerLibs.length > 0" class="lgc-pv-mid">
                {{ pvSplit.eagerLibs.length }} 个图库 · {{ eagerProgress }}
              </span>
              <span v-else class="lgc-pv-mid muted">暂无图库</span>
              <span class="lgc-pv-size" :class="{ muted: pvSplit.eagerLibs.length === 0 }">{{ formatBytes(pvSplit.eagerLibs.length > 0 ? pvSplit.eagerBytes : 0) }}</span>
              <span class="lgc-pv-chev" aria-hidden="true">›</span>
            </button>

            <button type="button" class="lgc-pv-row"
              v-tooltip="PREVIEW_MODE_COPY['on-demand'].tip"
              @click="emit('select-node', 'preview-on-demand')">
              <span class="lgc-pv-line dashed" aria-hidden="true"></span>
              <span class="lgc-pv-name">按需</span>
              <span v-if="pvSplit.onDemandLibs.length > 0" class="lgc-pv-mid">
                {{ pvSplit.onDemandLibs.length }} 个图库 · {{ onDemandProgress }} · 上限 {{ limitLabelText }}
              </span>
              <span v-else class="lgc-pv-mid muted">暂无图库</span>
              <span class="lgc-pv-size" :class="{ muted: pvSplit.onDemandLibs.length === 0 }">{{ formatBytes(pvSplit.onDemandLibs.length > 0 ? pvSplit.onDemandBytes : 0) }}</span>
              <span class="lgc-pv-chev" aria-hidden="true">›</span>
            </button>

            <div v-if="pvSplit.offLibs.length > 0" class="lgc-pv-row is-static">
              <span class="lgc-pv-line dotted" aria-hidden="true"></span>
              <span class="lgc-pv-name">关闭</span>
              <span class="lgc-pv-mid muted">{{ pvSplit.offLibs.length }} 个图库 · 不生成</span>
            </div>
          </div>

          <!-- 单图库没有明细行，清理按钮保留在这里；全部图库已并入下方「各图库明细」行右侧 -->
          <div v-if="mode === 'single' && pvCleanItems.length" class="lgc-actions">
            <div class="lgc-acts-right">
              <LibraryActionMenu label="清理缓存" danger placement="bottom-end" aria-label="清理高像素预览缓存"
                empty-label="无可清理缓存" :items="pvCleanItems"
                :all-label="`全部清理（${formatBytes(pvCleanTotalBytes)}）`"
                :disabled="batchBusy" @pick="onPreviewCleanPick" />
            </div>
          </div>
        </template>
      </template>

      <!-- 常驻卡片 -->
      <template v-else-if="nodeKey === 'preview-eager'">
        <template v-if="pvSplit.eagerLibs.length > 0">
          <p class="lgc-desc">{{ eagerProgress }}</p>

          <LibraryTaskBar v-if="mode === 'single' && singleTask" :task="singleTask" class="lgc-task" />
          <div v-else-if="mode === 'single' && singleBanner" class="lgc-banner" :class="{ 'is-err': singleBanner.isError }">
            <span class="lgc-banner-text">{{ singleBanner.text }}</span>
            <button type="button" class="lgc-banner-x" aria-label="关闭提示" @click="singleBanner.dismiss()">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>

          <!-- 有「补齐 / 全部重新生成」时保持独立操作行；只有「清理缓存」时（全部图库）并入下方明细行右侧 -->
          <div v-if="!(mode === 'single' && singleTask) && showEagerActionRow" class="lgc-actions">
            <div v-if="hasEagerPrimaryActions" class="lgc-acts-left">
              <span v-if="eagerPlan.fill > 0" class="tip-host" v-tooltip="batchBusy ? '处理中…' : ''">
                <button type="button" class="act-btn primary lgc-btn" :disabled="batchBusy || !eagerPlan.fillLibs.length"
                  @click="onEagerFill">补齐</button>
              </span>
              <button v-if="eagerPlan.rebuild > 0" type="button" class="act-btn lgc-btn"
                :disabled="batchBusy || !eagerPlan.rebuildLibs.length"
                @click="onEagerRebuild">全部重新生成</button>
            </div>
            <div v-if="eagerCanClean" class="lgc-acts-right">
              <button type="button" class="lib-danger-link" :disabled="batchBusy"
                @click="emit('batch-kind-delete', 'preview', pvSplit.eagerLibs, 'eager')">清理缓存</button>
            </div>
          </div>
        </template>
      </template>

      <!-- 按需卡片 -->
      <template v-else-if="nodeKey === 'preview-on-demand'">
        <p v-if="pvSplit.onDemandLibs.length > 0" class="lgc-desc">
          {{ onDemandProgress }}
        </p>

        <OnDemandCacheLimitBar
          :mode="mode"
          :all-libs="allLibs"
          :focus-lib="mode === 'single' ? singleLib : null"
          :summaries="summaries"
          :storage-by-key="storageByKey"
          v-model:open="limitOpen"
          @limit-saved="onLimitSaved"
        />

        <!-- 单图库没有明细行，清理按钮保留在这里；全部图库已并入下方「各图库明细」行右侧 -->
        <div v-if="mode === 'single' && pvSplit.onDemandLibs.length > 0 && onDemandCanClean" class="lgc-actions">
          <div class="lgc-acts-right">
            <button type="button" class="lib-danger-link" :disabled="batchBusy"
              @click="emit('batch-kind-delete', 'preview', pvSplit.onDemandLibs, 'on-demand')">清理缓存</button>
          </div>
        </div>
      </template>

      <!-- 各图库明细表（全部图库模式；三张卡片沿用同一张表，范围各异） -->
      <template v-if="mode === 'all'">
        <div v-if="pvDetailLibs.length" class="lgc-detail">
          <div class="lgc-detail-bar">
            <button type="button" class="lgc-detail-toggle is-inline" :aria-expanded="detailOpen" @click="detailOpen = !detailOpen">
              <svg class="lgc-detail-caret" :class="{ open: detailOpen }" viewBox="0 0 16 16" width="12" height="12"
                fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
                aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
              <span>各图库明细 · {{ pvDetailLibs.length }} 个</span>
              <span v-if="!detailOpen && pvDetailBrief" class="lgc-detail-brief is-follow">{{ pvDetailBrief }}</span>
            </button>
            <div v-if="showPvDetailClean" class="lgc-detail-right">
              <LibraryActionMenu v-if="nodeKey === 'preview' && !previewAllOff"
                label="清理缓存" danger placement="bottom-end" aria-label="清理高像素预览缓存"
                empty-label="无可清理缓存" :items="pvCleanItems"
                :all-label="`全部清理（${formatBytes(pvCleanTotalBytes)}）`"
                :disabled="batchBusy" @pick="onPreviewCleanPick" />
              <button v-else-if="nodeKey === 'preview' && previewAllOff"
                type="button" class="lib-danger-link" :disabled="batchBusy"
                @click="onPreviewOffClean">清理缓存</button>
              <button v-else-if="nodeKey === 'preview-eager'"
                type="button" class="lib-danger-link" :disabled="batchBusy"
                @click="emit('batch-kind-delete', 'preview', pvSplit.eagerLibs, 'eager')">清理缓存</button>
              <button v-else-if="nodeKey === 'preview-on-demand'"
                type="button" class="lib-danger-link" :disabled="batchBusy"
                @click="emit('batch-kind-delete', 'preview', pvSplit.onDemandLibs, 'on-demand')">清理缓存</button>
            </div>
          </div>
          <div v-if="detailOpen" class="lgc-detail-body">
            <div class="lgc-list" role="table" aria-label="各图库明细">
              <div class="lgc-row lgc-row-head" role="row">
                <span role="columnheader">图库</span>
                <span role="columnheader" class="num">进度</span>
                <span role="columnheader" class="num">大小</span>
                <span role="columnheader" class="act">准备方式</span>
              </div>
              <div v-for="item in detailRows" :key="item.key" class="lgc-row" role="row">
                <span role="cell" class="lgc-cell-name">
                  <button type="button" class="lgc-row-name" @click="emit('select-lib', item.lib)">
                    <span class="lgc-row-name-text">{{ nameOf(item.lib) }}</span>
                    <span v-if="item.lib.root !== null && !item.lib.online" class="lgc-warn-tag">离线</span>
                  </button>
                </span>
                <span role="cell" class="lgc-row-stat num" :class="{ muted: item.off, warn: item.warn }">{{ item.statusText }}</span>
                <span role="cell" class="lgc-row-size num">{{ item.sizeText }}</span>
                <div role="cell" class="lgc-cell-act">
                  <div v-if="item.task" class="lgc-row-task">
                    <span class="lgc-row-pct">{{ taskPctText(item.task) }}</span>
                    <button type="button" class="lgc-row-cancel" :aria-label="`取消 ${nameOf(item.lib)} 的任务`"
                      :disabled="item.task.cancelling" @click="askCancel(item.task)">取消</button>
                  </div>
                  <div v-else class="lgc-mini-pill" role="group"
                    :aria-label="`${nameOf(item.lib)} 高像素预览方式`">
                    <button type="button" :class="{ on: item.lib.previewMode === 'eager' }"
                      :aria-pressed="item.lib.previewMode === 'eager'" :disabled="batchBusy"
                      v-tooltip="PREVIEW_MODE_COPY.eager.tip"
                      @click="emit('set-preview-mode', 'eager', [item.lib])">{{ PREVIEW_MODE_COPY.eager.label }}</button>
                    <button type="button" :class="{ on: item.lib.previewMode === 'on-demand' }"
                      :aria-pressed="item.lib.previewMode === 'on-demand'" :disabled="batchBusy"
                      v-tooltip="PREVIEW_MODE_COPY['on-demand'].tip"
                      @click="emit('set-preview-mode', 'on-demand', [item.lib])">{{ PREVIEW_MODE_COPY['on-demand'].label }}</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <p v-else-if="nodeKey === 'preview'" class="lgc-note">请先在上方选择至少一个图库。</p>
      </template>
    </template>

    <!-- ===== 单图库模式：固定三行（标题行 / 一句话现状 / 操作按钮），不写长解释 ===== -->
    <template v-else-if="mode === 'single' && singleLib">
      <p v-if="singleDesc" class="lgc-desc">{{ singleDesc }}</p>

      <!-- 运行中任务进度与取消 -->
      <LibraryTaskBar v-if="singleTask" :task="singleTask" class="lgc-task" />

      <!-- 提示 / 错误栏 -->
      <div v-else-if="singleBanner" class="lgc-banner" :class="{ 'is-err': singleBanner.isError }">
        <span class="lgc-banner-text">{{ singleBanner.text }}</span>
        <button type="button" class="lgc-banner-x" aria-label="关闭提示" @click="singleBanner.dismiss()">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>

      <!-- 第三行：操作按钮，主按钮在左，「清理缓存」在右；用不了的操作直接隐藏，不放灰按钮 -->
      <div v-if="!singleTask && !cardBusy && hasSingleActions" class="lgc-actions">
        <div v-if="singlePrimary || singleSecondary.length" class="lgc-acts-left">
          <button v-if="singlePrimary" type="button" class="act-btn primary lgc-btn"
            :disabled="nodeKey === 'orig' && rescanOpen"
            @click="onSinglePrimary">{{ singlePrimary.label }}</button>
          <button v-for="(btn, i) in singleSecondary" :key="i" type="button" class="act-btn lgc-btn"
            v-tooltip="btn.tip || ''" @click="btn.action()">{{ btn.label }}</button>
        </div>
        <div v-if="singleDanger" class="lgc-acts-right">
          <button type="button" class="lib-danger-link"
            @click="singleDanger.action()">{{ singleDanger.label }}</button>
        </div>
      </div>

      <!-- 原图节点「重新扫描」内联展开 -->
      <div v-if="nodeKey === 'orig' && !singleTask" ref="rescanWrapRef" class="lgc-rescan" :class="{ open: rescanOpen }" :inert="!rescanOpen">
        <div class="lgc-rescan-clip">
          <div class="lgc-rescan-in">
            <ScanThreadSlider
              v-model="rescanThreads"
              :physical-cores="physicalCores"
              :logical-cores="logicalCores"
              :default-threads="defaultThreads"
              :max-threads="maxThreads"
              :disabled="rescanStarting"
              :error-text="rescanError"
            />
            <div class="lgc-rescan-btns">
              <button type="button" class="act-btn quiet lgc-btn" :disabled="rescanStarting" @click="rescanOpen = false">取消</button>
              <button type="button" class="act-btn primary lgc-btn" :disabled="rescanStarting" @click="startRescan">
                {{ rescanStarting ? '启动中…' : '开始扫描' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- ===== 全部图库模式：汇总 + 批量操作 + 明细列表 ===== -->
    <template v-else>
      <p v-if="batchDesc" class="lgc-desc"><span v-tooltip="batchDescTip">{{ batchDesc }}</span></p>
      <p v-for="n in skipNotes" :key="n" class="lgc-skip-note">{{ n }}</p>

      <!-- 批量操作按钮：动词不带数字，具体张数与大小放确认框；不可用的操作直接隐藏 -->
      <div v-if="hasBatchActions" class="lgc-actions">
        <div v-if="!allOff && (batchFillCount > 0 || batchRebuildTotal > 0)" class="lgc-acts-left">
          <span v-if="batchFillCount > 0" class="tip-host" v-tooltip="batchBusy ? '处理中…' : ''">
            <button type="button" class="act-btn primary lgc-btn" :disabled="batchBusy || !fillLibs.length"
              @click="emit('batch-kind-fill', cacheKind!, fillLibs)">补齐</button>
          </span>
          <button v-if="cacheKind && batchRebuildTotal > 0" type="button" class="act-btn lgc-btn"
            :disabled="batchBusy || !rebuildLibs.length"
            @click="emit('batch-kind-rebuild', cacheKind, rebuildLibs)">全部重新生成</button>
        </div>
        <div v-if="canBatchDelete && batchDelBytes > 0" class="lgc-acts-right">
          <button type="button" class="lib-danger-link" :disabled="batchBusy || !selectedLibs.length"
            @click="emit('batch-kind-delete', cacheKind as 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', selectedLibs)">清理缓存</button>
        </div>
      </div>
      <p v-if="nodeKey === 'geocode'" class="lgc-note">请在下方点击具体图库进入查询地名。</p>

      <!-- 按图库明细：默认收起，展开后由外层面板统一滚动（卡片里不再套一层自己的滚动条） -->
      <div v-if="selectedLibs.length" class="lgc-detail">
        <button type="button" class="lgc-detail-toggle" :aria-expanded="detailOpen" @click="detailOpen = !detailOpen">
          <svg class="lgc-detail-caret" :class="{ open: detailOpen }" viewBox="0 0 16 16" width="12" height="12"
            fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
            aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
          <span>各图库明细 · {{ selectedLibs.length }} 个</span>
          <span v-if="!detailOpen && detailBrief" class="lgc-detail-brief">{{ detailBrief }}</span>
        </button>
        <div v-if="detailOpen" class="lgc-detail-body">
      <!-- 标准表格：每一列用同一套 grid 列宽，所有行（含表头）的同一列严格对齐 -->
      <div class="lgc-list" role="table" aria-label="各图库明细">
        <div class="lgc-row lgc-row-head" role="row">
          <span role="columnheader">图库</span>
          <span role="columnheader" class="num">进度</span>
          <span role="columnheader" class="num">大小</span>
          <span role="columnheader" class="act">{{ nodeKey === 'preview' ? '准备方式' : '' }}</span>
        </div>
        <div v-for="item in detailRows" :key="item.key" class="lgc-row" role="row">
          <span role="cell" class="lgc-cell-name">
            <button type="button" class="lgc-row-name" @click="emit('select-lib', item.lib)">
              <span class="lgc-row-name-text">{{ nameOf(item.lib) }}</span>
              <span v-if="item.lib.root !== null && !item.lib.online" class="lgc-warn-tag">离线</span>
            </button>
          </span>
          <span role="cell" class="lgc-row-stat num" :class="{ muted: item.off, warn: item.warn }">{{ item.statusText }}</span>
          <span role="cell" class="lgc-row-size num">{{ item.sizeText }}</span>
          <div role="cell" class="lgc-cell-act">
            <div v-if="item.task" class="lgc-row-task">
              <span class="lgc-row-pct">{{ taskPctText(item.task) }}</span>
              <button type="button" class="lgc-row-cancel" :aria-label="`取消 ${nameOf(item.lib)} 的任务`"
                :disabled="item.task.cancelling" @click="askCancel(item.task)">取消</button>
            </div>
            <div v-else-if="nodeKey === 'preview'" class="lgc-mini-pill" role="group"
              :aria-label="`${nameOf(item.lib)} 高像素预览方式`">
              <button type="button" :class="{ on: item.lib.previewMode === 'eager' }"
                :aria-pressed="item.lib.previewMode === 'eager'" :disabled="batchBusy"
                v-tooltip="PREVIEW_MODE_COPY.eager.tip"
                @click="emit('set-preview-mode', 'eager', [item.lib])">{{ PREVIEW_MODE_COPY.eager.label }}</button>
              <button type="button" :class="{ on: item.lib.previewMode === 'on-demand' }"
                :aria-pressed="item.lib.previewMode === 'on-demand'" :disabled="batchBusy"
                v-tooltip="PREVIEW_MODE_COPY['on-demand'].tip"
                @click="emit('set-preview-mode', 'on-demand', [item.lib])">{{ PREVIEW_MODE_COPY['on-demand'].label }}</button>
            </div>
          </div>
        </div>
      </div>
        </div>
      </div>
      <p v-else class="lgc-note">请先在上方选择至少一个图库。</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import LibraryActionMenu from './LibraryActionMenu.vue'
import LibraryTaskBar from './LibraryTaskBar.vue'
import OnDemandCacheLimitBar from './OnDemandCacheLimitBar.vue'
import ScanThreadSlider from './ScanThreadSlider.vue'
import { useScanThreads } from '../../composables/scanThreads'
import { scrollParentOf, smoothScrollTo } from './graphLayout'
import { computeWireStates, isWireSpec } from './graphWires'
import type { MaintRowSpec } from './LibraryMaintPanel.vue'
import { adoptTask, askCancel, type TaskInfo } from '../../composables/tasks'
import type { StorageParts } from '../../composables/libraryStorage'
import { samePath } from '../../utils/folderPath'
import { formatBytes, formatSize, keyOf, nameOf, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'
import {
  blockedNote,
  cacheBytesOf,
  generatedCount,
  kindPlanOf,
  libKindPlan,
  libKindStatus,
  PREVIEW_MODE_COPY,
  previewSplitOf,
  skipNote,
  skipReasonOf,
  type CacheKind,
  type PreviewScope,
} from './libraryCachePlan'
import { placeTotals } from './placeTotals'

export type GraphNodeKey =
  | 'orig'
  | 'thumb'
  | 'mini-thumb'
  | 'thumbhash'
  | 'heic'
  | 'preview'
  | 'preview-eager'
  | 'preview-on-demand'
  | 'gps'
  | 'geocode'
export type { CacheKind }

const props = defineProps<{
  nodeKey: GraphNodeKey
  mode: 'single' | 'all'
  allLibs: LibraryInfo[]
  singleLib: LibraryInfo | null
  selectedLibs: LibraryInfo[]
  rowsByKey: Partial<Record<string, MaintRowSpec>>
  summaries: Record<string, LibraryMaintSummary>
  storageByKey: Record<string, StorageParts>
  activeTasks: TaskInfo[]
  openDisabled?: boolean
  openTip?: string
  batchBusy?: boolean
}>()

// 明细列表是否展开（由外层保存，切换节点时保持）
const detailOpen = defineModel<boolean>('detailOpen', { default: false })
// 「按需缓存上限」设置行默认折成一行，点开原地展开
const limitOpen = defineModel<boolean>('limitOpen', { default: false })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select-node', key: GraphNodeKey): void
  (e: 'select-lib', lib: LibraryInfo): void
  (e: 'open-folder', lib: LibraryInfo): void
  (e: 'set-preview-mode', mode: PreviewMode, targets: LibraryInfo[]): void
  (e: 'batch-kind-fill', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-rebuild', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-delete', kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', targets: LibraryInfo[], scope?: PreviewScope): void
  (e: 'limit-saved'): void
}>()

const META: Record<GraphNodeKey, { title: string; tone: string }> = {
  orig: { title: '原图', tone: 'sc-orig' },
  thumb: { title: '缩略图', tone: 'sc-thumb' },
  'mini-thumb': { title: '迷你缩略图', tone: 'sc-mini' },
  thumbhash: { title: '占位图', tone: 'sc-hash' },
  heic: { title: 'HEIC 转换', tone: 'sc-heic' },
  preview: { title: '高像素预览', tone: 'sc-preview' },
  'preview-eager': { title: '常驻', tone: 'sc-preview' },
  'preview-on-demand': { title: '按需', tone: 'sc-preview' },
  gps: { title: '位置（GPS）', tone: 'sc-gps' },
  geocode: { title: '地名', tone: 'sc-info' },
}

const nodeTitle = computed(() => META[props.nodeKey].title)
const toneClass = computed(() => META[props.nodeKey].tone)

const isPreviewCard = computed(
  () => props.nodeKey === 'preview' || props.nodeKey === 'preview-eager' || props.nodeKey === 'preview-on-demand',
)
const isCacheKind = (k: GraphNodeKey): k is CacheKind =>
  k === 'thumb' || k === 'mini-thumb' || k === 'thumbhash' || k === 'heic' || k === 'preview'
const cacheKind = computed<CacheKind | null>(() => (isCacheKind(props.nodeKey) ? props.nodeKey : null))
const canBatchDelete = computed(() => cacheKind.value !== null && cacheKind.value !== 'thumb')

// ===== 高像素预览三张卡片共用同一份拆分统计（与关系图节点同源） =====
const pvScopeLibs = computed(() => (props.mode === 'single' ? (props.singleLib ? [props.singleLib] : []) : props.selectedLibs))
const pvSplit = computed(() => previewSplitOf(pvScopeLibs.value, props.summaries, props.storageByKey))
const pvActiveLibs = computed(() => [...pvSplit.value.eagerLibs, ...pvSplit.value.onDemandLibs])
const eagerPlan = computed(() => kindPlanOf('preview', pvSplit.value.eagerLibs, props.summaries))
const eagerProgress = computed(() => {
  const s = pvSplit.value
  if (s.eagerBusy) return s.eagerBusy
  return s.eagerCounting ? '统计中…' : `已有 ${s.eagerDone.toLocaleString()} / ${s.eagerTotal.toLocaleString()} 张${blockedNote('preview', s.eagerBlocked)}`
})
const onDemandProgress = computed(() =>
  pvSplit.value.onDemandBusy ?? (pvSplit.value.onDemandCounting ? '统计中…' : `已有 ${pvSplit.value.onDemandDone.toLocaleString()} 张`),
)
const eagerCanClean = computed(() => pvSplit.value.eagerBytes > 0)
const onDemandCanClean = computed(() => pvSplit.value.onDemandBytes > 0)
const hasEagerPrimaryActions = computed(() => eagerPlan.value.fill > 0 || eagerPlan.value.rebuild > 0)
// 全部图库模式下，如果常驻卡片只有「清理缓存」，则并入下方「各图库明细」行右侧，不再单独占一行
const showEagerActionRow = computed(() => hasEagerPrimaryActions.value || (props.mode === 'single' && eagerCanClean.value))
const previewAllOff = computed(() => pvScopeLibs.value.length > 0 && pvSplit.value.activeCount === 0)
const pvAllOffBytes = computed(() => pvSplit.value.allBytes)

// 高像素预览总卡片「清理缓存」下拉菜单：大小为 0 的项不显示，只剩一项不显示全部清理
const pvCleanRows = computed(() => {
  const rows: { key: 'eager' | 'on-demand'; label: string; bytes: number }[] = []
  if (pvSplit.value.eagerBytes > 0) {
    rows.push({ key: 'eager', label: PREVIEW_MODE_COPY.eager.label, bytes: pvSplit.value.eagerBytes })
  }
  if (pvSplit.value.onDemandBytes > 0) {
    rows.push({ key: 'on-demand', label: PREVIEW_MODE_COPY['on-demand'].label, bytes: pvSplit.value.onDemandBytes })
  }
  return rows
})
const pvCleanItems = computed(() => pvCleanRows.value.map((r) => ({ key: r.key, label: r.label, sub: formatBytes(r.bytes) })))
const pvCleanTotalBytes = computed(() => pvCleanRows.value.reduce((n, r) => n + r.bytes, 0))
const showPvDetailClean = computed(() => {
  if (props.nodeKey === 'preview') {
    return previewAllOff.value ? pvAllOffBytes.value > 0 : pvCleanItems.value.length > 0
  }
  if (props.nodeKey === 'preview-eager') {
    return !hasEagerPrimaryActions.value && eagerCanClean.value
  }
  if (props.nodeKey === 'preview-on-demand') {
    return onDemandCanClean.value
  }
  return false
})

function onPreviewCleanPick(key: string) {
  if (key === 'eager') emit('batch-kind-delete', 'preview', pvSplit.value.eagerLibs, 'eager')
  else if (key === 'on-demand') emit('batch-kind-delete', 'preview', pvSplit.value.onDemandLibs, 'on-demand')
  else if (key === 'all') emit('batch-kind-delete', 'preview', pvActiveLibs.value, 'all')
}
function onPreviewOffClean() {
  emit('batch-kind-delete', 'preview', pvSplit.value.offLibs, 'all')
}

// 范围内各连线的统一状态（与关系图节点、黑白球同源）
const wireStates = computed(() => computeWireStates(pvScopeLibs.value))
const curWireState = computed(() => (isWireSpec(props.nodeKey) ? wireStates.value[props.nodeKey] : null))
const isNodePartial = computed(() => {
  const ws = curWireState.value
  return !!ws && ws.state === 'partial'
})
const isNodeAllOff = computed(() => {
  const ws = curWireState.value
  if (!ws || pvScopeLibs.value.length === 0) return false
  if (props.nodeKey === 'preview-eager' || props.nodeKey === 'preview-on-demand') return false
  return ws.state === 'disconnected'
})

const pvDetailLibs = computed(() => {
  if (props.nodeKey === 'preview-eager') return pvSplit.value.eagerLibs
  if (props.nodeKey === 'preview-on-demand') return pvSplit.value.onDemandLibs
  return props.selectedLibs
})
const pvDetailBrief = computed(() => {
  const n = pvSplit.value.eagerGapLibs
  if (n <= 0) return ''
  if (props.nodeKey === 'preview') return `${n} 个常驻图库有缺口`
  if (props.nodeKey === 'preview-eager') return `${n} 个图库有缺口`
  return ''
})

// 总卡片「按需」行显示当前全局缓存上限
const limitMb = ref<number | null>(null)
const limitLabelText = computed(() => {
  const mb = limitMb.value
  if (mb === null) return '…'
  return mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB` : `${mb} MB`
})
async function loadPreviewLimitMb() {
  try {
    const res = await fetch('/api/config/preview-cache-limit')
    if (!res.ok) return
    const d = await res.json()
    if (Number.isFinite(Number(d.limitMb))) limitMb.value = Number(d.limitMb)
  } catch {
    // 忽略读取失败，维持占位
  }
}
function onLimitSaved(savedMb: number) {
  limitMb.value = savedMb
  emit('limit-saved')
}
function onEagerFill() {
  if (props.mode === 'single' && singlePrimary.value) {
    singlePrimary.value.action()
    return
  }
  emit('batch-kind-fill', 'preview', eagerPlan.value.fillLibs)
}
function onEagerRebuild() {
  if (props.mode === 'single') {
    const rebuild = singleSecondary.value.find((b) => b.label === '全部重新生成')
    if (rebuild) {
      rebuild.action()
      return
    }
  }
  emit('batch-kind-rebuild', 'preview', eagerPlan.value.rebuildLibs)
}
onMounted(() => {
  void loadPreviewLimitMb()
})
watch(
  () => isPreviewCard.value,
  (v) => {
    if (v && limitMb.value === null) void loadPreviewLimitMb()
  },
)

// ===== 单图库模式：从 libraryCachePlan 与 rowsByKey 统一取数与操作 =====
const singleRow = computed<MaintRowSpec | null>(() => {
  if (props.nodeKey === 'orig') return props.rowsByKey['scan'] ?? null
  if (isPreviewCard.value) return props.rowsByKey['preview'] ?? null
  return props.rowsByKey[props.nodeKey] ?? null
})

const singleSummary = computed(() => (props.singleLib ? props.summaries[keyOf(props.singleLib)] : undefined))
const singleTask = computed(() => singleRow.value?.task ?? null)
const singleBanner = computed(() => singleRow.value?.banner ?? null)

const singleDesc = computed(() => {
  const l = props.singleLib
  if (!l) return ''
  const offline = l.root !== null && !l.online
  if (props.nodeKey === 'orig') {
    const scanText = singleRow.value?.desc ?? ''
    const parts = [`${l.photoCount.toLocaleString()} 张照片`]
    if (scanText) parts.push(scanText)
    if (offline) parts.push('文件夹当前离线')
    return parts.join(' · ')
  }
  if (props.nodeKey === 'gps') {
    const pct = l.photoCount ? (Math.floor((l.gpsCount * 1000) / l.photoCount) / 10) : 0
    const pctText = pct === 0 && l.gpsCount > 0 ? '<0.1' : String(pct)
    return `${l.gpsCount.toLocaleString()} / ${l.photoCount.toLocaleString()} 张带 GPS（${pctText}%）· 共 ${l.placeGroups.toLocaleString()} 个地点`
  }
  if (props.nodeKey === 'geocode') {
    if (l.disabledFeatures?.geocode) return ''
    if (singleTask.value) return singleRow.value?.desc ?? ''
    if (l.gpsCount === 0) return '没有带 GPS 的照片'
    return `已有 ${l.namedGroups.toLocaleString()} / ${l.placeGroups.toLocaleString()} 个地点${offline ? ' · 文件夹当前离线' : ''}`
  }
  if (singleRow.value?.isError || singleTask.value) return singleRow.value?.desc ?? ''
  // 5 类缓存的现状统一从 libraryCachePlan 取数，与节点、批量表、进度条同源
  if (isCacheKind(props.nodeKey)) {
    const s = singleSummary.value
    if (!s) return singleRow.value?.desc || '读取状态中…'
    const kind = props.nodeKey
    const p = libKindPlan(kind, l, s)
    if (p.busy) return p.busy
    const saved = generatedCount(kind, [l], props.summaries)
    const myBytes = cacheBytesOf(kind, l, props.summaries, props.storageByKey)
    if (p.skip) return myBytes > 0 ? `已有缓存 ${formatBytes(myBytes)}` : ''
    if (kind === 'preview') {
      if (p.relevant === 0) return '没有高像素照片'
      if (p.counting) return '统计中…'
      if (l.previewMode === 'on-demand') {
        return `已存 ${saved.toLocaleString()} / ${p.relevant.toLocaleString()} 张 · 本图库占用 ${formatBytes(myBytes)}`
      }
      return `已存 ${saved.toLocaleString()} / ${p.relevant.toLocaleString()} 张${blockedNote(kind, p.blocked)}${offline ? ' · 文件夹当前离线' : ''}`
    }
    if (kind === 'heic' && p.relevant === 0) return '没有 HEIC 照片'
    if (p.relevant === 0) return '没有照片'
    if (p.counting) return '统计中…'
    const needOnline = (kind === 'thumb' || kind === 'heic') && offline
    return `已有 ${p.done.toLocaleString()} / ${p.total.toLocaleString()} 张${blockedNote(kind, p.blocked)}${needOnline ? ' · 文件夹当前离线' : ''}`
  }
  return singleRow.value?.desc ?? ''
})

/** 这张卡片范围内正在进行的操作（「清理中」等） */
const cardBusy = computed(() => {
  if (!cacheKind.value && !isPreviewCard.value) return undefined
  const kind: CacheKind = cacheKind.value ?? 'preview'
  const libs = props.mode === 'single' ? (props.singleLib ? [props.singleLib] : []) : pvDetailLibs.value
  return libs.map((l) => props.summaries[keyOf(l)]?.busy?.[kind]).find(Boolean)
})

const headerSize = computed(() => {
  if (cardBusy.value) return ''
  if (props.nodeKey === 'preview') {
    return pvSplit.value.totalBytes > 0 ? formatBytes(pvSplit.value.totalBytes) : ''
  }
  if (props.nodeKey === 'preview-eager') {
    return pvSplit.value.eagerLibs.length > 0 && pvSplit.value.eagerBytes > 0
      ? formatBytes(pvSplit.value.eagerBytes)
      : ''
  }
  if (props.nodeKey === 'preview-on-demand') {
    return pvSplit.value.onDemandLibs.length > 0 && pvSplit.value.onDemandBytes > 0
      ? formatBytes(pvSplit.value.onDemandBytes)
      : ''
  }
  if (props.mode === 'single' && props.singleLib) {
    if (props.nodeKey === 'orig') return formatSize(props.singleLib.totalSize)
    if (props.nodeKey === 'gps' || props.nodeKey === 'geocode') return ''
    return singleRow.value?.sizeText && singleRow.value.sizeText !== '—' ? singleRow.value.sizeText : ''
  }
  if (props.nodeKey === 'orig') {
    const b = props.selectedLibs.reduce((n, l) => n + l.totalSize, 0)
    return formatSize(b)
  }
  if (props.nodeKey === 'gps' || props.nodeKey === 'geocode') return ''
  const b = detailRows.value.reduce((n, r) => n + r.bytes, 0)
  return b > 0 ? formatBytes(b) : ''
})

const badgeText = computed(() => {
  if (props.nodeKey === 'preview') {
    if (previewAllOff.value) return '已关闭'
    if (isNodePartial.value && curWireState.value) {
      return `已开启 ${curWireState.value.onCount} / ${curWireState.value.total} 个图库`
    }
    return pvSplit.value.activeCount > 0 ? `${pvSplit.value.activeCount} 个图库合计` : '暂无图库'
  }
  if (props.nodeKey === 'preview-eager') {
    return pvSplit.value.eagerLibs.length > 0 ? `${pvSplit.value.eagerLibs.length} 个图库` : '暂无图库'
  }
  if (props.nodeKey === 'preview-on-demand') {
    return pvSplit.value.onDemandLibs.length > 0 ? `${pvSplit.value.onDemandLibs.length} 个图库` : '暂无图库'
  }
  if (props.mode === 'single' && props.singleLib) {
    const l = props.singleLib
    if (singleTask.value) return singleTask.value.status === 'queued' ? '排队中' : '运行中'
    if (cardBusy.value) return cardBusy.value
    if (props.nodeKey === 'mini-thumb' && l.disabledFeatures?.['mini-thumb']) return '已关闭'
    if (props.nodeKey === 'thumbhash' && l.disabledFeatures?.thumbhash) return '已关闭'
    if (props.nodeKey === 'heic' && l.disabledFeatures?.heic) return '已关闭'
    if (props.nodeKey === 'geocode' && l.disabledFeatures?.geocode) return '已关闭'
    if (props.nodeKey === 'thumb') return '必需 · 已锁定'
    if (singleRow.value?.state === 'ok') return '已完成'
    if (singleRow.value?.state === 'warn') return '待补齐'
    return ''
  }
  if (props.nodeKey === 'thumb') return '必需 · 已锁定'
  if (isNodeAllOff.value) return '已关闭'
  if (isNodePartial.value && curWireState.value) {
    return `已开启 ${curWireState.value.onCount} / ${curWireState.value.total} 个图库`
  }
  const n = props.selectedLibs.length
  return n > 0 ? `${n} 个图库合计` : ''
})

const badgeTip = computed(() => {
  if (props.nodeKey === 'thumb') return '相册墙离不开缩略图，无法关闭'
  if (isNodeAllOff.value) {
    if (props.nodeKey === 'preview') {
      return '已关闭，不再生成；已有预览继续使用；从左侧节点的圆点连线到这里可重新开启'
    }
    if (props.nodeKey === 'geocode') {
      return '已关闭，已有地名保留；从左侧节点的圆点连线到这里可重新开启'
    }
    return '已关闭，已有缓存保留；从左侧节点的圆点连线到这里可重新开启'
  }
  return ''
})

const badgeTone = computed(() => {
  const b = badgeText.value
  if (b === '运行中' || b === '生成中' || b === '清理中' || b === '排队中' || b === '待补齐') return 'warn'
  if (b === '已完成') return 'ok'
  if (b === '已关闭') return 'off'
  return ''
})

const singlePrimary = computed(() => {
  const p = singleRow.value?.primary ?? null
  if (!p || p.disabled) return null
  return p
})

// 原图节点内联重新扫描
const {
  threadCount: savedThreads,
  defaultThreads,
  physicalCores,
  logicalCores,
  maxThreads,
  loadScanThreads,
  saveScanThreads,
} = useScanThreads()
const rescanWrapRef = ref<HTMLElement>()
const rescanOpen = ref(false)
const rescanThreads = ref(savedThreads.value)
const rescanStarting = ref(false)
const rescanError = ref('')

watch(
  () => [props.nodeKey, props.singleLib?.root, !!singleTask.value],
  () => {
    rescanOpen.value = false
    rescanError.value = ''
  },
)

function onSinglePrimary() {
  if (props.nodeKey === 'orig' && props.singleLib?.root) {
    rescanError.value = ''
    rescanThreads.value = savedThreads.value
    rescanOpen.value = true
    void loadScanThreads().then(() => {
      if (rescanOpen.value) rescanThreads.value = savedThreads.value
    })
    void nextTick(() => {
      const wrap = rescanWrapRef.value
      const sc = wrap ? scrollParentOf(wrap) : null
      if (!wrap || !sc) return
      const inner = wrap.querySelector<HTMLElement>('.lgc-rescan-in')
      const estH = inner ? inner.offsetHeight + 16 : 130
      const scRect = sc.getBoundingClientRect()
      const wRect = wrap.getBoundingClientRect()
      const bottomNeed = (wRect.top - scRect.top) + estH + 24 - sc.clientHeight
      if (bottomNeed > 0) smoothScrollTo(sc, sc.scrollTop + bottomNeed, 260)
    })
    return
  }
  singlePrimary.value?.action()
}

async function startRescan() {
  const root = props.singleLib?.root
  if (!root || rescanStarting.value) return
  rescanStarting.value = true
  rescanError.value = ''
  try {
    await saveScanThreads(rescanThreads.value).catch(() => { /* 保存失败不阻断扫描 */ })
    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderPath: root, threadCount: rescanThreads.value }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (res.status === 409 && data?.task) {
        adoptTask(data.task as TaskInfo)
        rescanOpen.value = false
        return
      }
      rescanError.value = String(data?.message || data?.error || '扫描失败')
      return
    }
    if (data?.task) adoptTask(data.task as TaskInfo)
    rescanOpen.value = false
  } catch (e: any) {
    rescanError.value = `扫描失败：${e?.message || '无法连接到服务器'}`
  } finally {
    rescanStarting.value = false
  }
}

const singleSecondary = computed(() => {
  const out: { label: string; tip?: string; action: () => void }[] = []
  if (props.nodeKey === 'orig' && props.singleLib) {
    if (!props.openDisabled) {
      out.push({
        label: '打开文件夹',
        action: () => emit('open-folder', props.singleLib!),
      })
    }
    return out
  }
  // 按需 / 已关闭的缓存项不参与补齐与重新生成，直接隐藏，不放灰按钮
  if (props.singleLib && isCacheKind(props.nodeKey) && skipReasonOf(props.nodeKey, props.singleLib) !== null) {
    return out
  }
  const menu = singleRow.value?.menu ?? []
  for (const it of menu) {
    if (it.divider || it.hint || it.danger || it.disabled) continue
    // 高像素预览的方式切换改由连线圆点控制，不在操作行重复放按钮
    if (props.nodeKey === 'preview' && it.label?.startsWith('预览方式：')) continue
    if (!it.label || !it.action) continue
    const tip =
      props.nodeKey === 'thumb' ? '会一并刷新占位图和迷你缩略图'
        : props.nodeKey === 'geocode' ? '会消耗地图服务额度，手动改过的地名保留'
          : ''
    out.push({ label: it.label, tip, action: it.action })
  }
  return out
})

const singleDanger = computed(() => {
  const menu = singleRow.value?.menu ?? []
  const hit = menu.find((it) => it.danger && !it.disabled && it.label && it.action)
  return hit ? { label: hit.label!, action: hit.action! } : null
})

const hasSingleActions = computed(() => !!singlePrimary.value || singleSecondary.value.length > 0 || !!singleDanger.value)

// ===== 全部图库模式：明细 + 批量操作 =====
const taskKindOfNode = (k: GraphNodeKey): TaskInfo['kind'] | null =>
  k === 'orig' ? 'scan'
    : k === 'gps' ? null
      : k === 'preview-eager' || k === 'preview-on-demand' ? 'preview'
        : k

const detailRows = computed(() => {
  const tk = taskKindOfNode(props.nodeKey)
  const list = isPreviewCard.value ? pvDetailLibs.value : props.selectedLibs
  return list.map((l) => {
    const k = keyOf(l)
    const s = props.summaries[k]
    const task = tk ? props.activeTasks.find((t) => t.kind === tk && samePath(t.target, l.root)) ?? null : null
    let statusText = '—'
    let bytes = 0
    let sizeText = '—'
    let off = false
    let warn = false

    if (props.nodeKey === 'orig') {
      bytes = l.totalSize
      sizeText = formatSize(bytes)
      statusText = `${l.photoCount.toLocaleString()} 张`
    } else if (isCacheKind(props.nodeKey) || isPreviewCard.value) {
      // 状态文字与批量表同一个函数；这里只补充大小
      const kind: CacheKind = isPreviewCard.value ? 'preview' : (props.nodeKey as CacheKind)
      const stt = libKindStatus(kind, l, s)
      statusText = stt.text
      warn = stt.warn
      off = stt.muted
      bytes = cacheBytesOf(kind, l, props.summaries, props.storageByKey)
      sizeText = bytes > 0 ? formatBytes(bytes) : '—'
    } else if (props.nodeKey === 'gps') {
      const pct = l.photoCount ? (Math.floor((l.gpsCount * 1000) / l.photoCount) / 10) : 0
      statusText = l.gpsCount > 0 ? `带 GPS ${pct === 0 ? '<0.1' : pct}%` : '无 GPS'
      sizeText = `${l.gpsCount.toLocaleString()} 张`
    } else if (props.nodeKey === 'geocode') {
      off = !!l.disabledFeatures?.geocode
      if (l.placeGroups === 0) statusText = '无地点'
      else statusText = `${off ? '已关闭自动 · ' : ''}${l.namedGroups.toLocaleString()} / ${l.placeGroups.toLocaleString()}`
      warn = !off && l.pendingGroups > 0
    }

    return { key: k, lib: l, statusText, bytes, sizeText, off, warn, task }
  })
})

// 补齐 / 重新生成只针对真正会生成的图库：已关闭的项、按需的预览一律不计入（后端同样会跳过）
const nodePlan = computed(() => (cacheKind.value ? kindPlanOf(cacheKind.value, props.selectedLibs, props.summaries) : null))
const fillLibs = computed(() => nodePlan.value?.fillLibs ?? [])
const rebuildLibs = computed(() => nodePlan.value?.rebuildLibs ?? [])
// 所选图库里这一项全被跳过（没有一个图库会处理它）
const allOff = computed(() => {
  const p = nodePlan.value
  return !!p && props.selectedLibs.length > 0 && p.skipped.reduce((n, g) => n + g.libs.length, 0) === props.selectedLibs.length
})
// 全部图库模式下，高像素预览所选图库全是「按需」时把两行合成一行
const allSelectedOnDemand = computed(
  () => props.nodeKey === 'preview' && props.selectedLibs.length > 0 && props.selectedLibs.every((l) => l.previewMode === 'on-demand'),
)
// 不计入图库的小字说明，例如「1 个图库为按需，不计入」（全部关闭 / 部分开启 / 全是按需时不重复显示）
const skipNotes = computed(() => {
  if (allSelectedOnDemand.value || isNodeAllOff.value || isNodePartial.value) return []
  if (props.nodeKey === 'geocode') {
    const n = props.selectedLibs.filter((l) => l.disabledFeatures?.geocode).length
    return n > 0 ? [`${n} 个图库已关闭自动查地名，不计入`] : []
  }
  return (nodePlan.value?.skipped ?? []).map((g) => skipNote(g.reason, g.libs.length))
})

const batchFillCount = computed(() => nodePlan.value?.fill ?? 0)
const batchRebuildTotal = computed(() => nodePlan.value?.rebuild ?? 0)
// 清理按钮统一按当前已存字节判断（与第 19/20/23 条「为 0 时不显示」一致）
const batchDelBytes = computed(() => {
  if (!cacheKind.value || cacheKind.value === 'thumb') return 0
  return props.selectedLibs.reduce((n, l) => n + cacheBytesOf(cacheKind.value!, l, props.summaries, props.storageByKey), 0)
})
const hasBatchActions = computed(() => {
  if (!cacheKind.value) return false
  const hasLeft = !allOff.value && (batchFillCount.value > 0 || batchRebuildTotal.value > 0)
  const hasRight = canBatchDelete.value && batchDelBytes.value > 0
  return hasLeft || hasRight
})

// 各图库明细加起来大于总数时，悬停总数说明原因
const batchDescTip = computed(() =>
  props.nodeKey === 'geocode' && placeTotals(props.selectedLibs).overlapped ? '跨图库的地点只算一次' : '',
)

const batchDesc = computed(() => {
  const n = props.selectedLibs.length
  if (!n) return '未选择图库'
  if (isNodeAllOff.value) {
    if (!cacheKind.value || cacheKind.value === 'thumb') return ''
    return batchDelBytes.value > 0 ? `已有缓存 ${formatBytes(batchDelBytes.value)}` : ''
  }
  const totalPhotos = props.selectedLibs.reduce((sum, l) => sum + l.photoCount, 0)
  if (props.nodeKey === 'orig') {
    return `共 ${totalPhotos.toLocaleString()} 张照片，原图合计 ${formatSize(props.selectedLibs.reduce((s, l) => s + l.totalSize, 0))}`
  }
  if (props.nodeKey === 'gps') {
    const gps = props.selectedLibs.reduce((sum, l) => sum + l.gpsCount, 0)
    return `共 ${gps.toLocaleString()} / ${totalPhotos.toLocaleString()} 张带 GPS`
  }
  if (props.nodeKey === 'geocode') {
    const { named, groups } = placeTotals(props.selectedLibs)
    return `已有 ${named.toLocaleString()} / ${groups.toLocaleString()} 个地点`
  }
  if (allSelectedOnDemand.value) return `${n} 个图库都是按需，不计入`
  // 跟节点、按钮同一个数据来源（libraryCachePlan），只算会生成的图库；只写已有 X / Y 张，去掉「还差多少张」
  if (nodePlan.value?.counting) return nodePlan.value.busy ?? '统计中…'
  const done = nodePlan.value?.done ?? 0
  const total = nodePlan.value?.total ?? 0
  if (total === 0) return skipNotes.value.length ? '所选图库均不计入' : '所选图库没有符合条件的照片'
  return `已有 ${done.toLocaleString()} / ${total.toLocaleString()} 张${blockedNote(cacheKind.value!, nodePlan.value?.blocked ?? 0)}`
})

// 明细收起时在标题行后面给一句简讯：哪几个图库还有缺口
const detailBrief = computed(() => {
  const n = detailRows.value.filter((r) => r.warn).length
  return n > 0 ? `${n} 个图库有缺口` : ''
})

function taskPctText(t: TaskInfo) {
  if (t.status === 'queued') return '排队中'
  if (t.total > 0) return `${Math.floor((Math.min(t.processed, t.total) / t.total) * 100)}%`
  return '运行中'
}
</script>

<style scoped>
.lgc {
  --lib-danger-fs: var(--sd-fs-body);
  margin-top: 10px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid var(--ui-border-accented);
  background: var(--ui-bg);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.08);
}

html.dark .lgc {
  background: #252529;
  border-color: #3a3a41;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
}

.lgc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.lgc-head-main {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}

.lgc-back {
  padding: 0 2px;
  margin-left: -2px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  line-height: 1.4;
  cursor: pointer;
}

.lgc-back:hover {
  color: var(--ui-text-highlighted);
}

.lgc-back:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgc-desc-note {
  color: var(--ui-text-muted);
}

.lgc-empty-msg {
  color: var(--ui-text-muted);
}

/* 高像素预览总卡片的三行分支汇总 */
.lgc-pv-rows {
  display: flex;
  flex-direction: column;
  margin-top: 8px;
}

.lgc-pv-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 36px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  color: var(--ui-text);
  text-align: left;
  cursor: pointer;
}

.lgc-pv-row:hover:not(:disabled):not(.is-static) {
  background: var(--ui-bg-accented);
}

.lgc-pv-row:disabled,
.lgc-pv-row.is-static {
  cursor: default;
}

.lgc-pv-row:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.lgc-pv-line {
  display: inline-block;
  width: 16px;
  height: 0;
  flex-shrink: 0;
  border-top: 2px solid #e59a24;
}

.lgc-pv-line.dashed {
  border-top-style: dashed;
}

.lgc-pv-line.dotted {
  border-top-style: dotted;
  border-top-color: var(--ui-text-muted);
  opacity: 0.7;
}

.lgc-pv-name {
  width: 36px;
  flex-shrink: 0;
  font-weight: 500;
  color: var(--ui-text-highlighted);
}

.lgc-pv-mid {
  flex: 1;
  min-width: 0;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lgc-pv-mid.muted {
  opacity: 0.7;
}

.lgc-pv-size {
  flex-shrink: 0;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.lgc-pv-size.muted {
  color: var(--ui-text-muted);
  opacity: 0.7;
}

.lgc-pv-chev {
  flex-shrink: 0;
  color: var(--ui-text-muted);
  font-size: 14px;
  line-height: 1;
}

.lgc-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.lgc-sw {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--sc, #71717a);
  flex-shrink: 0;
}

.lgc-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  font-weight: 600;
  color: var(--ui-text-highlighted);
}

.lgc-tag {
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--ui-border-accented);
  font-size: 11px;
  line-height: 1.5;
  color: var(--ui-text-muted);
  white-space: nowrap;
}

.lgc-tag.ok {
  border-color: color-mix(in srgb, var(--sd-ok) 45%, transparent);
  color: var(--sd-ok);
}

.lgc-tag.warn {
  border-color: color-mix(in srgb, var(--sd-warn) 50%, transparent);
  color: var(--sd-warn);
}

.lgc-tag.off {
  opacity: 0.7;
}

.lgc-tag.has-tip {
  cursor: default;
}

.lgc-tag.has-tip:hover {
  border-color: color-mix(in srgb, var(--ui-text-muted) 65%, transparent);
  color: var(--ui-text-highlighted);
}

.lgc-head-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.lgc-size {
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
}

.lgc-close {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.lgc-close:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.lgc-close:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgc-desc {
  margin: 6px 0 0;
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text);
  line-height: 1.5;
}

.lgc-note {
  margin: 8px 0 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  line-height: 1.45;
}

.lgc-skip-note {
  margin: 2px 0 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  line-height: 1.4;
}

.lgc-task {
  margin-top: 10px;
}

.lgc-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-cap);
  color: var(--ui-text);
}

.lgc-banner.is-err .lgc-banner-text {
  color: var(--ui-error, #e5484d);
}

.lgc-banner-text {
  flex: 1;
}

.lgc-banner-x {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.lgc-off-hint {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lgc-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.lgc-acts-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.lgc-acts-right {
  margin-left: auto;
}

.lgc-btn {
  height: 30px;
  padding: 0 12px;
  font-size: var(--sd-fs-body);
  white-space: nowrap;
}

/* 全部图库模式明细列表 */
.lgc-detail {
  margin-top: 8px;
}

.lgc-detail-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 30px;
}

.lgc-detail-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  padding: 0 4px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  text-align: left;
  cursor: pointer;
}

.lgc-detail-toggle.is-inline {
  width: auto;
  flex: 0 1 auto;
  min-width: 0;
}

.lgc-detail-right {
  margin-left: auto;
  flex-shrink: 0;
}

.lgc-detail-toggle:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.lgc-detail-toggle:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgc-detail-caret {
  flex-shrink: 0;
  transition: transform 0.15s ease;
}

.lgc-detail-caret.open {
  transform: rotate(90deg);
}

.lgc-detail-brief {
  margin-left: auto;
  color: var(--sd-warn);
  white-space: nowrap;
}

.lgc-detail-brief.is-follow {
  margin-left: 4px;
}

html[data-motion='low'] .lgc-detail-caret {
  transition: none;
}

/* 明细列表不自带滚动条：很长时由外层面板统一滚动，避免两层同向滚动 */
.lgc-list {
  display: flex;
  flex-direction: column;
  margin-top: 4px;
  border-top: 1px solid var(--ui-border);
}

.lgc-row {
  display: grid;
  /* 四列固定：图库名（弹性）| 进度 | 大小 | 操作（准备方式 / 任务），每一行和表头共用，同一列严格对齐 */
  grid-template-columns: minmax(120px, 1fr) 124px 80px 156px;
  align-items: center;
  column-gap: 12px;
  padding: 7px 4px;
  border-bottom: 1px solid var(--ui-border);
  font-size: var(--sd-fs-cap);
}

.lgc-row:last-child {
  border-bottom: 0;
}

.lgc-row-head {
  padding-top: 4px;
  padding-bottom: 6px;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-cap);
}

/* 数字 / 进度列：右对齐，等宽数字 */
.lgc-row .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.lgc-row .act,
.lgc-cell-act {
  display: flex;
  justify-content: flex-end;
}

.lgc-cell-name {
  min-width: 0;
}

.lgc-row-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 2px 6px;
  margin-left: -6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  cursor: pointer;
}

.lgc-row-name:hover {
  background: var(--ui-bg-accented);
}

.lgc-row-name-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lgc-warn-tag {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--sd-warn);
}

.lgc-row-stat {
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lgc-row-stat.warn {
  color: var(--sd-warn);
}

.lgc-row-stat.muted {
  opacity: 0.6;
}

.lgc-row-size {
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.lgc-row-task {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lgc-row-pct {
  color: var(--sd-warn);
  font-variant-numeric: tabular-nums;
}

.lgc-row-cancel {
  padding: 2px 7px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 11px;
  cursor: pointer;
}

.lgc-row-cancel:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
  border-color: var(--ui-text-muted);
}

.lgc-mini-pill {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--ui-bg-accented);
}

.lgc-mini-pill button {
  height: 21px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.lgc-mini-pill button.on {
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

html.dark .lgc-mini-pill button.on {
  background: #3e3e43;
}

/* 类别色（与 LibraryMaintPanel 保持一致） */
.sc-orig { --sc: #71717a; }
.sc-thumb { --sc: #4f8ef7; }
.sc-mini { --sc: #8b76e8; }
.sc-hash { --sc: #2fb3a3; }
.sc-heic { --sc: #d96ea6; }
.sc-preview { --sc: #e59a24; }
.sc-gps { --sc: #4f8ef7; }
.sc-info { --sc: #5ba972; }

.lgc-rescan {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.24s ease;
}

.lgc-rescan.open {
  grid-template-rows: 1fr;
}

.lgc-rescan-clip {
  overflow: hidden;
  min-height: 0;
}

.lgc-rescan-in {
  margin-top: 10px;
  padding-top: 12px;
  border-top: 1px dashed var(--ui-border-accented);
}

.lgc-rescan-btns {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 10px;
}

html[data-motion='low'] .lgc-rescan {
  transition: none;
}
</style>
