<template>
  <section class="lgc" role="region" :aria-label="`${nodeTitle} 维护详情`">
    <header class="lgc-head">
      <div class="lgc-title-wrap">
        <span class="lgc-sw" :class="toneClass" aria-hidden="true"></span>
        <h5 class="lgc-title">{{ nodeTitle }}</h5>
        <span v-if="badgeText" class="lgc-tag" :class="badgeTone">{{ badgeText }}</span>
      </div>
      <div class="lgc-head-right">
        <span v-if="headerSize" class="lgc-size">{{ headerSize }}</span>
        <button type="button" class="lgc-close" aria-label="收起详情卡片" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </header>

    <!-- ===== 单图库模式：A+B 原有全部操作一个不漏 ===== -->
    <template v-if="mode === 'single' && singleLib">
      <p class="lgc-desc">{{ singleDesc }}</p>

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

      <!-- 额外说明（如高像素预览/地名/缩略图依赖提示） -->
      <p v-if="singleNote" class="lgc-note">{{ singleNote }}</p>

      <!-- 操作区：直接摊开，危险删除放右侧 -->
      <div v-if="hasSingleActions || singleHint" class="lgc-actions">
        <div class="lgc-acts-left">
          <span v-if="singleHint" class="lgc-off-hint">{{ singleHint }}</span>
          <span v-else-if="singlePrimary" class="tip-host" v-tooltip="singlePrimary.disabled ? singlePrimary.tip : ''">
            <button type="button" class="act-btn primary lgc-btn" :disabled="singlePrimary.disabled"
              @click="singlePrimary.action()">{{ singlePrimary.label }}</button>
          </span>
          <span v-for="(btn, i) in singleSecondary" :key="i" class="tip-host"
            v-tooltip="btn.disabled ? btn.disabledTip : ''">
            <button type="button" class="act-btn lgc-btn" :disabled="btn.disabled"
              @click="btn.action()">{{ btn.label }}</button>
          </span>
        </div>
        <div v-if="singleDanger" class="lgc-acts-right">
          <span class="tip-host" v-tooltip="singleDanger.disabled ? singleDanger.disabledTip : ''">
            <button type="button" class="lib-danger-link" :disabled="singleDanger.disabled"
              @click="singleDanger.action()">{{ singleDanger.label }}</button>
          </span>
        </div>
      </div>
    </template>

    <!-- ===== 全部图库模式：汇总 + 高像素上限设置 + 批量操作 + 明细列表 ===== -->
    <template v-else>
      <p class="lgc-desc">{{ batchDesc }}</p>
      <p v-for="n in skipNotes" :key="n" class="lgc-skip-note">{{ n }}</p>

      <!-- 高像素预览全局上限设置（仅 preview 节点显示） -->
      <div v-if="nodeKey === 'preview'" class="lgc-limit">
        <div class="lgc-limit-head">
          <span class="lgc-limit-title">查看时生成的预览上限（全局）</span>
          <span class="lgc-limit-val">
            <template v-if="limitLoaded">
              已用 {{ formatBytes(limitUsedBytes) }} / {{ formatMbLabel(limitSavedMb) }}
            </template>
            <template v-else>读取中…</template>
          </span>
        </div>
        <div class="lgc-limit-bar" role="progressbar" :aria-valuenow="limitUsedPct" aria-valuemin="0" aria-valuemax="100">
          <div class="lgc-limit-fill" :class="{ warn: limitUsedPct >= 85 }" :style="{ width: `${limitUsedPct}%` }"></div>
        </div>
        <div class="lgc-limit-ctls">
          <div class="lgc-presets" role="group" aria-label="缓存上限快捷档位">
            <button v-for="p in CACHE_PRESETS" :key="p.mb" type="button" class="lgc-chip"
              :class="{ on: limitInputMb === String(p.mb) }" :aria-pressed="limitInputMb === String(p.mb)"
              :disabled="limitBusy" @click="pickLimitPreset(p.mb)">{{ p.label }}</button>
          </div>
          <div class="lgc-custom">
            <input v-model="limitInputMb" class="lgc-input" type="number" min="16" step="64"
              aria-label="自定义预览缓存上限（MB）" :disabled="limitBusy"
              @blur="saveLimit" @keydown.enter.prevent="saveLimit" />
            <span class="lgc-unit">MB</span>
          </div>
        </div>
        <p v-if="limitMsg" class="lgc-limit-msg" :class="{ 'is-err': limitErr }">{{ limitMsg }}</p>
      </div>

      <!-- 批量操作按钮（不含移除图库、不含批量查地名） -->
      <div v-if="hasBatchActions" class="lgc-actions">
        <div class="lgc-acts-left">
          <span v-if="allOff" class="lgc-off-hint">{{ allOffHint }}</span>
          <template v-else>
            <span v-if="batchFillCount > 0" class="tip-host" v-tooltip="batchBusy ? '处理中…' : ''">
              <button type="button" class="act-btn primary lgc-btn" :disabled="batchBusy || !fillLibs.length"
                @click="emit('batch-kind-fill', cacheKind!, fillLibs)">
                {{ batchFillVerb }}（{{ batchFillCount.toLocaleString() }} 张）
              </button>
            </span>
            <button v-if="cacheKind" type="button" class="act-btn lgc-btn"
              :disabled="batchBusy || !rebuildLibs.length || batchRebuildTotal === 0"
              @click="emit('batch-kind-rebuild', cacheKind, rebuildLibs)">
              全部重新生成{{ batchRebuildTotal > 0 ? `（${batchRebuildTotal.toLocaleString()} 张）` : '' }}
            </button>
          </template>
        </div>
        <div v-if="canBatchDelete" class="lgc-acts-right">
          <button type="button" class="lib-danger-link"
            :disabled="batchBusy || !selectedLibs.length || batchDelCount === 0"
            @click="emit('batch-kind-delete', cacheKind as 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', selectedLibs)">
            删除已生成{{ batchDelBytes > 0 ? `（约 ${formatBytes(batchDelBytes)}）` : '' }}
          </button>
        </div>
      </div>
      <p v-if="nodeKey === 'geocode'" class="lgc-note">为避免批量误耗地图 API 额度，请在单个图库内查询地名（点击下方图库名可进入）。</p>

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
      <div class="lgc-list" role="list" aria-label="各图库明细">
        <div v-for="item in detailRows" :key="item.key" class="lgc-row" role="listitem">
          <button type="button" class="lgc-row-name" @click="emit('select-lib', item.lib)">
            <span>{{ nameOf(item.lib) }}</span>
            <span v-if="item.lib.root !== null && !item.lib.online" class="lgc-warn-tag">离线</span>
          </button>
          <span class="lgc-row-stat" :class="{ muted: item.off, warn: item.warn }">{{ item.statusText }}</span>
          <span class="lgc-row-size">{{ item.sizeText }}</span>
          <div v-if="item.task" class="lgc-row-task">
            <span class="lgc-row-pct">{{ taskPctText(item.task) }}</span>
            <button type="button" class="lgc-row-cancel" :aria-label="`取消 ${nameOf(item.lib)} 的任务`"
              :disabled="item.task.cancelling" @click="askCancel(item.task)">取消</button>
          </div>
          <div v-else-if="nodeKey === 'preview'" class="lgc-mini-pill" role="group"
            :aria-label="`${nameOf(item.lib)} 预览生成方式`">
            <button type="button" :class="{ on: item.lib.previewMode === 'eager' }"
              :aria-pressed="item.lib.previewMode === 'eager'" :disabled="batchBusy"
              @click="emit('set-preview-mode', 'eager', [item.lib])">预先</button>
            <button type="button" :class="{ on: item.lib.previewMode === 'on-demand' }"
              :aria-pressed="item.lib.previewMode === 'on-demand'" :disabled="batchBusy"
              @click="emit('set-preview-mode', 'on-demand', [item.lib])">查看时</button>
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
import { computed, onMounted, ref, watch } from 'vue'
import LibraryTaskBar from './LibraryTaskBar.vue'
import type { MaintRowSpec } from './LibraryMaintPanel.vue'
import { askCancel, type TaskInfo } from '../../composables/tasks'
import type { StorageParts } from '../../composables/libraryStorage'
import { formatBytes, formatSize, keyOf, nameOf, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'
import { batchPlan, skipNote, skipReasonOf, type CacheKind } from './libraryCachePlan'

export type GraphNodeKey = 'orig' | 'thumb' | 'mini-thumb' | 'thumbhash' | 'heic' | 'preview' | 'gps' | 'geocode'
export type { CacheKind }

const props = defineProps<{
  nodeKey: GraphNodeKey
  mode: 'single' | 'all'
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

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select-lib', lib: LibraryInfo): void
  (e: 'open-folder', lib: LibraryInfo): void
  (e: 'set-preview-mode', mode: PreviewMode, targets: LibraryInfo[]): void
  (e: 'batch-kind-fill', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-rebuild', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-delete', kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', targets: LibraryInfo[]): void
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

// ===== 不参与补齐 / 重新生成的情况：已停用的项（线断开）、查看时生成的预览 =====
const OFF_HINT = '已停用，先连上才能补齐'
const ON_DEMAND_HINT = '查看时生成：打开照片时才生成，不参与补齐和重新生成'

// 这个图库的这一项补齐 / 重新生成会不会被跳过（缩略图、原图、GPS 没有开关，永远处理；地名只看停用自动）
function libOff(l: LibraryInfo, k: GraphNodeKey): boolean {
  if (k === 'geocode') return !!l.disabledFeatures?.geocode
  return isCacheKind(k) ? skipReasonOf(k, l) !== null : false
}

// 单个图库模式下，被跳过时在操作区显示的说明
const singleHint = computed(() => {
  const l = props.singleLib
  if (!l || !isCacheKind(props.nodeKey)) return props.singleLib && libOff(props.singleLib, props.nodeKey) ? OFF_HINT : ''
  const reason = skipReasonOf(props.nodeKey, l)
  return reason === 'on-demand' ? ON_DEMAND_HINT : reason ? OFF_HINT : ''
})

// ===== 单图库模式：从 rowsByKey 复用 A+B 全部操作 =====
const singleRow = computed<MaintRowSpec | null>(() => {
  if (props.nodeKey === 'orig') return props.rowsByKey['scan'] ?? null
  return props.rowsByKey[props.nodeKey] ?? null
})

const singleTask = computed(() => singleRow.value?.task ?? null)
const singleBanner = computed(() => singleRow.value?.banner ?? null)

const singleDesc = computed(() => {
  const l = props.singleLib
  if (!l) return ''
  if (props.nodeKey === 'orig') {
    const scanText = singleRow.value?.desc ?? ''
    return `${l.photoCount.toLocaleString()} 张照片 · ${formatSize(l.totalSize)}${scanText ? ` · ${scanText}` : ''}`
  }
  if (props.nodeKey === 'gps') {
    const pct = l.photoCount ? (Math.floor((l.gpsCount * 1000) / l.photoCount) / 10) : 0
    const pctText = pct === 0 && l.gpsCount > 0 ? '<0.1' : String(pct)
    return `${l.gpsCount.toLocaleString()} / ${l.photoCount.toLocaleString()} 张带 GPS（${pctText}%）· 共 ${l.placeGroups.toLocaleString()} 个地点组`
  }
  return singleRow.value?.desc ?? ''
})

const headerSize = computed(() => {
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
  if (props.mode === 'single' && props.singleLib) {
    const l = props.singleLib
    if (singleTask.value) return singleTask.value.status === 'queued' ? '排队中' : '运行中'
    if (props.nodeKey === 'preview') {
      return l.previewMode === 'on-demand' ? '查看时生成' : l.previewMode === 'off' ? '已停用' : '预先生成'
    }
    if (props.nodeKey === 'mini-thumb' && l.disabledFeatures?.['mini-thumb']) return '已停用'
    if (props.nodeKey === 'thumbhash' && l.disabledFeatures?.thumbhash) return '已停用'
    if (props.nodeKey === 'heic' && l.disabledFeatures?.heic) return '已停用'
    if (props.nodeKey === 'geocode' && l.disabledFeatures?.geocode) return '已停用自动'
    if (props.nodeKey === 'thumb') return '必需 · 已锁定'
    if (singleRow.value?.state === 'ok') return '已完成'
    if (singleRow.value?.state === 'warn') return '待补齐'
    return ''
  }
  if (props.nodeKey === 'thumb') return '必需 · 已锁定'
  const n = props.selectedLibs.length
  return n > 0 ? `${n} 个图库合计` : ''
})

const badgeTone = computed(() => {
  const b = badgeText.value
  if (b === '运行中' || b === '排队中' || b === '待补齐') return 'warn'
  if (b === '已完成') return 'ok'
  if (b === '已停用' || b === '已停用自动') return 'off'
  return ''
})

const singleNote = computed(() => {
  if (props.nodeKey === 'orig') return '扫描会读取此文件夹中的新增与变更照片，不会改动原图文件。'
  if (props.nodeKey === 'thumb') return '重新生成缩略图会一并刷新从它派生的占位图和迷你缩略图。'
  if (props.nodeKey === 'gps') return '从原图 EXIF 中读取的拍摄位置，用于地图显示和地名查询。'
  if (props.nodeKey === 'preview' && props.singleLib?.previewMode === 'off') {
    return '当前已停用预览生成；查看器会直接加载原图，放大瓦片随之失效。点连线中点圆点可重新启用。'
  }
  if (props.nodeKey === 'preview') {
    return '预先生成：扫描时生成，不受全局上限影响。查看时生成：打开时现场生成并存下，超出全局上限按最久未看自动淘汰。'
  }
  if (props.nodeKey === 'geocode') {
    return '重新查询会消耗地图服务 API 额度，手动改过的地名会保留。'
  }
  return ''
})

const singlePrimary = computed(() => singleRow.value?.primary ?? null)

const singleSecondary = computed(() => {
  const out: { label: string; disabled?: boolean; disabledTip?: string; action: () => void }[] = []
  if (props.nodeKey === 'orig' && props.singleLib) {
    out.push({
      label: '打开文件夹',
      disabled: !!props.openDisabled,
      disabledTip: props.openTip ?? '',
      action: () => emit('open-folder', props.singleLib!),
    })
    return out
  }
  const menu = singleRow.value?.menu ?? []
  for (const it of menu) {
    if (it.divider || it.hint || it.danger) continue
    // 高像素预览的 3 态生成方式改由连线圆点控制，不重复放按钮
    if (props.nodeKey === 'preview' && it.label?.startsWith('生成方式：')) continue
    if (!it.label || !it.action) continue
    out.push({ label: it.label, disabled: it.disabled, disabledTip: it.disabledTip, action: it.action })
  }
  return out
})

const singleDanger = computed(() => {
  const menu = singleRow.value?.menu ?? []
  const hit = menu.find((it) => it.danger && it.label && it.action)
  return hit ? { label: hit.label!, disabled: hit.disabled, disabledTip: hit.disabledTip, action: hit.action! } : null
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
    } else if (props.nodeKey === 'thumb') {
      bytes = st?.thumbs.bytes ?? 0
      sizeText = bytes > 0 ? formatBytes(bytes) : '—'
      if (s) {
        const diff = Math.max(0, s.photoCount - s.thumbDone)
        statusText = diff === 0 ? '已完成' : `差 ${diff.toLocaleString()} 张`
        warn = diff > 0
      }
    } else if (props.nodeKey === 'mini-thumb') {
      off = !!l.disabledFeatures?.['mini-thumb']
      bytes = st?.miniThumbs.bytes ?? 0
      sizeText = bytes > 0 ? formatBytes(bytes) : '—'
      if (off) statusText = '已停用'
      else if (s) {
        const diff = Math.max(0, s.photoCount - s.miniDone)
        statusText = diff === 0 ? '已完成' : `差 ${diff.toLocaleString()} 张`
        warn = diff > 0
      }
    } else if (props.nodeKey === 'thumbhash') {
      off = !!l.disabledFeatures?.thumbhash
      bytes = s?.thumbhashBytes ?? 0
      sizeText = bytes > 0 ? formatBytes(bytes) : '—'
      if (off) statusText = '已停用'
      else if (s) {
        const diff = Math.max(0, s.photoCount - s.thumbhashDone)
        statusText = diff === 0 ? '已完成' : `差 ${diff.toLocaleString()} 张`
        warn = diff > 0
      }
    } else if (props.nodeKey === 'heic') {
      off = !!l.disabledFeatures?.heic
      bytes = st?.previews.bytes ?? 0
      sizeText = bytes > 0 ? formatBytes(bytes) : '—'
      if (off) statusText = '已停用'
      else if (s) {
        if (s.heicEligible === 0) statusText = '无 HEIC'
        else {
          const diff = Math.max(0, s.heicEligible - s.heicDone)
          statusText = diff === 0 ? '已完成' : `差 ${diff.toLocaleString()} 张`
          warn = diff > 0
        }
      }
    } else if (props.nodeKey === 'preview') {
      off = l.previewMode === 'off'
      bytes = st?.screenPreviews.bytes || s?.previewBytes || 0
      sizeText = bytes > 0 ? formatBytes(bytes) : '—'
      if (off) statusText = '已停用'
      else if (s) {
        if (s.previewEligible === 0) statusText = '无大图'
        else {
          const diff = Math.max(0, s.previewEligible - s.previewDone)
          const modeLabel = l.previewMode === 'on-demand' ? '查看时 · ' : ''
          statusText = `${modeLabel}${s.previewDone.toLocaleString()} / ${s.previewEligible.toLocaleString()}`
          warn = diff > 0
        }
      }
    } else if (props.nodeKey === 'gps') {
      const pct = l.photoCount ? (Math.floor((l.gpsCount * 1000) / l.photoCount) / 10) : 0
      statusText = l.gpsCount > 0 ? `带 GPS ${pct === 0 ? '<0.1' : pct}%` : '无 GPS'
      sizeText = `${l.gpsCount.toLocaleString()} 张`
    } else if (props.nodeKey === 'geocode') {
      off = !!l.disabledFeatures?.geocode
      if (l.placeGroups === 0) statusText = '无地点'
      else statusText = `${off ? '已停用自动 · ' : ''}${l.namedGroups.toLocaleString()} / ${l.placeGroups.toLocaleString()}`
      warn = !off && l.pendingGroups > 0
    }

    return { key: k, lib: l, statusText, bytes, sizeText, off, warn, task }
  })
})

