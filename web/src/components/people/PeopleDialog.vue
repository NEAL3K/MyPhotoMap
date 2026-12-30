<template>
  <!-- 外框、左侧列表、按钮都和图库窗口（LibraryDialog）一致；btn-scope 让里面的按钮用同一套样式 -->
  <div class="settings-dialog btn-scope people-overlay" v-on="overlay">
    <div ref="panelRef" class="panel" role="dialog" aria-modal="true" :aria-label="ui('人物')" tabindex="-1" @focusin="keys.remember">
      <header class="top">
        <button v-if="inner" type="button" class="top-btn back" :aria-label="ui('返回')" @click="back">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <h2 class="top-title">{{ titles[personId === null ? place : 'all']() }}</h2>
        <input v-if="!inner && someNamed" v-model="query" class="find" type="search" :placeholder="ui('查找人物')" :aria-label="ui('查找人物')" autocomplete="off" spellcheck="false" @keydown.esc="clearQuery" />
        <div class="top-end">
          <template v-if="status && !fresh">
            <span v-if="running" class="state" role="status">{{ progress }}</span>
            <template v-else-if="failure">
              <span class="state" role="status" v-tooltip.overflow="failure">{{ failure }}</span>
              <button type="button" class="act-btn" :disabled="busy" @click="resume">{{ ui('重试') }}</button>
            </template>
            <template v-else-if="!status.enabled && status.ai?.mode !== 'off'">
              <span class="state">{{ ui('识别已暂停') }}</span>
              <button type="button" class="act-btn" :disabled="busy" @click="resume">{{ ui('继续识别') }}</button>
            </template>
          </template>
          <button v-if="status && !fresh" type="button" class="act-btn" @click="historyOpen = true">{{ ui('操作历史') }}</button>
          <RowMenu v-if="status && !fresh" :items="menuItems" />
          <button type="button" class="top-btn" :aria-label="ui('关闭人物')" @click="emit('close')">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </header>

      <p v-if="error && !status" class="landing" role="alert">{{ error }}</p>

      <!-- 第一次用：先连上识别服务，再选范围 -->
      <div v-else-if="fresh" class="landing">
        <p class="landing-title">{{ ui('按人物查看照片') }}</p>
        <button v-if="status!.connected" type="button" class="act-btn primary" @click="scoping = true">{{ ui('选择识别范围') }}</button>
        <button v-else type="button" class="act-btn primary" @click="openSettings('people', 'address')">{{ ui('连接识别服务') }}</button>
      </div>

      <main v-else-if="status" class="main">
        <!-- 总览一直留着：看完一个人回来，停在原来的位置 -->
        <PeopleGrid v-if="people" v-show="!inner" ref="allRef" :people="visible" :query="query" :empty="ui('没有人物')" :notify="notify" @person="show" @merge="startMerge" />
        <p v-else-if="peopleError" class="landing" role="alert">{{ peopleError }}</p>
        <PeopleGrid v-if="place === 'hidden'" v-show="personId === null" ref="hiddenRef" :people="hidden" query="" hidden :empty="ui('没有已隐藏的人物')" :notify="notify" @person="show" @merge="startMerge" />
        <LoosePane v-else-if="place === 'loose' && personId === null" ref="looseRef" :people="known" :notify="notify" @open="openPhoto" />
        <PersonPane v-if="personId !== null" :id="personId" :key="personId" ref="personRef" :people="known" :notify="notify" @view="openIn" @open="openPhoto" @person="show" @merge="startMerge" @gone="toList" />
      </main>

      <AlbumToast :notice="notice" variant="album" />
    </div>

    <PhotoViewer v-model:photo-id="viewer.id" :photos="viewerPhotos" :face-ref="viewer.ref" nested />

    <PeopleHistory v-if="historyOpen" :notify="notify" @close="historyOpen = false" />
    <MergeDialog v-if="merging" :people="merging.people" :shared="merging.shared" :initial="merging.into" :busy="busy" :error="mergeError" @merge="merge(merging.people, $event)" @view="viewShared" @close="merging = null" />
    <PeopleScope v-if="scoping" :selected="status?.folders ?? []" @close="scoping = false" />
    <ConfirmDialog v-if="asking" :title="ask.title" :message="ask.message" :confirm-label="ask.confirm" :danger="asking === 'names'" :busy="busy" :error="askError"
      @confirm="runAsk" @cancel="asking = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import { manageFacePlan, refreshStatus, usePeople, usePeopleActions, usePeopleList } from '../../composables/people'
