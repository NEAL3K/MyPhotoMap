<template>
  <div ref="panel" class="compare-view" :class="{ windowed }" :role="windowed ? 'dialog' : undefined" :aria-modal="windowed || undefined"
    :aria-label="windowed ? ui('重复与相似') : undefined" :tabindex="windowed ? -1 : undefined" @focusin="keys.remember">
    <p class="sr-only" role="status">{{ announced }}</p>
    <!-- 对比时缩略图留在下面不动，返回还在原来的位置 -->
    <ToolPage :label="ui('重复与相似')" :inert="!!current">
      <template #start>
        <BarButton v-if="windowed || mode === 'ignored'" icon="back" :aria-label="ui('返回')" @click="back" />
        <h2 v-if="mode === 'ignored'">{{ ui('已忽略') }}</h2>
        <div v-else-if="run || task" class="coverage">
          <button v-if="!task && gap" type="button" class="gap" @click="openRecognition('clip')">{{ coverage }} · {{ gap }}</button>
          <span v-else role="status">{{ task ? `${ui('更新重复与相似分组')} · ${progressText(task, null)}` : coverage }}</span>
          <progress v-if="task" :max="100" :value="percentOf(task) ?? undefined" aria-hidden="true"></progress>
          <progress v-else-if="run" :max="run.total || 1" :value="kind === 'similar' ? run.analysed : run.checked" aria-hidden="true"></progress>
          <button v-if="task" type="button" class="stop" :aria-label="ui('停止')" :disabled="task.cancelling" @click="askCancel(task)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </template>
      <template #center>
        <div v-if="mode === 'browse'" class="kinds">
          <PageTabs :model-value="kind" :options="KINDS.map((value) => ({ value, label: kindName(value) }))" :aria-label="ui('核对类型')" @update:model-value="showKind" />
          <HelpTip :text="[ui('画面相似：可能是裁切、调色后的版本，也可能是不同的照片。'), ui('文件完全相同：JPG 逐字节一致，不含 RAW。'), ui('每组归入最近一张照片的拍摄月份，跨月的组不拆开。')]" />
        </div>
      </template>
      <template #end>
        <button v-if="mode === 'browse'" ref="ignoredButton" type="button" class="act-btn" @click="open('ignored')">
          {{ ui('已忽略') }}<span v-if="view?.ignoredCount" class="n">{{ view.ignoredCount }}</span>
        </button>
      </template>

      <div ref="scroll" class="scroll" tabindex="-1" @scroll.passive="spy">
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
                <button type="button" class="act-btn" data-next @click="restore(p.ids, $event)">{{ ui('找回') }}</button>
              </li>
            </ul>
            <p v-else-if="ignoredList" class="empty">{{ ui('没有已忽略的照片对') }}</p>
          </section>

          <!-- 按月看缩略图 -->
          <template v-else>
            <p v-if="anchorNote" class="note">{{ anchorNote }}</p>
            <section v-for="month in months" :key="month.key" class="month" :data-month="month.key">
              <MonthTitle :ref="(c) => setTitle(month.key, c)" :month="month.key" :name="monthName(month.key)" :count="month.groups.length" :years="years"
                :pinned="here === month.key" :marked="landed === month.key" @jump="jump" />
              <div class="cards">
                <article v-for="g in month.groups" :key="g.key" class="card" :class="{ found: found === g.key }" :data-group="g.key" @click="openGroup(g)">
                  <p>{{ g.date }}<span>{{ photoCountText(g.ids.length) }}</span></p>
                  <div class="pics">
                    <button v-for="id in g.ids" :key="id" type="button" :style="{ aspectRatio: ratioOf(id) }" :aria-label="`${ui('对比')} ${g.date} ${pathOf(id)}`" @click.stop="openGroup(g, id)">
                      <img :src="photoById.get(id)!.thumbnailUrl" alt="" loading="lazy" decoding="async" draggable="false" />
                      <span v-if="photoById.get(id)!.fileKind === 'jpg+raw'" class="raw">JPG + RAW</span>
                      <span v-if="g.kind === 'exact'" class="where">{{ g.apart ? folderLabel(photoById.get(id)!) : fileNameOf(photoById.get(id)!) }}</span>
                    </button>
                  </div>
                </article>
              </div>
            </section>
            <p v-if="!months.length" class="empty">{{ task ? ui('正在准备分组') : ui('暂无待核对的分组') }}</p>
            <UncheckedList :items="uncheckedShown" />
          </template>
        </template>
      </div>
    </ToolPage>

    <CompareViewer v-if="current" :session="current.session" :photos="[photoById.get(current.ids[0])!, photoById.get(current.ids[1])!]" :kind="comparisonKind"
      :title="mode === 'ignored' ? ui('已忽略') : active?.date || ui('无拍摄日期')" :members="members" :blocked="blocked" :day-of="dayOf"
      :has-next="!!nextGroup" :copies="current.kind === 'similar' && comparisonKind === 'exact'" :ignored="mode === 'ignored'" :busy="busy" :aliases="aliasesOf" :windowed="windowed"
      @close="leave" @restore-pair="current.ids = $event" @change="changePair" @next="nextGroup && openGroup(nextGroup)" @decide="mode === 'ignored' ? restore(current.ids) : ignore(current.ids)" />
    <AlbumToast :notice="notice" :variant="current ? 'viewer' : 'album'" :style="current ? { top: 'calc(var(--bar-h) + 12px)', bottom: 'auto' } : undefined" />
  </div>
