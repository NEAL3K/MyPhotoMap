<template>
  <!-- 全部图库的批量管理表：点击左下角汇总进入。不含移除图库。 -->
  <div class="lbt">
    <div class="lbt-head">
      <div class="lbt-title-wrap">
        <button type="button" class="lbt-back" aria-label="返回图库详情" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <div>
          <h3 class="lbt-title">全部图库 · {{ libs.length }} 个</h3>
          <p class="lbt-sub">{{ totalPhotos.toLocaleString() }} 张 · 原图 {{ formatSize(totalOriginals) }} · 缓存 {{ cacheText }}</p>
        </div>
      </div>
    </div>

    <div class="lbt-scroll">
      <table class="lbt-table">
        <thead>
          <tr>
            <th class="col-ck">
              <button type="button" class="lbt-ck" role="checkbox"
                :aria-checked="allChecked ? 'true' : someChecked ? 'mixed' : 'false'"
                aria-label="全选图库" @click="toggleAll">
                <span class="lib-box" :class="{ on: allChecked || someChecked }" aria-hidden="true">
                  <svg v-if="allChecked" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor"
                    stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
                  <svg v-else-if="someChecked" viewBox="0 0 16 16" width="11" height="11" fill="none"
                    stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 8h8" /></svg>
                </span>
              </button>
            </th>
            <th>图库</th>
            <th>高像素预览方式</th>
            <th class="col-stat">高像素预览</th>
            <th class="col-stat">迷你缩略图</th>
            <th class="col-stat">占位图</th>
            <th class="col-num">缓存合计</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in libs" :key="keyOf(l)" :class="{ picked: picked.has(keyOf(l)) }">
            <td class="col-ck">
              <button type="button" class="lbt-ck" role="checkbox"
                :aria-checked="picked.has(keyOf(l)) ? 'true' : 'false'"
                :aria-label="`选择 ${nameOf(l)}`" @click="toggle(keyOf(l))">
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
                  {{ l.photoCount.toLocaleString() }} 张
                  <span v-if="l.root !== null && !l.online" class="lib-warn">· 离线</span>
                </span>
              </button>
            </td>
            <td>
              <div class="lbt-pill" role="group" :aria-label="`${nameOf(l)} 高像素预览方式`">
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
          </tr>
        </tbody>
      </table>
      <p v-if="otherCacheFiles > 0" class="lbt-other">
        <span>另有无对应照片的残留缓存 {{ formatBytes(otherCacheBytes) }}</span>
        <span class="lbt-other-sep" aria-hidden="true"> · </span>
        <span class="tip-host" v-tooltip="hasActiveTask ? '有任务在进行，完成后再清理' : ''">
          <button type="button" class="lbt-other-clean" :disabled="hasActiveTask || busy"
            aria-label="清理残留缓存" @click="emit('clean-other-cache')">清理</button>
        </span>
      </p>
    </div>

    <!-- 底部批量操作栏：仅勾选后出现，绝不放移除图库 -->
    <Transition name="lbt-bar-fade">
      <div v-if="pickedLibs.length" class="lbt-bar" role="region" aria-label="批量操作">
        <span class="lbt-bar-count">已选 {{ pickedLibs.length }} 个图库</span>
        <LibraryActionMenu label="补齐" primary aria-label="补齐缺失的缓存" empty-label="已全部齐全"
          :items="fillItems" :all-label="`全部补齐（${plan.fillTotal.toLocaleString()} 张）`" :notes="notes"
          :disabled="busy" @pick="onFillPick" />
        <LibraryActionMenu label="重新生成" aria-label="重新生成已有缓存" empty-label="无可重新生成"
          :items="rebuildItems" :all-label="`全部重新生成（${plan.rebuildTotal.toLocaleString()} 张）`" :notes="notes"
          :disabled="busy" @pick="onRebuildPick" />
        <div v-if="delStats.pvDone > 0" class="lbt-bar-right">
          <span class="tip-host" v-tooltip="'清理所选图库已存的高像素预览，不动原图'">
            <button type="button" class="lib-danger-link" :disabled="busy"
              @click="emit('batch-delete-previews', pickedLibs)">清理缓存</button>
          </span>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import LibraryActionMenu from './LibraryActionMenu.vue'
