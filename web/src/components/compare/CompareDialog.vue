<template>
  <div class="settings-dialog lib-overlay compare-overlay" v-on="overlay">
    <div ref="panel" class="lib-container" role="dialog" aria-modal="true" :aria-label="ui('对照照片')" tabindex="-1" @focusin="keys.remember">
      <header class="lib-top">
        <button v-if="inner" type="button" class="lib-close back" :aria-label="ui('返回')" @click="back">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <h2 class="lib-top-title">{{ mode === 'ignored' ? ui('已忽略') : anchorId ? ui('从单张查找') : ui('对照照片') }}</h2>
        <SegmentedControl v-if="!inner" class="modes" :model-value="mode" :options="modes" :aria-label="ui('查找方式')" @update:model-value="switchMode" />
        <div class="lib-top-right">
          <button v-if="mode !== 'ignored'" type="button" class="act-btn" data-return="ignored" @click="enter({ mode: 'ignored' })">
            {{ ui('已忽略') }}<span v-if="view?.ignoredCount" class="n">{{ view.ignoredCount }}</span>
          </button>
          <button type="button" class="lib-close" :aria-label="ui('关闭对照照片')" @click="emit('close')">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </header>
      <p class="sr-only" role="status">{{ announced }}</p>
      <div class="lib-main">
        <div v-if="ready && !error && mode !== 'ignored' && !lead" class="tools">
          <template v-if="mode === 'browse'">
            <CompareFolders v-model:folders="browseFolders" :placeholder="ui('选择文件夹')" :tip="ui('勾选文件夹即包含其下子文件夹。')" />
            <button v-if="!task && browseFolders.length" type="button" class="act-btn" :class="{ primary: !run }" :disabled="starting" @click="find">{{ run ? ui('重新查找') : ui('开始查找') }}</button>
            <SegmentedControl v-if="run" v-model="kind" class="kinds" :options="kinds" :aria-label="ui('核对类型')" />
          </template>
          <CompareFolders v-else v-model:folders="pickFolders" :placeholder="ui('全部文件夹')" />
        </div>
        <div v-if="task" class="progress" role="status">
          <span>{{ progress }}</span>
          <button type="button" class="act-btn" :disabled="task.cancelling" @click="askCancel(task)">{{ ui('停止') }}</button>
        </div>
        <main ref="scroll">
          <p v-if="error" class="empty" role="alert">{{ error }}</p>
          <template v-else-if="ready">
            <!-- 已忽略 -->
            <section v-if="mode === 'ignored'" ref="listRef">
              <ul v-if="ignoredShown.length" class="ignored">
                <li v-for="p in ignoredShown" :key="pairKey(p.ids)">
                  <button type="button" class="peek" :aria-label="`${ui('重新核对')} ${p.ids.map(pathOf).join(' · ')}`" @click="openPair(p.exact ? 'exact' : 'similar', p.ids)">
                    <span v-for="id in p.ids" :key="id" class="mini"><img :src="photoById.get(id)!.thumbnailUrl" alt="" loading="lazy" decoding="async" /></span>
                  </button>
                  <div class="about">
                    <p class="sub">{{ kindName(p.exact ? 'exact' : 'similar') }}</p>
                    <p v-for="id in p.ids" :key="id">{{ fileNameOf(photoById.get(id)!) }}<span class="sub">{{ folderLabel(photoById.get(id)!) }}</span></p>
                  </div>
                  <button type="button" class="act-btn" data-next @click="restore(p.ids, $event)">{{ ui('移回待看') }}</button>
                </li>
              </ul>
              <p v-else-if="ignoredList" class="empty">{{ ui('没有已忽略的照片对') }}</p>
            </section>

            <!-- 按组浏览 -->
            <section v-else-if="mode === 'browse'" ref="listRef">
              <div v-if="!run && !task" class="start">
                <p v-if="browseFolders.length">{{ photoCountText(scopeCount) }}</p>
                <p v-if="view?.similar === 'ready' && scopeCount > view.similarLimit" class="sub">{{ ui('画面相似只核对最近拍摄的 {0} 张。', view.similarLimit) }}</p>
                <SimilarSetup v-if="view && view.similar !== 'ready'" :state="view.similar" />
              </div>

              <template v-if="run">
                <template v-if="kind === 'similar'">
                  <SimilarSetup v-if="view!.similar !== 'ready' && !run.seen" :state="view!.similar" />
                  <p v-for="n in similarNotes" :key="n" class="note">{{ n }}</p>
                </template>
                <ol v-if="cards.length" class="cards">
                  <li v-for="(c, i) in cards.slice(0, limit)" :key="c.key" class="card" :class="{ wide: c.ids.length > 2 }">
                    <div class="card-head">
                      <h3 tabindex="-1">{{ kind === 'exact' ? ui('第 {0} 组', i + 1) : ui('第 {0} 对', i + 1) }}<span v-if="kind === 'exact'" class="sub">{{ groupText(c.ids) }}</span></h3>
                      <button v-if="c.pairs.length === 1" type="button" class="act-btn quiet" data-next @click="ignore(c.pairs[0], $event)">{{ ui('忽略') }}</button>
                      <button type="button" class="act-btn" @click="openPair(kind, c.pairs[0])">{{ ui('对比') }}</button>
                    </div>
                    <div class="tiles">
                      <CompareTile v-for="id in c.ids.slice(0, GROUP_TILES)" :key="id" :photo="photoById.get(id)!" :aliases="aliasesOf(id)" @open="openFrom(c.pairs, id)" />
                    </div>
                    <p v-if="c.ids.length > GROUP_TILES" class="note">{{ ui('另有 {0} 个相同的文件', c.ids.length - GROUP_TILES) }}</p>
                    <p v-if="kind === 'exact' && withRaw(c.ids)" class="note">{{ ui('JPG 逐字节一致，不含 RAW。') }}</p>
                  </li>
                </ol>
                <p v-else-if="kind === 'exact' || run.seen" class="empty small">{{ ui('没有待看的照片对') }}</p>
                <div v-if="cards.length > limit" class="more"><button type="button" class="act-btn" @click="limit += PAGE">{{ ui('显示更多') }}</button></div>
                <UncheckedList :items="uncheckedShown" />
              </template>
            </section>

            <!-- 从单张查找：先选一张 -->
            <section v-else-if="!lead">
              <p v-if="anchorId" class="note">{{ ui('照片不存在') }}</p>
              <ul class="picker">
                <li v-for="p in pickable.slice(0, pickLimit)" :key="p.id">
                  <button type="button" :aria-label="`${ui('以此查找')} ${pathOf(p.id)}`" :data-return="p.id" @click="findFrom(p.id)"><img :src="p.thumbnailUrl" alt="" loading="lazy" decoding="async" /></button>
                </li>
              </ul>
              <div v-if="pickable.length > pickLimit" class="more"><button type="button" class="act-btn" @click="pickLimit += PICK_PAGE">{{ ui('显示更多') }}</button></div>
            </section>

            <!-- 从单张查找的结果 -->
            <section v-else class="single">
              <div class="lead">
                <CompareTile :photo="lead" :aliases="aliasesOf(lead.id)" @open="viewerId = lead.id" />
                <div class="line">
                  <button type="button" class="act-btn" data-return="choose" @click="chooseAnother">{{ ui('换一张') }}</button>
                  <button v-if="!task && !anyRun && !trash.has(lead.id)" type="button" class="act-btn primary" :disabled="starting" @click="find">{{ ui('开始查找') }}</button>
                </div>
              </div>
              <div class="results">
                <p v-if="trash.has(lead.id)" class="note">{{ ui('在垃圾桶里') }}</p>
                <template v-else>
                  <div v-if="anyRun" class="found">
                    <h3>{{ kindName('exact') }}<span class="sub">{{ exactMatches.length }}</span></h3>
                    <ul v-if="exactMatches.length" class="matches">
                      <li v-for="id in exactMatches" :key="id">
                        <CompareTile :photo="photoById.get(id)!" :aliases="aliasesOf(id)" @open="openPair('exact', [lead.id, id])" />
                        <button type="button" class="act-btn" :data-return="id" @click="findFrom(id)">{{ ui('以此查找') }}</button>
                      </li>
                    </ul>
                    <p v-if="exactMatches.length && withRaw([lead.id, ...exactMatches])" class="note">{{ ui('JPG 逐字节一致，不含 RAW。') }}</p>
                  </div>
                  <div class="found">
                    <h3>{{ kindName('similar') }}<span v-if="run?.seen" class="sub">{{ similarMatches.length }}</span></h3>
                    <SimilarSetup v-if="view && view.similar !== 'ready' && !run?.seen" :state="view.similar" />
                    <div v-else class="line">
                      <CompareFolders :folders="singleFolders" :placeholder="ui('选择文件夹')" :tip="ui('勾选文件夹即包含其下子文件夹。')" @update:folders="scope = $event" />
                      <button v-if="anyRun && !task && singleFolders.length" type="button" class="act-btn" :class="{ primary: !run }" :disabled="starting" @click="find">{{ run ? ui('重新查找') : ui('开始查找') }}</button>
                    </div>
                    <p v-for="n in similarNotes" :key="n" class="note">{{ n }}</p>
                    <ul v-if="similarMatches.length" class="matches">
                      <li v-for="id in similarMatches" :key="id">
                        <CompareTile :photo="photoById.get(id)!" :aliases="aliasesOf(id)" @open="openPair('similar', [lead.id, id])" />
                        <button type="button" class="act-btn" :data-return="id" @click="findFrom(id)">{{ ui('以此查找') }}</button>
                      </li>
                    </ul>
                  </div>
                  <UncheckedList :items="uncheckedShown" />
                </template>
              </div>
            </section>
          </template>
        </main>
        <AlbumToast v-if="!current" :notice="notice" variant="album" />
      </div>
    </div>

    <PhotoViewer nested v-model:photo-id="viewerId" :photos="lead ? [lead] : []" />
    <CompareViewer v-if="current" :photos="[photoById.get(current.ids[0])!, photoById.get(current.ids[1])!]" :first="current.first" :kind="current.kind"
      :position="position" :total="queue.length" :ignored="mode === 'ignored'" :busy="busy" :memory="memory" :aliases="aliasesOf" :notice="notice"
      @close="current = null" @go="step" @decide="mode === 'ignored' ? restore(current.ids) : ignore(current.ids)" />
  </div>