</template>

<script setup lang="ts">
import { useFirstPage } from '../../composables/firstPage'
import { useFilterFields } from '../../composables/photoFields'
/** 重复与相似：按月看各组缩略图，进组后整页对比。平时是整页，从大图里打开时（windowed）盖在照片上，返回后还是这张照片 */
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch, type ComponentPublicInstance } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { lockPageScroll } from '../settings/useScrollLock'
import { dialogKeys } from '../../composables/dialogKeys'
import AlbumToast from '../album/AlbumToast.vue'
import CompareViewer from './CompareViewer.vue'
import MonthTitle from './MonthTitle.vue'
import HelpTip from '../settings/HelpTip.vue'
import BarButton from '../page/BarButton.vue'
import PageTabs from '../page/PageTabs.vue'
import ToolPage from '../page/ToolPage.vue'
import { firstPair, replaceSide } from './compareSelection'
import UncheckedList from './UncheckedList.vue'
import { gapReason } from '../ai/status'
import { useAi } from '../../composables/ai'
import { openRecognition } from '../../composables/settingsControl'
import { subscribeCompareEvents } from '../../composables/appEvents'
import { askCancel, onTaskFinished, percentOf, progressText, useTasks } from '../../composables/tasks'
import { isEnglish, photoCountText, ui } from '../../composables/uiText'
import { monthTitle } from '../gallery/place/placeText'
import { dayText } from '../../utils/yearBook'
import { useNotice } from '../../composables/useNotice'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import {
  fetchCompare, fetchIgnored, fileNameOf, folderLabel, ignorePair, restorePair,
  type CompareKind, type CompareView, type IgnoredPair, type PairIds,
} from '../../utils/compareApi'

const photos = usePhotosStore()
const trash = useTrashStore()
const { notice, notify } = useNotice()
const props = defineProps<{ windowed?: boolean; photo?: string }>()
const emit = defineEmits<{ close: [] }>()
const panel = ref<HTMLElement>()
const scroll = ref<HTMLElement>()
const ignoredButton = ref<HTMLElement>()

// ---- 正在看哪里 ----
type Mode = 'browse' | 'ignored'
const route = useRoute()
const router = useRouter()
// 整页时在地址里，刷新、前进和后退都对；窗口盖在别的页面上，自己记
const local = ref<Mode>('browse')
const mode = computed<Mode>(() => props.windowed ? local.value : route.query.view === 'ignored' ? 'ignored' : 'browse')
const linked = typeof route.query.photo === 'string' ? route.query.photo : ''
const initialPhoto = props.windowed ? props.photo : linked
function go(query: LocationQueryRaw) {
  const to = router.resolve({ path: route.path, query: { ...(linked && { photo: linked }), ...query } })
  // 上一页就是要回的地方：退回去，不多留一条记录
  if (window.history.state?.back === to.fullPath) router.back()
  else void router.push(to)
}
function open(next: Mode) {
  if (props.windowed) local.value = next
  else go(next === 'ignored' ? { view: next } : {})
}
function back() {
  if (mode.value === 'ignored') open('browse')
  else if (props.windowed) emit('close')
}

