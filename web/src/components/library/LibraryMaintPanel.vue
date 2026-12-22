<template>
  <section class="lmp" aria-label="空间与维护">
    <div class="lmp-head">
      <h4 class="lmp-title">空间与维护</h4>
      <span class="lmp-tot">
        原图 <b>{{ formatSize(library.totalSize) }}</b>
        <template v-if="cacheReady"> · 缓存 <b>{{ formatBytes(totalCacheBytes) }}</b></template>
      </span>
    </div>

    <!-- 联动容量条：原图用「≈」断开压缩显示，缓存部分按真实字节比例放大。
         悬停某段只略微提亮该段本身；点击选中某段时，该段与对应行提亮，其他缓存段与缓存行压暗。 -->
    <div class="lmp-bar">
      <button type="button" class="lmp-seg is-orig" :class="segClass('orig')"
        :aria-pressed="selectedKey === 'orig'" :aria-label="`原图 ${formatSize(library.totalSize)}`"
        @click.stop="toggleSelect('orig')">
        <span>原图 {{ formatSize(library.totalSize) }}</span>
      </button>
      <div class="lmp-brk" aria-hidden="true">≈</div>
      <div v-if="segments.length" class="lmp-cache-track">
        <button v-for="s in segments" :key="s.key" type="button" class="lmp-seg"
          :class="[s.tone, segClass(s.key), { run: s.running }]"
          :style="{ flex: `${s.weight} 0 6px` }"
          :aria-pressed="selectedKey === s.key"
          :aria-label="`${s.label}：${formatBytes(s.bytes)}${s.running ? '（生成中）' : ''}`"
          v-tooltip="`${s.label}：${formatBytes(s.bytes)}${s.running ? '（生成中）' : ''}`"
          @click.stop="toggleSelect(s.key)">
        </button>
      </div>
      <div v-else class="lmp-cache-empty">
        <span>{{ cacheReady ? '暂无缓存' : waitText }}</span>
      </div>
    </div>
    <div class="lmp-scale">
      <span>原图（不按比例）</span>
      <span>缓存 {{ cacheReady ? formatBytes(totalCacheBytes) : waitText }}</span>
    </div>

    <!-- 分组列表：靠留白和小号次要色标题区分，不加多余分隔线；行本身不可点，不做悬停高亮 -->
    <div class="lmp-groups">
      <div v-for="(grp, gi) in groups" :key="grp.title" class="lmp-grp" :class="{ first: gi === 0 }">
        <h5 class="lmp-grp-title">{{ grp.title }}</h5>
        <div v-for="row in grp.rows" :key="row.key" class="lmp-op">
          <div class="lmp-row" :class="[row.tone, rowClass(row.key)]">
            <span class="lmp-sw" :class="{ dot: row.isDot, ok: row.state === 'ok', warn: row.state === 'warn' }" aria-hidden="true"></span>
            <span class="lmp-name">
              <span>{{ row.label }}</span>
              <span v-if="row.tag" class="lmp-tag" v-tooltip="row.tagTip || ''">{{ row.tag }}</span>
              <HelpTip v-if="row.help" :text="row.help" />
            </span>
            <span class="lmp-desc" :class="{ 'is-err': row.isError }">
              <svg v-if="!row.isError && row.state === 'ok' && !row.task" class="lmp-ok-ico" viewBox="0 0 24 24"
                width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4"
                stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              <span>{{ row.desc }}</span>
              <slot v-if="row.key === 'scan'" name="scan-desc" :row="row" />
            </span>
            <span class="lmp-size">{{ row.sizeText }}</span>
            <div class="lmp-act" :class="{ 'is-end': !row.menu?.length }">
              <span v-if="row.primary" class="tip-host" v-tooltip="row.primary.disabled ? row.primary.tip : ''">
                <button type="button" class="act-btn lmp-btn" :disabled="row.primary.disabled"
                  @click="row.primary.action()">{{ row.primary.label }}</button>
              </span>
            </div>
            <RowMenu v-if="row.menu?.length" :items="row.menu" />
          </div>

          <LibraryTaskBar v-if="row.task" :task="row.task" />
          <div v-else-if="row.banner" class="lmp-banner" :class="{ 'is-err': row.banner.isError }">
            <span class="lmp-banner-text">{{ row.banner.text }}</span>
            <button type="button" class="lmp-banner-x" aria-label="关闭提示" @click="row.banner.dismiss()">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <slot v-if="row.key === 'scan'" name="scan-extra" :row="row" />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HelpTip from '../settings/HelpTip.vue'
