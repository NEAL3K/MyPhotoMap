<template>
  <div class="trash-page">
    <PageTopBar title="垃圾桶" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />

    <main>
      <header class="head">
        <button type="button" class="icon-btn" v-tooltip.bottom="'返回画廊'" aria-label="返回画廊" @click="leave">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <h1>垃圾桶</h1>
        <span v-if="cards.length" class="count">{{ cards.length }} 张</span>
        <span class="spacer"></span>
        <template v-if="cards.length">
          <button type="button" class="pill" :disabled="deleting" @click="putBack(cards.map((c) => c.photo.id))">全部放回</button>
          <FileChips v-if="pairs.length" :choices="pairs.map((c) => c.item.files!)" @toggle="toggleAll" />
          <button type="button" class="pill danger" :disabled="deleting" @click="askDelete">{{ deleting ? '删除中…' : '全部删除' }}</button>
        </template>
      </header>

      <p v-if="error" class="empty" role="alert">{{ error }}</p>
      <p v-else-if="ready && !cards.length" class="empty">垃圾桶是空的</p>
      <ul v-else class="grid">
        <li v-for="{ photo, item } in cards" :key="photo.id" class="card">
          <button type="button" class="open" :aria-label="`查看 ${photo.title ?? ''}`" @click="viewerId = photo.id">
            <img :src="photo.thumbnailUrl" alt="" loading="lazy" decoding="async" />
          </button>
          <button type="button" class="back" v-tooltip.bottom="'放回'" :aria-label="`放回 ${photo.title ?? ''}`" :disabled="deleting" @click="putBack([photo.id])">
            <UndoIcon width="18" height="18" />
          </button>
          <div v-if="item.files || item.error" class="foot">
            <FileChips v-if="item.files" :choices="[item.files]" @toggle="toggleOne(item, $event)" />
            <p v-if="item.error" class="why">未删除：{{ item.error }}</p>
          </div>
        </li>
      </ul>
    </main>

    <PhotoViewer v-model:photo-id="viewerId" :photos="cards.map((c) => c.photo)" review />

    <ConfirmDialog v-if="confirming" :title="`删除 ${confirming.n} 张照片？`" :message="confirming.message" confirm-label="删除" busy-label="删除中…" danger
      skip-id="trash.delete" :busy="starting" :error="deleteError" @confirm="deleteAll(confirming.rev)" @cancel="confirming = null" />
    <AlbumToast :notice="notice" variant="album" />
  </div>
</template>