const photoById = computed(() => new Map(photos.items.map((p) => [p.id, p])))
const pathOf = (id: string) => {
  const p = photoById.value.get(id)!
  return `${folderLabel(p)} / ${fileNameOf(p)}`
}
const kindName = (k: CompareKind) => (k === 'exact' ? ui('文件完全相同') : ui('画面相似'))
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
    const [next, ignored] = await Promise.all([fetchCompare(), mode.value === 'ignored' ? fetchIgnored() : null])
    if (mine !== seq) return
    if (view.value && next.database !== view.value.database) {
      if (props.windowed) return emit('close')
      current.value = null
    }
    if (frozen()) return
    if (ignored) ignoredList.value = ignored
    if (!busy.value) justIgnored.value = []
    view.value = next
    error.value = ''
  } catch (e) {
    if (mine === seq) error.value = (e as Error).message
  }
}

const run = computed(() => view.value?.run ?? null)
const { compareTask: task } = useTasks()
const KINDS = ['similar', 'exact'] as const
const kind = ref<CompareKind>('similar')
const coverage = computed(() => {
  const r = run.value
  if (!r) return ''
  if (kind.value === 'exact') return ui('已核对 {0} / {1} 份文件', r.checked.toLocaleString(), r.total.toLocaleString())
  return ui('已核对 {0} / {1} 张', r.analysed.toLocaleString(), r.total.toLocaleString())
})
/** 画面相似用的是搜图的识别结果。没核对全时写明原因，点它去图库页处理 */
const { state: ai } = useAi()
const gap = computed(() => {
  const r = run.value
  return r && kind.value === 'similar' && r.analysed < r.total ? gapReason(ai.value, 'clip') : ''
})

// ---- 列表 ----
const known = (ids: string[]) => ids.every((id) => photoById.value.has(id))
const aliasesOf = (id: string): Photo[] => run.value?.files[id]?.aliases.flatMap((a) => photoById.value.get(a) ?? []) ?? []
const ratioOf = (id: string) => {
  const p = photoById.value.get(id)!
  return Math.min(3.2, Math.max(0.42, p.aspectRatio || (p.width && p.height ? p.width / p.height : 1.5)))
}
const fullDay = (s: string) => isEnglish.value ? `${dayText(s)}, ${s.slice(0, 4)}` : `${s.slice(0, 4)}年${dayText(s)}`
const dayOf = (id: string) => {
  const d = run.value?.files[id]?.captureDay
  return d ? fullDay(d) : ui('无拍摄日期')
}

function dateSpan(first: string, last: string) {
  if (!last) return ''
  if (first === last) return dayText(last)
  if (first.slice(0, 7) === last.slice(0, 7)) return `${dayText(first)} – ${Number(last.slice(8))}${isEnglish.value ? '' : '日'}`
  const format = first.slice(0, 4) === last.slice(0, 4) ? dayText : fullDay
  return `${format(first)} – ${format(last)}`
}

