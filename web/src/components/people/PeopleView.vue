<template>
  <component :is="windowed ? PeopleWindow : ToolPage" ref="shellRef" class="people-view" :class="{ paged: !windowed }" :label="ui('人物')" @close="emit('close')" @escape="onEsc">
    <template #start>
      <BarButton v-if="inner" class="back" icon="back" :aria-label="ui('返回')" @click="back" />
      <h2 v-if="title" class="top-title">{{ title }}</h2>
      <div ref="startRef" class="slot"></div>
    </template>
    <template #center>
      <input v-if="!inner && someNamed" v-model="query" class="find" type="search" :placeholder="ui('查找人物')" :aria-label="ui('查找人物')" autocomplete="off" spellcheck="false" @keydown.esc="clearQuery" />
      <div ref="centerRef" class="slot"></div>
    </template>
    <template #end>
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
      <div ref="endRef" class="slot"></div>
      <template v-if="status && !fresh">
        <button type="button" class="act-btn" @click="historyOpen = true">{{ ui('操作历史') }}</button>
        <RowMenu :items="menuItems" />
      </template>
    </template>

    <p v-if="error && !status" class="landing" role="alert">{{ error }}</p>

    <!-- 第一次用：先连上识别服务，再选范围 -->
    <div v-else-if="fresh" class="landing">
      <p class="landing-title">{{ ui('按人物查看照片') }}</p>
      <button v-if="status!.connected" type="button" class="act-btn primary" @click="scoping = true">{{ ui('选择识别范围') }}</button>
      <button v-else type="button" class="act-btn primary" @click="openSettings('people', 'address')">{{ ui('连接识别服务') }}</button>
    </div>

    <div v-else-if="status" class="main">
      <!-- 总览一直留着：看完一个人回来，停在原来的位置 -->
      <PeopleGrid v-if="people" v-show="!inner" ref="allRef" :people="visible" :query="query" :empty="ui('没有人物')" :notify="notify" @person="show" @merge="startMerge" />
      <p v-else-if="peopleError" class="landing" role="alert">{{ peopleError }}</p>
      <PeopleGrid v-if="place === 'hidden'" v-show="personId === null" ref="hiddenRef" :people="hidden" query="" hidden :empty="ui('没有已隐藏的人物')" :notify="notify" @person="show" @merge="startMerge" />
      <LoosePane v-else-if="place === 'loose' && personId === null" ref="looseRef" :people="known" :notify="notify" @open="openPhoto" />
      <PersonPane v-if="personId !== null && people" :id="personId" :key="personId" ref="personRef" :bar="bar" :people="known" :notify="notify" @view="openIn" @open="openPhoto" @person="show($event, true)" @merge="startMerge" @gone="toList(true)" />
    </div>

    <AlbumToast :notice="notice" variant="album" />

    <PhotoViewer v-model:photo-id="viewer.id" :photos="viewerPhotos" :face-ref="viewer.ref" :nested="windowed" />

    <PeopleHistory v-if="historyOpen" :notify="notify" @close="historyOpen = false" />
    <MergeDialog v-if="merging" :people="merging.people" :shared="merging.shared" :initial="merging.into" :busy="busy" :error="mergeError" @merge="merge(merging.people, $event)" @view="viewShared" @close="merging = null" />
    <PeopleScope v-if="scoping" :selected="status?.folders ?? []" @close="scoping = false" />
    <ConfirmDialog v-if="asking" :title="ask.title" :message="ask.message" :confirm-label="ask.confirm" :danger="asking === 'names'" :busy="busy" :error="askError"
      @confirm="runAsk" @cancel="asking = null" />
  </component>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
import BarButton from '../page/BarButton.vue'
import ToolPage from '../page/ToolPage.vue'
import LoosePane from './LoosePane.vue'
import MergeDialog from './MergeDialog.vue'
import PeopleGrid from './PeopleGrid.vue'
import PeopleScope from './PeopleScope.vue'
import PeopleHistory from './PeopleHistory.vue'
import PeopleWindow from './PeopleWindow.vue'
import PersonPane from './PersonPane.vue'

