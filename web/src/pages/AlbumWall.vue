<template>
  <AlbumPageShell scroll>
    <main ref="wallEl" class="wall" :inert="!!readingAlbum">
      <header class="head">
        <h1>{{ ui('相册') }}</h1>
        <p v-if="loaded">{{ summary }}</p>
        <span class="head-spacer"></span>
        <div class="head-actions">
          <button type="button" class="head-btn" aria-haspopup="dialog" :aria-expanded="createOpen" @click="createOpen = true">{{ ui('新建相册') }}</button>
          <!-- 自动建议的入口：有没看过的新建议时数字显示为琥珀色 -->
          <button type="button" class="suggest" :class="{ 'has-new': sug.hasNew }" aria-haspopup="dialog" :aria-expanded="sugOpen"
            v-tooltip.bottom="suggestTip" @click="sugOpen = true">
            <span>{{ ui('建议') }}</span>
            <span v-if="sug.count" class="suggest-n">{{ sug.count }}</span>
          </button>
        </div>
      </header>

      <p v-if="error" class="note is-error">{{ error }}</p>
      <p v-else-if="!loaded" class="note">{{ ui('读取中…') }}</p>

      <template v-else>
        <!-- 还没有相册 -->
        <div v-if="!shown.length" class="intro">
          <p class="intro-title">{{ ui('还没有相册') }}</p>
          <p class="intro-text">{{ ui('通过右上角「新建相册」按条件收纳照片，或在「建议」中把识别出的经历收为相册。') }}</p>
          <p class="intro-text">{{ ui('也可在画廊中点「选择」，通过「加入相册…」里的「新建相册」手动挑选照片创建。') }}</p>
        </div>

        <div class="sections">
          <!-- 按年份：左边是年份，右边是这一年的相册 -->
          <section v-for="g in yearGroups" :key="g.key" class="sec" :data-fx="`sec:${g.key}`">
            <div class="label">{{ g.label }}</div>
            <div class="row">
              <div v-for="a in g.albums" v-wall-thumbs="a.previewPhotoIds" :key="a.id" class="card stack-host" :data-fx="`card:${a.id}`" v-bind="enterAttrs(`a${a.id}`)"
                @contextmenu.prevent="openMenu($event, a)">
                <RouterLink :to="`/albums/${a.id}`" class="go" :aria-label="a.name" />
                <AlbumStack :urls="thumbs(a.previewPhotoIds)" :enter="enterOf(`a${a.id}`)" />
                <div class="txt">
                  <h2 class="name">{{ a.name }}</h2>
                  <p class="meta">{{ formatRange(a.dateFrom, a.dateTo) }}</p>
                  <AlbumCardDescription class="meta" :text="a.description" :name="a.name" @read="openReader(a)" />
                </div>
              </div>
            </div>
          </section>

          <!-- 没有任何照片的相册 -->
          <section v-if="emptyAlbums.length" class="sec" data-fx="sec:empty">
            <div class="label minor">{{ ui('未有照片') }}</div>
            <div class="row">
              <div v-for="a in emptyAlbums" :key="a.id" class="card stack-host" :data-fx="`card:${a.id}`" v-bind="enterAttrs(`a${a.id}`)"
                @contextmenu.prevent="openMenu($event, a)">
                <RouterLink :to="`/albums/${a.id}`" class="go" :aria-label="a.name" />
                <AlbumStack :urls="[]" empty :enter="enterOf(`a${a.id}`)" />
                <div class="txt">
                  <h2 class="name">{{ a.name }}</h2>
                  <AlbumCardDescription class="meta" :text="a.description" :name="a.name" @read="openReader(a)" />
                </div>
              </div>
            </div>
          </section>

          <!-- 散页：自动判定的成片里不属于任何相册的 -->
          <section v-if="loose && loose.photoCount > 0" class="sec" data-fx="sec:loose">
            <div class="label minor" aria-hidden="true"></div>
            <div class="row">
              <div v-wall-thumbs="loose.previewPhotoIds" class="card stack-host" v-bind="enterAttrs('loose')">
                <RouterLink to="/albums/loose" class="go" :aria-label="ui('散页')" />
                <AlbumStack :urls="thumbs(loose.previewPhotoIds)" :enter="enterOf('loose')" />
                <div class="txt">
                  <h2 class="name">{{ ui('散页') }}</h2>
                  <p class="meta count">{{ ui('不属于任何相册的成片 · {0} 张', loose.photoCount) }}</p>
                </div>
              </div>
            </div>
          </section>
        </div>
      </template>

      <AlbumCreateDialog v-if="createOpen" @close="createOpen = false" @done="onCreated" />
      <SuggestionsDrawer :wall-ready="wallReady" :albums="albums" v-model:open="sugOpen" @summary="sug = $event" />
      <AlbumActions ref="actions" @deleted="onDeleted" @saved="load()" @split="onSplit" />

      <Transition name="wall-toast-fade">
        <div v-if="toast" :key="toast.id" class="wall-toast" role="status" aria-live="polite">
          <span class="wall-toast-text">{{ toast.text }}</span>
          <RouterLink v-if="toast.albumId" :to="`/albums/${toast.albumId}`" class="wall-toast-link">{{ ui('查看') }}</RouterLink>
        </div>
      </Transition>
    </main>

    <!-- 扉页：盖在墙上读说明，墙留在原处 -->
    <AlbumReader v-if="readingAlbum" :key="readingAlbum.id" v-model:progress="readTo" wall :album="readingAlbum" :title="readingAlbum.name"
      :text="readingAlbum.description ?? ''" :photo="readingCover" @close="closeReader" />
  </AlbumPageShell>