import { openSettings, personWindow } from '../../composables/settingsControl'
import { isActive, useTasks } from '../../composables/tasks'
import { ui } from '../../composables/uiText'
import { useNotice } from '../../composables/useNotice'
import { displayError } from '../../locales/errors'
import { usePhotosStore } from '../../stores/photos'
import { analyseAgain, clearPeople, fetchPeople, fetchShared, mergePeople, pausePeople, startPeople, type FaceItem, type PersonSummary } from '../../utils/peopleApi'
import AlbumToast from '../album/AlbumToast.vue'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import PhotoViewer from '../gallery/PhotoViewer.vue'
import RowMenu, { type RowMenuItem } from '../library/RowMenu.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import LoosePane from './LoosePane.vue'
import MergeDialog from './MergeDialog.vue'
import PeopleGrid from './PeopleGrid.vue'
import PeopleScope from './PeopleScope.vue'
import PeopleHistory from './PeopleHistory.vue'
import PersonPane from './PersonPane.vue'
import '../settings/settings.css'
import '../library/library-buttons.css'

/** 人物窗口：打开就是自动聚好的人物，点一位看他的脸和照片。盖在当前页面上，关闭后页面原样还在 */
const emit = defineEmits<{ (e: 'close'): void }>()

const { status, error } = usePeople()
const { notice, notify } = useNotice()
const { busy, run } = usePeopleActions(notify)
const { data: people, error: peopleError, load } = usePeopleList(fetchPeople)
const known = computed(() => people.value ?? [])
const visible = computed(() => known.value.filter((p) => !p.hidden))
const hidden = computed(() => known.value.filter((p) => p.hidden))

const historyOpen = ref(false)

// 还没识别过，也没有人物
const fresh = computed(() => !!status.value && !status.value.ai && !status.value.enabled && !status.value.hasFaces && !status.value.counts.people)

// ---- 正在看哪里：总览、一个人，或从菜单打开的零散人脸和已隐藏的人物 ----
type Place = 'all' | 'loose' | 'hidden'
const titles: Record<Place, () => string> = { all: () => ui('人物'), loose: () => ui('零散人脸'), hidden: () => ui('已隐藏的人物') }
const place = ref<Place>('all')
const personId = ref<number | null>(null)
const inner = computed(() => !fresh.value && (personId.value !== null || place.value !== 'all'))

const query = ref('')
const someNamed = computed(() => visible.value.some((p) => p.name))
function clearQuery(e: KeyboardEvent) {
  if (!query.value || e.isComposing) return
  e.stopPropagation()
  e.preventDefault()
  query.value = ''
}

type Grid = InstanceType<typeof PeopleGrid>
const allRef = ref<Grid | null>(null)
const hiddenRef = ref<Grid | null>(null)
const looseRef = ref<InstanceType<typeof LoosePane> | null>(null)
const personRef = ref<InstanceType<typeof PersonPane> | null>(null)

function show(id: number) {
  personId.value = id
}
function open(where: Place) {
  personId.value = null
  place.value = where
}
/** 从一个人回到打开他的地方 */
function toList() {
  const id = personId.value
  personId.value = null
  void nextTick(() => id !== null && (place.value === 'hidden' ? hiddenRef.value : allRef.value)?.focus(id))
}
function back() {
  if (personId.value !== null) toList()
  else open('all')
}
/** Esc：先取消选择，再返回，最后关闭 */
function onEsc() {
  const view = personId.value !== null ? personRef.value : place.value === 'loose' ? looseRef.value : place.value === 'hidden' ? hiddenRef.value : allRef.value
  if (view?.clear()) return
  if (inner.value) back()
  else emit('close')
}