// 日期只排整组，组键和选图顺序仍取自后台返回的成员。
function displayGroup(kind: CompareKind, ids: string[]) {
  let first = ''
  let last = ''
  for (const id of ids) {
    const d = run.value?.files[id]?.captureDay
    if (!d) continue
    if (!first || d < first) first = d
    if (d > last) last = d
  }
  // 相同的文件画面看不出区别：文件夹各不相同就写文件夹，否则写文件名
  const apart = new Set(ids.map((id) => folderLabel(photoById.value.get(id)!))).size === ids.length
  return { kind, ids, key: kind + ':' + ids.join(','), last, date: dateSpan(first, last), apart }
}
type Group = ReturnType<typeof displayGroup>
const categories = computed(() => KINDS.map(kind => {
  const groups = (run.value?.[kind] ?? []).filter(known).map(ids => displayGroup(kind, ids))
    .sort((a, b) => b.last.localeCompare(a.last) || b.ids.length - a.ids.length)
  const months: { key: string; groups: Group[] }[] = []
  for (const g of groups) {
    const key = g.last.slice(0, 7)
    if (months.at(-1)?.key !== key) months.push({ key, groups: [] })
    months[months.length - 1].groups.push(g)
  }
  return { kind, groups, months }
}))
const groups = computed(() => ready.value ? categories.value.flatMap((c) => c.groups) : [])
const category = computed(() => categories.value.find((c) => c.kind === kind.value)!)
const months = computed(() => category.value.months)
const monthName = (key: string) => (key ? monthTitle(key) : ui('无拍摄日期'))
const excluded = computed(() => new Set([...(run.value?.excluded ?? []), ...justIgnored.value].map(pairKey)))
/** 刚忽略、结果还没重新读到的照片对 */
const justIgnored = ref<PairIds[]>([])
const blocked = (a: string, b: string) => excluded.value.has(pairKey([a, b]))

// 两类各自记住看到哪里
const tops: Record<CompareKind, number> = { exact: 0, similar: 0 }
async function showKind(next: CompareKind) {
  if (next === kind.value) return
  tops[kind.value] = scroll.value?.scrollTop ?? 0
  kind.value = next
  landed.value = undefined
  await nextTick()
  if (scroll.value) scroll.value.scrollTop = tops[next]
  spy()
}

// ---- 点月份标题跳到别的月份：只滚动，不筛选 ----
const years = computed(() => {
  const out: { key: string; months: string[] }[] = []
  for (const { key } of months.value) {
    const y = key.slice(0, 4)
    if (out.at(-1)?.key !== y) out.push({ key: y, months: [] })
    out[out.length - 1].months.push(key)
  }
  return out
})
/** 停在顶上的月份 */
const here = ref<string>()
/** 刚跳到的月份在最后、下面不够长时到不了顶上，把它的标题标出来，滚开后恢复 */
const landed = ref<string>()
let landedTop = 0
type Title = InstanceType<typeof MonthTitle>
const titles = new Map<string, Title>()
function setTitle(key: string, c: Element | ComponentPublicInstance | null) {
  if (c) titles.set(key, c as Title)
  else titles.delete(key)
}
const monthEls = () => [...(scroll.value?.querySelectorAll<HTMLElement>('[data-month]') ?? [])]
function spy() {
  const box = scroll.value
  if (!box || mode.value !== 'browse') return
  const line = box.getBoundingClientRect().top + 1
  const list = monthEls()
  const now = list.filter((el) => el.getBoundingClientRect().top <= line).at(-1) ?? list[0]
  here.value = now?.dataset.month
  if (Math.abs(box.scrollTop - landedTop) > 8) landed.value = undefined
}
function jump(key: string) {
  const box = scroll.value
  const el = monthEls().find((x) => x.dataset.month === key)
  if (!box || !el) return
  const offset = () => el.getBoundingClientRect().top - box.getBoundingClientRect().top
  box.scrollTop += offset()
  landedTop = box.scrollTop
  landed.value = offset() > 1 ? key : undefined
  spy()
  titles.get(key)?.focus()
}
watch(months, () => void nextTick(spy))

// 大图入口只定位已有分组，不提交分析，也不替用户选图。
const cardOf = (key: string) => panel.value?.querySelector<HTMLElement>(`[data-group="${CSS.escape(key)}"]`)
const found = ref('')
const anchorGroup = computed(() => initialPhoto ? groups.value.find(g =>
  g.ids.some(id => id === initialPhoto || run.value?.files[id]?.aliases.includes(initialPhoto))) : undefined)
