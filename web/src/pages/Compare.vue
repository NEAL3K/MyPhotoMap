<template>
  <div class="compare-page gallery-theme">
    <PageTopBar :title="ui('对照照片')" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />
    <div class="sky-band-stars" aria-hidden="true"></div>
    <main>
      <header ref="toolbar" class="head">
        <button type="button" class="icon-btn" v-tooltip.bottom="ui('返回画廊')" :aria-label="ui('返回画廊')" @click="leave">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <h1>{{ ui('对照照片') }}</h1>
        <nav class="modes" :aria-label="ui('查找方式')">
          <button type="button" :aria-pressed="mode === 'browse'" @click="go({})">{{ ui('按组浏览') }}</button>
          <button type="button" :aria-pressed="mode === 'single'" @click="go({ view: 'single' })">{{ ui('从单张查找') }}</button>
        </nav>
        <button type="button" class="pill skipped" :class="{ active: mode === 'ignored' }" :aria-pressed="mode === 'ignored'" @click="toggleIgnored">
          {{ ui('已忽略') }}<span v-if="view?.ignoredCount" class="n">{{ view.ignoredCount }}</span>
        </button>
        <div v-show="scrolled" class="head-mask" aria-hidden="true"><div class="top-cover"><div class="sky-band-stars"></div></div></div>
      </header>
      <p class="sr-only" role="status">{{ announced }}</p>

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
              <button type="button" class="pill" data-next @click="restore(p.ids, $event)">{{ ui('移回待看') }}</button>
            </li>
          </ul>
          <p v-else-if="ignoredList" class="empty">{{ ui('没有已忽略的照片对') }}</p>
        </section>

        <!-- 按组浏览 -->
        <section v-else-if="mode === 'browse'" ref="listRef">
          <div class="line">
            <div v-if="run" class="kinds" role="group" :aria-label="ui('核对类型')">
              <button v-for="k in KINDS" :key="k" type="button" class="pill" :class="{ active: kind === k }" :aria-pressed="kind === k" @click="kind = k">{{ kindName(k) }}</button>
            </div>
            <CompareFolders v-model:folders="browseFolders" :placeholder="ui('选择文件夹')" :tip="ui('勾选文件夹即包含其下子文件夹。')" />
            <div v-if="task" class="progress">
              <span>{{ progress }}</span>
              <button type="button" class="pill" :disabled="task.cancelling" @click="askCancel(task)">{{ ui('停止') }}</button>
            </div>
            <button v-else-if="browseFolders.length" type="button" class="pill" :class="{ primary: !run }" :disabled="starting" @click="find">{{ run ? ui('重新查找') : ui('开始查找') }}</button>
          </div>

          <div v-if="!run && !task" class="start">
            <p>{{ browseFolders.length ? photoCountText(scopeCount) : ui('选择文件夹后，查找其中相同和相似的照片。') }}</p>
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
                  <h2 tabindex="-1">{{ kind === 'exact' ? ui('第 {0} 组', i + 1) : ui('第 {0} 对', i + 1) }}<span v-if="kind === 'exact'" class="sub">{{ groupText(c.ids) }}</span></h2>
                  <button v-if="c.pairs.length === 1" type="button" class="pill quiet" data-next @click="ignore(c.pairs[0], $event)">{{ ui('忽略') }}</button>
                  <button type="button" class="pill" @click="openPair(kind, c.pairs[0])">{{ ui('对比') }}</button>
                </div>
                <div class="tiles">
                  <CompareTile v-for="id in c.ids.slice(0, GROUP_TILES)" :key="id" :photo="photoById.get(id)!" :aliases="aliasesOf(id)" @open="openFrom(c.pairs, id)" />
                </div>
                <p v-if="c.ids.length > GROUP_TILES" class="note">{{ ui('另有 {0} 个相同的文件', c.ids.length - GROUP_TILES) }}</p>
                <p v-if="kind === 'exact' && withRaw(c.ids)" class="note">{{ ui('JPG 逐字节一致，不含 RAW。') }}</p>
              </li>
            </ol>
            <p v-else-if="kind === 'exact' || run.seen" class="empty small">{{ ui('没有待看的照片对') }}</p>
            <div v-if="cards.length > limit" class="more"><button type="button" class="pill" @click="limit += PAGE">{{ ui('显示更多') }}</button></div>
            <UncheckedList :items="uncheckedShown" />
          </template>
        </section>

        <!-- 从单张查找：先选一张 -->
        <section v-else-if="!lead">
          <p v-if="anchorId" class="note">{{ ui('照片不存在') }}</p>
          <div class="line"><CompareFolders v-model:folders="pickFolders" :placeholder="ui('全部文件夹')" /></div>
          <ul class="picker">
            <li v-for="p in pickable.slice(0, pickLimit)" :key="p.id">
              <button type="button" :aria-label="`${ui('以此查找')} ${pathOf(p.id)}`" @click="findFrom(router, p.id)"><img :src="p.thumbnailUrl" alt="" loading="lazy" decoding="async" /></button>
            </li>
          </ul>
          <div v-if="pickable.length > pickLimit" class="more"><button type="button" class="pill" @click="pickLimit += PICK_PAGE">{{ ui('显示更多') }}</button></div>
        </section>

        <!-- 从单张查找的结果 -->
        <section v-else class="single">
          <div class="lead">
            <CompareTile :photo="lead" :aliases="aliasesOf(lead.id)" @open="viewerId = lead.id" />
            <button type="button" class="pill" @click="go({ view: 'single' }, true)">{{ ui('换一张') }}</button>
          </div>
          <div class="results">
            <div v-if="task" class="progress">
              <span>{{ progress }}</span>
              <button type="button" class="pill" :disabled="task.cancelling" @click="askCancel(task)">{{ ui('停止') }}</button>
            </div>
            <p v-if="trash.has(lead.id)" class="note">{{ ui('在垃圾桶里') }}</p>
            <template v-else>
              <div v-if="!task && !anyRun" class="line"><button type="button" class="pill primary" :disabled="starting" @click="find">{{ ui('开始查找') }}</button></div>
              <div v-if="anyRun" class="found">
                <h2>{{ kindName('exact') }}<span class="sub">{{ exactMatches.length }}</span></h2>
                <ul v-if="exactMatches.length" class="matches">
                  <li v-for="id in exactMatches" :key="id">
                    <CompareTile :photo="photoById.get(id)!" :aliases="aliasesOf(id)" @open="openPair('exact', [lead.id, id])" />
                    <button type="button" class="pill" @click="findFrom(router, id)">{{ ui('以此查找') }}</button>
                  </li>
                </ul>
                <p v-if="exactMatches.length && withRaw([lead.id, ...exactMatches])" class="note">{{ ui('JPG 逐字节一致，不含 RAW。') }}</p>
              </div>
              <div class="found">
                <h2>{{ kindName('similar') }}<span v-if="run?.seen" class="sub">{{ similarMatches.length }}</span></h2>
                <SimilarSetup v-if="view && view.similar !== 'ready' && !run?.seen" :state="view.similar" />
                <div v-else class="line">
                  <CompareFolders :folders="singleFolders" :placeholder="ui('选择文件夹')" :tip="ui('勾选文件夹即包含其下子文件夹。')" @update:folders="scope = $event" />
                  <button v-if="anyRun && !task && singleFolders.length" type="button" class="pill" :class="{ primary: !run }" :disabled="starting" @click="find">{{ run ? ui('重新查找') : ui('开始查找') }}</button>
                </div>
                <p v-for="n in similarNotes" :key="n" class="note">{{ n }}</p>
                <ul v-if="similarMatches.length" class="matches">
                  <li v-for="id in similarMatches" :key="id">
                    <CompareTile :photo="photoById.get(id)!" :aliases="aliasesOf(id)" @open="openPair('similar', [lead.id, id])" />
                    <button type="button" class="pill" @click="findFrom(router, id)">{{ ui('以此查找') }}</button>
                  </li>
                </ul>
              </div>
              <UncheckedList :items="uncheckedShown" />
            </template>
          </div>
        </section>
      </template>
    </main>

    <PhotoViewer v-model:photo-id="viewerId" :photos="lead ? [lead] : []" />
    <CompareViewer v-if="current" :photos="[photoById.get(current.ids[0])!, photoById.get(current.ids[1])!]" :first="current.first" :kind="current.kind"
      :position="position" :total="queue.length" :ignored="mode === 'ignored'" :busy="busy" :memory="memory" :aliases="aliasesOf" :notice="notice"
      @close="current = null" @go="step" @decide="mode === 'ignored' ? restore(current.ids) : ignore(current.ids)" />
    <AlbumToast v-if="!current" :notice="notice" variant="album" />
  </div>