// ---- 合并 ----
/** 要主人决定的合并：几位都有名字，或有照片里同时有他们 */
const merging = ref<{ people: PersonSummary[]; shared: string[]; into: number } | null>(null)
const mergeError = ref('')
let checking = false
async function startMerge(ids: number[], into?: number) {
  if (checking || busy.value) return
  checking = true
  try {
    const who = known.value.filter((p) => ids.includes(p.id))
    const named = who.filter((p) => p.name)
    // 名字留下来；都没起名的并到正在看的，或张数最多的
    const target = into ?? named[0]?.id ?? (personId.value !== null && ids.includes(personId.value) ? personId.value : [...who].sort((a, b) => b.photoCount - a.photoCount)[0].id)
    const shared = await fetchShared(ids)
    mergeError.value = ''
    if (shared.length || (into === undefined && named.length > 1)) merging.value = { people: who, shared, into: target }
    else await merge(who, target)
  } catch (e) {
    notify((e as Error).message, true)
  } finally {
    checking = false
  }
}
async function merge(who: PersonSummary[], into: number) {
  const onError = (text: string) => {
    if (merging.value) mergeError.value = text
    else notify(text, true)
  }
  if (!(await run(() => mergePeople(who.map((p) => p.id), into), ui('已合并 {0} 位人物', who.length), onError))) return
  merging.value = null
  allRef.value?.clear()
  hiddenRef.value?.clear()
}
function viewShared(photoId: string, ids: string[]) {
  merging.value = null
  openIn(photoId, ids)
}

// 指定了人物（大图里点「查看照片」）：从这里打开的大图先退掉，再切到这个人
watch(personWindow, (id) => {
  if (id === null) return
  viewer.id = null
  show(id)
})
// ---- 大图 ----
const photos = usePhotosStore()
const photoById = computed(() => new Map(photos.items.map((p) => [p.id, p])))
// 打开时记下这一组照片：在大图里更正后，这张不会从眼前消失
const viewer = reactive({ id: null as string | null, ref: null as string | null, ids: [] as string[] })
const viewerPhotos = computed(() => viewer.ids.flatMap((id) => photoById.value.get(id) ?? []))
function openIn(photoId: string, ids: string[], ref: string | null = null) {
  viewer.ids = [...new Set(ids)]
  viewer.ref = ref
  viewer.id = photoId
}
const openPhoto = (face: FaceItem, faces: FaceItem[]) => openIn(face.photoId, faces.map((f) => f.photoId), face.ref)

// ---- 识别的进度 ----
const { tasks } = useTasks()
const running = computed(() => {
  const s = status.value
  if (!s?.ai) return tasks.value.find(t => t.kind === 'faces' && isActive(t))
  return s.ai.status === 'running' || s.ai.status === 'queued'
    ? { status: s.ai.status, processed: s.analysed + s.failed, total: s.total } : undefined
})
const progress = computed(() => {
  const t = running.value
  return !t || t.status === 'queued' ? ui('排队中') : t.total ? ui('正在识别 {0} / {1}', t.processed, t.total) : ui('准备中…')
})
const failure = computed(() => {
  const ai = status.value?.ai
  if (ai) return ai.status === 'failed' ? displayError(ai.error || ui('未知错误')) : ''
  const last = tasks.value.find((t) => t.kind === 'faces')
  return status.value?.enabled && last?.status === 'failed' ? displayError(last.error || ui('未知错误')) : ''
})

