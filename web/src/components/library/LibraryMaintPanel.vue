<template>
  <section class="lmp" :aria-label="ui('空间与维护')">
    <MaintHead :bytes="totalCacheBytes" :ready="cacheReady" />

    <!-- 点击选中某段时，该段与对应行提亮，其他缓存段与缓存行压暗；悬停只略微提亮该段本身 -->
    <LibraryStorageBar class="lmp-bar" :items="barItems" :cache-ready="cacheReady" :wait-text="waitText"
      :selected-key="selectedKey" :lit-key="selectedKey" @select="toggleSelect" />

    <!-- 三组并排成三个框，最下面一整行是「智能识别」 -->
    <div class="lmp-groups">
      <div v-for="grp in groups" :key="grp.title" class="lmp-grp">
        <h3 class="lmp-grp-title">{{ grp.title }}</h3>
        <div v-for="row in grp.rows" :key="row.key" class="lmp-op">
          <div class="lmp-row" :class="[row.tone, rowClass(row.key)]">
            <span class="lmp-sw" :class="{ dot: row.isDot, ok: row.state === 'ok', warn: row.state === 'warn' }" aria-hidden="true"></span>
            <span class="lmp-name">
              <span>{{ row.label }}</span>
              <span v-if="row.tag" class="lmp-tag" v-tooltip="row.tagTip || ''">{{ row.tag }}</span>
              <HelpTip v-if="row.help" :text="row.help" />
            </span>
            <span class="lmp-desc">
              <span>{{ row.desc }}</span>
              <svg v-if="row.state === 'ok' && !row.task" class="lmp-ok-ico" viewBox="0 0 24 24"
                fill="none" stroke="currentColor" stroke-width="2.4"
                stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              <slot v-if="row.key === 'scan'" name="scan-desc" :row="row" />
            </span>
            <span class="lmp-size">{{ row.sizeText }}</span>
            <RowMenu v-if="menuOf(row).length" class="lmp-menu" :items="menuOf(row)" />
          </div>

          <LibraryTaskBar v-if="row.task" :task="row.task" class="lmp-task" />
          <slot v-if="row.key === 'scan'" name="scan-extra" :row="row" />
        </div>
      </div>
      <DuplicatesPanel class="lmp-grp" :library="library" />
      <RecognitionPanel ref="recognitionRef" class="lmp-grp" :class="{ found }" :library="library" @animationend="found = false" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import HelpTip from '../settings/HelpTip.vue'
import MaintHead from './MaintHead.vue'
import LibraryStorageBar, { type StorageBarItem } from './LibraryStorageBar.vue'
import LibraryTaskBar from './LibraryTaskBar.vue'
import DuplicatesPanel from './DuplicatesPanel.vue'
import RecognitionPanel from './RecognitionPanel.vue'
import RowMenu, { type RowMenuItem } from './RowMenu.vue'
import { type CacheSpaceKey, type LibraryInfo, type SpaceKey } from './types'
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
  desc: string
  sizeText: string
  bytes?: number
  task?: TaskInfo | null
  primary?: { label: string; disabled?: boolean; tip?: string; action: () => void } | null
  menu?: RowMenuItem[]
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

/** 主要操作（重新扫描、补齐）放在三个点的第一项 */
function menuOf({ primary, menu = [] }: MaintRowSpec): RowMenuItem[] {
  if (!primary) return menu
  const { label, disabled, tip, action } = primary
  return [{ label, disabled, disabledTip: tip, action }, ...(menu.length ? [{ divider: true }, ...menu] : [])]
}

const BAR_KEYS: CacheSpaceKey[] = ['thumb', 'mini-thumb', 'thumbhash', 'heic', 'preview']
const BAR_KEY_SET = new Set<SpaceKey>(BAR_KEYS)

const selectedKey = ref<CacheSpaceKey | null>(null)

const recognitionRef = ref<{ $el?: HTMLElement } | null>(null)
const found = ref(false)
/** 滚到「智能识别」并标出来。还没读到识别的情况时返回 false */
function showRecognition(): boolean {
  const el = recognitionRef.value?.$el
  if (!el?.scrollIntoView) return false
  el.scrollIntoView({ block: 'center' })
  found.value = true
  return true
}
defineExpose({ showRecognition })

watch(() => props.resetKey, () => {
  selectedKey.value = null
})

function toggleSelect(k: CacheSpaceKey) {
  selectedKey.value = selectedKey.value === k ? null : k
}

// 点别处取消选中；在容量条或按钮上按下、拖到别处松开不算
function isElsewhere(e: Event) {
  return e.target instanceof Element && !e.target.closest('.lsb-seg, .rm-btn, .rm-pop')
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
.lmp-bar {
  --lsb-h: 30px;
}

/* 三个框，再宽也是三列，窄了变成两列、一列 */
.lmp-groups {
  --min-w: 300px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(max(min(var(--min-w), 100%), (100% - 40px) / 3), 1fr));
  gap: 20px;
  margin-top: 20px;
}

@media (min-width: 1700px) {
  .lmp-groups {
    --min-w: 425px;
  }
}

.lmp-grp {
  min-width: 0;
  padding: 18px 14px 16px 22px;
  border-radius: 15px;
  background: color-mix(in srgb, var(--ui-bg-accented) 55%, var(--ui-bg));
}

html.dark .lmp-grp {
  background: #232323;
}

.lmp-grp-title {
  margin: 0 0 14px;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  font-weight: 400;
  letter-spacing: 0.05em;
  color: var(--ui-text-muted);
}

.lmp-op + .lmp-op {
  margin-top: 13px;
}

.lmp-row {
  display: grid;
  grid-template-columns: 13px minmax(0, 1fr) auto 32px;
  align-items: center;
  column-gap: 15px;
  min-height: 52px;
  margin: 0 -8px;
  padding: 5px 8px;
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
  width: 12px;
  height: 12px;
  border-radius: 3px;
  background: var(--sc, #888);
}

.lmp-sw.dot {
  width: 10px;
  height: 10px;
  margin: 0 1px;
  border-radius: 50%;
  background: var(--ui-text-muted);
}

.lmp-sw.dot.ok {
  background: var(--sd-ok);
}

.lmp-sw.dot.warn {
  background: var(--sd-warn);
}

.lmp-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.lmp-tag {
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--ui-border-accented);
  font-size: var(--pf-sub, 11px);
  line-height: 1.5;
  color: var(--ui-text-muted);
}

.lmp-desc {
  display: flex;
  flex-wrap: wrap;
  grid-area: 2 / 2;
  align-items: center;
  gap: 0 10px;
  min-width: 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  line-height: 1.5;
}

/* 勾跟在文字后面，不单独掉到下一行 */
.lmp-desc:has(> .lmp-ok-ico) {
  flex-wrap: nowrap;
  column-gap: 6px;
}

.lmp-ok-ico {
  width: 1.05em;
  height: 1.05em;
  flex-shrink: 0;
  color: var(--sd-ok);
}

.lmp-size {
  grid-area: 1 / 3 / 3;
  font-size: var(--pf-btn, var(--sd-fs-cap));
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.lmp-menu {
  grid-area: 1 / 4 / 3;
}

.lmp-task {
  margin-left: 28px;
}

.lmp-name:lang(en) {
  white-space: normal;
  flex-wrap: wrap;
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
