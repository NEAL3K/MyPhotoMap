<template>
  <!-- 全部图库的批量管理表：点击左下角汇总进入。默认不勾选，底部集中放全部批量操作。 -->
  <div class="lbt">
    <div class="lbt-head">
      <div class="lbt-title-wrap">
        <button type="button" class="lbt-back" :aria-label="ui('返回图库详情')" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <h2 class="lbt-title">{{ ui('全部图库 · {0} 个', libs.length) }}</h2>
      </div>
    </div>

    <div class="lbt-scroll">
      <table class="lbt-table">
        <thead>
          <tr>
            <th class="col-ck">
              <button type="button" class="lbt-ck" role="checkbox"
                :aria-checked="allChecked ? 'true' : someChecked ? 'mixed' : 'false'"
                :aria-label="ui('全选图库')" @click="toggleAll">
                <span class="lib-box" :class="{ on: allChecked || someChecked }" aria-hidden="true">
                  <svg v-if="allChecked" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor"
                    stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
                  <svg v-else-if="someChecked" viewBox="0 0 16 16" width="11" height="11" fill="none"
                    stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 8h8" /></svg>
                </span>
              </button>
            </th>
            <th>{{ ui('图库') }}</th>
            <th>{{ ui('高像素预览方式') }}</th>
            <th class="col-stat">{{ ui('高像素预览') }}</th>
            <th class="col-stat">{{ ui('迷你缩略图') }}</th>
            <th class="col-stat">{{ ui('占位图') }}</th>
            <th class="col-num">{{ ui('缓存合计') }}</th>
            <th class="col-ai">{{ ui('重复与相似') }}<small>{{ ui('扫描后更新') }}</small></th>
            <th v-for="f in features" :key="f.task" class="col-ai">
              {{ ui(taskNames[f.task]) }}
              <template v-if="modelView(f)">
                <small v-if="downloadPercent(chosenOption(f)) !== null">{{ modelView(f)!.text }}</small>
                <ModelGet v-else link :feature="f" @error="$event && showResult($event, true)" />
              </template>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in libs" :key="keyOf(l)" :class="{ picked: picked.has(keyOf(l)) }">
            <td class="col-ck">
              <button type="button" class="lbt-ck" role="checkbox"
                :aria-checked="picked.has(keyOf(l)) ? 'true' : 'false'"
                :aria-label="ui('选择 {0}', nameOf(l))" @click="toggle(keyOf(l))">
                <span class="lib-box" :class="{ on: picked.has(keyOf(l)) }" aria-hidden="true">
                  <svg v-if="picked.has(keyOf(l))" viewBox="0 0 16 16" width="11" height="11" fill="none"
                    stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3.5 8.5l3 3 6-6.5" />
                  </svg>
                </span>
              </button>
            </td>
            <td class="col-name">
              <button type="button" class="lbt-lib-link" @click="emit('select', l)">
                <span class="lbt-lib-name">{{ nameOf(l) }}</span>
                <span class="lbt-lib-meta">
                  {{ ui('{0} 张', l.photoCount.toLocaleString()) }}
                  <span v-if="l.root !== null && !l.online" class="lib-warn">{{ ui('· 离线') }}</span>
                </span>
              </button>
            </td>
            <td>
              <div class="lbt-pill" role="group" :aria-label="ui('{0} 高像素预览方式', nameOf(l))">
                <button type="button" :class="{ on: l.previewMode === 'eager' }"
                  :aria-pressed="l.previewMode === 'eager'" :disabled="busy"
                  v-tooltip="modeOptionTip(l, 'eager')"
                  @click="onModeClick(l, 'eager')">{{ PREVIEW_MODE_COPY.eager.label }}</button>
                <button type="button" :class="{ on: l.previewMode === 'on-demand' }"
                  :aria-pressed="l.previewMode === 'on-demand'" :disabled="busy"
                  v-tooltip="modeOptionTip(l, 'on-demand')"
                  @click="onModeClick(l, 'on-demand')">{{ PREVIEW_MODE_COPY['on-demand'].label }}</button>
              </div>
              <span v-if="l.previewMode === 'off'" class="lbt-off-tag" v-tooltip="PREVIEW_MODE_COPY.off.tip">{{ PREVIEW_MODE_COPY.off.label }}</span>
            </td>
            <td class="col-stat">{{ previewCell(l) }}</td>
            <td class="col-stat">{{ miniCell(l) }}</td>
            <td class="col-stat">{{ hashCell(l) }}</td>
            <td class="col-num">{{ cacheCell(l) }}</td>
            <td class="col-ai">
              <template v-for="v in [dupView(l)]" :key="keyOf(l)">
                <template v-if="v">
                  <AiTick v-if="v.state === 'done'" />
                  <span v-else v-tooltip="v.tip">{{ v.short }}</span>
                  <AiSwitch class="large" :on="v.auto" :label="ui('{0}：扫描后更新重复与相似', v.name)"
                    v-tooltip="shared(l) ? ui('同时修改 {0} 个图库', pickedLibs.length) : ''" @change="setDupAuto(shared(l) ? pickedLibs : [l], $event)" />
                </template>
              </template>
            </td>
            <td v-for="f in features" :key="f.task" class="col-ai">
              <template v-for="row in [rowOf(f, l)]" :key="f.task">
                <template v-if="row">
                  <AiTick v-if="row.enabled && libraryView(f, row).done" />
                  <span v-else v-tooltip="row.enabled ? libraryView(f, row).text : ''">{{ cellText(f, row) }}</span>
                  <AiSwitch class="large" :on="row.enabled" :label="`${nameOf(l)}${isEnglish ? ': ' : '：'}${ui(taskNames[f.task])}`" :disabled="row.state === 'missing'"
                    v-tooltip="shared(l) && row.state !== 'missing' ? ui('同时修改 {0} 个图库', pickedLibs.length) : ''" @change="onAiSwitch(f, l, $event)" />
                </template>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <OrphanCacheRow class="lbt-other" :files="otherCacheFiles" :bytes="otherCacheBytes"
        :has-active-task="hasActiveTask" :busy="busy" @clean="emit('clean-other-cache')" />
    </div>

    <!-- 底部批量操作栏：常驻显示；左边重新扫描 / 补齐 / 重新生成 / 清理缓存，最右边放移除图库 -->
    <div class="lbt-bar" role="region" :aria-label="ui('批量操作')">
      <span v-if="!pickedLibs.length" class="lbt-bar-count">{{ ui('勾选图库后可批量操作') }}</span>
      <template v-else>
      <span class="lbt-bar-count">{{ ui('已选 {0} 个图库', pickedLibs.length) }}</span>
      <span class="tip-host" v-tooltip="scanPlan.disabledTip">
        <button type="button" class="act-btn" :aria-label="ui('重新扫描所选图库')"
          :disabled="busy || scanPlan.disabled" @click="emit('batch-scan', scanPlan.scannable)">{{ ui('重新扫描') }}</button>
      </span>
      <button v-if="dupGaps.length" type="button" class="act-btn" v-tooltip="ui('{0} 张未核对', dupGaps.reduce((s, v) => s + v.left, 0).toLocaleString())" @click="updateDup(pickedLibs)">{{ ui('更新重复与相似') }}</button>
      <LibraryActionMenu :label="ui('补齐')" primary :aria-label="ui('补齐缺失的缓存')" :empty-label="ui('已全部齐全')"
        :items="fillItems" :all-label="ui('全部补齐（{0} 张）', plan.fillTotal.toLocaleString())" :notes="notes"
        :disabled="busy" @pick="onFillPick" />
      <LibraryActionMenu :label="ui('重新生成')" :aria-label="ui('重新生成已有缓存')" :empty-label="ui('无可重新生成')"
        :items="rebuildItems" :all-label="ui('全部重新生成（{0} 张）', plan.rebuildTotal.toLocaleString())" :notes="notes"
        :disabled="busy" @pick="onRebuildPick" />
      <LibraryActionMenu v-if="cleanItems.length" :label="ui('清理缓存')" danger :aria-label="ui('清理所选图库的缓存')"
        :empty-label="ui('无可清理缓存')" :items="cleanItems"
        :all-label="ui('全部清理（{0}）', formatBytes(cleanTotalBytes))"
        :disabled="busy" @pick="onCleanPick" />
      <span v-if="scanPlan.skipText" class="lbt-bar-skip">{{ scanPlan.skipText }}</span>
      <div class="lbt-bar-right">
        <span class="tip-host" v-tooltip="removeTip">
          <button type="button" class="act-btn danger" :aria-label="ui('移除所选图库')"
            :disabled="removeDisabled" @click="emit('batch-remove', pickedLibs)">{{ ui('移除图库') }}</button>
        </span>
      </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { isEnglish, ui } from '../../composables/uiText'