</template>

<script setup lang="ts">
import { useFirstPage } from '../composables/firstPage'
import { ui } from '../composables/uiText'
/**
 * 相册墙：导航里「相册」的入口。相册按最后一张照片所在的年份分段（新的年份在前，段内新的相册在前），
 * 每本相册画成叠在一起的三张相纸；没有照片的相册放在「未有照片」，不属于任何相册的成片放在最后的「散页」。
 *
 * 右键点相册卡片弹出相册菜单（相册设置、删除相册）。
 *
 * 删除相册：确认删除后，那张卡片的相纸像素化成粒子，缓缓飘散淡出，后面的相册再依次滑过去补位（见 playDelete）。
 * 在相册内页里删除时先回到相册墙，由相册墙播这段动画。低动效下卡片直接淡出、后面的相册直接到位。
 *
 * 新建相册：新相册先不进版面，等时机到了（见 kick）：新位置之后的相册先用 FLIP 滑开让出格子，
 * 再由相纸一张张从上方落下叠成一叠，图片、标题依次出现，最后一次很轻的暖光（见 playNew）。
 * 在别处新建的（相册选择器、建议收入、合并、拆分到新相册）由创建接口登记（pendingAlbumCreate），回到相册墙时先滚到新相册再播；
 * 建议面板开着也照播（背后的墙立刻动，新相册不在视口里就先平滑滚过去，其间让位的相册停在旧位置）；
 * 一次新建多本按墙上顺序依次落下。低动效下只淡入。
 *
 * 入场：每次进入相册墙（含刷新、从别的页面或相册内页回来）都播一次：首屏可见的卡片错峰“轻落”成完整版，
 * 首屏以下的卡片滚入视口时各播一次简短版。页面停留期间数据刷新不会重播。低动效下完全跳过。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { wallRequestKey, type WallRequest } from '../components/album/wallRequest'
import AlbumPageShell from '../components/album/AlbumPageShell.vue'
import AlbumActions from '../components/album/AlbumActions.vue'
import AlbumCardDescription from '../components/album/AlbumCardDescription.vue'
import AlbumCreateDialog from '../components/album/AlbumCreateDialog.vue'
import AlbumReader from '../components/album/AlbumReader.vue'
import AlbumStack from '../components/album/AlbumStack.vue'
import SuggestionsDrawer from '../components/album/SuggestionsDrawer.vue'
import { useAppEvents } from '../composables/appEvents'
import { returnReaderFocus } from '../composables/readerFocus'
import { useWallThumbnails } from '../components/album/useWallThumbnails'
import { requestPhotos, usePhotosStore, type Photo } from '../stores/photos'
import { dissolveStack, type DissolveHandle } from '../utils/albumDissolve'
import { playFlip, scrollerOf, snapshotRects } from '../utils/flipMove'
import { takePendingDelete } from '../utils/pendingAlbumDelete'
import { markAlbumCreated, takeCreated, watchCreated } from '../utils/pendingAlbumCreate'
import { watchAlbumUndo, type AlbumUndoEvent } from '../utils/pendingAlbumUndo'
import { fetchAlbums, fetchLoose, formatRange, newestFirst, type AlbumSummary, type LooseSummary } from '../utils/albumsApi'

const store = usePhotosStore()
const { vWallThumbs, thumbById, invalidate } = useWallThumbnails()
const router = useRouter()

const albums = ref<AlbumSummary[]>([])
// 新建动画：held 是已读到、但先拦在版面外的新相册；queue 是等着播的；known 是已经见过的全部 id
const held = ref<Set<number>>(new Set())
let queue: number[] = []
let known = new Set<number>()
let gateOpen = false // 整页入场播完之前不播新建
let playing = false
let mountBatch = false // 队列里的新相册是回到相册墙时带来的：页面刚挂载，直接跳到位；否则墙已经在眼前，平滑滚过去
const loose = ref<LooseSummary | null>(null)
const loaded = ref(false)
const error = ref('')

// 每个相册墙实例只保留当前一次读取，变更后替换，背景也能拿到已完成的结果。
const request = shallowRef<WallRequest>()
provide(wallRequestKey, request)
const wallReady = ref(false)
let seq = 0
let wallRead: AbortController | undefined
async function load() {
  const mine = ++seq
  try {
    wallRead?.abort()
    wallRead = new AbortController()
    request.value = Promise.all([fetchAlbums(wallRead.signal), fetchLoose(wallRead.signal)])
    const [a, l] = await request.value
    if (mine !== seq) return // 有更新的一次读取在进行，丢弃这次的结果
    // 销毁动画还没播完的相册服务端已经没有了：先留在列表里，播完再拿掉
    // 正在撤销的相册同理：服务端删掉了，但卡片要等消失动画播完才拿掉
    const kept = [...(dying ? [dying] : []), ...undoing.values()].filter((k) => !a.some((x) => x.id === k.id))
    const merged = kept.length ? [...a, ...kept] : a
    const firstShow = !loaded.value
    // 新相册：首次读取只认创建时登记过的（之前建的不算新），之后凡是没见过的都算。先拦在版面外，等 kick 安排播放
    const marked = takeCreated()
    const fresh = merged.filter((x) => (firstShow ? marked.includes(x.id) : !known.has(x.id))).map((x) => x.id)
    known = new Set(merged.map((x) => x.id))
    const holding = new Set([...held.value, ...fresh].filter((id) => known.has(id)))
    for (const id of fresh) queue.push(id)
    if (firstShow && fresh.length) mountBatch = true
    queue = queue.filter((id) => known.has(id))
    held.value = holding
    albums.value = merged
    loose.value = l
    invalidate()
    error.value = ''
    if (firstShow) planEntrance() // 要在卡片渲染之前登记，首帧就藏好，不会先闪一下再入场
    loaded.value = true
    if (firstShow && observer) {
      await nextTick()
      observeCards()
    }
    if (firstShow && dying && !fxStarted) {
      await nextTick()
      scheduleFx(dying) // 从相册内页删除回来的：等入场播完再播这只相册的销毁
    }
    if (firstShow) {
      // 等整页入场播完（首屏卡片最晚约 0.85 秒落位）再播新建
      later(() => {
        gateOpen = true
        kick()
      }, isLow() ? 0 : 900)
    } else {
      kick()
    }
  } catch (e: any) {
    if (mine !== seq) return
    error.value = e?.message || String(e)
  }
}

// 正在播销毁动画的相册（卡片还留在版面里占位，直到补位那一刻）
let dying: AlbumSummary | null = takePendingDelete()
let fxStarted = false
let fx: DissolveHandle | null = null
const fxTimers = new Set<number>()
const later = (fn: () => void, ms: number) => {
  const id = window.setTimeout(() => {
    fxTimers.delete(id)
    fn()
  }, ms)
  fxTimers.add(id)
}

const offCreated = watchCreated(() => load()) // 相册墙在场时创建了相册：马上重新读取，不等服务端的变更通知
const offUndo = watchAlbumUndo(onUndoEvent) // 建议面板撤销了收入：刚建的相册消失

// 只等首屏那一批封面。离屏相纸不参与，地址缺失或网络挂起也不能一直挡住建议。
watch(() => loaded.value || !!error.value, (rendered, _, onCleanup) => {
  if (!rendered || wallReady.value) return
  if (error.value || !wallEl.value) {
    wallReady.value = true
    return
  }
  const covers = wallEl.value.querySelectorAll<HTMLElement>('.stack:not(.is-empty) .depth-0')
  let frame = 0
  const timeout = window.setTimeout(finish, 5000)
  const first = new IntersectionObserver(entries => {
    first.disconnect()
    const visible = entries.filter(e => e.isIntersecting).map(e => e.target)
    const decoding = new WeakSet<HTMLImageElement>()
    const decoded = new WeakSet<HTMLImageElement>()
    function check() {
      // 同一帧启动所有已加载封面的解码，避免逐张多等一帧。
      const ready = visible.map(el => {
        if (!el.isConnected) return true
        const img = el.querySelector('img')
        if (!img?.complete) return false
        if (!img.naturalWidth) return true // 图片加载失败
        if (!decoding.has(img)) {
          decoding.add(img)
          void img.decode().catch(() => {}).then(() => decoded.add(img))
        }
        return decoded.has(img) && img.classList.contains('is-ready') && getComputedStyle(img).opacity === '1' &&
          getComputedStyle(el.parentElement!).opacity === '1'
      }).every(Boolean)
      if (ready) finish()
      else frame = requestAnimationFrame(check)
    }
    frame = requestAnimationFrame(check)
  })
  function stop() {
    first.disconnect()
    cancelAnimationFrame(frame)
    clearTimeout(timeout)
  }
  function finish() {
    stop()
    wallReady.value = true
  }
  if (covers.length) covers.forEach(el => first.observe(el))
  else frame = requestAnimationFrame(finish)
  onCleanup(stop)
}, { flush: 'post' })

onMounted(() => load())
watch(() => store.libraryRevision, () => load())

// 相册在别处（命令行、其他窗口）被改动后自动刷新
useAppEvents(() => load())

// ---- 入场 ----
// 每张卡片的入场状态：wait 先藏着，full 首屏完整版，short 滚入视口的简短版。没登记的卡片（之后新增的）直接静止呈现
type Enter = 'wait' | 'full' | 'short' | 'born'
const wallEl = ref<HTMLElement | null>(null)
const entering = reactive<Record<string, { state: Enter; delay: number }>>({})
let observer: IntersectionObserver | null = null
let firstBatch = true

const enterOf = (key: string) => entering[key]?.state
const enterAttrs = (key: string) => {
  const e = entering[key]
  return e ? { 'data-ekey': key, class: `enter-${e.state}`, style: { '--enter-delay': `${e.delay}ms` } } : {}
}

// 把当前所有卡片登记为“等待”（先藏着），并开始观察哪些在首屏。低动效下不登记，直接静止呈现
function planEntrance() {
  if (document.documentElement.dataset.motion === 'low' || typeof IntersectionObserver === 'undefined') return
  const keys = [
    ...yearGroups.value.flatMap((g) => g.albums.map((a) => `a${a.id}`)),
    ...emptyAlbums.value.map((a) => `a${a.id}`),
    ...(loose.value && loose.value.photoCount > 0 ? ['loose'] : []),
  ]
  for (const k of keys) entering[k] = { state: 'wait', delay: 0 }
  observer = new IntersectionObserver(onIntersect, { rootMargin: '0px 0px -40px 0px' })
}

function observeCards() {
  wallEl.value?.querySelectorAll<HTMLElement>('[data-ekey]').forEach((el) => observer?.observe(el))
}

// 进入视口的卡片：第一批（首屏）播完整版，之后滚入的播简短版；各只播一次
function onIntersect(entries: IntersectionObserverEntry[]) {
  const hits = entries
    .filter((e) => e.isIntersecting)
    .sort((a, b) => (a.target.compareDocumentPosition(b.target) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  const full = firstBatch
  firstBatch = false
  hits.forEach((e, i) => {
    const slot = entering[(e.target as HTMLElement).dataset.ekey ?? '']
    observer?.unobserve(e.target)
    if (!slot) return
    slot.state = full ? 'full' : 'short'
    slot.delay = full ? Math.min(i * 50, 360) : Math.min(i * 40, 160) // 首屏错峰 50ms、滚入 40ms，总延迟封顶，相册多时后面的不用久等
  })
}

onBeforeUnmount(() => {
  seq++
  wallRead?.abort()
  offCreated()
  offUndo()
  if (queue.length) markAlbumCreated(...queue) // 还没来得及播的留给下次回到相册墙
  observer?.disconnect()
  fxTimers.forEach((id) => clearTimeout(id))
  if (toastTimer != null) clearTimeout(toastTimer)
  fx?.cancel()
})

const thumbs = (ids: string[]) => ids.map((id) => thumbById.get(id) ?? null)

// 排序用 newestFirst：最后一天新的在前；不使用相册自己的手动排序位置

// 还拦在版面外等着播新建动画的相册不参与排版
const shown = computed(() => (held.value.size ? albums.value.filter((a) => !held.value.has(a.id)) : albums.value))
const withPhotos = computed(() => shown.value.filter((a) => a.photoCount > 0))
const emptyAlbums = computed(() => shown.value.filter((a) => a.photoCount === 0).sort((a, b) => b.id - a.id))

const yearGroups = computed(() => {
  const by = new Map<string, AlbumSummary[]>()
  for (const a of withPhotos.value) {
    const key = a.dateTo?.slice(0, 4) ?? ''
    const list = by.get(key)
    if (list) list.push(a)
    else by.set(key, [a])
  }
  return [...by.entries()]
    .sort(([x], [y]) => (x === y ? 0 : x === '' ? 1 : y === '' ? -1 : x < y ? 1 : -1)) // 年份新的在前，没有日期的最后
    .map(([key, list]) => ({ key, label: key || ui('未知日期'), albums: [...list].sort(newestFirst) }))
})

// ---- 扉页：在墙上读说明全文 ----
const readingId = ref<number | null>(null)
const readTo = ref(0) // 读到哪里：再打开同一本接着读，换相册或改了说明从头读
let lastRead = ''
const readingAlbum = computed(() => shown.value.find((a) => a.id === readingId.value && a.description?.trim()))
const readingCover = shallowRef<Photo>()
watch(() => readingAlbum.value?.coverPhotoId, async (id, _, onCleanup) => {
  readingCover.value = undefined
  if (!id) return
  let stale = false
  onCleanup(() => { stale = true })
  const [photo] = await requestPhotos([id]).catch(() => [])
  if (!stale) readingCover.value = photo
})

function openReader(album: AlbumSummary) {
  readingId.value = album.id
}

watch(() => readingAlbum.value && `${readingAlbum.value.id} ${readingAlbum.value.description}`, (key) => {
  if (!key) stopReading(false) // 相册被删或说明被清空：扉页关上，之后恢复了也不自己打开
  else if (key !== lastRead) {
    lastRead = key
    readTo.value = 0
  }
}, { flush: 'sync' })

// 焦点回到这本的「全文」，没有了就回到它的链接；整张卡片都不在了，给补到它位置上的那本，再没有就给「新建相册」
function stopReading(manual: boolean) {
  const id = readingId.value
  if (id == null) return
  const cards = Array.from(wallEl.value?.querySelectorAll<HTMLElement>('[data-fx^="card:"]') ?? [])
  const at = Math.max(cards.findIndex((c) => c.dataset.fx === `card:${id}`), 0)
  const nearest = [...cards.slice(at), ...cards.slice(0, at).reverse()]
  returnReaderFocus(() => { readingId.value = null }, () => {
    const own = cardEl(id)
    return own?.querySelector<HTMLElement>('button.read')
      ?? (own ?? nearest.find((c) => c.isConnected))?.querySelector<HTMLElement>('.go')
      ?? wallEl.value?.querySelector<HTMLElement>('.head-btn')
  }, manual)
}

const closeReader = () => stopReading(true)

function onReaderKey(e: KeyboardEvent) {
  if (!readingAlbum.value || e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing) return
  closeReader()
}

// 读的时候点导航里的「相册」：地址没变，页面不会切换，在这里关上扉页
function onNavClick(e: MouseEvent) {
  if (!readingAlbum.value || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
  if ((e.target as Element).closest('a[href="/albums"]')) closeReader()
}

onMounted(() => {
  window.addEventListener('keydown', onReaderKey)
  window.addEventListener('click', onNavClick)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onReaderKey)
  window.removeEventListener('click', onNavClick)
})

// ---- 相册菜单：右键卡片 ----
const actions = ref<InstanceType<typeof AlbumActions> | null>(null)

function openMenu(e: MouseEvent, album: AlbumSummary) {
  let x = e.clientX
  let y = e.clientY
  // 键盘唤出的菜单（Shift+F10、菜单键）没有鼠标位置：改用卡片左上角
  if (e.button === 0 && !x && !y) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    x = r.left + 16
    y = r.top + 16
  }
  actions.value?.open(album, { x, y })
}

// ---- 删除相册的销毁动画 ----
const DISSOLVE_MS = 1000 // 相纸消散
const FLIP_AT = 0.7 // 消散进行到这个比例时，后面的相册开始补位（最后一批粒子已经很淡了）

const isLow = () => document.documentElement.dataset.motion === 'low'

// 在相册墙上删除：卡片就在眼前，马上播
async function onDeleted(album: AlbumSummary) {
  dying = album
  fxStarted = true
  if (!albums.value.some((a) => a.id === album.id)) albums.value = [...albums.value, album] // 变更通知抢先刷新过了
  await nextTick()
  playDelete(album)
}

// 从相册内页回来：等整页入场播完（首屏卡片最晚约 0.85 秒落位），卡片在视口外就先滚到它
function scheduleFx(album: AlbumSummary) {
  fxStarted = true
  const card = cardEl(album.id)
  if (!card) {
    removeFromList(album.id)
    return
  }
  const r = card.getBoundingClientRect()
  let wait = 900
  if (r.top < 20 || r.bottom > window.innerHeight - 20) {
    card.scrollIntoView({ block: 'center' })
    wait = 700 // 滚入视口的卡片播简短版入场
  }
  later(() => playDelete(album), isLow() ? 0 : wait)
}

const cardEl = (id: number) => wallEl.value?.querySelector<HTMLElement>(`[data-fx="card:${id}"]`) ?? null

// 从列表里拿掉这本相册，已有的卡片补位
function removeFromList(id: number) {
  dying = null
  albums.value = albums.value.filter((a) => a.id !== id)
}

async function playDelete(album: AlbumSummary) {
  const card = cardEl(album.id)
  const root = wallEl.value
  const stack = card?.querySelector<HTMLElement>('.stack')
  if (!card || !root || !stack) {
    removeFromList(album.id)
    return
  }
  if (isLow()) {
    // 低动效：不播粒子，卡片淡出，后面的相册直接到位
    const a = card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'linear', fill: 'forwards' })
    await a.finished.catch(() => undefined)
    removeFromList(album.id)
    return
  }
  // 标题和日期先轻轻淡出、略微上浮；相纸交给粒子
  card.querySelector('.txt')?.animate(
    [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px)' }],
    { duration: DISSOLVE_MS * 0.4, easing: 'ease-out', fill: 'forwards' },
  )
  fx = dissolveStack(stack, DISSOLVE_MS)
  const handle = fx
  await new Promise<void>((res) => later(res, DISSOLVE_MS * FLIP_AT))
  // 补位：记下旧位置，拿掉这本相册，再让后面的相册从旧位置滑过来
  const before = snapshotRects(root)
  removeFromList(album.id)
  await nextTick()
  playFlip(root, before, { duration: 520, stagger: 18, maxStagger: 160 })
  await handle.done
  if (fx === handle) fx = null
  kick() // 销毁播完了，之前排着队的新建可以播了
}

// ---- 新建相册的让位与落下 ----
const NEW_LEAD = 320 // 让位滑动开始多久后相纸开始落（滑动用的是减速曲线，这时格子已经基本空出来）
const NEW_STAGGER = 220 // 一次新建多本时，每本落下的间隔
const NEW_MAX_STAGGER = 880

// 现在能不能播：整页入场播完、没有销毁动画、没有别的新建在播。
// 建议面板开着也照播：背后的墙立刻动起来，面板不受打断
function kick() {
  if (!gateOpen || playing || undoPlaying || dying || fx || !queue.length || !loaded.value || !wallEl.value) return
  playNew()
}

const sleep = (ms: number) => new Promise<void>((res) => later(res, ms))

// 平滑滚动结束（scrollend），没有这个事件或没滚动成时 1.2 秒后兜底
function scrollEnd(el: HTMLElement) {
  return new Promise<void>((res) => {
    let done = false
    const fin = () => {
      if (done) return
      done = true
      el.removeEventListener('scrollend', fin)
      res()
    }
    el.addEventListener('scrollend', fin)
    later(fin, 1200)
  })
}

async function playNew() {
  playing = true
  try {
    const ids = queue.filter((id) => albums.value.some((a) => a.id === id))
    queue = []
    const root = wallEl.value
    if (!root || !ids.length) {
      held.value = new Set()
      return
    }
    const low = isLow()
    // 记下旧位置（此时新相册还没进版面），再放它们进来；它们先藏着，占好格子
    const before = snapshotRects(root)
    const scroller = scrollerOf(root) // 相册墙是外壳在滚动，不是 window
    const y0 = scroller.scrollTop
    const smooth = !mountBatch && !low
    mountBatch = false
    for (const id of ids) entering[`a${id}`] = { state: low ? 'born' : 'wait', delay: 0 }
    held.value = new Set([...held.value].filter((id) => !ids.includes(id)))
    await nextTick()

    const cards = ids
      .map((id) => ({ id, el: cardEl(id) }))
      .filter((c): c is { id: number; el: HTMLElement } => !!c.el)
      .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    if (!cards.length) return

    // 排在最前的新相册不在视口里就先滚过去
    const r = cards[0].el.getBoundingClientRect()
    let scrolled: Promise<void> | undefined
    if (r.top < 20 || r.bottom > window.innerHeight - 20) {
      if (smooth) {
        // 墙已经在眼前（比如建议面板开着、背后的墙）：平滑滚过去，其间让位的相册先停在旧位置，到位后再滑开。
        // FLIP 量的是版面位移，和滚动无关，所以现在就可以量，不用等滚完
        const top = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, y0 + r.top + r.height / 2 - window.innerHeight / 2))
        if (Math.abs(top - y0) > 2) {
          scroller.scrollTo({ top, behavior: 'smooth' })
          scrolled = scrollEnd(scroller)
        }
      } else {
        // 刚挂载：直接跳到位。滚动让所有元素的旧位置一起平移，要同步修正，免得 FLIP 起点算错
        cards[0].el.scrollIntoView({ block: 'center', behavior: 'instant' })
        const dy = scroller.scrollTop - y0
        if (dy) for (const v of before.values()) v.y -= dy
      }
    }

    // 滚完仍在视口外的新相册不播，悄悄在位
    const inView = (el: HTMLElement) => {
      const b = el.getBoundingClientRect()
      return b.bottom > 0 && b.top < window.innerHeight
    }
    if (low) {
      // 低动效：已经在位，只淡入（卡片自己的 fade）
      for (const c of cards) if (!inView(c.el)) delete entering[`a${c.id}`]
      return
    }

    const flip = playFlip(root, before, { duration: 520, stagger: 18, maxStagger: 160, hold: scrolled })
    await scrolled
    const play = cards.filter((c) => inView(c.el))
    for (const c of cards) if (!play.includes(c)) delete entering[`a${c.id}`]
    await sleep(NEW_LEAD)
    play.forEach((c, i) => (entering[`a${c.id}`] = { state: 'born', delay: Math.min(i * NEW_STAGGER, NEW_MAX_STAGGER) }))
    await flip
  } finally {
    playing = false
    kick()
  }
}

// ---- 撤销收入：刚建的相册收缩淡出，周围的相册再滑过来补位（和新建的让位、落下相反）----
const UNDO_MS = 360 // 一本相册收缩淡出的时长
const UNDO_STAGGER = 70 // 一次撤销多本时依次消失的间隔
const undoing = new Map<number, AlbumSummary>() // 正在撤销的相册：版面里先留着，播完再拿掉
let undoPlaying = false

function onUndoEvent(e: AlbumUndoEvent) {
  if (e.type === 'begin') {
    for (const id of e.ids) {
      const a = albums.value.find((x) => x.id === id)
      if (a) undoing.set(id, a)
    }
  } else if (e.type === 'fail') {
    for (const id of e.ids) undoing.delete(id)
    load()
  } else {
    playUndo(e.ids)
  }
}

async function playUndo(ids: number[]) {
  undoPlaying = true
  try {
    // 还没来得及播的新建动画作废：这几本从来没出现过
    queue = queue.filter((id) => !ids.includes(id))
    // 新建动画还在播时卡片正忙，等它播完
    while (playing || fx) await sleep(80)
    const root = wallEl.value
    const gone = () => {
      for (const id of ids) undoing.delete(id)
      held.value = new Set([...held.value].filter((id) => !ids.includes(id)))
      albums.value = albums.value.filter((a) => !ids.includes(a.id))
    }
    // 只给视口里看得见的卡片播动画；不在视口里的悄悄拿掉，不为了动画去滚动相册墙
    const visible = ids
      .map((id) => cardEl(id))
      .filter((el): el is HTMLElement => {
        if (!el) return false
        const b = el.getBoundingClientRect()
        return b.bottom > 0 && b.top < window.innerHeight
      })
    if (!root || isLow() || !visible.length) {
      gone() // 低动效：直接到位
      return
    }
    const outs = visible.map((el, i) =>
      el.animate(
        [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'scale(0.86)' },
        ],
        { duration: UNDO_MS, delay: Math.min(i * UNDO_STAGGER, 280), easing: 'cubic-bezier(0.55, 0.05, 0.85, 0.45)', fill: 'both' },
      ),
    )
    await Promise.all(outs.map((a) => a.finished.catch(() => undefined)))
    // 补位：记下旧位置，拿掉这几本，周围的相册再从旧位置滑过来（同删除相册的补位）
    const before = snapshotRects(root)
    gone()
    await nextTick()
    await playFlip(root, before, { duration: 520, stagger: 18, maxStagger: 160 })
  } finally {
    undoPlaying = false
    kick()
  }
}

// 拆分要在相册内页里选照片：进入这本相册，并直接切到选择状态
function onSplit(album: AlbumSummary) {
  router.push({ path: `/albums/${album.id}`, query: { split: '1' } })
}

// 「新建相册」弹窗与创建完成提示
const createOpen = ref(false)
const toast = ref<{ id: number; text: string; albumId?: number } | null>(null)
let toastTimer: number | null = null
let toastId = 0

function onCreated(album: AlbumSummary) {
  createOpen.value = false
  if (toastTimer != null) clearTimeout(toastTimer)
  toast.value = { id: ++toastId, text: ui('已新建「{0}」', album.name), albumId: album.id }
  toastTimer = window.setTimeout(() => (toast.value = null), 6000)
}

// 「建议」面板与入口上的条数
const sugOpen = ref(false)
const sug = ref({ count: 0, hasNew: false, loaded: false })
const suggestTip = computed(() => {
  if (!sug.value.loaded) return ui('自动找到的经历')
  if (!sug.value.count) return ui('暂时没有新的经历')
  return ui('发现 {0} 次经历{1}', sug.value.count, sug.value.hasNew ? ui('，有新的') : '')
})

const summary = computed(() => {
  const parts: string[] = []
  if (shown.value.length) parts.push(ui('{0} 本相册', shown.value.length))
  if (loose.value && loose.value.photoCount > 0) parts.push(ui('散页 {0} 张', loose.value.photoCount))
  return parts.join(' · ')
})

useFirstPage(() => loaded.value || !!error.value)
</script>

<style scoped>
.wall {
  --card-paper: #fbf9f5;
  --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.06), 0 8px 24px rgba(0, 0, 0, 0.08);

  box-sizing: border-box;
  max-width: var(--page-max); /* 和相册内页抬头共用同一套容器宽度，见 styles.css */
  margin: 0 auto;
  padding: 24px var(--page-pad) 80px;
}

