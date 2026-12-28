<template>
  <!-- 外框、左侧列表、按钮都和图库窗口（LibraryDialog）一致；lib-overlay 让里面的按钮用同一套样式 -->
  <div class="settings-dialog lib-overlay people-overlay" v-on="overlay">
    <div ref="panelRef" class="panel" role="dialog" aria-modal="true" :aria-label="ui('人物')" tabindex="-1" @focusin="keys.remember">
      <header class="top">
        <button v-if="narrow && inDetail && !fresh" type="button" class="top-btn back" :aria-label="ui('返回')" @click="toList">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <h2 class="top-title">{{ ui('人物') }}</h2>
        <div class="top-end">
          <template v-if="status && !fresh">
            <span v-if="running" class="state" role="status">{{ progress }}</span>
            <template v-else-if="failure">
              <span class="state" role="status" v-tooltip.overflow="failure">{{ failure }}</span>
              <button type="button" class="act-btn" :disabled="busy" @click="resume">{{ ui('重试') }}</button>
            </template>
            <template v-else-if="!status.enabled">
              <span class="state">{{ ui('识别已暂停') }}</span>
              <button type="button" class="act-btn" :disabled="busy" @click="resume">{{ ui('继续识别') }}</button>
            </template>
          </template>
          <button v-if="status?.lastOp" type="button" class="top-btn" v-tooltip.bottom="undoTip" :aria-label="undoTip" :disabled="busy" @click="undo(status.lastOp.id)">
            <UndoIcon />
          </button>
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

      <div v-else-if="status" class="layout" :class="{ detail: inDetail }">
        <nav ref="sideRef" class="side" :aria-label="ui('人物')">
          <button v-for="t in todo" :key="t.id" type="button" class="item todo" :class="{ active: section === t.id }" :aria-current="section === t.id ? 'true' : undefined"
            @click="show(t.id)">
            <span class="item-name">{{ t.label }}</span>
            <span class="todo-n">{{ t.n }}</span>
          </button>
          <div v-if="known.length" class="line" aria-hidden="true"></div>
          <div class="people">
            <button v-for="p in known" :key="p.id" type="button" class="item" :class="{ active: section === p.id }" :aria-current="section === p.id ? 'true' : undefined"
              @click="show(p.id)">
              <PersonAvatar :cover="p.cover" :name="p.name" />
              <span class="item-text">
                <span class="item-name">{{ p.name }}</span>
                <span class="item-sub">{{ ui('{0} 张', p.photoCount) }}</span>
              </span>
            </button>
          </div>
        </nav>

        <section class="main">
          <KeepAlive :max="6">
            <PeoplePending v-if="section === 'pending'" :people="known" @open="openPhoto" @notice="onNotice" @undo="undo" @person="show" />
            <PeopleReview v-else-if="section === 'review'" :people="known" @open="openPhoto" @notice="onNotice" />
            <PersonPane v-else-if="section" :id="section" :key="section" :people="known" @view="openIn" @open="openPhoto" @notice="onNotice" @person="show" @gone="section = firstSection()" />
          </KeepAlive>
        </section>
      </div>

      <AlbumToast :notice="notice" variant="album" />
    </div>

    <PhotoViewer v-model:photo-id="viewer.id" :photos="viewerPhotos" :face-ref="viewer.ref" nested />

    <PeopleScope v-if="scoping" :selected="status?.folders ?? []" @close="scoping = false" />
    <ConfirmDialog v-if="asking" :title="ask.title" :message="ask.message" :confirm-label="ask.confirm" :danger="asking === 'names'" :busy="busy" :error="askError"
      @confirm="runAsk" @cancel="asking = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import { refreshStatus, usePeople, usePeopleActions, usePeopleList } from '../../composables/people'
import { openSettings, peopleTarget } from '../../composables/settingsControl'
import { isActive, useTasks } from '../../composables/tasks'
import { ui } from '../../composables/uiText'
import { useNotice } from '../../composables/useNotice'
import { displayError } from '../../locales/errors'
import { usePhotosStore } from '../../stores/photos'
import { analyseAgain, clearPeople, fetchPeople, pausePeople, startPeople, type FaceItem } from '../../utils/peopleApi'
import AlbumToast from '../album/AlbumToast.vue'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import PhotoViewer from '../gallery/PhotoViewer.vue'
import RowMenu, { type RowMenuItem } from '../library/RowMenu.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import UndoIcon from '../trash/UndoIcon.vue'
import PeoplePending from './PeoplePending.vue'
import PeopleReview from './PeopleReview.vue'
import PeopleScope from './PeopleScope.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonPane from './PersonPane.vue'
import '../settings/settings.css'
import '../library/library-buttons.css'

/** 人物窗口：左侧是待办和人物，右侧逐组确认、核对，或看一个人的照片。盖在当前页面上，关闭后页面原样还在 */
const emit = defineEmits<{ (e: 'close'): void }>()

const { status, error } = usePeople()
const { notice, notify } = useNotice()
const { busy, undo } = usePeopleActions(notify)
const { data: people, load } = usePeopleList(fetchPeople)
const known = computed(() => people.value ?? [])

const UNDO_TIPS: Record<string, () => string> = {
  assign: () => ui('撤销：确认人物'),
  split: () => ui('撤销：另分一组'),
  reject: () => ui('撤销：排除'),
  allow: () => ui('撤销：取消排除'),
  rename: () => ui('撤销：改名'),
  merge: () => ui('撤销：合并人物'),
  unmerge: () => ui('撤销：拆开人物'),
}
const undoTip = computed(() => (UNDO_TIPS[status.value?.lastOp?.kind ?? ''] ?? (() => ui('撤销')))())
function onNotice(text: string, failed = false, opId?: number) {
  notify(text, failed, opId === undefined ? undefined : { label: ui('撤销'), run: () => void undo(opId) })
}

