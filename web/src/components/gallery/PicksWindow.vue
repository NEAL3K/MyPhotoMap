<template>
  <Teleport to="body">
    <div class="settings-dialog lib-overlay picks-window" v-on="overlay">
      <div ref="panel" class="lib-container" role="dialog" aria-modal="true" :aria-label="ui('选片夹')"
        tabindex="-1" :inert="!!viewerId || settings || directories || !!location" @focusin="keys.remember" @keydown.stop>
        <header class="lib-top">
          <div class="heading">
            <h2 class="lib-top-title">{{ ui('选片夹') }}</h2>
            <span v-if="ready" class="count">{{ photoCountText(total) }}</span>
            <button v-if="multiple && repeated.size" class="duplicates" :aria-pressed="onlyRepeated"
              @click="onlyRepeated = !onlyRepeated">{{ ui('{0}存于多处', photoCountText(repeated.size)) }}</button>
          </div>
          <div class="lib-top-right">
            <FilterSearch v-if="searchable" v-model="query" class="folder-search" :placeholder="ui('搜索文件夹…')" :label="ui('搜索文件夹')" />
            <button ref="settingsButton" type="button" class="act-btn" :aria-label="ui('选片夹设置')" :aria-expanded="settings"
              @click="settings = true">{{ ui('设置') }}</button>
            <button type="button" class="lib-close" :aria-label="ui('关闭')" @click="close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </header>

        <div class="lib-main gallery-theme picks-content">
          <PickDirectory v-if="multiple" :query="query" class="sidebar" :root="tree" :selected="current.key" @choose="choose" />
          <div class="pane">
            <div v-if="pickError || store.error" class="empty" role="alert">
              <p>{{ pickError ? ui('核实选片失败') : ui('照片加载失败，请重试') }}</p>
              <button class="pill" @click="retry">{{ ui('重试') }}</button>
            </div>
            <p v-else-if="!ready" class="empty" role="status">{{ ui('加载中…') }}</p>
            <div v-else-if="!total" class="empty">
              <template v-if="pickDetails?.hasRecords">
                <h2>{{ ui('暂时无法核实已加入的照片') }}</h2>
                <button class="pill" @click="retry">{{ ui('重试') }}</button>
              </template>
              <template v-else>
                <h2>{{ ui('选片夹是空的') }}</h2>
                <p>{{ ui('在画廊选择照片或打开大图，加入选片夹。') }}</p>
              </template>
            </div>
            <div v-else class="folder-head" :class="{ overview: !current.key }">
              <button v-if="multiple" class="pill browse" aria-haspopup="dialog" @click="directories = true">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65"
                  stroke-linejoin="round" aria-hidden="true"><path d="M4 4v13a2 2 0 0 0 2 2h4M4 6h6M14 3h7v6h-7zM14 16h7v6h-7z" /></svg>
                {{ ui('目录') }}
              </button>
              <nav class="trail" :aria-label="ui('存放目录')">
                <template v-for="node in trail" :key="node.key">
                  <button v-if="node !== current" v-tooltip.overflow="node.label" @click="choose(node.key)">{{ node.label || ui('全部') }}</button>
                  <h2 v-else v-tooltip.overflow="node.label">{{ node.label || ui('全部') }}</h2>
                </template>
              </nav>
              <button v-if="query" class="pill clear-query" :aria-label="ui('清空') + ' ' + query" @click="query = ''">
                <span>{{ query }}</span> ×
              </button>
              <button v-if="single" class="pill" aria-haspopup="dialog" @click="locationKey = single.key">{{ ui('查看存放位置') }}</button>
            </div>
            <div ref="content" class="grid-scroll">
              <p v-if="multiple && !cards.length" class="empty">{{ ui('没有匹配的文件夹。') }}</p>
              <PhotoGroup v-if="ready && cards.length" :key="current.key" :content-width="contentWidth" :cards="cards"
                :grid-columns="columns" :collapsed="false" @open="open">
                <template v-if="!single" #location="{ pick }">
                  <button class="location" aria-haspopup="dialog" :aria-label="ui('查看存放位置') + ' ' + pick.label" @click="locationKey = pick.key">
                    <span v-tooltip.overflow="pick.label">{{ pick.label }}</span>
                    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                      <path d="M6 3l5 5-5 5" />
                    </svg>
                  </button>
                </template>
              </PhotoGroup>
            </div>
          </div>
        </div>
      </div>
    </div>
    <PhotoViewer v-model:photo-id="viewerId" review :photos="current.photos" />
    <DialogShell v-if="directories" class="pick-shell" :title="ui('存放目录')" :width="420" @close="directories = false">
      <PickDirectory :query="query" :root="tree" :selected="current.key" @choose="choose">
        <FilterSearch v-if="searchable" v-model="query" class="folder-search" :placeholder="ui('搜索文件夹…')" :label="ui('搜索文件夹')" />
      </PickDirectory>
      <template #footer><button class="ds-btn" @click="directories = false">{{ ui('关闭') }}</button></template>
    </DialogShell>
    <DialogShell v-if="location" class="pick-shell location-shell" :title="location.label" :width="520" @close="locationKey = ''">
      <div ref="fullPath" class="full-path" dir="ltr">{{ toDisplayPath(location.folder) }}</div>
      <template #footer>
        <button class="ds-btn" @click="locationKey = ''">{{ ui('关闭') }}</button>
        <button class="ds-btn" @click="copy(location.folder)">{{ ui('复制路径') }}</button>
        <button class="ds-btn primary" :disabled="opening" @click="reveal(location)">{{ ui('打开文件夹') }}</button>
      </template>
    </DialogShell>
    <div class="gallery-theme"><AlbumToast :notice="notice" variant="gallery" /></div>
    <DialogShell v-if="settings" class="pick-shell" :title="ui('选片夹设置')" :width="580" initial-focus=".seg-btn.active" @close="settings = false">
      <div class="settings-dialog"><PickFolderRow /></div>
      <template #footer>
        <button class="ds-btn" :aria-label="ui('关闭')" @click="settings = false">{{ ui('关闭') }}</button>
      </template>
    </DialogShell>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import PhotoGroup from './PhotoGroup.vue'