/** 人物：打开就是自动聚好的人物，点一位看这个人的脸和照片。平时是整页，从大图里打开时（windowed）是盖在照片上的窗口 */
const props = defineProps<{ windowed?: boolean }>()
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
const route = useRoute()
const router = useRouter()
// 整页时在地址里，刷新、前进和后退都对；窗口盖在别的页面上，自己记
const local = reactive({ place: 'all' as Place, person: null as number | null })
const place = computed<Place>(() => props.windowed ? local.place : route.query.view === 'loose' || route.query.view === 'hidden' ? route.query.view : 'all')
const personId = computed(() => props.windowed ? local.person : route.params.id ? Number(route.params.id) : null)
const inner = computed(() => !fresh.value && (personId.value !== null || place.value !== 'all'))
const title = computed(() => {
  if (props.windowed) return titles[personId.value === null ? place.value : 'all']()
  if (personId.value !== null || fresh.value) return ''
  return place.value !== 'all' ? titles[place.value]() : people.value && visible.value.length ? ui('{0} 人', visible.value.length.toLocaleString()) : ''
})
// 看一个人时，头像、名字、切换和操作放进顶上这几处；窗口里仍在下面单独一行
const startRef = ref<HTMLElement | null>(null)
const centerRef = ref<HTMLElement | null>(null)
const endRef = ref<HTMLElement | null>(null)
const bar = computed(() => props.windowed ? null : { start: startRef.value, center: centerRef.value, end: endRef.value })

function go(to: { place: Place; person: number | null }, replace = false) {
  if (props.windowed) {
    Object.assign(local, to)
    return
  }
  const path = to.person === null ? '/people' : `/people/${to.person}`
  const target = router.resolve({ path, query: to.place === 'all' ? {} : { view: to.place } })
  if (replace) void router.replace(target)
  // 上一页就是要回的地方：退回去，不多留一条记录
  else if (window.history.state?.back === target.fullPath) router.back()
  else void router.push(target)
}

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

const show = (id: number, replace = false) => go({ place: place.value, person: id }, replace)
const open = (where: Place) => go({ place: where, person: null })
const toList = (replace = false) => go({ place: place.value, person: null }, replace)
function back() {
  if (personId.value !== null) toList()
  else open('all')
}
// 从一个人回来，焦点回到这个人
watch(personId, (now, was) => {
  if (now === null && was !== null) void nextTick(() => (place.value === 'hidden' ? hiddenRef.value : allRef.value)?.focus(was))
})
/** Esc：先取消选择；窗口里再返回，最后关闭 */
function onEsc() {
  const view = personId.value !== null ? personRef.value : place.value === 'loose' ? looseRef.value : place.value === 'hidden' ? hiddenRef.value : allRef.value
  if (view?.clear() || !props.windowed) return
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
  if (id === null || !props.windowed) return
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

function onKeydown(e: KeyboardEvent) {
  // 有窗口或大图盖在上面时按键归它们
  if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && !document.querySelector('[aria-modal="true"]')) onEsc()
}

if (props.windowed) local.person = personWindow.value
onMounted(() => {
  void load()
  // 刷新后直接到这一页，或从地图、相册过来，还没有读过全部照片
  if (!photos.items.length) void photos.load().catch((e) => notify(ui('读取失败：{0}', (e as Error).message), true))
  if (!props.windowed) document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
/* 整页时头像放大，窗口里用原来的大小 */
.paged {
  --people-avatar: 128px;
  --people-cell: 156px;
  --people-gap: 24px 8px;
}

@media (min-width: 1700px) {
  .paged {
    --people-avatar: 148px;
    --people-cell: 180px;
  }
}

.slot {
  display: contents;
}

.back {
  margin-right: 2px;
}

.top-title {
  margin: 0;
  overflow: hidden;
  color: var(--sd-chrome-strong);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.paged .top-title:first-child {
  margin-left: 10px;
  color: var(--sd-chrome-text);
  font-variant-numeric: tabular-nums;
}

.state {
  overflow: hidden;
  color: var(--sd-chrome-text);
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.act-btn {
  flex-shrink: 0;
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
  padding: 0 12px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-strong);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
}

.paged .find {
  width: min(420px, 40vw);
  height: 40px;
}

.find:focus {
  outline: none;
  border-color: var(--sg-accent);
}

.main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  height: 100%;
}
</style>
