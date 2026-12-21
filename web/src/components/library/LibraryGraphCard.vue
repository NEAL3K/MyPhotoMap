<template>
  <section class="lgc" role="region" :aria-label="`${nodeTitle} 维护详情`">
    <header class="lgc-head">
      <div class="lgc-title-wrap">
        <span class="lgc-sw" :class="toneClass" aria-hidden="true"></span>
        <h5 class="lgc-title">{{ nodeTitle }}</h5>
        <span v-if="badgeText" class="lgc-tag" :class="[badgeTone, { 'has-tip': !!badgeTip }]"
          v-tooltip="badgeTip">{{ badgeText }}</span>
      </div>
      <div class="lgc-head-right">
        <span v-if="headerSize" class="lgc-size">{{ headerSize }}</span>
        <button type="button" class="lgc-close" aria-label="收起详情卡片" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </header>

    <!-- ===== 单图库模式：固定三行（标题行 / 一句话现状 / 操作按钮或按需缓存上限设置行），不写长解释 ===== -->
    <template v-if="mode === 'single' && singleLib">
      <p class="lgc-desc">{{ singleDesc }}</p>

      <!-- 单图库「按需」高像素预览：与全部图库共用同一条灰色「按需缓存上限」设置行，清理缓存放行内最右 -->
      <OnDemandCacheLimitBar
        v-if="isSingleOnDemandPreview"
        mode="single"
        :all-libs="allLibs"
        :focus-lib="singleLib"
        :summaries="summaries"
        :storage-by-key="storageByKey"
        :can-clear="!!singleDanger"
        :clear-disabled="batchBusy"
        v-model:open="limitOpen"
        @clear="singleDanger?.action()"
        @limit-saved="emit('limit-saved')"
      />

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

      <!-- 第三行：操作按钮，主按钮在左，「清理缓存」在右；用不了的操作直接隐藏，不放灰按钮（单图库按需的清理缓存已移入上方设置行） -->
      <div v-if="!singleTask && !isSingleOnDemandPreview && hasSingleActions" class="lgc-actions">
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

    <!-- ===== 全部图库模式：汇总 + 按需缓存上限设置行 + 批量操作 + 明细列表 ===== -->
    <template v-else>
      <p class="lgc-desc">{{ batchDesc }}</p>
      <p v-for="n in skipNotes" :key="n" class="lgc-skip-note">{{ n }}</p>

      <!-- 高像素预览全局上限设置（仅 preview 节点显示；与单图库共用同一组件，清理缓存放行内最右） -->
      <OnDemandCacheLimitBar
        v-if="nodeKey === 'preview'"
        mode="all"
        :all-libs="allLibs"
        :summaries="summaries"
        :storage-by-key="storageByKey"
        :can-clear="batchDelCount > 0"
        :clear-disabled="batchBusy || !selectedLibs.length"
        v-model:open="limitOpen"
        @clear="emit('batch-kind-delete', 'preview', selectedLibs)"
        @limit-saved="emit('limit-saved')"
      />

      <!-- 批量操作按钮：动词不带数字，具体张数与大小放确认框；不可用的操作直接隐藏（preview 的清理缓存已移入上方设置行） -->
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
        <div v-if="canBatchDelete && nodeKey !== 'preview' && batchDelCount > 0" class="lgc-acts-right">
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
import { computed, nextTick, ref, watch } from 'vue'
import LibraryTaskBar from './LibraryTaskBar.vue'
import OnDemandCacheLimitBar from './OnDemandCacheLimitBar.vue'
import ScanThreadSlider from './ScanThreadSlider.vue'
import { useScanThreads } from '../../composables/scanThreads'
import { scrollParentOf, smoothScrollTo } from './graphLayout'
import type { MaintRowSpec } from './LibraryMaintPanel.vue'
import { adoptTask, askCancel, type TaskInfo } from '../../composables/tasks'
import type { StorageParts } from '../../composables/libraryStorage'
import { formatBytes, formatSize, keyOf, nameOf, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'
import {
  generatedCount,
  kindPlanOf,
  libKindPlan,
  libKindStatus,
  PREVIEW_MODE_COPY,
  previewBytesOf,
  skipNote,
  skipReasonOf,
  type CacheKind,
} from './libraryCachePlan'

export type GraphNodeKey = 'orig' | 'thumb' | 'mini-thumb' | 'thumbhash' | 'heic' | 'preview' | 'gps' | 'geocode'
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
  (e: 'select-lib', lib: LibraryInfo): void
  (e: 'open-folder', lib: LibraryInfo): void
  (e: 'set-preview-mode', mode: PreviewMode, targets: LibraryInfo[]): void
  (e: 'batch-kind-fill', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-rebuild', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-delete', kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', targets: LibraryInfo[]): void
  (e: 'limit-saved'): void
}>()

const META: Record<GraphNodeKey, { title: string; tone: string }> = {
  orig: { title: '原图', tone: 'sc-orig' },
  thumb: { title: '缩略图', tone: 'sc-thumb' },
  'mini-thumb': { title: '迷你缩略图', tone: 'sc-mini' },
  thumbhash: { title: '占位图', tone: 'sc-hash' },
  heic: { title: 'HEIC 转换', tone: 'sc-heic' },
  preview: { title: '高像素预览', tone: 'sc-preview' },
  gps: { title: '位置（GPS）', tone: 'sc-gps' },
  geocode: { title: '地名', tone: 'sc-info' },
}

const nodeTitle = computed(() => META[props.nodeKey].title)
const toneClass = computed(() => META[props.nodeKey].tone)

const isCacheKind = (k: GraphNodeKey): k is CacheKind =>
  k === 'thumb' || k === 'mini-thumb' || k === 'thumbhash' || k === 'heic' || k === 'preview'
const cacheKind = computed<CacheKind | null>(() => (isCacheKind(props.nodeKey) ? props.nodeKey : null))
const canBatchDelete = computed(() => cacheKind.value !== null && cacheKind.value !== 'thumb')

// ===== 单图库模式：从 libraryCachePlan 与 rowsByKey 统一取数与操作 =====
const singleRow = computed<MaintRowSpec | null>(() => {
  if (props.nodeKey === 'orig') return props.rowsByKey['scan'] ?? null
  return props.rowsByKey[props.nodeKey] ?? null
})

const singleSummary = computed(() => (props.singleLib ? props.summaries[keyOf(props.singleLib)] : undefined))
const singleTask = computed(() => singleRow.value?.task ?? null)
const singleBanner = computed(() => singleRow.value?.banner ?? null)

const isSingleOnDemandPreview = computed(
  () => props.mode === 'single' && props.nodeKey === 'preview' && props.singleLib?.previewMode === 'on-demand',
)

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
    const saved = generatedCount(kind, [l], props.summaries)
    if (kind === 'preview') {
      if (p.relevant === 0) return '没有高像素照片'
      if (l.previewMode === 'off') return saved > 0 ? `已存 ${saved.toLocaleString()} 张缓存` : '暂无缓存'
      if (l.previewMode === 'on-demand') {
        const myBytes = previewBytesOf(l, props.summaries, props.storageByKey)
        return `已存 ${saved.toLocaleString()} / ${p.relevant.toLocaleString()} 张 · 本图库占用 ${formatBytes(myBytes)}`
      }
      return `已存 ${saved.toLocaleString()} / ${p.relevant.toLocaleString()} 张${offline ? ' · 文件夹当前离线' : ''}`
    }
    if (kind === 'heic' && p.relevant === 0) return '没有 HEIC 照片'
    if (p.relevant === 0) return '没有照片'
    if (p.skip) return saved > 0 ? `已存 ${saved.toLocaleString()} 张缓存` : '暂无缓存'
    const needOnline = (kind === 'thumb' || kind === 'heic') && offline
    return `已有 ${p.done.toLocaleString()} / ${p.total.toLocaleString()} 张${needOnline ? ' · 文件夹当前离线' : ''}`
  }
  return singleRow.value?.desc ?? ''
})

