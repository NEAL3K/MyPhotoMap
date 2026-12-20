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
            <th>高像素预览</th>
            <th>迷你缩略图</th>
            <th>占位图</th>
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
              <div class="lbt-pill" role="group" :aria-label="`${nameOf(l)} 预览生成方式`" v-tooltip="modeTip(l)">
                <button type="button" :class="{ on: l.previewMode === 'eager' }"
                  :aria-pressed="l.previewMode === 'eager'" :disabled="busy"
                  @click="onModeClick(l, 'eager')">预先</button>
                <button type="button" :class="{ on: l.previewMode === 'on-demand' }"
                  :aria-pressed="l.previewMode === 'on-demand'" :disabled="busy"
                  @click="onModeClick(l, 'on-demand')">查看时</button>
              </div>
              <span v-if="l.previewMode === 'off'" class="lbt-off-tag">已停用</span>
            </td>
            <td class="col-stat">{{ previewCell(l) }}</td>
            <td class="col-stat">{{ miniCell(l) }}</td>
            <td class="col-stat">{{ hashCell(l) }}</td>
            <td class="col-num">{{ cacheCell(l) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="otherCacheBytes > 0" class="lbt-other">
        另有无对应照片的残留缓存 {{ formatBytes(otherCacheBytes) }}
      </p>
    </div>

    <!-- 底部批量操作栏：仅勾选后出现，绝不放移除图库 -->
    <Transition name="lbt-bar-fade">
      <div v-if="pickedLibs.length" class="lbt-bar" role="region" aria-label="批量操作">
        <span class="lbt-bar-count">已选 {{ pickedLibs.length }} 个图库</span>
        <span class="tip-host" v-tooltip="fillTip">
          <button type="button" class="act-btn primary lbt-btn" :disabled="busy || missingKinds.length === 0"
            @click="emit('batch-fill', pickedLibs)">{{ fillLabel }}</button>
        </span>
        <span class="tip-host" v-tooltip="rebuildTip">
          <button type="button" class="act-btn lbt-btn" :disabled="busy"
            @click="emit('batch-rebuild', pickedLibs)">{{ rebuildLabel }}</button>
        </span>
        <div class="lbt-bar-right">
          <span class="tip-host" v-tooltip="deletePreviewTip">
            <button type="button" class="lbt-del-link" :disabled="busy || batchStats.pvDone === 0"
              @click="emit('batch-delete-previews', pickedLibs)">{{ deletePreviewLabel }}</button>
          </span>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatBytes, formatSize, keyOf, nameOf, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'

const props = defineProps<{
  libs: LibraryInfo[]
  summaries: Record<string, LibraryMaintSummary>
  cacheBytesByKey: Record<string, number>
  cacheReady: boolean
  totalCacheBytes: number
  otherCacheBytes: number
  busy?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', lib: LibraryInfo): void
  (e: 'set-mode', roots: (string | null)[], mode: PreviewMode): void
  (e: 'batch-fill', libs: LibraryInfo[]): void
  (e: 'batch-rebuild', libs: LibraryInfo[]): void
  (e: 'batch-delete-previews', libs: LibraryInfo[]): void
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

function modeTip(l: LibraryInfo) {
  if (picked.value.has(keyOf(l)) && pickedLibs.value.length > 1) {
    return `同时修改 ${pickedLibs.value.length} 个图库`
  }
  return ''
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

function previewCell(l: LibraryInfo) {
  const s = props.summaries[keyOf(l)]
  if (!s) return '—'
  if (s.previewEligible === 0) return '无大图'
  return `${s.previewDone.toLocaleString()} / ${s.previewEligible.toLocaleString()}`
}

function miniCell(l: LibraryInfo) {
  const s = props.summaries[keyOf(l)]
  if (!s) return '—'
  const diff = Math.max(0, s.photoCount - s.miniDone)
  return diff === 0 ? '完成' : `差 ${diff.toLocaleString()} 张`
}

function hashCell(l: LibraryInfo) {
  const s = props.summaries[keyOf(l)]
  if (!s) return '—'
  const diff = Math.max(0, s.photoCount - s.thumbhashDone)
  return diff === 0 ? '完成' : `差 ${diff.toLocaleString()} 张`
}

function cacheCell(l: LibraryInfo) {
  if (!props.cacheReady) return '…'
  const b = props.cacheBytesByKey[keyOf(l)] ?? 0
  return b > 0 ? formatBytes(b) : '—'
}

const batchStats = computed(() => {
  let thumbMissing = 0
  let miniMissing = 0
  let hashMissing = 0
  let heicMissing = 0
  let pvMissing = 0
  let pvEligible = 0
  let pvDone = 0
  let pvBytes = 0
  for (const l of pickedLibs.value) {
    const s = props.summaries[keyOf(l)]
    if (!s) continue
    thumbMissing += Math.max(0, s.photoCount - s.thumbDone)
    miniMissing += Math.max(0, s.photoCount - s.miniDone)
    hashMissing += Math.max(0, s.photoCount - s.thumbhashDone)
    heicMissing += Math.max(0, s.heicEligible - s.heicDone)
    pvMissing += Math.max(0, s.previewEligible - s.previewDone)
    pvEligible += s.previewEligible
    pvDone += s.previewDone
    pvBytes += s.previewBytes
  }
  return { thumbMissing, miniMissing, hashMissing, heicMissing, pvMissing, pvEligible, pvDone, pvBytes }
})

const missingKinds = computed(() => {
  const st = batchStats.value
  const list: { key: string; label: string; verb: string; count: number }[] = []
  if (st.thumbMissing > 0) list.push({ key: 'thumb', label: '缩略图', verb: '补齐缺少的缩略图', count: st.thumbMissing })
  if (st.miniMissing > 0) list.push({ key: 'mini-thumb', label: '迷你缩略图', verb: '生成缺少的迷你缩略图', count: st.miniMissing })
  if (st.hashMissing > 0) list.push({ key: 'thumbhash', label: '占位图', verb: '补算缺少的占位图', count: st.hashMissing })
  if (st.heicMissing > 0) list.push({ key: 'heic', label: 'HEIC 转换', verb: '转换缺少的 HEIC', count: st.heicMissing })
  if (st.pvMissing > 0) list.push({ key: 'preview', label: '高像素预览', verb: '生成缺少的高像素预览', count: st.pvMissing })
  return list
})

const fillLabel = computed(() => {
  const ks = missingKinds.value
  if (ks.length === 0) return '所有缓存已齐全'
  if (ks.length === 1) return `${ks[0].verb}（${ks[0].count.toLocaleString()} 张）`
  const total = ks.reduce((n, k) => n + k.count, 0)
  return `补齐 ${ks.length} 类缺失缓存（${total.toLocaleString()} 张）`
})

const fillTip = computed(() => {
  const ks = missingKinds.value
  if (ks.length === 0) return '所选图库的缩略图、迷你缩略图、占位图、HEIC 转换和高像素预览均已齐全（不含地名）'
  return `点击后可勾选：${ks.map((k) => `${k.label} ${k.count.toLocaleString()} 张`).join(' · ')}（不含地名）`
})

const rebuildLabel = computed(() => {
  const el = batchStats.value.pvEligible
  return el > 0 ? `重新生成高像素预览（${el.toLocaleString()} 张）` : '重新生成缓存…'
})

const rebuildTip = computed(() =>
  batchStats.value.pvEligible > 0
    ? '默认勾选高像素图片预览，点开后也可改选缩略图、迷你缩略图、占位图、HEIC 转换'
    : '所选图库无高像素图片，点开后可选择缩略图、迷你缩略图、占位图或 HEIC 转换',
)

const deletePreviewLabel = computed(() => {
  const { pvDone, pvBytes } = batchStats.value
  if (pvDone === 0) return '删除高像素预览'
  if (pvBytes > 0) return `删除高像素预览（${formatBytes(pvBytes)}）`
  return `删除高像素预览（${pvDone.toLocaleString()} 张）`
})

const deletePreviewTip = computed(() =>
  batchStats.value.pvDone === 0 ? '所选图库暂无已生成的高像素预览' : '只删除已生成的屏幕尺寸预览，不动原图',
)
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
  margin: 14px 8px 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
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

.lbt-btn {
  height: 28px;
  padding: 0 11px;
  font-size: var(--sd-fs-cap);
  white-space: nowrap;
}

@media (max-width: 900px) {
  .lbt-bar {
    flex-wrap: wrap;
  }
}

.lbt-bar .act-btn.primary {
  border: 0;
  background: var(--ui-text-highlighted);
  color: var(--ui-bg);
}

.lbt-bar .act-btn.primary:hover:not(:disabled) {
  opacity: 0.88;
}

.lbt-bar-right {
  margin-left: auto;
}

.lbt-del-link {
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: color-mix(in srgb, #dc3b42 78%, var(--ui-text-muted));
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}

html.dark .lbt-del-link {
  color: color-mix(in srgb, #f2686e 80%, var(--ui-text-muted));
}

.lbt-del-link:hover:not(:disabled) {
  color: #dc3b42;
  background: rgba(220, 59, 66, 0.1);
}

html.dark .lbt-del-link:hover:not(:disabled) {
  color: #ff7a80;
  background: rgba(242, 104, 110, 0.14);
}

.lbt-del-link:disabled {
  opacity: 0.4;
  cursor: default;
}

.lbt-del-link:focus-visible {
  outline: 2px solid #dc3b42;
  outline-offset: 1px;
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
html[data-motion='low'] .lbt-del-link {
  transition: none;
}
</style>
