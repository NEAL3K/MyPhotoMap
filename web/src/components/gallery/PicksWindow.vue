<template>
  <Teleport to="body">
    <div class="settings-dialog lib-overlay picks-window" v-on="overlay">
      <div ref="panel" class="lib-container" role="dialog" aria-modal="true" :aria-label="ui('选片夹')"
        tabindex="-1" :inert="!!viewerId || settings" @focusin="keys.remember" @keydown.stop>
        <header class="lib-top">
          <div class="heading">
            <h2 class="lib-top-title">{{ ui('选片夹') }}</h2>
            <span v-if="ready" class="count">{{ photoCountText(total) }}</span>
          </div>
          <div class="lib-top-right">
            <button ref="settingsButton" type="button" class="act-btn" :aria-label="ui('选片夹设置')" :aria-expanded="settings"
              @click="settings = true">{{ ui('设置') }}</button>
            <button type="button" class="lib-close" :aria-label="ui('关闭')" @click="close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </header>

        <div ref="content" class="lib-main gallery-theme picks-content">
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
          <template v-else>
            <section v-for="group in groups" :key="group.folder" :data-folder="group.folder">
              <div class="folder-head">
                <h2 dir="ltr">{{ toDisplayPath(group.folder) }}</h2>
                <div class="actions">
                  <button class="pill" :disabled="!!opening" :aria-label="ui('打开文件夹') + ' ' + toDisplayPath(group.folder)"
                    @click="reveal(group.first)">{{ ui('打开文件夹') }}</button>
                  <button class="copy" :aria-label="ui('复制路径')" @click="copy(group.folder, $event)">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                      <rect x="9" y="9" width="11" height="11" rx="2" />
                      <path d="M5 15V6a2 2 0 0 1 2-2h8" />
                    </svg>
                  </button>
                </div>
              </div>
              <PhotoGroup :content-width="contentWidth" :cards="group.cards" :collapsed="false" :pick-files="group.files" @open="open(group.folder, $event.id)" />
            </section>
          </template>
          <AlbumToast :notice="notice" variant="gallery" />
        </div>
      </div>
    </div>
    <PhotoViewer v-model:photo-id="viewerId" review :photos="current?.photos ?? []" :pick-group="current" />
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
import { samePath } from '../../utils/folderPath'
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
const folder = ref('')
usePicked()

const byId = computed(() => new Map(store.items.map(photo => [photo.id, photo])))
const groups = computed(() => (pickDetails.value?.groups ?? []).flatMap(group => {
  const files = new Map(group.items.map(item => [item.id, item]))
  const photos = group.items.flatMap(item => byId.value.get(item.id) ?? [])
  if (!photos.length) return []
  return [{
    folder: group.folder, files, photos, first: files.get(photos[0].id)!,
    cards: photos.map(photo => ({ photo, seq: null })),
  }]
}))
// 同一张照片在多个目录都能找到，窗口总数只算一张。大图在当前目录里翻页。
const total = computed(() => new Set(groups.value.flatMap(g => g.photos.map(p => p.id))).size)
const ready = computed(() => !!pickDetails.value && !pickError.value && !store.loading && !store.error)
const current = computed(() => groups.value.find(g => samePath(g.folder, folder.value)))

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
async function copy(path: string, event: MouseEvent) {
  const label = (event.currentTarget as HTMLElement).closest('.folder-head')?.querySelector('h2')
  const ok = await copyText(toDisplayPath(path))
  // 浏览器禁止写剪贴板时，选中完整路径，仍可用系统复制命令。
  if (!ok && label) window.getSelection()?.selectAllChildren(label)
  notify(ok ? ui('已复制') : ui('已选中路径，请手动复制'), !ok)
}

function open(path: string, id: string) {
  folder.value = path
  openedId = id
  viewerId.value = id
}
watch(viewerId, async (id, last) => {
  await nextTick()
  if (id) {
    if (!last) document.querySelector<HTMLElement>('.viewer .top-actions .icon-btn:last-child')?.focus({ preventScroll: true })
    return
  }
  const section = content.value?.querySelector<HTMLElement>(`[data-folder="${CSS.escape(folder.value)}"]`)
  const follow = galleryExitBehavior.value === 'follow'
  const target = follow && last ? last : openedId
  const card = section?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(target)}"]`)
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
  if (!viewerId.value && !settings.value) emit('close')
}
const overlay = useOverlayDismiss(close)
// 大图由 PhotoViewer 自己逐层处理 Esc，Tab 跟随当前窗口；设置和目录选择器由 DialogShell 接管。
const keys = dialogKeys(() => viewerId.value ? document.querySelector<HTMLElement>('.viewer') : panel.value, close)
function onKey(e: KeyboardEvent) {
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
.picks-content {
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
  padding: 0 24px 12px;
  background: var(--sd-content);
}
.picks-content::before, .picks-content::after { display: none; }
.empty { display: grid; align-content: center; justify-items: center; height: 100%; color: var(--g-text-muted); text-align: center; }
section :deep(.photo-group) { padding-left: 0; }
.pill { min-height: 34px; white-space: nowrap; }
.picks-content button:focus-visible { outline: 2px solid var(--g-accent); outline-offset: 2px; }
section { margin-top: 18px; }
.picks-content h2 { margin: 0; font-size: 17px; font-weight: 500; color: var(--g-text); }
.picks-content .empty h2 { font-size: 22px; }
.empty p, .empty .pill { margin: 8px 0; }
.folder-head, .actions { display: flex; align-items: center; gap: 8px; }
.folder-head { justify-content: space-between; }
.folder-head h2 { overflow-wrap: anywhere; user-select: text; line-height: 1.5; }
.actions { flex-shrink: 0; }
.copy { display: grid; place-items: center; width: 34px; height: 34px; color: var(--g-text-muted); border: none; border-radius: 50%; background: none; cursor: pointer; }
.copy:hover { background: var(--g-surface); color: var(--g-text); }
.pick-shell .settings-dialog { --sd-ctl-h: 36px; }
@media (max-width: 640px) {
  .folder-head { flex-direction: column; align-items: flex-start; }
  .folder-head h2 { font-size: 15px; }
  .lib-top { padding-inline: 12px 8px; gap: 6px; }
  .heading { column-gap: 6px; }
  .lib-top-right { gap: 4px; }
  .picks-content { padding-inline: 12px; }
  .pill { padding-inline: 10px; }
}
</style>