:global(.dark .wall) {
  --card-paper: #181816;
  --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.5);
}

.head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 18px;
  padding: 0 0 12px;
}

.head h1 {
  margin: 0;
  font-weight: 600;
  font-size: 30px;
  color: var(--p-text);
}

.head p {
  margin: 0;
  font-size: 13px;
  color: var(--p-muted);
}

.head-spacer {
  flex: 1;
}

.head-actions {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

/* 「新建相册」与「建议」入口：轻量圆角胶囊文字按钮 */
.head-btn,
.suggest {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 0 14px;
  font-size: 15px;
  color: var(--p-text);
  background: transparent;
  border: 1px solid var(--p-line);
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s, background-color 0.15s;
}

.suggest {
  padding: 0 12px 0 14px;
}

.head-btn:hover,
.suggest:hover {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.head-btn:focus-visible,
.suggest:focus-visible {
  outline: 2px solid var(--p-muted);
  outline-offset: 2px;
}

.suggest-n {
  min-width: 20px;
  padding: 0 6px;
  font-size: 12px;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
  background: color-mix(in srgb, var(--p-line) 60%, transparent);
  border-radius: 999px;
}

.suggest.has-new .suggest-n {
  color: #fffaf0;
  background: #b88a2c;
}

:global(.dark .suggest.has-new .suggest-n) {
  color: #1a1610;
  background: #d6ae62;
}

html[data-motion='low'] .head-btn,
html[data-motion='low'] .suggest {
  transition: none;
}

/* ---- 创建完成提示（可点击「去看看」） ---- */
.wall-toast {
  position: fixed;
  left: 50%;
  bottom: 36px;
  z-index: 50;
  transform: translateX(-50%);
  width: max-content;
  max-width: calc(100vw - 40px);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 18px;
  font-size: 14px;
  color: var(--p-text);
  background: var(--sg-panel);
  border: 1px solid var(--sg-accent);
  border-radius: 999px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.18);
}

html.dark .wall-toast {
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55);
}