import { batchPlan, generatedCount, libKindStatus, PREVIEW_MODE_COPY, skipNotes, type CacheKind } from './libraryCachePlan'
import { formatBytes, formatSize, keyOf, nameOf, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'

const props = defineProps<{
  libs: LibraryInfo[]
  summaries: Record<string, LibraryMaintSummary>
  cacheBytesByKey: Record<string, number>
  cacheReady: boolean
  totalCacheBytes: number
  otherCacheBytes: number
  otherCacheFiles: number
  hasActiveTask?: boolean
  busy?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', lib: LibraryInfo): void
  (e: 'set-mode', roots: (string | null)[], mode: PreviewMode): void
  /** 补齐：直接执行，kinds 是要补的类别 */
  (e: 'batch-fill', payload: { libs: LibraryInfo[]; kinds: CacheKind[] }): void
  /** 重新生成：会覆盖已有文件，由上层弹出确认 */
  (e: 'batch-rebuild', payload: { libs: LibraryInfo[]; kinds: CacheKind[] }): void
  (e: 'batch-delete-previews', libs: LibraryInfo[]): void
  (e: 'clean-other-cache'): void
}>()

const picked = ref<Set<string>>(new Set())

// 图库列表变化时清理已不存在的 key
watch(
  () => props.libs.map(keyOf),
  (keys) => {
    const valid = new Set(keys)
    const next = new Set([...picked.value].filter((k) => valid.has(k)))
    if (next.size !== picked.value.size) picked.value = next
  },
)

const totalPhotos = computed(() => props.libs.reduce((n, l) => n + l.photoCount, 0))
const totalOriginals = computed(() => props.libs.reduce((n, l) => n + l.totalSize, 0))
const cacheText = computed(() => (props.cacheReady ? formatBytes(props.totalCacheBytes) : '统计中…'))

const allChecked = computed(() => props.libs.length > 0 && picked.value.size === props.libs.length)
const someChecked = computed(() => picked.value.size > 0 && !allChecked.value)
const pickedLibs = computed(() => props.libs.filter((l) => picked.value.has(keyOf(l))))
const pickedRoots = computed(() => pickedLibs.value.map((l) => l.root))

function onModeClick(l: LibraryInfo, mode: PreviewMode) {
  if (picked.value.has(keyOf(l)) && pickedLibs.value.length > 0) {
    emit('set-mode', pickedRoots.value, mode)
  } else {
    emit('set-mode', [l.root], mode)
  }
}

function modeOptionTip(l: LibraryInfo, mode: 'eager' | 'on-demand') {
  if (picked.value.has(keyOf(l)) && pickedLibs.value.length > 1) {
    return `同时修改 ${pickedLibs.value.length} 个图库`
  }
  return PREVIEW_MODE_COPY[mode].tip
}

function toggle(k: string) {
  const next = new Set(picked.value)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  picked.value = next
}

function toggleAll() {
  picked.value = allChecked.value ? new Set() : new Set(props.libs.map(keyOf))
}

// 三列状态的文字与关系图卡片的明细行同一个函数（libKindStatus），不在这里另算
const cellText = (kind: CacheKind, l: LibraryInfo) => libKindStatus(kind, l, props.summaries[keyOf(l)]).text
const previewCell = (l: LibraryInfo) => cellText('preview', l)
const miniCell = (l: LibraryInfo) => cellText('mini-thumb', l)
const hashCell = (l: LibraryInfo) => cellText('thumbhash', l)

function cacheCell(l: LibraryInfo) {
  if (!props.cacheReady) return '…'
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

const delStats = computed(() => ({
  // 已存多少张与关系图卡片的「清理缓存」同一个函数
  pvDone: generatedCount('preview', pickedLibs.value, props.summaries),
}))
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
  padding: 18px 28px 12px;
  flex-shrink: 0;
}

.lbt-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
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

.lbt-sub {
  margin: 2px 0 0;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lbt-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 0 28px 20px;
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
  font-size: var(--sd-fs-body);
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
  font-size: 11px;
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
  height: 24px;
  padding: 0 10px;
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

.lbt-other {
  display: flex;
  align-items: center;
  margin: 14px 8px 0;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lbt-other-sep {
  white-space: pre;
}

.lbt-other-clean {
  min-width: 32px;
  min-height: 32px;
  margin: -6px 0 -6px -4px;
  padding: 0 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
  transition: color 0.15s ease;
}

.lbt-other-clean:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
  text-decoration: underline;
}

.lbt-other-clean:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.lbt-other-clean:disabled {
  opacity: 0.45;
  cursor: default;
}

/* 底部批量操作栏 */
.lbt-bar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  margin: 0 28px 18px;
  padding: 9px 12px;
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
  color: var(--ui-text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

@media (max-width: 900px) {
  .lbt-bar {
    flex-wrap: wrap;
  }
}

.lbt-bar-right {
  margin-left: auto;
}

.lbt-bar-fade-enter-active,
.lbt-bar-fade-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.lbt-bar-fade-enter-from,
.lbt-bar-fade-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

html[data-motion='low'] .lbt-bar-fade-enter-active,
html[data-motion='low'] .lbt-bar-fade-leave-active,
html[data-motion='low'] .lib-box,
html[data-motion='low'] .lbt-pill button,
html[data-motion='low'] .lbt-other-clean {
  transition: none;
}
</style>