function countsFor(libs: LibraryInfo[]) {
  let missing = 0
  let total = 0
  let done = 0
  let bytes = 0
  for (const l of libs) {
    const k = keyOf(l)
    const s = props.summaries[k]
    const st = props.storageByKey[k]
    if (!s) continue
    if (props.nodeKey === 'thumb') {
      missing += Math.max(0, s.photoCount - s.thumbDone)
      total += s.photoCount
      done += s.thumbDone
      bytes += st?.thumbs.bytes ?? 0
    } else if (props.nodeKey === 'mini-thumb') {
      missing += Math.max(0, s.photoCount - s.miniDone)
      total += s.photoCount
      done += s.miniDone
      bytes += st?.miniThumbs.bytes ?? 0
    } else if (props.nodeKey === 'thumbhash') {
      missing += Math.max(0, s.photoCount - s.thumbhashDone)
      total += s.photoCount
      done += s.thumbhashDone
      bytes += s.thumbhashBytes
    } else if (props.nodeKey === 'heic') {
      missing += Math.max(0, s.heicEligible - s.heicDone)
      total += s.heicEligible
      done += s.heicDone
      bytes += st?.previews.bytes ?? 0
    } else if (props.nodeKey === 'preview') {
      missing += Math.max(0, s.previewEligible - s.previewDone)
      total += s.previewEligible
      done += s.previewDone
      bytes += st?.screenPreviews.bytes || s.previewBytes || 0
    }
  }
  return { missing, total, done, bytes }
}

