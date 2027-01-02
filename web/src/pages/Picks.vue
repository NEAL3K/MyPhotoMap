<template>
  <ToolPage class="picks-page" :label="ui('选片夹')">
    <template #start>
      <button v-if="multiple" type="button" class="act-btn browse" aria-haspopup="dialog" @click="directories = true">{{ ui('目录') }}</button>
      <button v-if="query" type="button" class="act-btn clear-query" :aria-label="ui('清空') + ' ' + query" @click="query = ''"><span>{{ query }}</span> ×</button>
      <button v-if="multiple && repeated.size" type="button" class="duplicates" :aria-pressed="onlyRepeated"
        @click="onlyRepeated = !onlyRepeated">{{ ui('{0}存于多处', photoCountText(repeated.size)) }}</button>
    </template>
    <template #end>
      <button type="button" class="act-btn" aria-haspopup="dialog" @click="settings = true">{{ ui('选片夹设置') }}</button>
    </template>

    <div class="layout">
      <aside v-if="multiple" class="sidebar">
        <PickDirectory :query="query" :root="tree" :selected="current.key" @choose="choose">
          <FilterSearch v-if="searchable" v-model="query" class="folder-search" :placeholder="ui('搜索文件夹…')" :label="ui('搜索文件夹')" />
        </PickDirectory>
      </aside>
      <div ref="content" class="photos">
        <div v-if="pickError || store.error" class="empty" role="alert">
          <p>{{ pickError ? ui('核实选片失败') : ui('照片加载失败，请重试') }}</p>
          <button type="button" class="act-btn" @click="retry">{{ ui('重试') }}</button>
        </div>
        <p v-else-if="!ready" class="empty" role="status">{{ ui('加载中…') }}</p>
        <div v-else-if="!total && pickDetails?.hasRecords" class="empty">
          <h2>{{ ui('暂时无法核实已加入的照片') }}</h2>
          <button type="button" class="act-btn" @click="retry">{{ ui('重试') }}</button>
        </div>
        <div v-else-if="!total" class="empty">
          <h2>{{ ui('选片夹是空的') }}</h2>
          <p>{{ ui('在画廊选择照片或打开大图，加入选片夹。') }}</p>
        </div>
        <p v-else-if="!parts.length" class="empty">{{ ui('没有匹配的文件夹。') }}</p>
        <PhotoRows v-else :rows="rows" @open="open">
          <template #part="{ row }">
            <button type="button" class="part-head" aria-haspopup="dialog" :aria-label="ui('查看存放位置') + ' ' + labelOf(row.part.key)" @click="location = row.part.key">
              <span class="part-name" v-tooltip.overflow="labelOf(row.part.key)">{{ labelOf(row.part.key) }}</span>
              <span class="part-count">{{ photoCountText(row.part.cards.length) }}</span>
            </button>
          </template>
        </PhotoRows>
      </div>
    </div>

    <PhotoPeek :host="rows.host.value" v-bind="rows.peek" />
    <PhotoViewer v-model:photo-id="viewerId" review :photos="current.photos" />
    <AlbumToast :notice="notice" variant="album" />
    <DialogShell v-if="directories" class="pick-shell" :title="ui('存放目录')" :width="420" @close="directories = false">
      <PickDirectory :query="query" :root="tree" :selected="current.key" @choose="choose">
        <FilterSearch v-if="searchable" v-model="query" class="folder-search" :placeholder="ui('搜索文件夹…')" :label="ui('搜索文件夹')" />
      </PickDirectory>
      <template #footer><button class="ds-btn" @click="directories = false">{{ ui('关闭') }}</button></template>
    </DialogShell>
    <DialogShell v-if="here" class="pick-shell location-shell" :title="here.label" :width="520" @close="location = ''">
      <div ref="fullPath" class="full-path" dir="ltr">{{ toDisplayPath(here.folder) }}</div>
      <template #footer>
        <button class="ds-btn" @click="location = ''">{{ ui('关闭') }}</button>
        <button class="ds-btn" @click="copy(here.folder)">{{ ui('复制路径') }}</button>
        <button class="ds-btn primary" :disabled="opening" @click="reveal(here)">{{ ui('打开文件夹') }}</button>
      </template>
    </DialogShell>
    <DialogShell v-if="settings" class="pick-shell" :title="ui('选片夹设置')" :width="620" initial-focus=".seg-btn.active" @close="settings = false">
      <div class="settings-dialog"><PickFolderRow /></div>
      <template #footer>
        <button class="ds-btn" @click="settings = false">{{ ui('关闭') }}</button>
      </template>
    </DialogShell>
  </ToolPage>