import { computed } from 'vue'
import { useAi } from '../../composables/ai'
import { showResult } from '../../composables/useNotice'
import { aiApi, type AiFeature } from '../../utils/aiApi'
import AiSwitch from '../ai/AiSwitch.vue'
import AiTick from '../ai/AiTick.vue'
import ModelGet from '../ai/ModelGet.vue'
import { actAi } from '../ai/connection'
import { chosenOption, downloadPercent, taskNames } from '../ai/models'
import { AI_TASKS, cellText, featureOf, libraryView, modelView, rowOf } from '../ai/status'
import LibraryActionMenu from './LibraryActionMenu.vue'
import { planRowMode } from './batchSelection'
import { dupView, dupViews, setDupAuto, updateDup } from '../../composables/duplicates'
import OrphanCacheRow from './OrphanCacheRow.vue'
import type { StorageParts } from '../../composables/libraryStorage'
import { batchPlan, batchScanPlan, cacheBytesOf, libKindStatus, PREVIEW_MODE_COPY, skipNotes, type CacheKind } from './libraryCachePlan'
import { formatBytes, keyOf, nameOf, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'

const props = defineProps<{
  libs: LibraryInfo[]
  summaries: Record<string, LibraryMaintSummary>
  storageByKey: Record<string, StorageParts>
  cacheBytesByKey: Record<string, number>
  cacheReady: boolean
  otherCacheBytes: number
  otherCacheFiles: number
  hasActiveTask?: boolean
  busy?: boolean
  /** 正在扫描或排队中的图库 key（与上层 sameRoot 口径一致） */
  scanningKeys?: string[]
  /** 有扫描或地名任务在进行（移除图库互斥规则照旧） */
  blockingTask?: boolean
  /** 正在执行移除 */
  removing?: boolean
  /** 勾选的图库键；由图库窗口保存，切换视图和刷新数据时不丢 */
  picked: Set<string>
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', lib: LibraryInfo): void
  (e: 'update:picked', picked: Set<string>): void
  /** confirm：会连带改到其他勾选图库，上层要先确认 */
  (e: 'set-mode', targets: LibraryInfo[], mode: PreviewMode, confirm: boolean): void
  /** 重新扫描：直接登记后台扫描队列，已跳过不可扫的图库 */
  (e: 'batch-scan', libs: LibraryInfo[]): void
  /** 补齐：直接执行，kinds 是要补的类别 */
  (e: 'batch-fill', payload: { libs: LibraryInfo[]; kinds: CacheKind[] }): void
  /** 重新生成：会覆盖已有文件，由上层弹出确认 */
  (e: 'batch-rebuild', payload: { libs: LibraryInfo[]; kinds: CacheKind[] }): void
  (e: 'batch-delete-cache', payload: { libs: LibraryInfo[]; kinds: CleanableCacheKind[] }): void
  /** 移除图库：由上层弹出批量移除确认框 */
  (e: 'batch-remove', libs: LibraryInfo[]): void
  (e: 'clean-other-cache'): void
}>()


const pickedLibs = computed(() => props.libs.filter((l) => props.picked.has(keyOf(l))))
const allChecked = computed(() => props.libs.length > 0 && pickedLibs.value.length === props.libs.length)
const someChecked = computed(() => pickedLibs.value.length > 0 && !allChecked.value)

const dupGaps = computed(() => dupViews(pickedLibs.value).filter((v) => v.actionable && !v.task))
/** 勾选了几个图库，点其中一个就一起改 */
const shared = (l: LibraryInfo) => props.picked.has(keyOf(l)) && pickedLibs.value.length > 1

const { state: ai } = useAi()
const features = computed(() => AI_TASKS.flatMap((task) => featureOf(ai.value, task) ?? []))
function onAiSwitch(f: AiFeature, l: LibraryInfo, on: boolean) {
  const roots = (shared(l) ? pickedLibs.value : [l]).flatMap((x) => rowOf(f, x) ?? []).map((row) => row.root)
  void actAi(() => aiApi.setSwitch(f.task, roots, on))
}

function onModeClick(l: LibraryInfo, mode: PreviewMode) {
  const plan = planRowMode(props.libs, props.picked, l, mode)
  if (plan) emit('set-mode', plan.targets, mode, plan.confirm)
}

function modeOptionTip(l: LibraryInfo, mode: 'eager' | 'on-demand') {
  if (shared(l)) {
    return ui('同时修改 {0} 个图库', pickedLibs.value.length)
  }
  return PREVIEW_MODE_COPY[mode].tip
}

function toggle(k: string) {
  const next = new Set(props.picked)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  emit('update:picked', next)
}

function toggleAll() {
  emit('update:picked', allChecked.value ? new Set() : new Set(props.libs.map(keyOf)))
}

// 三列状态的文字与关系图卡片的明细行同一个函数（libKindStatus），不在这里另算
const cacheText = (kind: CacheKind, l: LibraryInfo) => libKindStatus(kind, l, props.summaries[keyOf(l)]).text
const previewCell = (l: LibraryInfo) => cacheText('preview', l)
const miniCell = (l: LibraryInfo) => cacheText('mini-thumb', l)
const hashCell = (l: LibraryInfo) => cacheText('thumbhash', l)

function cacheCell(l: LibraryInfo) {
  if (!props.cacheReady || props.summaries[keyOf(l)]?.busy) return '…'
  const b = props.cacheBytesByKey[keyOf(l)] ?? 0
  return b > 0 ? formatBytes(b) : '—'
}

// 底栏的张数只算真正会被生成的部分（被规则跳过的图库不计入，在菜单里用一行小字说明）
const plan = computed(() => batchPlan(pickedLibs.value, props.summaries))
const notes = computed(() => skipNotes(plan.value.kinds))
const fillItems = computed(() =>
  plan.value.kinds.filter((k) => k.fill > 0).map((k) => ({ key: k.key, label: k.label, count: k.fill })),
)
const rebuildItems = computed(() =>
  plan.value.kinds.filter((k) => k.rebuild > 0).map((k) => ({ key: k.key, label: k.label, count: k.rebuild })),
)

function onFillPick(key: string) {
  const kinds = key === 'all' ? fillItems.value.map((i) => i.key as CacheKind) : [key as CacheKind]
  emit('batch-fill', { libs: pickedLibs.value, kinds })
}

function onRebuildPick(key: string) {
  const kinds = key === 'all' ? rebuildItems.value.map((i) => i.key as CacheKind) : [key as CacheKind]
  emit('batch-rebuild', { libs: pickedLibs.value, kinds })
}

type CleanableCacheKind = 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
const CLEAN_KINDS: { key: CleanableCacheKind; label: string }[] = [
  { key: 'mini-thumb', get label() { return ui('迷你缩略图') } },
  { key: 'thumbhash', get label() { return ui('占位图') } },
  { key: 'heic', get label() { return ui('HEIC 转换') } },
  { key: 'preview', get label() { return ui('高像素预览') } },
]

// 清理缓存下拉菜单：大小为 0 的项不显示，全部为 0 时整个按钮不显示；口径与关系图节点、卡片统一用 cacheBytesOf
const cleanRows = computed(() =>
  CLEAN_KINDS.map((c) => {
    const bytes = pickedLibs.value.reduce((n, l) => n + cacheBytesOf(c.key, l, props.summaries, props.storageByKey), 0)
    return { key: c.key, label: c.label, bytes }
  }).filter((x) => x.bytes > 0),
)
const cleanItems = computed(() => cleanRows.value.map((x) => ({ key: x.key, label: x.label, sub: formatBytes(x.bytes) })))
const cleanTotalBytes = computed(() => cleanRows.value.reduce((n, x) => n + x.bytes, 0))

function onCleanPick(key: string) {
  const kinds = key === 'all' ? cleanRows.value.map((x) => x.key) : [key as CleanableCacheKind]
  if (!kinds.length) return
  emit('batch-delete-cache', { libs: pickedLibs.value, kinds })
}

const scanningKeySet = computed(() => new Set(props.scanningKeys ?? []))
const scanPlan = computed(() => batchScanPlan(pickedLibs.value, scanningKeySet.value))
const removeDisabled = computed(() => pickedLibs.value.length === 0 || !!props.blockingTask || !!props.removing)
const removeTip = computed(() => (props.blockingTask ? ui('有扫描或地名任务在进行，结束后才能移除') : ''))
</script>

<style scoped>
.lbt {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.lbt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 26px 36px 14px;
  min-height: 34px;
  flex-shrink: 0;
}

.lbt-title-wrap {
  display: flex;
  align-items: center;
  gap: 14px;
}

.lbt-back {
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

.lbt-back:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.lbt-back:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lbt-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.lbt-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 0 28px 20px 36px;
}

.lbt-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--sd-fs-body);
}