.wall-toast-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wall-toast-link {
  color: var(--sg-accent);
  text-decoration: none;
  white-space: nowrap;
}

.wall-toast-link:hover {
  text-decoration: underline;
}

.wall-toast-link:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
  border-radius: 2px;
}

.wall-toast-fade-enter-active,
.wall-toast-fade-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.wall-toast-fade-enter-from,
.wall-toast-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

html[data-motion='low'] .wall-toast-fade-enter-active,
html[data-motion='low'] .wall-toast-fade-leave-active {
  transition: none;
}

.note {
  margin: 40px 0;
  font-size: 14px;
  color: var(--p-muted);
}

.note.is-error {
  color: var(--ui-error, #e5484d);
}

/* ---- 还没有相册 ---- */
.intro {
  margin: 28px 0 8px;
  padding: 28px 0 8px;
  border-top: 1px solid var(--p-line);
  max-width: 640px;
}

.intro-title {
  margin: 0 0 10px;
  font-size: 22px;
  font-weight: 600;
  color: var(--p-text);
}

.intro-text {
  margin: 8px 0;
  font-size: 13px;
  line-height: 1.8;
  color: var(--p-muted);
}

/* ---- 年份分段 ---- */
.sec {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 0 40px;
}

.label {
  position: sticky;
  top: 0;
  align-self: start;
  padding-top: 24px;
  font-size: 44px;
  font-weight: 600;
  color: var(--p-muted);
  opacity: 0.5;
}

.label.minor {
  font-size: 28px;
}

.row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 48px 40px;
  padding: 36px 0 40px;
  border-top: 1px solid var(--p-line);
}