</template>

<script setup lang="ts">
import { useFirstPage } from '../composables/firstPage'
/** 选片夹：左边是存放的文件夹，右边的照片和画廊一样排成等高的行，每个文件夹一段 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AlbumToast from '../components/album/AlbumToast.vue'
import DialogShell from '../components/album/DialogShell.vue'
import FilterSearch from '../components/album/filter/FilterSearch.vue'
import PhotoRows from '../components/gallery/PhotoRows.vue'
import PhotoPeek from '../components/gallery/PhotoPeek.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import PickDirectory from '../components/gallery/PickDirectory.vue'
import type { Part } from '../components/gallery/galleryRows'
import { useScrollRows } from '../components/gallery/useScrollRows'
import ToolPage from '../components/page/ToolPage.vue'
import PickFolderRow from '../components/settings/PickFolderRow.vue'
import { pickDetails, pickError, refreshPicked, revealPick, usePicked, type PickItem } from '../composables/picks'
import { photoCountText, ui } from '../composables/uiText'
import { useNotice } from '../composables/useNotice'
import { useViewerExit } from '../composables/viewerExit'
import { usePhotosStore, type Photo } from '../stores/photos'
import { copyText } from '../utils/copyText'
import { toDisplayPath } from '../utils/libraryName'
import { filterPickTree, multipleLocations, pickTrail, pickTree, showFolderSearch, viewKey, type PickNode, type ViewPhoto } from '../utils/pickFolders'

import { useFilterFields } from '../composables/photoFields'

const store = usePhotosStore()
const route = useRoute()
const router = useRouter()
const { notice, notify } = useNotice()
usePicked()

// ---- 文件夹 ----
const byId = computed(() => new Map(store.items.map(photo => [photo.id, photo])))
useFilterFields(() => (pickDetails.value?.groups ?? []).flatMap(g =>
  g.items.map(item => byId.value.get(item.id)).filter((p): p is Photo => !!p)), 'pick')
const query = ref('')
const onlyRepeated = ref(false)
const selected = ref('')
const all = computed(() => pickTree(pickDetails.value?.groups ?? [], byId.value))
const total = computed(() => all.value.count)
const repeated = computed(() => multipleLocations(all.value))
const tree = computed(() => filterPickTree(all.value, query.value, onlyRepeated.value && repeated.value.size ? repeated.value : undefined))
const ready = computed(() => !!pickDetails.value && !pickError.value && !store.loading && !store.error)
const multiple = computed(() => ready.value && (all.value.children.length > 1 || !!all.value.children[0]?.children.length))
const searchable = computed(() => multiple.value && (!!query.value || showFolderSearch(all.value)))
const current = computed(() => multiple.value ? pickTrail(tree.value, selected.value).at(-1)! : tree.value)

// ---- 照片：按存放的文件夹分段 ----
const content = ref<HTMLElement | null>(null)
const parts = computed<Part[]>(() => {
  const folders = new Map<string, PickNode['photos']>()
  for (const photo of current.value.photos) {
    const list = folders.get(photo.pick.folder)
    if (list) list.push(photo)
    else folders.set(photo.pick.folder, [photo])
  }
  return [...folders].map(([key, photos]) => ({ key, cards: photos.map(photo => ({ photo, seq: null })) }))
})
const pickOf = (key: string) => (parts.value.find(p => p.key === key)?.cards[0].photo as ViewPhoto | undefined)?.pick
const labelOf = (key: string) => pickOf(key)?.label ?? ''
const rows = useScrollRows({ scroller: content, parts, target: 235, head: 44 })
watch([query, onlyRepeated], () => {
  selected.value = ''
  rows.toTop()
})
function choose(key: string) {
  selected.value = key
  directories.value = false
  rows.toTop()
}
function retry() {
  if (store.error) void store.fetchAll()
  refreshPicked()
}

// ---- 存放位置 ----
const directories = ref(false)
const location = ref('')
const here = computed(() => location.value ? pickOf(location.value) : undefined)
const fullPath = ref<HTMLElement>()
const opening = ref(false)
watch(here, value => { if (!value) location.value = '' })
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

// ---- 设置。?settings=1 是从设置窗口过来的，用过就从地址里去掉 ----
const settings = ref(false)
watch(() => route.query.settings, (on) => {
  if (!on || route.path !== '/picks') return
  settings.value = true
  void router.replace({ query: {} })
}, { immediate: true })

// ---- 大图 ----
const { galleryExitBehavior } = useViewerExit()
const viewerId = ref<string | null>(null)
let openedKey = ''
function open(photo: Photo) {
  viewerId.value = openedKey = viewKey(photo)
}
watch(viewerId, async (id, last) => {
  if (id || !last) return
  const follow = galleryExitBehavior.value === 'follow'
  const key = follow ? last : openedKey
  const box = content.value
  const cell = rows.layout.value.rows.flatMap(row => row.cells).find(c => viewKey(c.card.photo) === key)
  // 翻到了屏幕外的照片：滚到能看见它
  if (follow && box && cell && (cell.top < box.scrollTop || cell.top + cell.height > box.scrollTop + box.clientHeight)) {
    box.scrollTop = cell.top + cell.height / 2 - box.clientHeight / 2
  }
  await nextTick()
  box?.querySelector<HTMLElement>(`[data-pick="${CSS.escape(key)}"]`)?.focus({ preventScroll: true })
})

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && query.value && !e.defaultPrevented && !e.isComposing && !document.querySelector('[aria-modal="true"]')) query.value = ''
}
onMounted(() => {
  if (!store.items.length && !store.loading) void store.fetchAll()
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

useFirstPage(() => ready.value || !!pickError.value || !!store.error)
</script>

<style scoped src="../components/gallery/pickShell.css"></style>
<style scoped>
.layout {
  --side-w: 272px;
  display: flex;
  height: 100%;
}

.sidebar {
  display: flex;
  flex: 0 0 var(--side-w);
  flex-direction: column;
  min-width: 0;
  padding: 12px;
  box-sizing: border-box;
  border-right: 1px solid var(--page-line);
  background: var(--page-side);
}

.folder-search {
  --sg-field: color-mix(in srgb, var(--gray-text) 6%, transparent);
  --p-text: var(--ui-text-highlighted);
  --p-line: var(--ui-border-accented);
  flex: none;
  height: 38px;
  margin-bottom: 12px;
  font-family: var(--sd-font);
  font-size: var(--pf-btn, 14px);
}

@media (min-width: 1700px) {
  .layout {
    --side-w: 340px;
  }

  .sidebar {
    padding: 12px 14px;
  }

  .folder-search {
    height: 42px;
    margin-bottom: 14px;
  }
}

.photos {
  /* 照片卡片用的颜色 */
  --g-surface: var(--ui-bg-accented);
  --g-text: var(--gray-text);
  --g-text-muted: var(--gray-muted);
  --g-accent: var(--sg-accent);

  flex: 1;
  min-width: 0;
  padding: 14px 4px 11px 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.part-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  max-width: 100%;
  min-height: 34px;
  padding: 3px 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--gray-text);
  font-family: var(--sd-font);
  font-size: var(--pf-main, 17px);
  cursor: pointer;
}