</template>

<script setup lang="ts">
/**
 * 对照照片：找出内容完全相同的文件和画面相似的照片，两张放在一起核对。只看不改：不删除、不移动照片。
 * - 按组浏览：在选定的文件夹里查找，按组列出
 * - 从单张查找（?photo=）：相同文件在所有图库里找，画面相似在选定的文件夹里找，默认是照片所在的文件夹
 * - 已忽略（?view=ignored）：逐对移回待看
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AlbumToast from '../components/album/AlbumToast.vue'
import CompareFolders from '../components/compare/CompareFolders.vue'
import CompareTile from '../components/compare/CompareTile.vue'
import CompareViewer from '../components/compare/CompareViewer.vue'
import type { PairState } from '../components/compare/pairState'
import SimilarSetup from '../components/compare/SimilarSetup.vue'
import UncheckedList from '../components/compare/UncheckedList.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import { useToolbarAway } from '../components/gallery/useToolbarAway'
import PageTopBar from '../components/PageTopBar.vue'
import { subscribeCompareEvents } from '../composables/appEvents'
import { useColorMode } from '../composables/colorMode'
import { adoptTask, askCancel, isActive, onTaskFinished, progressText, useTasks } from '../composables/tasks'
import { photoCountText, ui } from '../composables/uiText'
import { useNotice } from '../composables/useNotice'
import { usePhotosStore, type Photo } from '../stores/photos'
import { useTrashStore } from '../stores/trash'
import {
  fetchCompare, fetchIgnored, fileNameOf, findFrom, folderLabel, ignorePair, inFolders, ownFolder, restorePair, sameFolders, startFind, takeAsked,
  type CompareKind, type CompareView, type IgnoredPair, type PairIds,
} from '../utils/compareApi'

const KINDS = ['exact', 'similar'] as const
const PAGE = 20
const PICK_PAGE = 120
/** 一组最多摆出几张 */
const GROUP_TILES = 12