async function act(work: () => Promise<unknown>): Promise<string> {
  if (busy.value) return ''
  busy.value = true
  try {
    await work()
    await refreshStatus()
    return ''
  } catch (e) {
    return (e as Error).message
  } finally {
    busy.value = false
  }
}
const manage = () => manageFacePlan(text => notify(text, true))
async function resume() {
  if (status.value?.ai && !status.value.connected) return manage()
  if (!status.value?.connected) return openSettings('people', 'address')
  const failed = await act(() => startPeople())
  if (failed) notify(failed, true)
}
async function pause() {
  const failed = await act(pausePeople)
  if (failed) notify(failed, true)
}

// ---- 更多 ----
const scoping = ref(false)
const menuItems = computed<RowMenuItem[]>(() => {
  const s = status.value!
  const items: RowMenuItem[] = []
  if (s.counts.loose && place.value !== 'loose') items.push({ label: ui('零散人脸'), action: () => open('loose') })
  if (s.counts.hidden && place.value !== 'hidden') items.push({ label: ui('已隐藏的人物'), action: () => open('hidden') })
  if (items.length) items.push({ divider: true })
  if (s.ai) items.push({ label: 'MyPhotoMap AI', action: manage })
  else if (s.connected) items.push({ label: ui('识别范围'), action: () => { scoping.value = true } })
  if (running.value) items.push({ label: ui('暂停识别'), action: pause })
  if (s.connected && s.hasFaces && !running.value && (!s.ai || (s.ai.mode === 'eager' && !s.switching))) items.push({ label: ui('重新识别'), action: () => openAsk('again') })
  items.push({ label: ui('识别服务'), action: () => openSettings('people') })
  const names = !!s.head || known.value.some((p) => p.name)
  const canClear = !s.ai && !!(s.analysed || s.failed)
  if (canClear || names) items.push({ divider: true })
  if (canClear) items.push({ label: ui('清除识别结果'), action: () => openAsk('faces') })
  if (names) items.push({ label: ui('清除人物'), danger: true, action: () => openAsk('names') })
  return items
})

type Ask = 'again' | 'faces' | 'names'
const asking = ref<Ask | null>(null)
const askError = ref('')
function openAsk(what: Ask) {
  askError.value = ''
  asking.value = what
}
const ask = computed(() =>
  asking.value === 'again'
    ? { title: ui('重新识别所选范围？'), message: status.value?.ai ? ui('将重新识别所选范围内的 {0} 张照片。名字和整理过的人物会保留。', status.value.total) : ui('名字和整理过的人物会保留。'), confirm: ui('重新识别'), run: analyseAgain }
    : asking.value === 'faces'
      ? { title: ui('清除识别结果？'), message: ui('将暂停 MT Photos AI，清除所选文件夹内 {0} 张照片的识别结果。名字和整理会保留。', status.value!.analysed + status.value!.failed), confirm: ui('清除'), run: () => clearPeople('faces') }
      : { title: ui('清除所有人物？'), message: ui('名字、所有整理和操作历史都会删除，人物重新自动分组，无法恢复。照片不受影响。'), confirm: ui('清除'), run: () => clearPeople('names') })
async function runAsk() {
  askError.value = await act(ask.value.run)
  if (!askError.value) asking.value = null
}

// ---- 窗口：焦点、Esc、锁住下面的页面 ----
const panelRef = ref<HTMLElement | null>(null)
const overlay = useOverlayDismiss(() => emit('close'))
const keys = dialogKeys(() => panelRef.value, onEsc)
function onKeydown(e: KeyboardEvent) {
  // 大图盖在上面时按键归大图
  if (!viewer.id) keys.onKey(e)
}
let unlockScroll = lockPageScroll()
// 大图要铺满整个窗口，不留滚动条的空白：打开前换成大图的锁法
watch(() => !!viewer.id, (open) => {
  if (!open) return
  unlockScroll()
  unlockScroll = lockPageScroll('padding')
})

if (personWindow.value !== null) show(personWindow.value)
onMounted(() => {
  void load()
  // 地图、相册这些页面没有读过全部照片
  if (!photos.items.length) void photos.load().catch((e) => notify(ui('读取失败：{0}', (e as Error).message), true))
  keys.open()
  document.addEventListener('keydown', onKeydown)
  panelRef.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
  keys.close()
})
</script>