.part-head:hover {
  background: var(--gray-hover);
}

.part-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.part-count {
  flex: none;
  color: var(--gray-muted);
  font-size: var(--pf-sub, 14px);
  font-variant-numeric: tabular-nums;
}

.duplicates {
  min-height: 32px;
  padding: 3px 10px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--gray-muted);
  font-family: var(--sd-font);
  font-size: var(--pf-sub, 14px);
  cursor: pointer;
}

.duplicates:hover,
.duplicates[aria-pressed='true'] {
  background: var(--sd-chrome-hover);
  color: var(--gray-text);
}

.part-head:focus-visible,
.duplicates:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.empty {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 14px;
  height: 100%;
  margin: 0;
  color: var(--gray-muted);
  font-size: var(--pf-sub, 15px);
  text-align: center;
}

.empty h2 {
  margin: 0;
  color: var(--gray-text);
  font-size: var(--pf-name, 22px);
  font-weight: 400;
}

.empty p {
  margin: 0;
}

.full-path {
  font-size: var(--pf-main, 16px);
  overflow-wrap: anywhere;
  user-select: text;
}

.location-shell :deep(.ds-foot) {
  flex-wrap: wrap;
}

.pick-shell .settings-dialog {
  --sd-ctl-h: 36px;
}

.browse,
.clear-query {
  display: none;
}

/* 窄窗口：文件夹收进「目录」 */
@media (max-width: 800px) {
  .sidebar {
    display: none;
  }

  .browse {
    display: inline-flex;
  }

  .clear-query {
    display: inline-flex;
    max-width: 40%;
  }

  .clear-query span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .photos {
    padding: 4px 0 0 8px;
  }
}

@media (max-width: 380px) {
  .location-shell :deep(.ds-foot) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .location-shell .primary {
    grid-column: 1 / -1;
  }
}
</style>