</template>

<script setup lang="ts">
/**
 * 对照照片：找出内容完全相同的文件和画面相似的照片，两张放在一起核对。只看不改：不删除、不移动照片。
 * - 按组浏览：在选定的文件夹里查找，按组列出
 * - 从单张查找（?photo=）：相同文件在所有图库里找，画面相似在选定的文件夹里找，默认是照片所在的文件夹
 * - 已忽略（?view=ignored）：逐对移回待看
 */
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useCompareNavigation, type CompareTarget } from './compareNavigation'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import { dialogKeys } from '../../composables/dialogKeys'
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import '../library/library-buttons.css'
import AlbumToast from '../album/AlbumToast.vue'
import CompareFolders from './CompareFolders.vue'
import CompareTile from './CompareTile.vue'
import CompareViewer from './CompareViewer.vue'
import type { PairState } from './pairState'
import SimilarSetup from './SimilarSetup.vue'
import UncheckedList from './UncheckedList.vue'
import PhotoViewer from '../gallery/PhotoViewer.vue'
import { rememberCompareTask } from '../../composables/settingsControl'
import { subscribeCompareEvents } from '../../composables/appEvents'
import { adoptTask, askCancel, onTaskFinished, progressText, useTasks } from '../../composables/tasks'
import { photoCountText, ui } from '../../composables/uiText'
import { useNotice } from '../../composables/useNotice'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import {
  fetchCompare, fetchIgnored, fileNameOf, folderLabel, ignorePair, inFolders, ownFolder, restorePair, sameFolders, startFind,
  type CompareKind, type CompareView, type IgnoredPair, type PairIds,
} from '../../utils/compareApi'