const anchorNote = computed(() => initialPhoto && !anchorGroup.value ? ui('当前照片暂无待核对的分组') : '')
let placed = false
watch(groups, async () => {
  if (placed || !ready.value || !run.value) return
  placed = true
  const at = anchorGroup.value
  // 先打开有结果的一类
  kind.value = at?.kind ?? categories.value.find((c) => c.groups.length)?.kind ?? 'similar'
  follow()
  await nextTick()
  if (at) {
    found.value = at.key
    cardOf(at.key)?.scrollIntoView({ block: 'center' })
  }
  spy()
})

const uncheckedShown = computed(() => (run.value?.unchecked ?? []).flatMap(u =>
  photoById.value.has(u.id) ? [{ id: u.id, path: pathOf(u.id), reason: u.reason }] : []))
const ignoredShown = computed(() => (ignoredList.value ?? []).flatMap((p) => {
  const ids: PairIds = [p.a, p.b]
  return known(ids) ? [{ ...p, ids }] : []
}))

// ---- 对照查看 ----
let session = 0
type Comparison = { session: number; kind: CompareKind; ids: PairIds; members: string[] }
const current = ref<Comparison | null>(null)
const comparisonKind = computed(() => {
  const pair = current.value!
  const [a, b] = pair.ids
  // 同组中可能有多份已核实的副本，实际对比时以这两个文件的关系为准。
  return pair.kind === 'similar' && run.value?.exact.some((ids) => ids.includes(a) && ids.includes(b)) ? 'exact' : pair.kind
})
let opener: HTMLElement | null = null
function openPair(kind: CompareKind, ids: PairIds, members: string[] = ids) {
  // 刷新后直接进到这一对时没有点开的地方，返回时去找这一组
  if (!current.value) opener = document.activeElement === document.body ? null : document.activeElement as HTMLElement
  current.value = { session: ++session, kind, ids, members: [...members] }
}
/** 点哪张，哪张先放左边 */
let openedKey = ''
function openGroup(g: Group, lead?: string) {
  const ids = firstPair(g.ids, blocked, lead)
  if (!current.value) openedKey = g.key
  if (ids) openPair(g.kind, ids, g.ids)
}
const active = computed(() => {
  const pair = current.value
  return pair ? category.value.groups.find((g) => pair.ids.every((id) => g.ids.includes(id))) : undefined
})
const nextGroup = computed(() => active.value && category.value.groups[category.value.groups.indexOf(active.value) + 1])
const members = computed(() => (current.value?.members ?? []).flatMap((id) => photoById.value.get(id) ?? []))
useFilterFields(() => {
  const ids = mode.value === 'ignored'
    ? ignoredShown.value.flatMap(pair => pair.ids)
    : [...(run.value?.[kind.value] ?? []).flat(), ...(run.value?.unchecked ?? []).map(p => p.id)]
  return [...new Set([...(current.value?.members ?? []), ...ids])].flatMap(id => photoById.value.get(id) ?? [])
}, 'compare')
function changePair(side: 0 | 1, id?: string) {
  const pair = current.value
  if (!pair || busy.value) return
  if (id && (!pair.members.includes(id) || blocked(pair.ids[1 - side], id))) return
  pair.ids = id ? replaceSide(pair.ids, side, id) : [pair.ids[1], pair.ids[0]]
}
/** 回到缩略图，原来看到哪里还在哪里。换过组才让最后看的那组露出来 */
async function leave() {
  const key = active.value?.key
  current.value = null
  await nextTick()
  opener?.focus({ preventScroll: true })
  if (mode.value !== 'browse' || !key) return
  found.value = key
  const card = cardOf(key)
  if (!card || (key === openedKey && opener?.isConnected)) return
  card.scrollIntoView({ block: 'nearest' })
  card.querySelector('button')?.focus({ preventScroll: true })
}
// 正在对比的两张也写进地址：后退回到缩略图，刷新后还在这一对
const linkedPair = computed(() => {
  const ids = route.query.pair
  return !props.windowed && Array.isArray(ids) && ids.length === 2 && ids.every(Boolean) ? ids as PairIds : null
})
const keyOf = (ids?: PairIds | null) => ids?.join('\n') ?? ''
watch(() => keyOf(current.value?.ids), (now, was) => {
  if (props.windowed || now === keyOf(linkedPair.value)) return
  const view = mode.value === 'ignored' ? { view: mode.value } : {}
  if (!now) go(view)
  else void router[was ? 'replace' : 'push']({ path: route.path, query: { ...route.query, pair: current.value!.ids } })
})
function follow() {
  const ids = linkedPair.value
  if (!ids || !ready.value || keyOf(ids) === keyOf(current.value?.ids)) return
  if (mode.value === 'ignored') {
    const pair = ignoredShown.value.find((p) => pairKey(p.ids) === pairKey(ids))
    if (pair) return openPair(pair.exact ? 'exact' : 'similar', ids)
  } else {
    const group = groups.value.find((g) => ids.every((id) => g.ids.includes(id)))
    if (group && ids[0] !== ids[1] && !blocked(...ids)) {
      kind.value = group.kind
      openedKey = group.key
      return openPair(group.kind, ids, group.ids)
    }
  }
  // 这一对已经处理过，或照片不在了
  const { pair: _, ...query } = route.query
  void router.replace({ path: route.path, query })
}
const page = route.path
watch(linkedPair, (ids) => {
  if (route.path !== page) return
  if (ids) follow()
  else if (current.value) void leave()
})
// 其它窗口可能忽略或移回这一对。只退出当前对比；自己点忽略时由 ignore 决定接着看哪一对。
watch([view, ignoredList, photoById], () => {
  const pair = current.value
  if (!pair) return
  if (!known(pair.ids)) {
    current.value = null
    return
  }
  if (busy.value || frozen()) return
  if (mode.value === 'browse') {
    const group = run.value?.[pair.kind].find((ids) => pair.ids.every((id) => ids.includes(id)))
    if (!group || blocked(...pair.ids)) current.value = null
  } else if (!ignoredShown.value.some((p) => pairKey(p.ids) === pairKey(pair.ids))) current.value = null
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
  const origin = mode.value
  const at = e ? buttons().indexOf(e.currentTarget as HTMLElement) : -1
  try {
    await run()
    if (mode.value !== origin) return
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
  if (at < 0 || !listRef.value || current.value || mode.value !== origin) return
  await nextTick()
  const rest = buttons()
  const next = rest[Math.min(at, rest.length - 1)] ?? panel.value
  next?.focus({ preventScroll: true })
}

function ignore(ids: PairIds) {
  const files = run.value?.files
  const [a, b] = ids
  const database = view.value?.database
  if (!database || !files?.[a] || !files[b]) return
  // 保存期间结果可能已经重新读到，这一组会先从列表里消失，所以先记下来
  const group = active.value
  const next = nextGroup.value
  void decide(() => ignorePair({ database, a, b, digestA: files[a].digest, digestB: files[b].digest }), () => {
    justIgnored.value.push(ids)
    // 这一组还有没看的就接着看，没有了到下一组
    const rest = group && firstPair(group.ids.filter(id => !trash.has(id)), blocked)
    if (group && rest) openPair(group.kind, rest, group.ids)
    else if (next) openGroup(next)
    else current.value = null
    notify(ui('已忽略这一对'), false, { label: ui('找回'), run: () => restore(ids) })
    void load()
  }, ui('已忽略'), (m) => ui('忽略失败：{0}', m))
}
function restore(ids: PairIds, e?: MouseEvent) {
  const database = view.value?.database
  if (!database) return
  void decide(() => restorePair(database, ...ids), () => {
    if (mode.value === 'ignored') current.value = null
    justIgnored.value = justIgnored.value.filter((p) => pairKey(p) !== pairKey(ids))
    ignoredList.value = (ignoredList.value ?? []).filter((p) => pairKey([p.a, p.b]) !== pairKey(ids))
    notify(ui('已找回'))
    void load()
  }, ui('已找回'), (m) => ui('找回失败：{0}', m), e)
}

// ---- 跟着变化重新读取 ----
const keys = dialogKeys(() => panel.value, back)
function onKey(e: KeyboardEvent) {
  if (current.value) return
  if (props.windowed) {
    keys.onKey(e)
    if (panel.value?.contains(e.target as Node)) e.stopPropagation()
  } else if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && !document.querySelector('[aria-modal="true"]')) back()
}
// 下面是大图，它要铺满整个窗口，不留滚动条的空白
const unlock = props.windowed ? lockPageScroll('padding') : null
let stops: (() => void)[] = []
onMounted(async () => {
  document.addEventListener('keydown', onKey)
  if (props.windowed) {
    keys.open()
    panel.value?.focus({ preventScroll: true })
  }
  stops = [
    subscribeCompareEvents(() => void load()),
    onTaskFinished((t) => {
      if (t.kind === 'compare') void load()
    }),
  ]
  try {
    await Promise.all([photos.items.length ? null : photos.load(), trash.loaded ? null : trash.load(), load()])
    photosRead.value = true
    if (mode.value === 'ignored') follow()
  } catch (e) {
    error.value = ui('读取失败：{0}', (e as Error).message)
  }
})
// 放入垃圾桶会让这一组从新结果里消失。保留本组的编号、顺序和下一组，离开后再读。
let pendingSession: number | undefined
function frozen() {
  return !!current.value && pendingSession === current.value.session
}
watch(() => current.value?.members.some(id => trash.has(id)), hasTrash => {
  if (current.value && hasTrash) pendingSession = current.value.session
}, { flush: 'sync' })
watch(() => trash.rev, () => {
  if (current.value) pendingSession = current.value.session
  else if (ready.value) void load()
})
watch(() => current.value?.session, () => {
  if (pendingSession === undefined || frozen()) return
  pendingSession = undefined
  void load()
})
watch(() => photos.version, () => { if (ready.value && !frozen()) void load() })
// 去「已忽略」再回来，缩略图停在原来的位置
let listTop = 0
watch(mode, async (now) => {
  if (route.path !== page) return
  if (now === 'ignored') listTop = scroll.value?.scrollTop ?? 0
  ignoredList.value = null
  await nextTick()
  if (scroll.value) scroll.value.scrollTop = now === 'ignored' ? 0 : listTop
  ;(now === 'ignored' ? scroll.value : ignoredButton.value)?.focus({ preventScroll: true })
  await load()
  if (mode.value === now) follow()
})
onBeforeUnmount(() => {
  seq++
  for (const stop of stops) stop()
  document.removeEventListener('keydown', onKey)
  keys.close()
  unlock?.()
})

useFirstPage(() => ready.value || !!error.value)
</script>

<style scoped>
.compare-view {
  --p-bg: var(--gray-panel);
  --p-text: var(--gray-text);
  --p-muted: var(--gray-muted);
  --p-stage: #e6e6e6;
}
html.dark .compare-view { --p-stage: #141414; }

/* 盖在大图（1000）上，低于设置、地点和确认框。左边没有导航，不用让出位置 */
.windowed {
  --nav-w: 0px;
  position: fixed;
  inset: 0;
  z-index: 1010;
  outline: none;
}

h2 { margin: 0; color: var(--p-text); font-size: var(--pf-main, 18px); font-weight: 400; white-space: nowrap; }
svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.act-btn { flex: none; white-space: nowrap; }
.n { margin-left: 6px; color: var(--p-muted); font-size: var(--pf-sub, 14px); font-variant-numeric: tabular-nums; }
/* 问号不占位置，切换仍在正中间 */
.kinds { position: relative; }
.kinds :deep(.help-tip-btn) { position: absolute; left: 100%; top: calc(50% - 10px); width: 20px; height: 20px; font-size: 13px; }

.coverage {
  position: relative;
  flex: 0 1 auto;
  min-width: min(288px, 100%);
  box-sizing: border-box;
  display: grid;
  gap: 5px;
  margin-left: 10px;
  color: var(--p-muted);
  font-size: var(--pf-sub, 14px);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
}
.coverage .gap { width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.coverage .gap:hover { color: var(--p-text); text-decoration: underline; text-underline-offset: 3px; }
.coverage:has(.stop) { padding-right: 32px; }
.coverage span, .coverage .gap { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.coverage progress { appearance: none; display: block; width: 100%; height: 4px; border: 0; border-radius: 9px; overflow: hidden; background: color-mix(in srgb, var(--p-text) 14%, transparent); }
.coverage progress::-webkit-progress-bar { background: none; }
.coverage progress::-webkit-progress-value { background: var(--sg-accent); }
.coverage .stop { position: absolute; right: 0; top: calc(50% - 14px); display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 7px; background: none; color: inherit; cursor: pointer; }
.coverage .stop:hover { background: var(--gray-hover); color: var(--p-text); }
.coverage svg { width: 16px; height: 16px; }

.scroll {
  box-sizing: border-box;
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  /* 最后一行下面和两个月之间一样宽 */
  padding: 0 24px 14px;
  color: var(--p-text);
  outline: none;
}
button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 2px; }

/* ---- 按月看缩略图 ---- */
.card p span { color: var(--p-muted); font-size: var(--pf-sub, 14px); font-weight: 400; font-variant-numeric: tabular-nums; }
.cards { display: flex; flex-wrap: wrap; gap: 18px 30px; padding-bottom: 26px; }
.card { scroll-margin: 56px 0 14px; max-width: 100%; box-sizing: border-box; margin: 0 -8px; padding: 6px 8px 8px; border-radius: 9px; cursor: pointer; transition: background-color 0.2s ease; }
.card:hover { background: color-mix(in srgb, var(--p-text) 5%, transparent); }
.card.found { background: var(--sg-accent-soft); }
.card p { display: flex; align-items: baseline; gap: 10px; margin: 0 0 6px 1px; font-size: var(--pf-btn, 16px); line-height: 1.4; font-variant-numeric: tabular-nums; }
.pics { display: flex; flex-wrap: wrap; gap: 3px; }
.pics button { position: relative; height: var(--tile, 140px); max-width: 100%; padding: 0; border: 0; border-radius: 3px; overflow: hidden; background: var(--p-stage); color: inherit; font: inherit; cursor: pointer; }
.pics img { display: block; width: 100%; height: 100%; object-fit: cover; }
.pics button:hover img { filter: brightness(1.07); }
.raw { position: absolute; top: 7px; right: 7px; padding: 2px 8px; border-radius: 99px; background: #0009; color: #fff; font-size: var(--pf-badge, 12px); }
.where { position: absolute; inset: auto 0 0; box-sizing: border-box; padding: 20px 9px 6px; background: linear-gradient(#0000, #000c); color: #fff; font-size: var(--pf-badge, 13px); line-height: 1.3; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.sub { color: var(--p-muted); font-size: var(--sd-fs-body); }
.note { margin: 12px 0 0; color: var(--p-muted); font-size: var(--sd-fs-body); line-height: 1.6; }

ul,
ol { margin: 0; padding: 0; list-style: none; }

.empty { margin: 0; padding: 22vh 0; color: var(--p-muted); font-size: var(--sd-fs-name); text-align: center; }

.ignored {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 520px), 1fr));
  gap: 22px 32px;
  padding: 20px 0 26px;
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

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

@media (min-width: 1700px) {
  .month { --tile: 190px; }
}

@media (max-width: 1100px) {
  .coverage { min-width: 0; }
}

@media (max-width: 740px) {
  .scroll { padding-inline: 14px; }
  .month { --tile: 104px; }
  .ignored li { display: grid; grid-template-columns: 40% 1fr; gap: 8px 12px; }
  .ignored .act-btn { grid-column: 2; justify-self: start; }
  .peek { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

html[data-motion='low'] .card { transition: none; }
</style>

<!-- 进出场的 class 由外层的 Transition 加在根元素上 -->
<style>
.compare-fade-enter-active, .compare-fade-leave-active { transition: opacity 0.2s ease; }
.compare-fade-enter-from, .compare-fade-leave-to { opacity: 0; }
html[data-motion='low'] .compare-fade-enter-active, html[data-motion='low'] .compare-fade-leave-active { transition: none; }
</style>