// 还没识别过，也没有确认过的人物
const fresh = computed(() => !!status.value && !status.value.enabled && !status.value.hasFaces && !status.value.counts.people)

// ---- 左侧选了哪一项 ----
type Section = 'pending' | 'review' | number
const todo = computed(() => [
  { id: 'pending' as const, label: ui('待确认'), n: status.value!.counts.pending },
  { id: 'review' as const, label: ui('待核对'), n: status.value!.counts.review },
])
const section = ref<Section | null>(null)
function firstSection(): Section {
  const n = status.value?.counts
  return n?.pending ? 'pending' : known.value[0]?.id ?? (n?.review ? 'review' : 'pending')
}

// 窄屏放不下两栏：先列表，点进去才是内容
const narrowQuery = window.matchMedia('(max-width: 760px)')
const narrow = ref(narrowQuery.matches)
const onNarrow = () => { narrow.value = narrowQuery.matches }
const inDetail = ref(false)
const sideRef = ref<HTMLElement | null>(null)

function show(id: Section) {
  section.value = id
  inDetail.value = true
}
function toList() {
  inDetail.value = false
  void nextTick(() => sideRef.value?.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true }))
}

// 指定了人物（大图里点「查看照片」）：从这里打开的大图先退掉，再切到这个人
watch(peopleTarget, (to) => {
  if (!to) return
  viewer.id = null
  show(to.id)
})
watch([status, people], () => {
  if (section.value === null && status.value && people.value) section.value = firstSection()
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
const running = computed(() => tasks.value.find((t) => t.kind === 'faces' && isActive(t)))
const progress = computed(() => {
  const t = running.value
  return !t || t.status === 'queued' ? ui('排队中') : t.total ? ui('正在识别 {0} / {1}', t.processed, t.total) : ui('准备中…')
})
const failure = computed(() => {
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
async function resume() {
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
  if (s.connected) items.push({ label: ui('识别范围'), action: () => { scoping.value = true } })
  if (running.value) items.push({ label: ui('暂停识别'), action: pause })
  if (s.connected && s.hasFaces && !running.value) items.push({ label: ui('重新识别'), action: () => openAsk('again') })
  items.push({ label: ui('识别服务'), action: () => openSettings('people') })
  const names = !!s.counts.people || !!s.lastOp
  if (s.hasFaces || names) items.push({ divider: true })
  if (s.hasFaces) items.push({ label: ui('清除识别结果'), action: () => openAsk('faces') })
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
    ? { title: ui('重新识别所选范围？'), message: ui('已确认的人物和更正会保留。'), confirm: ui('重新识别'), run: analyseAgain }
    : asking.value === 'faces'
      ? { title: ui('清除识别结果？'), message: ui('识别会暂停。已确认的人物和更正会保留。'), confirm: ui('清除'), run: () => clearPeople('faces') }
      : { title: ui('清除所有人物？'), message: ui('所有名字、确认和更正都会删除，无法恢复。照片不受影响。'), confirm: ui('清除'), run: () => clearPeople('names') })
async function runAsk() {
  askError.value = await act(ask.value.run)
  if (!askError.value) asking.value = null
}

// ---- 窗口：焦点、Esc、锁住下面的页面 ----
const panelRef = ref<HTMLElement | null>(null)
const overlay = useOverlayDismiss(() => emit('close'))
const keys = dialogKeys(() => panelRef.value, () => (narrow.value && inDetail.value && !fresh.value ? toList() : emit('close')))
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

if (peopleTarget.value) show(peopleTarget.value.id)
onMounted(() => {
  void load()
  // 地图、相册这些页面没有读过全部照片
  if (!photos.items.length) void photos.load().catch((e) => notify(ui('读取失败：{0}', (e as Error).message), true))
  keys.open()
  document.addEventListener('keydown', onKeydown)
  narrowQuery.addEventListener('change', onNarrow)
  panelRef.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  narrowQuery.removeEventListener('change', onNarrow)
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

.top-btn:focus-visible,
.item:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.item:focus-visible {
  outline-offset: -2px;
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

.layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.side {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 2px;
  box-sizing: border-box;
  width: 272px;
  padding: 12px;
  border-right: 1px solid var(--sd-chrome-line);
}

.people {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  /* 滚动条放在边距里，选中的底色和上面两行一样宽 */
  margin-right: -10px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.line {
  flex-shrink: 0;
  height: 1px;
  margin: 8px 0;
  background: var(--sd-chrome-line);
}

.item {
  --avatar: 40px;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.item:hover {
  color: var(--sd-chrome-strong);
}

.item.active {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.item.todo {
  min-height: 38px;
  padding-inline: 12px;
}

.todo-n {
  margin-left: auto;
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
}

.item-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.item-name {
  overflow: hidden;
  font-size: var(--sd-fs-name);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-sub {
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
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
  bottom: 72px;
}

@media (max-width: 760px) {
  .top {
    padding: 8px 10px 8px 16px;
  }
  .side {
    width: 100%;
    border-right: 0;
  }
  .layout.detail .side,
  .layout:not(.detail) .main {
    display: none;
  }
}

html[data-motion='low'] .top-btn,
html[data-motion='low'] .item {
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