const KINDS = ['exact', 'similar'] as const
const PAGE = 20
const PICK_PAGE = 120
/** 一组最多摆出几张 */
const GROUP_TILES = 12

const photos = usePhotosStore()
const trash = useTrashStore()
const { notice, notify } = useNotice()
const props = defineProps<{ initial: CompareTarget }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLElement>()
const scroll = ref<HTMLElement>()
const { visit, enter, back, switchMode, chooseAnother } = useCompareNavigation(props.initial, () => ({
  top: scroll.value?.scrollTop ?? 0,
  focus: (document.activeElement as HTMLElement)?.dataset.return,
}), () => emit('close'))
const target = computed(() => visit.value.target)
const mode = computed(() => target.value.mode)
const anchorId = computed(() => target.value.mode === 'single' ? target.value.photo ?? null : null)
const inner = computed(() => mode.value === 'ignored' || !!anchorId.value)
const modes = computed(() => [
  { value: 'browse', label: ui('按组浏览') },
  { value: 'single', label: ui('从单张查找') },
] as const)

function findFrom(photo: string) {
  enter({ mode: 'single', photo, search: true })
}

const photoById = computed(() => new Map(photos.items.map((p) => [p.id, p])))
const lead = computed(() => (anchorId.value && photoById.value.get(anchorId.value)) || null)
const viewerId = ref<string | null>(null)
const pathOf = (id: string) => {
  const p = photoById.value.get(id)!
  return `${folderLabel(p)} / ${fileNameOf(p)}`
}
const kindName = (k: CompareKind) => (k === 'exact' ? ui('文件完全相同') : ui('画面相似'))
const kinds = computed(() => KINDS.map((value) => ({ value, label: kindName(value) })))
const pairKey = (ids: PairIds) => [...ids].sort().join('\n')