import PhotoViewer from './PhotoViewer.vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import { lockPageScroll } from '../settings/useScrollLock'
import AlbumToast from '../album/AlbumToast.vue'
import DialogShell from '../album/DialogShell.vue'
import PickFolderRow from '../settings/PickFolderRow.vue'
import { useViewerExit } from '../../composables/viewerExit'
import { useNotice } from '../../composables/useNotice'
import { photoCountText, ui } from '../../composables/uiText'
import { pickDetails, pickError, refreshPicked, revealPick, usePicked, type PickItem } from '../../composables/picks'
import { usePhotosStore } from '../../stores/photos'
import { toDisplayPath } from '../../utils/libraryName'
import FilterSearch from '../album/filter/FilterSearch.vue'
import PickDirectory from './PickDirectory.vue'
import { pickTree, showFolderSearch, filterPickTree, multipleLocations, pickTrail, viewKey, type ViewPhoto } from '../../utils/pickFolders'
import { columnCountFor } from './groupMetrics'
import { copyText } from '../../utils/copyText'

const store = usePhotosStore()
const props = defineProps<{ startSettings: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { notice, notify } = useNotice()
const panel = ref<HTMLElement>()
const content = ref<HTMLElement>()
const contentWidth = ref(0)
const settingsButton = ref<HTMLButtonElement>()
const settings = ref(false)
const opening = ref(false)
const { galleryExitBehavior } = useViewerExit()
const viewerId = ref<string | null>(null)
let openedId = ''
const selected = ref('')
const directories = ref(false)
const locationKey = ref('')
const fullPath = ref<HTMLElement>()
usePicked()

const byId = computed(() => new Map(store.items.map(photo => [photo.id, photo])))
const query = ref('')
const onlyRepeated = ref(false)
const all = computed(() => pickTree(pickDetails.value?.groups ?? [], byId.value))
const total = computed(() => all.value.count)
const repeated = computed(() => multipleLocations(all.value))
const tree = computed(() => filterPickTree(all.value, query.value, onlyRepeated.value && repeated.value.size ? repeated.value : undefined))
const ready = computed(() => !!pickDetails.value && !pickError.value && !store.loading && !store.error)
const multiple = computed(() => ready.value && (all.value.children.length > 1 || !!all.value.children[0]?.children.length))
const searchable = computed(() => multiple.value && (!!query.value || showFolderSearch(all.value)))
const trail = computed(() => multiple.value ? pickTrail(tree.value, selected.value) : tree.value.children)
const current = computed(() => trail.value.at(-1) ?? tree.value)
const cards = computed(() => current.value.photos.map(photo => ({ photo, seq: null })))
const single = computed(() => !current.value.children.length ? current.value.photos[0]?.pick : undefined)
const location = computed(() => locationKey.value ? current.value.photos.find(p => p.pick.key === locationKey.value)?.pick : undefined)
watch(location, value => { if (!value) locationKey.value = '' })
// 少量照片优先大图；窄窗口仍留两列，避免一次只能看见一张。
const columns = computed(() => {
  if (contentWidth.value < 290 || cards.value.length === 1) return 1
  return cards.value.length <= 4 ? 2 : Math.max(2, columnCountFor(contentWidth.value))
})
watch([query, onlyRepeated], () => {
  selected.value = ''
  if (content.value) content.value.scrollTop = 0
})
function choose(key: string) {
  selected.value = key
  directories.value = false
  if (content.value) content.value.scrollTop = 0
}
function retry() {
  if (store.error) void store.fetchAll()
  refreshPicked()
}
async function reveal(item: PickItem) {
  if (opening.value) return
  opening.value = true
  try {
    await revealPick(item)
  } catch {
    notify(ui('打开文件夹失败'), true)
    refreshPicked()
  } finally {
    opening.value = false
  }
}
async function copy(path: string) {
  const label = fullPath.value
  const ok = await copyText(toDisplayPath(path))
  // 浏览器禁止写剪贴板时，选中完整路径，仍可用系统复制命令。
  if (!ok && label) window.getSelection()?.selectAllChildren(label)
  notify(ok ? ui('已复制') : ui('已选中路径，请手动复制'), !ok)
}

function open(photo: ViewPhoto) {
  openedId = viewKey(photo)
  viewerId.value = openedId
}
watch(viewerId, async (id, last) => {
  await nextTick()
  if (id) {
    if (!last) document.querySelector<HTMLElement>('.viewer .top-actions .icon-btn:last-child')?.focus({ preventScroll: true })
    return
  }
  const follow = galleryExitBehavior.value === 'follow'
  const target = follow && last ? last : openedId
  const card = content.value?.querySelector<HTMLElement>(`[data-pick="${CSS.escape(target)}"]`)
  if (card && follow && content.value) {
    const box = card.getBoundingClientRect()
    const viewport = content.value.getBoundingClientRect()
    if (box.top < viewport.top || box.bottom > viewport.bottom) {
      content.value.scrollTop += (box.top + box.bottom - viewport.top - viewport.bottom) / 2
    }
  }
  const focus = card ?? panel.value
  focus?.focus({ preventScroll: true })
})

function close() {
  if (!viewerId.value && !settings.value && !directories.value && !location.value) emit('close')
}
const overlay = useOverlayDismiss(close)
// 大图由 PhotoViewer 自己逐层处理 Esc，Tab 跟随当前窗口；设置和目录选择器由 DialogShell 接管。
const keys = dialogKeys(() => viewerId.value ? document.querySelector<HTMLElement>('.viewer') : panel.value, close)
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && query.value && !viewerId.value && !settings.value && !directories.value && !location.value) {
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat && !e.isComposing) query.value = ''
    return
  }
  if (!viewerId.value || e.key === 'Tab') keys.onKey(e)
}

