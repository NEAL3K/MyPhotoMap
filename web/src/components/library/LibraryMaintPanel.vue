<template>
  <section class="lmp" aria-label="空间与维护">
    <div class="lmp-head">
      <h4 class="lmp-title">空间与维护</h4>
      <span class="lmp-tot">原图 <b>{{ formatSize(library.totalSize) }}</b></span>
    </div>

    <!-- 点击选中某段时，该段与对应行提亮，其他缓存段与缓存行压暗；悬停只略微提亮该段本身 -->
    <LibraryStorageBar :items="barItems" :total-bytes="totalCacheBytes" :cache-ready="cacheReady" :wait-text="waitText"
      :selected-key="selectedKey" :lit-key="selectedKey" @select="toggleSelect" />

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
import LibraryStorageBar, { type StorageBarItem } from './LibraryStorageBar.vue'
import LibraryTaskBar from './LibraryTaskBar.vue'
import RowMenu, { type RowMenuItem } from './RowMenu.vue'
import { formatSize, type CacheSpaceKey, type LibraryInfo, type SpaceKey } from './types'
import { outsidePress } from '../../composables/overlayDismiss'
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

const BAR_KEYS: CacheSpaceKey[] = ['thumb', 'mini-thumb', 'thumbhash', 'heic', 'preview']
const BAR_KEY_SET = new Set<SpaceKey>(BAR_KEYS)

const selectedKey = ref<CacheSpaceKey | null>(null)

watch(() => props.resetKey, () => {
  selectedKey.value = null
})

function toggleSelect(k: CacheSpaceKey) {
  selectedKey.value = selectedKey.value === k ? null : k
}

// 点别处取消选中；在容量条或按钮上按下、拖到别处松开不算
function isElsewhere(e: Event) {
  return e.target instanceof Element && !e.target.closest('.lsb-seg, .lmp-btn, .rm-btn, .rm-pop')
}
const press = outsidePress<Event>(isElsewhere)

function onDocClick(e: MouseEvent) {
  const pressedElsewhere = press.take()
  // 键盘触发的 click 没有按下和松开，只看落点
  const byPointer = !!(e as PointerEvent).pointerType
  if (isElsewhere(e) && (pressedElsewhere || !byPointer)) selectedKey.value = null
}

onMounted(() => {
  document.addEventListener('pointerdown', press.onDown, true)
  document.addEventListener('pointerup', press.onUp, true)
  document.addEventListener('click', onDocClick)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', press.onDown, true)
  document.removeEventListener('pointerup', press.onUp, true)
  document.removeEventListener('click', onDocClick)
})

const barItems = computed(() => {
  const flat = props.groups.flatMap((g) => g.rows)
  const out: StorageBarItem[] = []
  for (const k of BAR_KEYS) {
    const r = flat.find((x) => x.key === k)
    if (r) out.push({ key: k, label: r.label, tone: r.tone, bytes: r.bytes ?? 0, running: r.task?.status === 'running' })
  }
  return out
})

// 只有与容量条对应的 5 个缓存行参与选中高亮与压暗；「照片信息」组的扫描和地名永远不参与
function rowClass(k: SpaceKey) {
  if (selectedKey.value === null || !BAR_KEY_SET.has(k)) return ''
  return selectedKey.value === k ? 'on' : 'dim'
}
</script>

<style scoped src="./spaceTones.css"></style>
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

html[data-motion='low'] .lmp-row {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .lmp-row {
    transition: none;
  }
}
</style>