// ---- 读取结果 ----
const view = ref<CompareView | null>(null)
const ignoredList = ref<IgnoredPair[] | null>(null)
const photosRead = ref(false)
const ready = computed(() => photosRead.value && !!view.value)
const error = ref('')
let seq = 0
async function load() {
  const mine = ++seq
  try {
    const [next, ignored] = await Promise.all([fetchCompare(anchorId.value), mode.value === 'ignored' ? fetchIgnored() : null])
    if (mine !== seq) return
    if (ignored) ignoredList.value = ignored
    view.value = next
    error.value = ''
    findWanted()
  } catch (e) {
    if (mine === seq) error.value = (e as Error).message
  }
}

// ---- 范围 ----
const browseChoice = ref<string[] | null>(null)
const browseFolders = computed({
  get: () => browseChoice.value ?? (mode.value === 'browse' ? view.value?.run?.folders : null) ?? [],
  set: (v: string[]) => { browseChoice.value = v },
})
// 换过范围后，接着从别的照片查找也用这个范围
const scope = ref<string[] | null>(null)
const singleFolders = computed(() => {
  const own = lead.value && ownFolder(lead.value)
  return scope.value ?? view.value?.run?.folders ?? (own ? [own] : [])
})
const folders = computed(() => (mode.value === 'browse' ? browseFolders.value : singleFolders.value))
const anyRun = computed(() => view.value?.run ?? null)
/** 按现在的范围查出来的结果；范围改了就要重新查 */
const run = computed(() => (anyRun.value && sameFolders(anyRun.value.folders, folders.value) ? anyRun.value : null))
const usable = computed(() => photos.items.filter((p) => !trash.has(p.id)))
const scopeCount = computed(() => usable.value.filter((p) => inFolders(p, browseFolders.value)).length)

const pickFolders = ref<string[]>([])
const pickLimit = ref(PICK_PAGE)
const pickable = computed(() => (pickFolders.value.length ? usable.value.filter((p) => inFolders(p, pickFolders.value)) : usable.value))
watch(pickFolders, () => { pickLimit.value = PICK_PAGE })