<script setup lang="ts">
/** 垃圾桶审核页：逐张或全部放回，选择同名 JPG 和 RAW 删除哪个，最后全部放进 Windows 回收站 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageTopBar from '../components/PageTopBar.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import ConfirmDialog from '../components/album/ConfirmDialog.vue'
import AlbumToast from '../components/album/AlbumToast.vue'
import FileChips from '../components/trash/FileChips.vue'
import UndoIcon from '../components/trash/UndoIcon.vue'
import { useColorMode } from '../composables/colorMode'
import { isSkipped } from '../composables/confirmSkip'
import { useNotice } from '../composables/useNotice'
import { isActive, useTasks } from '../composables/tasks'
import { usePhotosStore } from '../stores/photos'
import { useTrashStore, type TrashItem, type TrashUndo } from '../stores/trash'
import { filesText, toggleFile, toggleFiles, type FileKey } from '../utils/trashFiles'

const router = useRouter()
const photos = usePhotosStore()
const trash = useTrashStore()
const { value: colorMode } = useColorMode()
const mapTheme = computed<'day' | 'night'>(() => (colorMode.value === 'dark' ? 'night' : 'day'))
const { notice, notify, clear } = useNotice()

const viewerId = ref<string | null>(null)
const photoById = computed(() => new Map(photos.items.map((p) => [p.id, p])))
const cards = computed(() => trash.items.flatMap((item) => {
  const photo = photoById.value.get(item.id)
  return photo ? [{ photo, item }] : []
}))
const pairs = computed(() => cards.value.filter((c) => c.item.files))

// 直接打开这个网址时照片还没读进来
const photosRead = ref(photos.items.length > 0)
const ready = computed(() => photosRead.value && trash.loaded)
const error = ref('')
onMounted(async () => {
  try {
    await Promise.all([photosRead.value ? null : photos.load(), trash.load()])
    photosRead.value = true
  } catch (e) {
    error.value = `读取失败：${(e as Error).message}`
  }
})

// ---- 放回 ----
async function putBack(ids: string[]) {
  try {
    const undo = await trash.putBack(ids)
    notify(`已放回 ${undo.ids.length} 张`, false, { label: '撤销', run: () => void putIn(undo) })
  } catch (e) {
    notify(`放回失败：${(e as Error).message}`, true)
  }
}
async function putIn(undo: TrashUndo) {
  clear()
  try {
    await trash.add(undo)
  } catch (e) {
    notify(`撤销失败：${(e as Error).message}`, true)
  }
}

// ---- 删除哪个文件 ----
async function choose(ids: string[], files: Parameters<typeof trash.choose>[1]) {
  try {
    await trash.choose(ids, files)
  } catch (e) {
    notify(`修改失败：${(e as Error).message}`, true)
  }
}
const toggleOne = (item: TrashItem, key: FileKey) => choose([item.id], toggleFile(item.files!, key))
function toggleAll(key: FileKey) {
  const { files, at } = toggleFiles(pairs.value.map((c) => c.item.files!), key)
  void choose(at.map((i) => pairs.value[i].photo.id), files)
}

// ---- 全部删除 ----
const { tasks } = useTasks()
const deleting = computed(() => tasks.value.some((t) => t.kind === 'delete' && isActive(t)))
const confirming = ref<{ n: number; message: string; rev: string } | null>(null)
const starting = ref(false)
const deleteError = ref('')

function askDelete() {
  if (isSkipped('trash.delete')) return void deleteAll(trash.rev)
  deleteError.value = ''
  // 记下弹窗里写的是哪份清单：确认前垃圾桶又有变化时，服务端按编号认出来，不会删
  confirming.value = { n: trash.count, message: filesText(trash.counts), rev: trash.rev }
}

async function deleteAll(rev: string) {
  if (starting.value) return
  starting.value = true
  try {
    await trash.deleteAll(rev)
    confirming.value = null
  } catch (e) {
    const text = `删除失败：${(e as Error).message}`
    if (confirming.value) deleteError.value = text
    else notify(text, true)
  } finally {
    starting.value = false
  }
}

// ---- 返回画廊 ----
function leave() {
  // 从画廊来的就后退，筛选条件和位置都还在
  if (router.options.history.state.back) router.back()
  else void router.push('/gallery')
}
// 大图、弹窗、设置自己处理 Esc；大图先处理并清空 viewerId，所以在捕获阶段先记下
let busyAtEsc = false
const noteEsc = (e: KeyboardEvent) => {
  if (e.key === 'Escape') busyAtEsc = !!viewerId.value || !!confirming.value || !!document.querySelector('[role="dialog"], [role="menu"]')
}
const onEsc = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && !busyAtEsc && !e.defaultPrevented) leave()
}
onMounted(() => {
  window.addEventListener('keydown', noteEsc, true)
  window.addEventListener('keydown', onEsc)
})
onUnmounted(() => {
  window.removeEventListener('keydown', noteEsc, true)
  window.removeEventListener('keydown', onEsc)
})
</script>

<style scoped>
.trash-page {
  --p-bg: #f3f0ea;
  --p-text: #1a1814;
  --p-muted: #7a7366;
  --p-line: rgba(26, 24, 20, 0.16);
  --t-danger: #b4472c;
  --t-danger-text: #fff8f5;
  --g-bar-bg: rgba(243, 240, 234, 0.8);
  --g-bar-bg-solid: rgba(243, 240, 234, 0.97);
  --g-border: rgba(26, 24, 20, 0.1);

  height: 100vh;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-gutter: stable;
  background: var(--p-bg);
  color: var(--p-text);
  font-family: var(--font-kaiti);
}

html.dark .trash-page {
  --p-bg: #151513;
  --p-text: #ece8df;
  --p-muted: #9d968a;
  --p-line: rgba(236, 232, 223, 0.18);
  --t-danger: #e48a6c;
  --t-danger-text: #1a100c;
  --g-bar-bg: rgba(21, 21, 19, 0.8);
  --g-bar-bg-solid: rgba(21, 21, 19, 0.97);
  --g-border: rgba(236, 232, 223, 0.1);
}

main {
  box-sizing: border-box;
  max-width: 1400px;
  margin: 0 auto;
  padding: 92px 24px 80px;
}

.head {
  position: sticky;
  z-index: 3;
  top: 72px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 0;
  background: var(--p-bg);
}

.head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.count {
  color: var(--p-muted);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.spacer {
  flex: 1;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-left: -8px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: none;
  color: inherit;
  cursor: pointer;
}

.icon-btn svg {
  width: 20px;
  height: 20px;
}

.icon-btn:hover {
  background: var(--p-line);
}

.pill {
  min-height: 34px;
  padding: 0 16px;
  border: 1px solid var(--p-line);
  border-radius: 999px;
  background: none;
  color: inherit;
  font-family: inherit;
  font-size: 15px;
  cursor: pointer;
}

.pill:hover:not(:disabled) {
  border-color: currentColor;
}

.pill.danger {
  border-color: var(--t-danger);
  background: var(--t-danger);
  color: var(--t-danger-text);
}

.pill:disabled,
.back:disabled {
  opacity: 0.5;
  cursor: default;
}

.icon-btn:focus-visible,
.pill:focus-visible,
.open:focus-visible,
.back:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 14px;
  margin: 0;
  padding: 8px 0 0;
  list-style: none;
}

.card {
  position: relative;
}

.open {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 2;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: var(--g-border);
  overflow: hidden;
  cursor: pointer;
}

.open img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.back {
  position: absolute;
  top: 8px;
  right: 8px;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  cursor: pointer;
}

.back:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.82);
}

.foot {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.foot > * {
  pointer-events: auto;
}

.why {
  margin: 0;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--t-danger);
  color: var(--t-danger-text);
  font-size: 13px;
  line-height: 1.5;
}

.empty {
  margin: 0;
  padding: 22vh 0;
  color: var(--p-muted);
  font-size: 17px;
  text-align: center;
}
</style>