/* ---- 相册卡片 ---- */
.card {
  position: relative;
  display: block;
  color: inherit;
  text-decoration: none;
  cursor: pointer;
  outline: none;
}

/* 相册链接铺满整张卡片。相纸和文字不接收指针，点哪里都落到链接上，只有说明里的「全文」自己接收。
   不靠抬高层级区分：入场动画播放时 .txt 自成一层，里面的按钮抬不过链接 */
.go {
  position: absolute;
  inset: 0;
  outline: none;
}

.go ~ * {
  pointer-events: none;
}

.go:focus-visible ~ .txt {
  outline: 2px solid var(--p-muted);
  outline-offset: 2px;
  border-radius: 2px;
}

.txt {
  padding: 6px 2px 0;
}

/* ---- 入场：标题和日期跟着整叠落位柔和淡入、微微上移（相纸的部分见 AlbumStack） ----
   只写起点，播完回到静止样式；等待时先藏着 */
.card.enter-wait .txt {
  opacity: 0;
}

/* 与 AlbumStack 的整叠落位同一时刻结束（延迟 + 时长 = 整段入场时长） */
.card.enter-full .txt {
  animation: txt-in 330ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
  animation-delay: calc(var(--enter-delay, 0ms) + 150ms);
}

.card.enter-short .txt {
  animation: txt-in 260ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
  animation-delay: calc(var(--enter-delay, 0ms) + 80ms);
}