const measure = new ResizeObserver(([entry]) => { contentWidth.value = entry.contentRect.width })
let unlock: (() => void) | undefined
// 弹窗和大图都已传送到 body。锁住原页面，避免 Tab 和鼠标进入底层操作栏。
const app = document.getElementById('app')!
const wasInert = app.inert
onMounted(() => {
  if (!store.items.length && !store.loading) void store.fetchAll()
  measure.observe(content.value!)
  unlock = lockPageScroll('padding')
  keys.open()
  window.addEventListener('keydown', onKey, true)
  app.inert = true
  if (props.startSettings) {
    settingsButton.value?.focus({ preventScroll: true })
    settings.value = true
  } else {
    panel.value?.focus({ preventScroll: true })
  }
})
onBeforeUnmount(() => {
  measure.disconnect()
  window.removeEventListener('keydown', onKey, true)
  app.inert = wasInert
  unlock?.()
  keys.close()
})
</script>

<style src="./galleryTheme.css"></style>
<style scoped src="../library/libraryWindow.css"></style>
<style scoped src="./galleryPills.css"></style>
<style scoped src="./pickShell.css"></style>
<style scoped>
/* 隐藏滚动条后、补回等宽留白前，底层筛选条可能短暂换行。避免浏览器据此滚动页面。 */
:global(html:has(.picks-window)) { overflow-anchor: none; }
.lib-top { gap: 10px; }
.heading { display: flex; align-items: baseline; flex-wrap: wrap; column-gap: 10px; }
.lib-top-right { flex-shrink: 0; }
.act-btn { min-height: 32px; }
.count { color: var(--sd-chrome-text); font-size: var(--sd-fs-body); font-variant-numeric: tabular-nums; }
.duplicates { cursor: pointer; text-align: left; background: none; border: none; border-radius: 6px; color: var(--sd-chrome-text); font: inherit; font-size: 14px; padding: 3px 6px; }
.duplicates:hover, .duplicates[aria-pressed=true] { background: var(--sd-chrome-hover); color: var(--sd-chrome-strong); }
.duplicates[aria-pressed=true] { text-decoration: underline; text-underline-offset: 3px; }
.picks-content { display: flex; }
.picks-content::before, .picks-content::after { display: none; }
.sidebar {
  flex: 0 0 clamp(164px, 19vw, 246px);
  min-width: 0;
  padding: 16px 12px;
  box-sizing: border-box;
  background: var(--sd-base);
}
.folder-search {
  --sg-field: var(--sd-chrome-field, var(--ui-bg));
  --p-text: var(--ui-text-highlighted);
  --p-line: var(--ui-border-accented);
  --sg-accent: var(--ui-primary);
  font: inherit;
  font-size: 14px;
}
.lib-top-right .folder-search { width: clamp(150px, 19vw, 240px); }
.pick-shell .folder-search { margin-bottom: 8px; flex: none; }
.pane { display: flex; flex: 1; min-width: 0; flex-direction: column; }
.grid-scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding: 0 18px 12px; }
.grid-scroll :deep(.photo-group) { padding-left: 0; }
.empty { display: grid; align-content: center; justify-items: center; height: 100%; color: var(--g-text-muted); text-align: center; }
.empty h2 { font-size: 22px; color: var(--g-text); }
.empty p, .empty .pill { margin: 8px 0; }
.folder-head, .trail, .location { display: flex; align-items: center; min-width: 0; }
.folder-head { justify-content: space-between; gap: 12px; padding: 12px 18px 0; min-height: 34px; }
.trail { gap: 8px; }
.trail h2, .trail button, .location span { margin: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.trail h2 { font-size: 18px; font-weight: 500; color: var(--g-text); }
.location, .trail button { cursor: pointer; background: none; border: none; padding: 0; color: var(--g-text-muted); font: inherit; }
.trail button::after { content: '›'; padding-left: 8px; }
.location { align-self: flex-start; max-width: 100%; margin-top: calc(4px - var(--grid-gap)); line-height: 1.5; gap: 2px; font-size: 14px; }
.location svg { flex: none; }
.location:hover, .trail button:hover { color: var(--g-text); }
.pill { min-height: 34px; white-space: nowrap; }
.pane button:focus-visible { outline: 2px solid var(--g-accent); outline-offset: 2px; }
.full-path { user-select: text; overflow-wrap: anywhere; }
.location-shell :deep(.ds-foot) { flex-wrap: wrap; }
@media (max-width: 380px) {
  .location-shell :deep(.ds-foot) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .location-shell .primary { grid-column: 1 / -1; }
}
.pick-shell .settings-dialog { --sd-ctl-h: 36px; }
.pill.browse, .pill.clear-query { display: none; }
@media (min-width: 641px) {
  .overview { display: none; }
  .overview + .grid-scroll { padding-top: 8px; }
}
@media (max-width: 640px) {
  .sidebar, .lib-top-right .folder-search { display: none; }
  .pill.browse { display: inline-flex; }
  .pill.clear-query { display: flex; max-width: 26%; }
  .pill.clear-query span { overflow: hidden; text-overflow: ellipsis; }
  .lib-top { padding-inline: 12px 8px; gap: 6px; }
  .heading { column-gap: 6px; }
  .lib-top-right { gap: 4px; }
  .grid-scroll, .folder-head { padding-inline: 12px; }
  .folder-head { gap: 6px; flex-wrap: wrap; }
  .trail { flex: 1; min-width: 40px; }
  .trail button { display: none; }
  .pill { padding-inline: 10px; }
}
</style>