// ---- 查找 ----
const { compareTask: task, etaSec } = useTasks()
const progress = computed(() => (task.value ? progressText(task.value, etaSec.value[task.value.id]) : ''))
const starting = ref(false)
async function find() {
  if (starting.value || task.value) return
  starting.value = true
  try {
    const photo = anchorId.value
    const started = await startFind(folders.value, photo)
    rememberCompareTask(started.id, photo)
    adoptTask(started)
  } catch (e) {
    notify(ui('查找失败：{0}', (e as Error).message), true)
  } finally {
    starting.value = false
  }
}
// 点「查找」「以此查找」进来的直接开始；前一次还没结束就等它结束
const requestedPhoto = (next: CompareTarget) => next.mode === 'single' && next.search ? next.photo ?? null : null
let wanted = requestedPhoto(props.initial)
function findWanted() {
  if (!wanted || task.value || !ready.value || error.value) return
  const go = wanted === anchorId.value && lead.value && !view.value?.run && !trash.has(wanted)
  wanted = null
  if (go) void find()
}

// ---- 列表 ----
const kind = ref<CompareKind>('exact')
const limit = ref(PAGE)
watch(kind, () => { limit.value = PAGE })
const known = (ids: string[]) => ids.every((id) => photoById.value.has(id))
const aliasesOf = (id: string): Photo[] => anyRun.value?.files[id]?.aliases.flatMap((a) => photoById.value.get(a) ?? []) ?? []
const withRaw = (ids: string[]) => ids.some((id) => photoById.value.get(id)?.fileKind === 'jpg+raw')

type Card = { key: string; ids: string[]; pairs: PairIds[] }
const exactCards = computed<Card[]>(() => (run.value?.exact ?? []).flatMap((g) => {
  const pairs = g.pairs.filter(known)
  const ids = g.ids.filter((id) => photoById.value.has(id))
  return pairs.length ? [{ key: ids.join('\n'), ids, pairs }] : []
}))
const similarCards = computed<Card[]>(() => (run.value?.pairs ?? []).filter(known).map((ids) => ({ key: pairKey(ids), ids, pairs: [ids] })))
// 新的结果里没有相同文件时，先看画面相似；看的过程中不自动切换
let lastBrowseRun: string | undefined
watch(() => ready.value ? run.value?.at : undefined, (at) => {
  if (mode.value !== 'browse' || !at || at === lastBrowseRun) return
  lastBrowseRun = at
  kind.value = !exactCards.value.length && similarCards.value.length ? 'similar' : 'exact'
})
const cards = computed(() => (kind.value === 'exact' ? exactCards.value : similarCards.value))
function groupText(ids: string[]) {
  const files = ui('{0} 个文件', ids.length)
  const links = ids.reduce((n, id) => n + aliasesOf(id).length, 0)
  return links ? `${files} · ${ui('{0} 条路径', ids.length + links)}` : files
}

// 相同文件在所有图库里找，不随画面相似的范围变
const exactPairs = computed(() => (anyRun.value?.exact ?? []).flatMap((g) => g.pairs).filter(known))
const otherOf = (ids: PairIds) => (ids[0] === anchorId.value ? ids[1] : ids[0])
const exactMatches = computed(() => exactPairs.value.map(otherOf))
const similarMatches = computed(() => similarCards.value.map((c) => otherOf(c.pairs[0])))

const similarNotes = computed(() => {
  const r = run.value
  if (!r) return []
  if (r.similarFailed) return [ui('画面相似没有核对完，请重新查找。')]
  if (!r.seen) return view.value?.similar === 'ready' && r.folders.length ? [ui('上次查找时画面相似还没有启用，请重新查找。')] : []
  const { done, total, skipped } = r.seen
  return [
    ...(done < total ? [ui('已核对 {0} / {1} 张', done, total)] : []),
    ...(skipped ? [ui('只核对了最近拍摄的 {0} 张，另有 {1} 张未核对。可以缩小文件夹范围后再查找。', total, skipped)] : []),
  ]
})
const uncheckedShown = computed(() => ((mode.value === 'single' ? anyRun.value : run.value)?.unchecked ?? []).flatMap((u) =>
  photoById.value.has(u.id) ? [{ id: u.id, path: pathOf(u.id), reason: u.reason }] : []))
const ignoredShown = computed(() => (ignoredList.value ?? []).flatMap((p) => {
  const ids: PairIds = [p.a, p.b]
  return known(ids) ? [{ ...p, ids }] : []
}))