.lbt-table th {
  padding: 8px 8px;
  font-weight: 400;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  text-align: left;
  border-bottom: 1px solid var(--ui-border);
  white-space: nowrap;
}

.lbt-table th.col-num,
.lbt-table th.col-stat {
  text-align: right;
}

.lbt-table td {
  padding: 10px 8px;
  border-bottom: 1px solid var(--ui-border);
  vertical-align: middle;
}

.lbt-table tr:last-child td {
  border-bottom: 0;
}

.lbt-table tr.picked td {
  background: color-mix(in srgb, var(--ui-bg-accented) 55%, transparent);
}

.col-ck {
  width: 36px;
}

.col-num {
  font-size: var(--pf-btn, var(--sd-fs-body));
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.col-stat {
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
  text-align: right;
  white-space: nowrap;
}

/* 三项识别 */
.lbt-table .col-ai {
  padding-right: 4px;
  text-align: right;
  white-space: nowrap;
}

.lbt-table .col-num + .col-ai {
  padding-left: 34px;
}

.col-ai > * {
  vertical-align: middle;
}

.col-ai span {
  margin-right: 6px;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lbt-table td.col-ai svg {
  margin-right: 6px;
}

th.col-ai small,
th.col-ai :deep(.link) {
  margin-left: 8px;
  font-size: 12px;
}

.lbt-ck {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin: -4px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}

.lbt-ck:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.lib-box {
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  box-sizing: border-box;
  border: 1.5px solid var(--ui-text-muted);
  border-radius: 4px;
  color: var(--ui-bg);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.lib-box.on {
  border-color: var(--ui-text-highlighted);
  background: var(--ui-text-highlighted);
}

.lbt-lib-link {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: 2px 4px;
  margin: -2px -4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  color: var(--ui-text-highlighted);
}

.lbt-lib-link:hover {
  background: var(--ui-bg-accented);
}

.lbt-lib-link:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lbt-lib-name {
  font-family: var(--sd-font);
  font-size: var(--pf-main, var(--sd-fs-body));
}

.lbt-lib-meta {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-warn {
  color: var(--sd-warn);
}

.lbt-off-tag {
  margin-left: 6px;
  font-size: var(--pf-sub, 11px);
  color: var(--ui-text-muted);
}

/* 行内生成方式切换胶囊 */
.lbt-pill {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  background: var(--ui-bg-accented);
}

.lbt-pill button {
  height: calc(var(--pf-sub, 12px) + 13px);
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.lbt-pill button:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
}

.lbt-pill button.on {
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
}

html.dark .lbt-pill button.on {
  background: #3e3e43;
}

.lbt-pill button:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lbt .lbt-other {
  margin: 14px 8px 0;
}

/* 底部批量操作栏 */
.lbt-bar {
  display: flex;
  flex-wrap: nowrap;
  /* 没勾选时只有一行字，高度和有按钮时一致，表格不跳 */
  min-height: 52px;
  box-sizing: border-box;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  margin: 0 36px 22px;
  padding: 9px 16px;
  border-radius: 10px;
  background: var(--ui-bg-accented);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
}

html.dark .lbt-bar {
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
}

.lbt-bar-count {
  margin-right: 2px;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.lbt-bar-skip {
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
  white-space: nowrap;
}

@media (max-width: 900px) {
  .lbt-bar {
    flex-wrap: wrap;
  }
}

.lbt-bar-right {
  margin-left: auto;
  flex-shrink: 0;
}

/* 窗口窄时英文表头换行、下载放到名称下面，十列不用横向滚动 */
@media (max-width: 1699px) {
  .lbt-table th,
  .lbt-table td {
    padding-right: 4px;
    padding-left: 4px;
  }

  .lbt-pill button {
    padding: 0 9px;
  }

  .lbt-table th {
    vertical-align: bottom;
    white-space: normal;
    word-break: keep-all;
  }

  .lbt-table .col-num + .col-ai {
    padding-left: 16px;
  }

  .lbt-lib-name {
    white-space: nowrap;
  }

  th.col-ai small,
  th.col-ai :deep(.link) {
    display: block;
    margin: 2px 0 0 auto;
    white-space: nowrap;
  }
}

html[data-motion='low'] .lib-box,
html[data-motion='low'] .lbt-pill button {
  transition: none;
}
</style>
