<template>
  <div class="trash-page gallery-theme">
    <PageTopBar :title="ui('垃圾桶')" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />

    <div class="sky-band-stars" aria-hidden="true"></div>
    <main>
      <header ref="toolbar" class="head">
        <button type="button" class="icon-btn" v-tooltip.bottom="ui('返回画廊')" :aria-label="ui('返回画廊')" @click="leave">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <h1>{{ ui('垃圾桶') }}</h1>
        <span v-if="cards.length" class="count">{{ ui('{0} 张', cards.length) }}</span>
        <div v-if="cards.length" class="actions">
          <TrashFileMenu v-if="mixed" :jpg-label="jpgLabel" :choice="choice" :disabled="busy" @toggle="choice = toggleFile(choice, $event)" />
          <button class="pill mode" :aria-pressed="selectMode" @click="selectMode ? exitSelection() : selectMode = true">
            <span class="sel-fixed">
              <span class="sel-ghost" aria-hidden="true">{{ ui('退出选择') }}</span>
              <span>{{ selectMode ? ui('退出选择') : ui('选择') }}</span>
            </span>
          </button>
          <div class="all-actions" :class="{ reserved: selectMode }">
            <button class="pill" :disabled="busy" @click="putBack(allIds)">{{ ui('全部恢复') }}</button>
            <button class="pill danger" :disabled="busy || !allPlan.ids.length" @click="askDelete(allPlan)">{{ deleting ? ui('删除中…') : ui('全部删除') }}</button>
          </div>
        </div>
        <div v-show="scrolled" class="head-mask" aria-hidden="true">
          <div class="top-cover"><div class="sky-band-stars"></div></div>
        </div>
      </header>

      <p v-if="error" class="empty" role="alert">{{ error }}</p>
      <p v-else-if="ready && !cards.length" class="empty">{{ ui('垃圾桶是空的') }}</p>
      <ul v-else class="grid">
        <li v-for="{ photo, item } in cards" :key="photo.id" class="card" :class="{ selected: selected.has(photo.id) }">
          <button type="button" class="open card-inner" :aria-pressed="selectMode ? selected.has(photo.id) : undefined"
            :aria-label="`${ui(selectMode ? '选择' : '查看')} ${photo.title ?? ''}`" @click="openCard(photo.id, $event.shiftKey)">
            <img :src="photo.thumbnailUrl" alt="" loading="lazy" decoding="async" />
            <SelectionMark v-if="selectMode" :selected="selected.has(photo.id)" />
          </button>
          <p v-if="item.error" class="why" :title="displayError(item.error)">{{ item.uncertain ? displayError(shortWarning(item.error)) : ui('未删除：{0}', displayError(item.error)) }}</p>
        </li>
      </ul>
    </main>

    <SelectionBar :select-mode="selectMode" :count="picked.length" :total="cards.length"
      :all-selected="isAllSelected(cardMap, selected)" @all="toggleAll" @exit="exitSelection">
      <button class="pill" :disabled="busy || !picked.length" @click="putBack(picked)">{{ ui('恢复') }}</button>
      <button class="pill danger" :disabled="busy || !pickedPlan.ids.length" @click="askDelete(pickedPlan)">{{ ui('删除') }}</button>
    </SelectionBar>

    <PhotoViewer v-model:photo-id="viewerId" :photos="viewerPhotos" review :review-busy="!!confirming">
      <template #review-actions>
        <p v-if="viewerError" class="why viewer-error" role="alert" :title="displayError(viewerError)">{{ displayError(shortWarning(viewerError)) }}</p>
        <button class="pill review" :disabled="busy" @click="viewerId && putBack([viewerId])">{{ ui('恢复') }}</button>
        <button class="pill review danger" :disabled="busy || !onePlan.ids.length" @click="askDelete(onePlan)">{{ ui('删除') }}</button>
      </template>
    </PhotoViewer>

    <div class="confirm-host">
      <ConfirmDialog v-if="confirming" :title="ui('删除 {0} 张照片？', confirming.n)" :message="filesText(confirming.counts)" :confirm-label="ui('删除')" :busy-label="ui('删除中…')" danger
        :skip-id="hasUncertain ? undefined : 'trash.delete'" :detail="hasUncertain ? ui('回收结果未确认的照片已跳过。') : undefined"
        :busy="starting" :error="deleteError"
        @confirm="submit(confirming, $event)" @cancel="confirming = null" />
    </div>
    <AlbumToast :notice="notice" variant="album" />
  </div>
</template>