// ---- 对照查看 ----
const memory = new Map<string, PairState>()
const current = ref<{ kind: CompareKind; ids: PairIds; first?: string } | null>(null)
type Entry = { kind: CompareKind; ids: PairIds }
const entries = (k: CompareKind, pairs: PairIds[]): Entry[] => pairs.map((ids) => ({ kind: k, ids }))
const queue = computed<Entry[]>(() => {
  const k = current.value?.kind
  if (!k) return []
  if (mode.value === 'ignored') return ignoredShown.value.map((p) => ({ kind: p.exact ? 'exact' : 'similar', ids: p.ids }))
  if (mode.value === 'single') return entries(k, k === 'exact' ? exactPairs.value : similarCards.value.flatMap((c) => c.pairs))
  return entries(k, (k === 'exact' ? exactCards.value : similarCards.value).flatMap((c) => c.pairs))
})
const indexIn = (list: Entry[]) => (current.value ? list.findIndex((e) => pairKey(e.ids) === pairKey(current.value!.ids)) : -1)
const position = computed(() => Math.max(0, indexIn(queue.value)))
function openPair(k: CompareKind, ids: PairIds, first?: string) {
  current.value = { kind: k, ids, first }
}
const openFrom = (pairs: PairIds[], id: string) => openPair(kind.value, pairs.find((p) => p.includes(id)) ?? pairs[0], id)
const step = (by: number) => {
  const next = queue.value[position.value + by]
  if (next) current.value = { ...next }
}
// 这一对忽略了、移回了，或照片被删掉：接着看下一对，没有了就回到列表
watch(queue, (list, before) => {
  if (!current.value || indexIn(list) >= 0) return
  const next = list[Math.min(Math.max(0, indexIn(before)), list.length - 1)]
  current.value = next ? { ...next } : null
}, { flush: 'sync' })

// ---- 忽略与移回 ----
const busy = ref(false)
const announced = ref('')
const listRef = ref<HTMLElement | null>(null)
let decidedAt = -Infinity
/** 处理完这一对就从列表里去掉；连点的第二下不能落到补上来的下一对上 */
async function decide(run: () => Promise<unknown>, done: () => void, text: string, failed: (message: string) => string, e?: MouseEvent) {
  if (busy.value || (e && (e.detail > 1 || performance.now() - decidedAt < 650))) return
  busy.value = true
  const buttons = () => [...(listRef.value?.querySelectorAll<HTMLElement>('[data-next]') ?? [])]
  const origin = visit.value
  const at = e ? buttons().indexOf(e.currentTarget as HTMLElement) : -1
  try {
    await run()
    if (visit.value !== origin) return
    done()
    decidedAt = performance.now()
    announced.value = ''
    await nextTick()
    announced.value = text
  } catch (err) {
    notify(failed((err as Error).message), true)
    void load()
  } finally {
    busy.value = false
  }
  if (at < 0 || !listRef.value || current.value || visit.value !== origin) return
  await nextTick()
  const rest = buttons()
  const next = rest[Math.min(at, rest.length - 1)] ?? panel.value
  next?.focus({ preventScroll: true })
}

function ignore(ids: PairIds, e?: MouseEvent) {
  const files = anyRun.value?.files
  if (!files) return
  const [a, b] = ids
  void decide(() => ignorePair({ a, b, digestA: files[a].digest, digestB: files[b].digest }), () => {
    const r = view.value?.run
    if (!r) return
    const rest = (pairs: PairIds[]) => pairs.filter((p) => pairKey(p) !== pairKey(ids))
    r.exact = r.exact.flatMap((g) => {
      const pairs = rest(g.pairs)
      return pairs.length ? [{ ids: pairs.length === g.pairs.length ? g.ids : g.ids.filter((id) => pairs.some((p) => p.includes(id))), pairs }] : []
    })
    r.pairs = rest(r.pairs)
    view.value!.ignoredCount++
  }, ui('已忽略'), (m) => ui('忽略失败：{0}', m), e)
}
function restore(ids: PairIds, e?: MouseEvent) {
  void decide(() => restorePair(...ids), () => {
    ignoredList.value = (ignoredList.value ?? []).filter((p) => pairKey([p.a, p.b]) !== pairKey(ids))
    if (view.value?.ignoredCount) view.value.ignoredCount--
  }, ui('已移回待看'), (m) => ui('移回失败：{0}', m), e)
}