// 删除作用于所选的全部图库（已停用的图库里留下的旧文件也能删）；「已完成 / 还差」只算会生成的图库，跟按钮的张数同一套规则
const batchCounts = computed(() => countsFor(props.selectedLibs))
const planCounts = computed(() =>
  countsFor(cacheKind.value ? props.selectedLibs.filter((l) => skipReasonOf(cacheKind.value!, l) === null) : props.selectedLibs),
)

// 补齐 / 重新生成只针对真正会生成的图库：已停用的项、查看时生成的预览一律不在此列，张数也不算进去（后端同样会跳过）
const nodePlan = computed(() =>
  cacheKind.value ? (batchPlan(props.selectedLibs, props.summaries).kinds.find((k) => k.key === cacheKind.value) ?? null) : null,
)
const fillLibs = computed(() => nodePlan.value?.fillLibs ?? [])
const rebuildLibs = computed(() => nodePlan.value?.rebuildLibs ?? [])
// 所选图库里这一项全被跳过（没有一个图库会处理它）
const allOff = computed(() => {
  const p = nodePlan.value
  return !!p && props.selectedLibs.length > 0 && p.skipped.reduce((n, g) => n + g.libs.length, 0) === props.selectedLibs.length
})
// 被跳过图库的小字说明，例如「2 个图库为查看时生成，不在此列」
const skipNotes = computed(() => {
  if (props.nodeKey === 'geocode') {
    const n = props.selectedLibs.filter((l) => l.disabledFeatures?.geocode).length
    return n > 0 ? [`${n} 个图库已停用自动地名，不在此列`] : []
  }
  return (nodePlan.value?.skipped ?? []).map((g) => skipNote(g.reason, g.libs.length))
})
const allOffHint = computed(() => {
  const reasons = new Set((nodePlan.value?.skipped ?? []).map((g) => g.reason))
  return reasons.size === 1 && reasons.has('on-demand') ? ON_DEMAND_HINT : OFF_HINT
})