import LibraryTaskBar from './LibraryTaskBar.vue'
import RowMenu, { type RowMenuItem } from './RowMenu.vue'
import { formatBytes, formatSize, type LibraryInfo, type SpaceKey } from './types'
import type { TaskInfo } from '../../composables/tasks'

export type MaintRowSpec = {
  key: SpaceKey
  label: string
  tone: string
  isDot?: boolean
  tag?: string
  tagTip?: string
  help?: string[]
  state?: 'ok' | 'warn' | 'idle'
  isError?: boolean
  desc: string
  sizeText: string
  bytes?: number
  task?: TaskInfo | null
  primary?: { label: string; disabled?: boolean; tip?: string; action: () => void } | null
  menu?: RowMenuItem[]
  banner?: { text: string; isError?: boolean; dismiss: () => void } | null
}

export type MaintGroupSpec = {
  title: string
  rows: MaintRowSpec[]
}

const props = defineProps<{
  library: LibraryInfo
  cacheReady: boolean
  totalCacheBytes: number
  waitText: string
  groups: MaintGroupSpec[]
  resetKey?: string | null
}>()

const BAR_KEYS: SpaceKey[] = ['thumb', 'mini-thumb', 'thumbhash', 'heic', 'preview']
const BAR_KEY_SET = new Set<SpaceKey>(BAR_KEYS)

const selectedKey = ref<SpaceKey | null>(null)

watch(() => props.resetKey, () => {
  selectedKey.value = null
})

function toggleSelect(k: SpaceKey) {
  selectedKey.value = selectedKey.value === k ? null : k
}

function onDocClick(e: MouseEvent) {
  if (selectedKey.value === null) return
  const target = e.target as Element | null
  if (!target) return
  if (target.closest('.lmp-seg, .lmp-btn, .rm-btn, .rm-pop')) return
  selectedKey.value = null
}

onMounted(() => document.addEventListener('click', onDocClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocClick))

const segments = computed(() => {
  const flat = props.groups.flatMap((g) => g.rows)
  const out: { key: SpaceKey; label: string; tone: string; bytes: number; weight: number; running: boolean }[] = []
  for (const k of BAR_KEYS) {
    const r = flat.find((x) => x.key === k)
    if (!r) continue
    const bytes = Math.max(0, r.bytes ?? 0)
    const running = !!r.task && r.task.status === 'running'
    if (bytes <= 0 && !running) continue
    // 按字节比例放大；极小项（如占位图）给最小 flex 权重和 6px 保证可见
    const weight = Math.max(bytes, running ? 64 * 1024 : 1)
    out.push({ key: k, label: r.label, tone: r.tone, bytes, weight, running })
  }
  return out
})

function segClass(k: SpaceKey) {
  if (selectedKey.value === null) return ''
  return selectedKey.value === k ? 'on' : 'dim'
}

// 只有与容量条对应的 5 个缓存行参与选中高亮与压暗；「照片信息」组的扫描和地名永远不参与
function rowClass(k: SpaceKey) {
  if (selectedKey.value === null || !BAR_KEY_SET.has(k)) return ''
  return selectedKey.value === k ? 'on' : 'dim'
}
</script>

<style scoped>
.lmp {
  margin-top: 32px;
}

.lmp-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.lmp-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--ui-text-muted);
}