<style scoped>
/* 高于大图（1000）：从大图里也能打开；低于设置（1050）、地点（1100）和确认框 */
.people-overlay {
  position: fixed;
  inset: 0;
  z-index: 1010;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
  overscroll-behavior: contain;
}

.panel {
  --sd-base: #f1eee6;
  --sd-chrome-line: #e2ddd1;
  --sd-chrome-text: var(--ui-text-muted);
  --sd-chrome-strong: var(--ui-text-highlighted);
  --sd-chrome-hover: #e4dfd3;
  --sd-content: #faf8f3;
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
  /* 操作结果的提示 */
  --p-bg: var(--sd-content);
  --p-text: var(--ui-text-highlighted);
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(1140px, 94vw);
  height: min(820px, 92vh);
  overflow: hidden;
  border: 1px solid #d6d0c3;
  border-radius: 16px;
  background: var(--sd-base);
  color: var(--ui-text);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

html.dark .panel {
  --sd-base: #18181a;
  --sd-chrome-line: rgba(255, 255, 255, 0.08);
  --sd-chrome-text: #a1a1a8;
  --sd-chrome-strong: #f4f4f5;
  --sd-chrome-hover: rgba(255, 255, 255, 0.1);
  --sd-content: #1f1f22;
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
  border-color: var(--sd-chrome-line);
}

.panel:focus {
  outline: none;
}

.top {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 12px 14px 12px 24px;
  border-bottom: 1px solid var(--sd-chrome-line);
}

.top-title {
  margin: 0;
  color: var(--sd-chrome-strong);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  white-space: nowrap;
}

.top-end {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}

.state {
  overflow: hidden;
  color: var(--sd-chrome-text);
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.top .act-btn {
  flex-shrink: 0;
}

.top-btn {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.top-btn.back {
  margin-left: -12px;
}

.top-btn svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.top-btn:hover:not(:disabled) {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.top-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.top-btn:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.landing {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  margin: 0;
  padding: 140px 24px 0;
  color: var(--ui-text-muted);
  text-align: center;
}

.landing-title {
  margin: 0;
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-section);
}

.find {
  box-sizing: border-box;
  width: 220px;
  min-width: 0;
  height: 34px;
  margin-left: 12px;
  padding: 0 12px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-strong);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
}

.find:focus {
  outline: none;
  border-color: var(--sg-accent);
}

.main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--sd-content);
}

/* 让开底部的操作条 */
.panel > :deep(.album-toast) {
  position: absolute;
  bottom: 84px;
}

@media (max-width: 760px) {
  /* 放不下时查找框单独一行 */
  .top {
    flex-wrap: wrap;
    padding: 8px 10px 8px 16px;
  }
  .find {
    order: 1;
    width: calc(100% - 6px);
    margin-left: 0;
  }
  .top-end {
    flex: 0 1 auto;
    margin-left: auto;
  }
}

html[data-motion='low'] .top-btn {
  transition: none;
}
</style>

<!-- 进出场的 class 由外层的 Transition 加在根元素上 -->
<style>
.people-fade-enter-active,
.people-fade-leave-active {
  transition: opacity 0.2s ease;
}

.people-fade-enter-active > .panel,
.people-fade-leave-active > .panel {
  transition: transform 0.2s ease;
}

.people-fade-enter-from,
.people-fade-leave-to {
  opacity: 0;
}

.people-fade-enter-from > .panel,
.people-fade-leave-to > .panel {
  transform: scale(0.96) translateY(8px);
}

html[data-motion='low'] .people-fade-enter-active,
html[data-motion='low'] .people-fade-leave-active,
html[data-motion='low'] .people-fade-enter-active > .panel,
html[data-motion='low'] .people-fade-leave-active > .panel {
  transition: none;
}
</style>