const batchFillCount = computed(() => nodePlan.value?.fill ?? 0)
const batchRebuildTotal = computed(() => nodePlan.value?.rebuild ?? 0)
const batchDelCount = computed(() => batchCounts.value.done)
const batchDelBytes = computed(() => batchCounts.value.bytes)
const hasBatchActions = computed(() => cacheKind.value !== null)

const batchFillVerb = computed(() => {
  if (props.nodeKey === 'thumb') return '补齐缺少的缩略图'
  if (props.nodeKey === 'mini-thumb') return '生成缺少的迷你缩略图'
  if (props.nodeKey === 'thumbhash') return '补算缺少的占位图'
  if (props.nodeKey === 'heic') return '转换缺少的 HEIC'
  return '生成缺少的高像素预览'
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
    return `已有 ${named.toLocaleString()} / ${places.toLocaleString()} 个地点（按图库汇总）`
  }
  const { done, total, missing } = planCounts.value
  if (total === 0) return skipNotes.value.length ? '所选图库都不参与批量生成' : '所选图库无符合条件的照片'
  return missing === 0
    ? `已全部完成（${done.toLocaleString()} / ${total.toLocaleString()} 张）`
    : `已完成 ${done.toLocaleString()} / ${total.toLocaleString()} 张，还差 ${missing.toLocaleString()} 张`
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

// ===== 全局「查看时生成的预览上限」（全部图库模式 + preview 节点） =====
const CACHE_PRESETS = [
  { mb: 256, label: '256 MB' },
  { mb: 512, label: '512 MB' },
  { mb: 1024, label: '1 GB' },
  { mb: 2048, label: '2 GB' },
  { mb: 5120, label: '5 GB' },
]
const limitLoaded = ref(false)
const limitSavedMb = ref(1024)
const limitInputMb = ref('1024')
const limitUsedBytes = ref(0)
const limitBusy = ref(false)
const limitMsg = ref('')
const limitErr = ref(false)

const limitUsedPct = computed(() => {
  const cap = limitSavedMb.value * 1024 * 1024
  if (cap <= 0) return 0
  return Math.min(100, Math.round((limitUsedBytes.value / cap) * 100))
})

function formatMbLabel(mb: number) {
  return mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB` : `${mb} MB`
}

async function loadPreviewLimit() {
  try {
    const res = await fetch('/api/config/preview-cache-limit')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const d = await res.json()
    limitSavedMb.value = Number(d.limitMb ?? 1024)
    limitInputMb.value = String(limitSavedMb.value)
    limitUsedBytes.value = Number(d.usedBytes ?? 0)
    limitLoaded.value = true
  } catch (e: any) {
    limitErr.value = true
    limitMsg.value = `读取上限失败：${e?.message || e}`
  }
}

async function pickLimitPreset(mb: number) {
  limitInputMb.value = String(mb)
  await saveLimit()
}

async function saveLimit() {
  if (limitBusy.value) return
  const num = Math.round(Number(limitInputMb.value))
  if (!Number.isFinite(num) || num < 16) {
    limitErr.value = true
    limitMsg.value = '缓存上限至少为 16 MB'
    return
  }
  if (num === limitSavedMb.value) {
    limitInputMb.value = String(num)
    return
  }
  limitBusy.value = true
  limitErr.value = false
  limitMsg.value = '保存中…'
  try {
    const res = await fetch('/api/config/preview-cache-limit', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limitMb: num }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`)
    limitSavedMb.value = Number(d.limitMb ?? num)
    limitInputMb.value = String(limitSavedMb.value)
    limitUsedBytes.value = Number(d.usedBytes ?? limitUsedBytes.value)
    const ev = Number(d.evicted ?? 0)
    const freed = Number(d.freedBytes ?? 0)
    limitMsg.value = ev > 0
      ? `已保存（已淘汰 ${ev} 张，腾出 ${formatBytes(freed)}）`
      : '已保存'
  } catch (e: any) {
    limitErr.value = true
    limitMsg.value = `保存失败：${e?.message || e}`
  } finally {
    limitBusy.value = false
  }
}