const route = useRoute()
const router = useRouter()
const photos = usePhotosStore()
const trash = useTrashStore()
const { value: colorMode } = useColorMode()
const mapTheme = computed<'day' | 'night'>(() => (colorMode.value === 'dark' ? 'night' : 'day'))
const { notice, notify } = useNotice()
const toolbar = ref<HTMLElement | null>(null)
const { scrolled } = useToolbarAway(toolbar)

// ---- 现在看哪一页 ----
const anchorId = computed(() => (typeof route.query.photo === 'string' && route.query.photo) || null)
const mode = computed(() => (route.query.view === 'ignored' ? 'ignored' : anchorId.value || route.query.view === 'single' ? 'single' : 'browse'))
const go = (query: Record<string, string>, push = false) => void router[push ? 'push' : 'replace']({ path: '/gallery/compare', query })
let beforeIgnored: Record<string, string> = {}
function toggleIgnored() {
  if (mode.value === 'ignored') return go(beforeIgnored)
  beforeIgnored = route.query as Record<string, string>
  go({ view: 'ignored' })
}

const photoById = computed(() => new Map(photos.items.map((p) => [p.id, p])))
const lead = computed(() => (anchorId.value && photoById.value.get(anchorId.value)) || null)
const viewerId = ref<string | null>(null)
const pathOf = (id: string) => {
  const p = photoById.value.get(id)!
  return `${folderLabel(p)} / ${fileNameOf(p)}`
}
const kindName = (k: CompareKind) => (k === 'exact' ? ui('文件完全相同') : ui('画面相似'))
const pairKey = (ids: PairIds) => [...ids].sort().join('\n')

// ---- 读取结果 ----
const view = ref<CompareView | null>(null)
const ignoredList = ref<IgnoredPair[] | null>(null)
const photosRead = ref(photos.items.length > 0)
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
  } catch (e) {
    if (mine === seq && !view.value) error.value = (e as Error).message
  }
}