.lmp-tot {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lmp-tot b {
  font-weight: 600;
  color: var(--ui-text-highlighted);
}

/* 联动容量条 */
.lmp-bar {
  display: flex;
  align-items: stretch;
  height: 24px;
  gap: 4px;
}

.lmp-cache-track {
  display: flex;
  flex: 1;
  min-width: 0;
  gap: 3px;
}

.lmp-cache-empty {
  display: grid;
  flex: 1;
  place-items: center;
  border-radius: 5px;
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lmp-seg {
  position: relative;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: var(--sc, #888);
  transition: transform 0.18s ease, opacity 0.15s ease, filter 0.15s ease, flex-grow 0.35s ease;
  cursor: pointer;
}

/* 悬停某一段只略微提亮它自己，不压暗其他段，也不影响下方行 */
.lmp-seg:hover {
  filter: brightness(1.09);
}

.lmp-seg:focus-visible {
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: 2px;
  z-index: 3;
}

.lmp-seg.is-orig {
  flex: 0 0 132px;
  display: grid;
  place-items: center;
  padding: 0 8px;
  background: repeating-linear-gradient(135deg, rgba(113, 113, 122, 0.28) 0 6px, rgba(113, 113, 122, 0.18) 6px 12px);
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

html.dark .lmp-seg.is-orig {
  background: repeating-linear-gradient(135deg, #4a4a52 0 6px, #55555d 6px 12px);
  color: #e4e4e7;
}

html.dark .lmp-seg:hover {
  filter: brightness(1.14);
}

.lmp-brk {
  display: grid;
  place-items: center;
  width: 14px;
  flex-shrink: 0;
  font-size: 15px;
  color: var(--ui-text-muted);
}

.lmp-seg.on {
  opacity: 1;
  transform: scaleY(1.22);
  z-index: 2;
}

.lmp-seg.dim {
  opacity: 0.28;
}

/* 运行中的色块：斜纹流动 */
.lmp-seg.run {
  background-image: repeating-linear-gradient(
    135deg,
    var(--sc, #888) 0 6px,
    color-mix(in srgb, var(--sc, #888) 62%, #000) 6px 12px
  );
  background-size: 17px 17px;
  animation: lmp-stripe 1s linear infinite;
}

@keyframes lmp-stripe {
  to {
    background-position: 17px 0;
  }
}

.lmp-scale {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

/* 分组与维护行：遵守 UI.md，组间纯留白、标题为小号次要色 */
.lmp-groups {
  margin-top: 18px;
}

.lmp-grp {
  margin-top: 26px;
}

.lmp-grp.first {
  margin-top: 0;
}

.lmp-grp-title {
  margin: 0 0 6px 8px;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--ui-text-muted);
}

.lmp-op + .lmp-op {
  margin-top: 2px;
}

.lmp-row {
  display: grid;
  grid-template-columns: 10px 228px 1fr auto auto 32px;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  padding: 6px 4px 6px 8px;
  border-radius: var(--sd-r-ctl);
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.lmp-row.on {
  background: var(--ui-bg-accented);
  opacity: 1;
}

.lmp-row.dim {
  opacity: 0.42;
}

.lmp-sw {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--sc, #888);
  flex-shrink: 0;
}

.lmp-sw.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin: 0 1px;
  background: var(--ui-text-muted);
}

.lmp-sw.dot.ok {
  background: var(--sd-ok);
}

.lmp-sw.dot.warn {
  background: var(--sd-warn);
}

.lmp-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.lmp-tag {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid var(--ui-border-accented);
  font-size: 11px;
  line-height: 1.5;
  color: var(--ui-text-muted);
  white-space: nowrap;
}

.lmp-desc {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  line-height: 1.4;
}

.lmp-desc.is-err {
  color: var(--sd-warn);
}

.lmp-ok-ico {
  flex-shrink: 0;
  color: var(--sd-ok);
}

.lmp-size {
  min-width: 64px;
  text-align: right;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

/* 按钮列定宽下限要装得下四个字的按钮，否则各行的大小列对不齐 */
.lmp-act {
  --act-w: 84px;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  min-width: var(--act-w);
}

/* 没有「更多操作」的行：按钮连菜单那一列一起占，靠到行的右边；宽度含列间距，大小列位置不变 */
.lmp-act.is-end {
  grid-column: span 2;
  min-width: calc(var(--act-w) + 10px + 32px);
}

.lmp-btn {
  height: 28px;
  padding: 0 11px;
  font-size: var(--sd-fs-body);
  white-space: nowrap;
}

.lmp-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 8px 18px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-cap);
  color: var(--ui-text);
}

.lmp-banner.is-err .lmp-banner-text {
  color: var(--ui-error, #e5484d);
}

.lmp-banner-text {
  flex: 1;
  min-width: 0;
}

.lmp-banner-x {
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

.lmp-banner-x:hover {
  color: var(--ui-text-highlighted);
}

/* 类别色（日夜均可辨认） */
.sc-orig { --sc: #71717a; }
.sc-thumb { --sc: #4f8ef7; }
.sc-mini { --sc: #8b76e8; }
.sc-hash { --sc: #2fb3a3; }
.sc-heic { --sc: #d96ea6; }
.sc-preview { --sc: #e59a24; }
.sc-info { --sc: #5ba972; }

@media (max-width: 720px) {
  .lmp-row {
    grid-template-columns: 10px 1fr auto 32px;
  }
  .lmp-desc {
    grid-column: 2 / 4;
    grid-row: 2;
  }
  .lmp-act,
  .lmp-act.is-end {
    min-width: 0;
    grid-column: 2 / 5;
    grid-row: 3;
    justify-content: flex-start;
  }
}

html[data-motion='low'] .lmp-seg,
html[data-motion='low'] .lmp-row {
  transition: none;
}

html[data-motion='low'] .lmp-seg.run {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .lmp-seg,
  .lmp-row {
    transition: none;
  }
  .lmp-seg.run {
    animation: none;
  }
}
</style>