watch(
  () => [props.mode, props.nodeKey, props.selectedLibs.map((l) => `${keyOf(l)}:${l.previewMode}`).join('|')],
  () => {
    if (props.mode === 'all' && props.nodeKey === 'preview') void loadPreviewLimit()
  },
)
onMounted(() => {
  if (props.mode === 'all' && props.nodeKey === 'preview') void loadPreviewLimit()
})
</script>

<style scoped>
.lgc {
  --lib-danger-fs: var(--sd-fs-body);
  margin-top: 10px;
  padding: 14px 16px;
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
  margin: 6px 0 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  line-height: 1.45;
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
  margin-top: 12px;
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

/* 全局上限设置区 */
.lgc-limit {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--ui-bg-accented);
}

.lgc-limit-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--sd-fs-cap);
}

.lgc-limit-title {
  color: var(--ui-text-highlighted);
}

.lgc-limit-val {
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lgc-limit-bar {
  height: 6px;
  margin-top: 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-text-muted) 22%, transparent);
  overflow: hidden;
}

.lgc-limit-fill {
  height: 100%;
  border-radius: 999px;
  background: #e59a24;
  transition: width 0.25s ease;
}

.lgc-limit-fill.warn {
  background: #dc3b42;
}

.lgc-limit-ctls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 9px;
}

.lgc-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.lgc-chip {
  height: 25px;
  padding: 0 9px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
}

.lgc-chip:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
}

.lgc-chip.on {
  border-color: var(--ui-text-highlighted);
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
}

html.dark .lgc-chip.on {
  background: #3a3a41;
}

.lgc-custom {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.lgc-input {
  width: 76px;
  height: 25px;
  padding: 0 7px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 6px;
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
}

.lgc-unit {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lgc-limit-msg {
  margin: 6px 0 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lgc-limit-msg.is-err {
  color: #dc3b42;
}

/* 全部图库模式明细列表 */
.lgc-detail {
  margin-top: 10px;
}

.lgc-detail-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 32px;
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
  grid-template-columns: minmax(110px, 1.3fr) minmax(90px, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  padding: 7px 4px;
  border-bottom: 1px solid var(--ui-border);
  font-size: var(--sd-fs-cap);
}

.lgc-row:last-child {
  border-bottom: 0;
}

.lgc-row-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  justify-self: start;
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

.lgc-warn-tag {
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
  text-align: right;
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

html[data-motion='low'] .lgc-limit-fill {
  transition: none;
}
</style>