// ---- 范围 ----
const browseChoice = ref<string[] | null>(null)
const browseFolders = computed({
  get: () => browseChoice.value ?? (mode.value === 'browse' && view.value?.run?.folders) ?? [],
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
const { tasks, etaSec } = useTasks()
const task = computed(() => tasks.value.find((t) => t.kind === 'compare' && isActive(t)))
const progress = computed(() => (task.value ? progressText(task.value, etaSec.value[task.value.id]) : ''))
const starting = ref(false)
async function find() {
  if (starting.value || task.value) return
  starting.value = true
  try {
    adoptTask(await startFind(folders.value, mode.value === 'single' ? anchorId.value : null))
  } catch (e) {
    notify(ui('查找失败：{0}', (e as Error).message), true)
  } finally {
    starting.value = false
  }
}
// 点「查找」「以此查找」进来的直接开始；前一次还没结束就等它结束
let wanted: string | null = null
function findWanted() {
  if (!wanted || task.value) return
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
watch(() => run.value?.at, (at) => {
  if (at) kind.value = !exactCards.value.length && similarCards.value.length ? 'similar' : 'exact'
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
  const at = e ? buttons().indexOf(e.currentTarget as HTMLElement) : -1
  try {
    await run()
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
  if (at < 0) return
  await nextTick()
  const rest = buttons()
  rest[Math.min(at, rest.length - 1)]?.focus({ preventScroll: true })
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
let stops: (() => void)[] = []
onMounted(async () => {
  stops = [
    subscribeCompareEvents(() => void load()),
    onTaskFinished((t) => {
      if (t.kind === 'compare') void load().then(findWanted)
    }),
  ]
  const id = anchorId.value
  if (id && takeAsked(id)) wanted = id
  try {
    await Promise.all([photosRead.value ? null : photos.load(), trash.loaded ? null : trash.load(), load()])
    photosRead.value = true
    findWanted()
  } catch (e) {
    error.value = ui('读取失败：{0}', (e as Error).message)
  }
})
watch([() => photos.version, () => trash.rev], () => { if (ready.value) void load() })
watch([mode, anchorId], async ([, id], [, before]) => {
  if (route.path !== '/gallery/compare') return
  current.value = null
  viewerId.value = null
  if (id && id !== before) {
    takeAsked(id)
    wanted = id
    window.scrollTo(0, 0)
  }
  // 不能先拿别的结果顶着
  if (view.value) view.value = { ...view.value, run: null }
  await load()
  findWanted()
})

// ---- 返回 ----
function leave() {
  // 从画廊来的就后退，筛选条件和位置都还在
  if (router.options.history.state.back) router.back()
  else void router.push('/gallery')
}
// 大图、弹窗、菜单自己处理 Esc；它们先处理并收起，所以在捕获阶段先记下
let busyAtEsc = false
const noteEsc = (e: KeyboardEvent) => {
  if (e.key === 'Escape') busyAtEsc = !!viewerId.value || !!current.value || !!document.querySelector('[role="dialog"], [role="menu"]')
}
const onEsc = (e: KeyboardEvent) => {
  if (e.key !== 'Escape' || busyAtEsc || e.defaultPrevented) return
  if (mode.value === 'ignored') toggleIgnored()
  else leave()
}
onMounted(() => {
  window.addEventListener('keydown', noteEsc, true)
  window.addEventListener('keydown', onEsc)
})
onUnmounted(() => {
  window.removeEventListener('keydown', noteEsc, true)
  window.removeEventListener('keydown', onEsc)
  for (const stop of stops) stop()
})
</script>

<style src="../components/gallery/galleryTheme.css"></style>
<style scoped src="../components/gallery/galleryPills.css"></style>
<style scoped>
.compare-page { min-height: 100vh; overflow-x: clip; }

main {
  position: relative;
  z-index: 1;
  box-sizing: border-box;
  max-width: 1400px;
  margin: 0 auto;
  padding: 88px 24px 120px;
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

.head h1 { margin: 0; font-size: 22px; font-weight: 600; }

/* 遮罩跟随工具栏换行，里面固定的画廊背景与视口对齐 */
.head-mask {
  position: absolute;
  inset: -100px -50vw -22px;
  z-index: -1;
  pointer-events: none;
  mask-image: linear-gradient(black calc(100% - 22px), transparent);
}

.head-mask .top-cover { visibility: visible; }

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

.icon-btn:hover { background: var(--p-line); }

.icon-btn svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.modes {
  display: flex;
  gap: 2px;
  margin-left: 8px;
  padding: 2px;
  border-radius: 999px;
  background: var(--g-surface);
}

.modes button {
  height: 32px;
  padding: 0 14px;
  border: none;
  border-radius: 999px;
  background: none;
  color: var(--p-muted);
  font: inherit;
  font-size: 15px;
  white-space: nowrap;
  cursor: pointer;
}

.modes button:hover { color: var(--p-text); }

.modes button[aria-pressed='true'] {
  background: var(--g-panel-solid);
  color: var(--p-text);
  box-shadow: var(--g-shadow);
}

.pill { min-height: 36px; justify-content: center; white-space: nowrap; }

.pill.primary,
.pill.primary:hover:not(:disabled) {
  border-color: var(--g-accent);
  background: var(--g-accent);
  color: var(--g-panel-solid);
}

.pill.quiet { border-color: transparent; background: none; color: var(--p-muted); }
.pill.quiet:hover:not(:disabled) { border-color: var(--g-border); color: var(--p-text); }
.skipped { margin-left: auto; }
.skipped .n { font-variant-numeric: tabular-nums; }

button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 2px; }

section { padding-top: 14px; }

.line {
  position: relative;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.kinds { display: flex; gap: 8px; margin-right: 8px; }

.progress {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.sub { color: var(--p-muted); font-size: 14px; }
.note { margin: 12px 0 0; color: var(--p-muted); font-size: 14px; line-height: 1.6; }

.start { max-width: 640px; padding-top: 24px; font-size: 16px; line-height: 1.7; }
.start p { margin: 0 0 6px; }

ul,
ol { margin: 0; padding: 0; list-style: none; }

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 560px), 1fr));
  gap: 36px 32px;
  padding-top: 24px;
}

.card { min-width: 0; }
.card.wide { grid-column: 1 / -1; }

.card-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }

h2 { margin: 0; font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
h2 .sub { margin-left: 10px; font-weight: 400; }
.card-head h2 { margin-right: auto; }

.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 12px;
}

.card.wide .tiles { grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); }

.more { display: flex; justify-content: center; margin-top: 28px; }

.empty { margin: 0; padding: 22vh 0; color: var(--p-muted); font-size: 17px; text-align: center; }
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

.mini { aspect-ratio: 3 / 2; border-radius: 8px; overflow: hidden; background: var(--g-border); }
.mini img { display: block; width: 100%; height: 100%; object-fit: contain; }
.about { flex: 1; min-width: 0; }
.about p { margin: 0; font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; }
.about p .sub { margin-left: 8px; }

.picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
  padding-top: 18px;
}

.picker button {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 2;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: var(--g-border);
  overflow: hidden;
  cursor: pointer;
}

.picker img { display: block; width: 100%; height: 100%; object-fit: cover; }

.single { display: grid; grid-template-columns: minmax(0, 360px) minmax(0, 1fr); gap: 40px; align-items: start; }
.lead { position: sticky; top: 146px; display: grid; justify-items: start; gap: 12px; }
.results { display: grid; gap: 34px; }
.found h2 { margin-bottom: 12px; }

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
  .pill,
  .modes button { min-height: 44px; }
  .icon-btn { width: 44px; height: 44px; }
}

@media (max-width: 740px) {
  main { padding-inline: 14px; }
  .modes { order: 1; width: 100%; margin: 0; }
  .modes button { flex: 1; padding: 0 6px; }
  .kinds { width: 100%; margin: 0; }
  .kinds .pill { flex: 1; }
  .tiles,
  .card.wide .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 10px; }
  .single { grid-template-columns: minmax(0, 1fr); gap: 26px; }
  .lead { position: static; }
  .matches { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px 10px; }
  .ignored li { flex-wrap: wrap; }
  .about { flex: 1 1 40%; }
  .peek { grid-template-columns: repeat(2, 84px); }
  .picker { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
</style>