const headerSize = computed(() => {
  if (props.mode === 'single' && props.singleLib) {
    if (props.nodeKey === 'orig') return formatSize(props.singleLib.totalSize)
    if (props.nodeKey === 'gps' || props.nodeKey === 'geocode') return ''
    if (props.nodeKey === 'preview') {
      const b = previewBytesOf(props.singleLib, props.summaries, props.storageByKey)
      return b > 0 ? formatBytes(b) : ''
    }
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
  if (props.mode === 'single' && props.singleLib) {
    const l = props.singleLib
    if (singleTask.value) return singleTask.value.status === 'queued' ? '排队中' : '运行中'
    if (props.nodeKey === 'preview') return PREVIEW_MODE_COPY[l.previewMode].label
    if (props.nodeKey === 'mini-thumb' && l.disabledFeatures?.['mini-thumb']) return '已关闭'
    if (props.nodeKey === 'thumbhash' && l.disabledFeatures?.thumbhash) return '已关闭'
    if (props.nodeKey === 'heic' && l.disabledFeatures?.heic) return '已关闭'
    if (props.nodeKey === 'geocode' && l.disabledFeatures?.geocode) return '自动查地名已关闭'
    if (props.nodeKey === 'thumb') return '必需 · 已锁定'
    if (singleRow.value?.state === 'ok') return '已完成'
    if (singleRow.value?.state === 'warn') return '待补齐'
    return ''
  }
  if (props.nodeKey === 'thumb') return '必需 · 已锁定'
  const n = props.selectedLibs.length
  return n > 0 ? `${n} 个图库合计` : ''
})

const badgeTip = computed(() => {
  if (props.nodeKey === 'thumb') return '相册墙离不开缩略图，无法关闭'
  if (props.mode !== 'single' || !props.singleLib || singleTask.value) return ''
  const l = props.singleLib
  if (props.nodeKey === 'preview') return PREVIEW_MODE_COPY[l.previewMode].tip
  if (props.nodeKey === 'geocode' && l.disabledFeatures?.geocode) return '扫描后不再自动查地名，仍可手动查询'
  if (
    (props.nodeKey === 'mini-thumb' && l.disabledFeatures?.['mini-thumb']) ||
    (props.nodeKey === 'thumbhash' && l.disabledFeatures?.thumbhash) ||
    (props.nodeKey === 'heic' && l.disabledFeatures?.heic)
  ) {
    return '已关闭，点连线圆点可重新开启'
  }
  return ''
})

const badgeTone = computed(() => {
  const b = badgeText.value
  if (b === '运行中' || b === '排队中' || b === '待补齐') return 'warn'
  if (b === '已完成') return 'ok'
  if (b === '已关闭' || b === '自动查地名已关闭') return 'off'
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
  k === 'orig' ? 'scan' : k === 'gps' ? null : k

const detailRows = computed(() => {
  const tk = taskKindOfNode(props.nodeKey)
  return props.selectedLibs.map((l) => {
    const k = keyOf(l)
    const s = props.summaries[k]
    const st = props.storageByKey[k]
    const task = tk ? props.activeTasks.find((t) => t.kind === tk && t.target === l.root) ?? null : null
    let statusText = '—'
    let bytes = 0
    let sizeText = '—'
    let off = false
    let warn = false

    if (props.nodeKey === 'orig') {
      bytes = l.totalSize
      sizeText = formatSize(bytes)
      statusText = `${l.photoCount.toLocaleString()} 张`
    } else if (isCacheKind(props.nodeKey)) {
      // 状态文字与批量表同一个函数；这里只补充大小
      const kind = props.nodeKey
      const stt = libKindStatus(kind, l, s)
      statusText = stt.text
      warn = stt.warn
      off = stt.muted
      bytes =
        kind === 'thumb' ? (st?.thumbs.bytes ?? 0)
          : kind === 'mini-thumb' ? (st?.miniThumbs.bytes ?? 0)
            : kind === 'thumbhash' ? (s?.thumbhashBytes ?? 0)
              : kind === 'heic' ? (st?.previews.bytes ?? 0)
                : previewBytesOf(l, props.summaries, props.storageByKey)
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
// 不计入图库的小字说明，例如「1 个图库为按需，不计入」（全是按需时已合入第一行，不再重复）
const skipNotes = computed(() => {
  if (allSelectedOnDemand.value) return []
  if (props.nodeKey === 'geocode') {
    const n = props.selectedLibs.filter((l) => l.disabledFeatures?.geocode).length
    return n > 0 ? [`${n} 个图库已关闭自动查地名，不计入`] : []
  }
  return (nodePlan.value?.skipped ?? []).map((g) => skipNote(g.reason, g.libs.length))
})

const batchFillCount = computed(() => nodePlan.value?.fill ?? 0)
const batchRebuildTotal = computed(() => nodePlan.value?.rebuild ?? 0)
// 「已存多少张」与批量表底栏同一个函数（generatedCount），不管这些图库现在会不会再备
const batchDelCount = computed(() => (cacheKind.value ? generatedCount(cacheKind.value, props.selectedLibs, props.summaries) : 0))
const hasBatchActions = computed(() => {
  if (!cacheKind.value) return false
  const hasLeft = !allOff.value && (batchFillCount.value > 0 || batchRebuildTotal.value > 0)
  // preview 节点的清理缓存已放进上方灰色「按需缓存上限」设置行最右边，底部不再重复
  const hasRight = canBatchDelete.value && props.nodeKey !== 'preview' && batchDelCount.value > 0
  return hasLeft || hasRight
})

const batchDesc = computed(() => {
  const n = props.selectedLibs.length
  if (!n) return '未选择图库'
  const totalPhotos = props.selectedLibs.reduce((sum, l) => sum + l.photoCount, 0)
  if (props.nodeKey === 'orig') {
    return `共 ${totalPhotos.toLocaleString()} 张照片，原图合计 ${formatSize(props.selectedLibs.reduce((s, l) => s + l.totalSize, 0))}`
  }
  if (props.nodeKey === 'gps') {
    const gps = props.selectedLibs.reduce((sum, l) => sum + l.gpsCount, 0)
    return `共 ${gps.toLocaleString()} / ${totalPhotos.toLocaleString()} 张带 GPS`
  }
  if (props.nodeKey === 'geocode') {
    const named = props.selectedLibs.reduce((sum, l) => sum + l.namedGroups, 0)
    const places = props.selectedLibs.reduce((sum, l) => sum + l.placeGroups, 0)
    return `已有 ${named.toLocaleString()} / ${places.toLocaleString()} 个地点`
  }
  if (allSelectedOnDemand.value) return `${n} 个图库都是按需，不计入`
  // 跟节点、按钮同一个数据来源（libraryCachePlan），只算会生成的图库；只写已有 X / Y 张，去掉「还差多少张」
  const done = nodePlan.value?.done ?? 0
  const total = nodePlan.value?.total ?? 0
  if (total === 0) return skipNotes.value.length ? '所选图库均不计入' : '所选图库没有符合条件的照片'
  return `已有 ${done.toLocaleString()} / ${total.toLocaleString()} 张`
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
  align-items: center;
  justify-content: space-between;
  gap: 10px;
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