<script setup lang="ts">
import { ui } from '../composables/uiText'
import { displayError } from '../locales/errors'
/** 垃圾桶审核页：单张、选中、全部共用当前的文件选择和确认清单 */
import { computed, watch, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import PageTopBar from '../components/PageTopBar.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import ConfirmDialog from '../components/album/ConfirmDialog.vue'
import AlbumToast from '../components/album/AlbumToast.vue'
import TrashFileMenu from '../components/trash/TrashFileMenu.vue'
import SelectionMark from '../components/gallery/SelectionMark.vue'
import SelectionBar from '../components/gallery/SelectionBar.vue'
import { useToolbarAway } from '../components/gallery/useToolbarAway'
import { selectCard, isAllSelected, toggleAllSelected } from '../utils/gallerySelection'
import { useColorMode } from '../composables/colorMode'
import { showResult, useNotice } from '../composables/useNotice'
import { isSkipped, repeatedClick, type ConfirmChoice } from '../composables/confirmSkip'
import { isActive, trackConfirmedTasks, useTasks } from '../composables/tasks'
import { usePhotosStore } from '../stores/photos'
import { useTrashStore, type TrashUndo } from '../stores/trash'
import { deletion, filesText, toggleFile, type TrashFiles } from '../utils/trashFiles'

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
const viewerPhotos = computed(() => cards.value.map((c) => c.photo))
const allIds = computed(() => cards.value.map((c) => c.item.id))
const cardMap = computed(() => new Map(cards.value.map((c) => [c.item.id, c.item])))
const toolbar = ref<HTMLElement | null>(null)
const { scrolled } = useToolbarAway(toolbar)
const selectMode = ref(false)
const selected = ref(new Set<string>())
const picked = computed(() => allIds.value.filter((id) => selected.value.has(id)))
let anchor: string | null = null
function toggleAll() {
  selected.value = toggleAllSelected(cardMap.value, selected.value)
  anchor = null
}
function exitSelection() {
  selectMode.value = false
  selected.value.clear()
  anchor = null
}
function openCard(id: string, shift: boolean) {
  if (!selectMode.value) {
    viewerId.value = id
    return
  }
  selected.value = selectCard(selected.value, allIds.value, id, anchor, shift)
  anchor = id
}

// 列表变短时仍停在原位置，处理最后一张后回到前一张。
watch(allIds, (ids, previous) => {
  if (viewerId.value && !ids.includes(viewerId.value)) {
    viewerId.value = ids[Math.min(previous.indexOf(viewerId.value), ids.length - 1)] ?? null
  }
  if (!ids.length) exitSelection()
  for (const id of selected.value) if (!cardMap.value.has(id)) selected.value.delete(id)
}, { flush: 'sync' })

const override = ref<TrashFiles>()
const choice = computed({
  get: () => override.value ?? trash.defaultFiles,
  set: (value: TrashFiles) => { override.value = value },
})
// 超长文件名保留开头和扩展名，悬停可看完整提示。
const shortWarning = (text: string) => text.replace(/「(.{10}).{6,}(.{9})」/u, '「$1…$2」')
const hasUncertain = computed(() => trash.items.some((i) => i.uncertain))
const viewerError = computed(() => viewerId.value && trash.byId.get(viewerId.value)?.error)
const available = computed(() => new Set(trash.items.flatMap((i) => i.uncertain ? [] : i.kinds)))
const mixed = computed(() => available.value.has('raw') && (available.value.has('jpg') || available.value.has('other')))
const jpgLabel = computed(() => available.value.has('other')
  ? available.value.has('jpg') ? ui('JPG 和其他格式') : ui('其他格式')
  : 'JPG')
function plan(ids: string[]) {
  const items = ids.flatMap((id) => cardMap.value.get(id) ?? [])
  return { ...deletion(items, mixed.value ? choice.value : 'both'), rev: trash.rev }
}
const allPlan = computed(() => plan(allIds.value))
const pickedPlan = computed(() => plan(picked.value))
const onePlan = computed(() => plan(viewerId.value ? [viewerId.value] : []))

// 直接打开这个网址时照片还没读进来
const photosRead = ref(photos.items.length > 0)
const ready = computed(() => photosRead.value && trash.loaded)
const error = ref('')
onMounted(async () => {
  try {
    await Promise.all([photosRead.value ? null : photos.load(), trash.load()])
    photosRead.value = true
  } catch (e) {
    error.value = ui('读取失败：{0}', (e as Error).message)
  }
})

// ---- 放回 ----
async function putBack(ids: string[]) {
  try {
    const undo = await trash.putBack(ids)
    exitSelection()
    notify(ui('已恢复 {0} 张', undo.ids.length), false, { label: ui('撤销'), run: () => void putIn(undo) })
  } catch (e) {
    notify(ui('恢复失败：{0}', (e as Error).message), true)
  }
}
async function putIn(undo: TrashUndo) {
  clear()
  try {
    await trash.add(undo)
  } catch (e) {
    notify(ui('撤销失败：{0}', (e as Error).message), true)
  }
}

const { tasks } = useTasks()
const deleting = computed(() => tasks.value.some((t) => t.kind === 'delete' && isActive(t)))
type Plan = ReturnType<typeof plan>
const confirming = ref<(Plan & { n: number }) | null>(null)
const starting = ref(false)
const busy = computed(() => starting.value || deleting.value)
const deleteError = ref('')

function askDelete(input: Plan) {
  if (!input.ids.length || busy.value) return
  if (!hasUncertain.value && isSkipped('trash.delete')) {
    if (!repeatedClick('trash.delete')) void submit(input)
    return
  }
  deleteError.value = ''
  confirming.value = { ...input, n: input.ids.length }
}

async function submit({ rev, ids, kinds }: Plan, remember?: ConfirmChoice) {
  if (busy.value) return
  starting.value = true
  try {
    const { task } = await trash.deleteFiles({ rev, ids, kinds })
    if (!tasks.value.some((t) => t.id === task.id && !isActive(t))) showResult(ui('已提交删除任务'))
    trackConfirmedTasks([task.id], remember)
    confirming.value = null
    exitSelection()
  } catch (e) {
    const text = ui('删除失败：{0}', (e as Error).message)
    if (confirming.value) deleteError.value = text
    else showResult(text, true)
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
  if (e.key !== 'Escape' || busyAtEsc || e.defaultPrevented) return
  if (selectMode.value) exitSelection()
  else leave()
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

<style src="../components/gallery/galleryTheme.css"></style>
<style scoped src="../components/gallery/selectedCard.css"></style>
<style scoped src="../components/gallery/selectionWidth.css"></style>
<style scoped>
.trash-page {
  min-height: 100vh;
  overflow-x: clip;
  --t-danger: #b4472c;
  --t-danger-text: #fff8f5;
}

html.dark .trash-page {
  --t-danger: #e48a6c;
  --t-danger-text: #1a100c;
}

main {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  max-width: 1400px;
  margin: 0 auto;
  padding: 88px 24px max(156px, var(--selection-clearance, 0px));
}

.head {
  position: sticky;
  z-index: 19;
  top: 72px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 0;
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

/* 遮罩跟随工具栏换行，里面固定的画廊背景与视口对齐。 */
.head-mask {
  position: absolute;
  inset: -100px -50vw -22px;
  z-index: -1;
  pointer-events: none;
  mask-image: linear-gradient(black calc(100% - 22px), transparent);
}

.head-mask .top-cover {
  visibility: visible;
}

.actions {
  margin-left: auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
}
.all-actions {
  display: flex;
  gap: inherit;
}
.all-actions.reserved { visibility: hidden; }
.actions .pill { white-space: nowrap; }
.mode[aria-pressed="true"] {
  color: var(--g-accent);
  border-color: currentColor;
}
.confirm-host { position: relative; z-index: 1100; }
.pill.review {
  background: #181818cc;
  color: white;
  border-color: #fff6;
  font-size: 17px;
  min-height: 40px;
}
.pill.review.danger { background: #ad4029; color: white; }
@media (max-width: 740px) {
  main { padding-inline: 14px; }
  .trash-page :deep(.sel-bar) { gap: 6px; padding: 8px; }
  .trash-page :deep(.sel-bar .pill) { padding-inline: 9px; }
  .actions { gap: 5px; }
  .actions .pill { padding-inline: 5px; font-size: 14px; }
  .trash-page .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
}
@media (max-width: 400px) {
  main { padding-inline: 8px; }
  .actions { gap: 4px; }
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

.pill:disabled {
  opacity: 0.5;
  cursor: default;
}

.icon-btn:focus-visible,
.pill:focus-visible,
.open:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 14px;
  margin: 0;
  padding: 16px 0 0;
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

.why {
  overflow-wrap: anywhere;
  margin: 5px 0 0;
  padding: 5px 10px;
  border-radius: 8px;
  background: var(--t-danger);
  color: var(--t-danger-text);
  font-size: 13px;
  line-height: 1.5;
}

.viewer-error {
  background: #361711f2;
  color: #fff8f5;
  border: 1px solid #ffb5a480;
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  width: min(320px, 80vw);
  max-height: 24vh;
  box-sizing: border-box;
  overflow: auto;
}

.empty {
  margin: 0;
  padding: 22vh 0;
  color: var(--p-muted);
  font-size: 17px;
  text-align: center;
}
</style>
