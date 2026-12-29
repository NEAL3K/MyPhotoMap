<template>
  <div class="picks-page gallery-theme">
    <PageTopBar :title="ui('选片夹')" :map-theme="colorMode === 'dark' ? 'night' : 'day'" lang="zh" :show-lang="false" variant="page" />
    <div class="sky-band-stars" aria-hidden="true"></div>
    <main :inert="!!viewerId">
      <header ref="toolbar" class="head">
        <button ref="returnButton" type="button" class="icon-btn" :aria-label="ui('返回')" @click="leave">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <h1>{{ ui('选片夹') }}</h1>
        <span v-if="ready" class="count">{{ photoCountText(total) }}</span>
        <button ref="settingsButton" type="button" class="pill settings" :aria-label="ui('选片夹设置')" :aria-expanded="settings"
          @click="settings = true">{{ ui('设置') }}</button>
        <div v-show="scrolled" class="head-mask" aria-hidden="true">
          <div class="top-cover"><div class="sky-band-stars"></div></div>
        </div>
      </header>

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
          <PhotoGroup :cards="group.cards" :collapsed="false" :pick-files="group.files" @open="open(group.folder, $event.id)" />
        </section>
      </template>
    </main>
    <PhotoViewer v-model:photo-id="viewerId" review :photos="current?.photos ?? []" :pick-group="current" />
    <AlbumToast :notice="notice" variant="gallery" />
    <Teleport to="body">
      <DialogShell v-if="settings" class="pick-shell" :title="ui('选片夹设置')" :width="580" initial-focus=".seg-btn.active" @close="settings = false">
        <div class="settings-dialog"><PickFolderRow /></div>
        <template #footer>
          <button class="ds-btn" :aria-label="ui('关闭')" @click="settings = false">{{ ui('关闭') }}</button>
        </template>
      </DialogShell>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTopBar from '../components/PageTopBar.vue'
import PhotoGroup from '../components/gallery/PhotoGroup.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import { useToolbarAway } from '../components/gallery/useToolbarAway'
import AlbumToast from '../components/album/AlbumToast.vue'
import DialogShell from '../components/album/DialogShell.vue'
import PickFolderRow from '../components/settings/PickFolderRow.vue'
import { useViewerExit } from '../composables/viewerExit'
import { useNotice } from '../composables/useNotice'
import { useColorMode } from '../composables/colorMode'
import { photoCountText, ui } from '../composables/uiText'
import { pickDetails, pickError, refreshPicked, revealPick, usePicked, type PickItem } from '../composables/picks'
import { usePhotosStore } from '../stores/photos'
import { toDisplayPath } from '../utils/libraryName'
import { samePath } from '../utils/folderPath'
import { copyText } from '../utils/copyText'

const store = usePhotosStore()
const route = useRoute()
const router = useRouter()
const { value: colorMode } = useColorMode()
const { notice, notify } = useNotice()
const toolbar = ref<HTMLElement>()
const { scrolled } = useToolbarAway(toolbar)
const returnButton = ref<HTMLButtonElement>()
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
// 同一张照片在多个目录都能找到，页头只算一张。大图在当前目录里翻页。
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
  const section = document.querySelector<HTMLElement>(`[data-folder="${CSS.escape(folder.value)}"]`)
  const follow = galleryExitBehavior.value === 'follow'
  const target = follow && last ? last : openedId
  const card = section?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(target)}"]`)
  if (card && follow) {
    const box = card.getBoundingClientRect()
    if (box.top < (toolbar.value?.getBoundingClientRect().bottom ?? 0) || box.bottom > innerHeight) card.scrollIntoView({ block: 'center' })
  }
  const focus = card ?? returnButton.value
  focus?.focus({ preventScroll: true })
})

function leave() {
  if (router.options.history.state.back) router.back()
  else void router.push('/gallery')
}
function onEsc(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing || viewerId.value || settings.value ||
      document.querySelector('[role="dialog"], [role="menu"]')) return
  leave()
}
watch(() => route.query.settings, async value => {
  if (value !== '1') return
  await nextTick()
  settingsButton.value?.focus({ preventScroll: true })
  settings.value = true
  void router.replace({ path: route.path })
}, { immediate: true })

onMounted(() => {
  if (!store.items.length && !store.loading) void store.fetchAll()
  window.scrollTo({ top: 0, behavior: 'instant' })
  returnButton.value?.focus({ preventScroll: true })
  window.addEventListener('keydown', onEsc, true)
})
onUnmounted(() => window.removeEventListener('keydown', onEsc, true))
</script>

<style src="../components/gallery/galleryTheme.css"></style>
<style scoped src="../components/gallery/reviewPage.css"></style>
<style scoped src="../components/gallery/galleryPills.css"></style>
<style scoped src="../components/gallery/pickShell.css"></style>
<style scoped>
:global(html:has(.picks-page)) { scrollbar-gutter: stable; }
.picks-page { min-height: 100vh; overflow-x: clip; }
.settings { margin-left: auto; }
section :deep(.photo-group) { padding-left: 0; }
.pill { min-height: 34px; white-space: nowrap; }
button:focus-visible { outline: 2px solid var(--g-accent); outline-offset: 2px; }
section { margin-top: 18px; }
h2 { margin: 0; font-size: 17px; font-weight: 500; color: var(--g-text); }
.empty h2 { font-size: 22px; }
.empty p, .empty .pill { margin: 8px 0; }
.folder-head, .actions { display: flex; align-items: center; gap: 8px; }
.folder-head { justify-content: space-between; }
.folder-head h2 { overflow-wrap: anywhere; user-select: text; line-height: 1.5; }
.actions { flex-shrink: 0; }
.copy { display: grid; place-items: center; width: 34px; height: 34px; color: var(--g-text-muted); border: none; border-radius: 50%; background: none; cursor: pointer; }
.copy:hover { background: var(--g-surface); color: var(--g-text); }
.settings-dialog { --sd-ctl-h: 36px; }
@media (max-width: 640px) {
  .folder-head { flex-direction: column; align-items: flex-start; }
  .folder-head h2 { font-size: 15px; }
  .head { gap: 6px; }
  .head h1 { font-size: 19px; }
  .pill { padding-inline: 10px; }
}
</style>