// ---- 跟着变化重新读取 ----
const overlay = useOverlayDismiss(() => emit('close'))
const keys = dialogKeys(() => panel.value, back)
function onKey(e: KeyboardEvent) {
  if (viewerId.value || current.value) return
  keys.onKey(e)
  if (panel.value?.contains(e.target as Node)) e.stopPropagation()
}
// 大图和双图都要铺满视口，全程用同一种补偿，打开、返回时面板宽度不变。
const unlock = lockPageScroll('padding')
let stops: (() => void)[] = []
onMounted(async () => {
  keys.open()
  document.addEventListener('keydown', onKey)
  panel.value?.focus({ preventScroll: true })
  stops = [
    subscribeCompareEvents(() => void load()),
    onTaskFinished((t) => {
      if (t.kind === 'compare') void load()
    }),
  ]
  try {
    await Promise.all([photos.items.length ? null : photos.load(), trash.loaded ? null : trash.load(), load()])
    photosRead.value = true
    findWanted()
  } catch (e) {
    error.value = ui('读取失败：{0}', (e as Error).message)
  }
})
watch([() => photos.version, () => trash.rev], () => { if (ready.value) void load() })
watch(visit, async (page) => {
  const { target: next, restore: previous } = page
  wanted = requestedPhoto(next)
  if (inner.value || !document.activeElement?.closest('.modes')) panel.value?.focus({ preventScroll: true })
  if (scroll.value) scroll.value.scrollTop = 0
  // 切到另一张照片时，只显示它自己的查找结果。
  if (view.value) view.value = { ...view.value, run: null }
  ignoredList.value = null
  await load()
  if (!previous || visit.value !== page) return
  await nextTick()
  if (scroll.value && visit.value === page && document.activeElement === panel.value) {
    scroll.value.scrollTop = previous.top
    if (previous.focus) panel.value?.querySelector<HTMLElement>('[data-return="' + CSS.escape(previous.focus) + '"]')?.focus({ preventScroll: true })
  }
})
onBeforeUnmount(() => {
  wanted = null
  seq++
  for (const stop of stops) stop()
  document.removeEventListener('keydown', onKey)
  keys.close()
  unlock()
})
</script>

<style scoped src="../library/library-window.css"></style>
<style scoped>
/* 在原来的大图上方，低于对照查看、设置、地点和确认框。 */
.compare-overlay {
  z-index: 1010;
  --sd-ctl-h: 36px;
}

.lib-top { gap: 8px; justify-content: flex-start; }
.lib-top-title, .act-btn { white-space: nowrap; }
.lib-top-right { margin-left: auto; }
.lib-close svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.back { margin-left: -8px; }
.modes { margin-left: 12px; }
.n { margin-left: 6px; font-variant-numeric: tabular-nums; }
.compare-overlay :deep(.seg-btn) { height: calc(var(--sd-ctl-h) - 4px); }

.lib-main {
  --p-text: var(--ui-text-highlighted);
  --p-muted: var(--ui-text-muted);
  --p-bg: var(--sd-content);
  --p-line: var(--ui-border-accented);
  --inset: 24px;
  position: relative;
  display: flex;
  flex-direction: column;
}

main {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 20px var(--inset) 32px;
}

.tools, .line, .progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.tools, .progress { padding: 16px var(--inset) 0; }
.progress { font-variant-numeric: tabular-nums; font-size: var(--sd-fs-body); }
.kinds { margin-left: auto; }
button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 2px; }

.sub { color: var(--p-muted); font-size: var(--sd-fs-body); }
.note { margin: 12px 0 0; color: var(--p-muted); font-size: var(--sd-fs-body); line-height: 1.6; }

.start { max-width: 640px; font-size: var(--sd-fs-name); line-height: 1.7; }
.start p { margin: 0 0 6px; }

ul,
ol { margin: 0; padding: 0; list-style: none; }

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 420px), 1fr));
  gap: 36px 32px;
}