/* 新建相册：标题和日期最后出现，等最上面一张相纸落稳之后（封面 320ms 起落、680ms 落地，见 AlbumStack） */
.card.enter-born .txt {
  animation: txt-in 380ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
  animation-delay: calc(var(--enter-delay, 0ms) + 1000ms);
}

@keyframes txt-in {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
}

html[data-motion='low'] .card .txt {
  animation: none;
  opacity: 1;
}

/* 低动效：新建的相册不让位也不落下，整张卡片只淡入 */
html[data-motion='low'] .card.enter-born {
  animation: born-fade 240ms linear backwards;
}

@keyframes born-fade {
  from {
    opacity: 0;
  }
}

.name {
  margin: 0 0 2px;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--p-text);
}

.meta {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--p-muted);
}

.count {
  font-variant-numeric: tabular-nums;
}

/* ---- 窄屏：年份移到这一段上方，卡片列更窄 ---- */
@media (max-width: 720px) {
  .wall {
    padding-top: 16px;
    padding-bottom: 60px;
  }
  .sec {
    grid-template-columns: minmax(0, 1fr);
  }
  .label {
    position: static;
    padding: 28px 0 0;
    font-size: 34px;
    border-top: 1px solid var(--p-line);
  }
  .label.minor {
    font-size: 24px;
  }
  .row {
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 36px 28px;
    padding: 12px 0 28px;
    border-top: none;
  }
}
</style>