.card { min-width: 0; }
.card.wide { grid-column: 1 / -1; }

.card-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }

h3 { margin: 0; font-size: var(--sd-fs-section); font-weight: 600; font-variant-numeric: tabular-nums; }
h3 .sub { margin-left: 10px; font-weight: 400; }
.card-head h3 { margin-right: auto; }

.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 12px;
}

.card.wide .tiles { grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); }

.more { display: flex; justify-content: center; margin-top: 28px; }

.empty { margin: 0; padding: 22vh 0; color: var(--p-muted); font-size: var(--sd-fs-name); text-align: center; }
.empty.small { padding: 12vh 0; }

.ignored {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 520px), 1fr));
  gap: 22px 32px;
  padding-top: 10px;
}

.ignored li { display: flex; align-items: center; gap: 14px; }

.peek {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, 108px);
  gap: 4px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: none;
  cursor: pointer;
}

.mini { aspect-ratio: 3 / 2; border-radius: 8px; overflow: hidden; background: var(--ui-border); }
.mini img { display: block; width: 100%; height: 100%; object-fit: contain; }
.about { flex: 1; min-width: 0; }
.about p { margin: 0; font-size: var(--sd-fs-body); line-height: 1.5; overflow-wrap: anywhere; }
.about p .sub { margin-left: 8px; }

.picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
}

.picker button {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 2;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: var(--ui-border);
  overflow: hidden;
  cursor: pointer;
}

.picker img { display: block; width: 100%; height: 100%; object-fit: cover; }

.single { display: grid; grid-template-columns: minmax(0, 32%) minmax(0, 1fr); gap: 40px; align-items: start; }
.lead { position: sticky; top: 0; display: grid; grid-template-columns: minmax(0, 1fr); justify-items: start; gap: 12px; }
.results { display: grid; min-width: 0; grid-template-columns: minmax(0, 1fr); gap: 34px; }
.found h3 { margin-bottom: 12px; }

.matches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
  gap: 24px 16px;
}

.matches li { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.line + .matches { padding-top: 16px; }

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (max-width: 1024px), (pointer: coarse) {
  .compare-overlay { --sd-ctl-h: 44px; }
  .lib-close { width: 44px; height: 44px; }
}

@media (max-width: 740px) {
  .lib-top { flex-wrap: wrap; padding: 8px 10px 8px 16px; }
  .lib-top-right { gap: 4px; }
  .lib-main { --inset: 14px; }
  .modes, .kinds { width: 100%; margin: 0; }
  .modes { order: 1; }
  .compare-overlay :deep(.seg-btn) { flex: 1; padding: 0 4px; }
  .lib-top:lang(en) .lib-top-title { white-space: normal; flex: 1; }
  .act-btn { padding-inline: 8px; }
  .tiles,
  .card.wide .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 10px; }
  .single { grid-template-columns: minmax(0, 1fr); gap: 26px; }
  .lead { position: static; }
  .lead :deep(.tile) { display: grid; grid-template-columns: 38% 1fr; gap: 2px 10px; }
  .lead :deep(.shot) { grid-row: span 3; align-self: start; margin: 0; }
  .lead :deep(.sub:has(.alias)) { grid-column: 1 / -1; }
  .matches { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px 10px; }
  .matches .act-btn { max-width: 100%; white-space: normal; }
  .ignored li { display: grid; grid-template-columns: 40% 1fr; gap: 8px 12px; }
  .ignored .act-btn { grid-column: 2; justify-self: start; }
  .peek { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .picker { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

.compare-fade-enter-active, .compare-fade-leave-active { transition: opacity 0.2s ease; }
.compare-fade-enter-active > .lib-container, .compare-fade-leave-active > .lib-container { transition: transform 0.2s ease; }
.compare-fade-enter-from, .compare-fade-leave-to { opacity: 0; }
.compare-fade-enter-from > .lib-container, .compare-fade-leave-to > .lib-container { transform: scale(0.96) translateY(8px); }
html[data-motion='low'] .compare-overlay, html[data-motion='low'] .lib-container { transition: none; }
</style>
