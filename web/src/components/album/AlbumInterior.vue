<template>
  <div class="album" :class="{ leaving }">
    <!-- 相册抬头：顶栏下方独立一行。最左是「← 相册」回相册墙，右侧是「排布」和「筛选」 -->
    <header class="album-head" :inert="reading">
      <button v-if="fromGallery" type="button" class="back-link" :aria-label="ui('返回画廊')" @click="router.back()">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>
        <span>{{ ui('画廊') }}</span>
      </button>
      <RouterLink v-else to="/albums" class="back-link" :aria-label="ui('返回相册墙')">
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>
        <span>{{ ui('相册') }}</span>
      </RouterLink>
      <div class="head-main">
        <h1 ref="titleEl" class="album-title" tabindex="-1">{{ title }}</h1>
        <AlbumDescription v-if="!splitting && album?.description?.trim()" :key="album.id"
          ref="description" :open="reading" @update:open="$event ? (reading = true) : stopReading(false)" :text="album.description" />
        <!-- 拆分的选择状态：已选张数、两个动作和退出。Esc 也能退出 -->
        <div v-if="splitting" class="split-bar" role="toolbar" :aria-label="ui('拆分相册')">
          <p class="split-count" aria-live="polite">{{ ui('拆分 · 已选') }} <b>{{ pickedCount }}</b> {{ photoUnit(pickedCount) }}</p>
          <span class="tip-host" v-tooltip="pickedCount ? '' : ui('先在下面勾选要拆出去的照片')">
            <button type="button" class="tool-btn" :disabled="!pickedCount" @click="openSplit('move')">{{ ui('移到相册…') }}</button>
          </span>
          <span class="tip-host" v-tooltip="pickedCount ? '' : ui('先在下面勾选要拆出去的照片')">
            <button type="button" class="tool-btn" :disabled="!pickedCount" @click="openSplit('copy')">{{ ui('复制到相册…') }}</button>
          </span>
          <button type="button" class="tool-btn" @click="exitSplit">{{ ui('取消') }}</button>
        </div>
      </div>
      <div class="head-tools">
        <button v-if="album && album.manualRemovedCount > 0 && !splitting" ref="removedBtn" type="button"
          class="tool-btn" :aria-expanded="removedOpen" :aria-label="ui('查看已移出的照片')" @click="removedOpen = true">
          {{ ui('已移出 {0} 张', album.manualRemovedCount) }}
        </button>
        <AlbumText v-if="album" v-show="!splitting" :key="album.id" ref="textSearch" :album-id="album.id" :title="title" @result="showText" />
        <AlbumLayoutMenu v-model="layoutMode" />
        <AlbumFilterPopover v-model="filter" :photos="photos" :facets="facets" :active-n="activeN" :matched="matchedCount"
          :total="photos.length" @clear="clearFilter" />
        <!-- 相册菜单（相册设置、删除相册）：只有真正的相册才有，预览页和散页没有 -->
        <button v-if="album" ref="moreBtn" type="button" class="more-btn" aria-haspopup="menu" :aria-label="ui('更多操作')" @click="openMenu">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.5" cy="10" r="1.4" /><circle cx="10" cy="10" r="1.4" /><circle cx="15.5" cy="10" r="1.4" /></svg>
        </button>
      </div>
    </header>

    <AlbumActions v-if="album" ref="actions" @deleted="emit('deleted', $event)" @split="startSplit" />

    <!-- 拆分：选目标（新相册或已有的相册）后确认 -->
    <AlbumSplitDialog v-if="splitAction && album" :album="album" :ids="pickedIds" :action="splitAction" :total="photos.length"
      @close="splitAction = null" @done="onSplitDone" />

    <!-- 按次查看并撤销移出或移动 -->
    <AlbumRemovedDrawer v-if="removedOpen && album" :album="album" @close="removedOpen = false" @undone="onUndone" />

    <AlbumToast :notice="notice" variant="album" />

    <!-- 全貌画布：看图时也不卸载，查看器盖在上面，退出后画布还在原处 -->
    <AlbumCanvas v-if="!finding && clusters.length" ref="canvasRef" class="canvas-layer" :inert="reading" :clusters="clusters" :only-edited="onlyEdited" :mode="layoutMode"
      :selecting="splitting" :selected="picked" @open="openPhoto" @pick="onPick" @pick-group="togglePickGroup" />

    <!-- 画布顶部渐隐：照片平移到抬头和导航下面时不和文字叠在一起 -->
    <div class="top-fade" aria-hidden="true"></div>

    <!-- 当前筛选下没有照片 -->
    <div v-if="finding" class="empty" role="status">{{ ui('读取中…') }}</div>
    <div v-else-if="!clusters.length" class="empty" :inert="reading">
      <template v-if="photos.length">
        <p v-if="textIds && !textIds.size" class="empty-title">{{ incomplete === null ? ui('这本相册未加入文字搜索') : incomplete ? ui('已识别的文字中没有匹配项，部分照片尚未识别') : ui('没有匹配的照片文字') }}</p>
        <p v-else class="empty-title">{{ activeN === 1 && onlyEdited ? ui('这本相册还没有成片') : ui('没有符合筛选的照片') }}</p>
        <div class="empty-actions">
          <button type="button" class="text-btn" @click="clearFilter">{{ ui('清空筛选') }}</button>
        </div>
      </template>
      <p v-else class="empty-title">{{ ui('这本相册还是空的') }}</p>
    </div>

    <!-- 扉页：说明的全文盖住抬头和画布，下面的都停用，关上后原样露出来 -->
    <AlbumReader v-if="reading && album?.description" :key="album.id" v-model:progress="readTo" :album="album" :title="title"
      :text="album.description" :photo="coverPhoto" @close="closeReader" />

    <!-- 看大图：通用查看器，底部换成带齿孔和组间分隔的胶片条（按天排布时是换天日期，其余是分组简称） -->
    <PhotoViewer v-model:photo-id="viewerId" :text-query="textQuery" :photos="viewerPhotos" :open-from="openFrom" @exit="onViewerExit">
      <template #filmstrip="{ index, select }">
        <FilmReel :items="reelItems" :index="index" @select="select" />
      </template>
    </PhotoViewer>
  </div>
</template>

<script setup lang="ts">
import { ui, photoUnit, isEnglish } from '../../composables/uiText'
/**
 * 相册内页：全貌画布把照片分团排开（默认按天，也可按时段 / 地点 / 镜头 / 焦段），
 * 可按相机、镜头、焦段、地点、时间做纯前端的精细筛选；点照片在通用查看器里看大图（胶片条换成相册的齿孔胶片）。
 * 只接收一组照片，不关心它们从哪来（相册接口、预览页按日期取的一段都可以）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { picksWindow } from '../../composables/settingsControl'
import { RouterLink, onBeforeRouteLeave, useRouter } from 'vue-router'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { undoAlbumMove, type AlbumSummary, type SplitResult } from '../../utils/albumsApi'
import AlbumText from '../ocr/AlbumText.vue'
import { takeAlbumSearch } from '../ocr/gallerySearch'
import AlbumActions from './AlbumActions.vue'
import AlbumCanvas from './AlbumCanvas.vue'
import AlbumDescription from './AlbumDescription.vue'
import AlbumFilterPopover from './AlbumFilterPopover.vue'
import AlbumLayoutMenu from './AlbumLayoutMenu.vue'
import AlbumReader from './AlbumReader.vue'
import AlbumRemovedDrawer from './AlbumRemovedDrawer.vue'
import AlbumSplitDialog from './AlbumSplitDialog.vue'
import AlbumToast from './AlbumToast.vue'
import type { LayoutMode } from './types'
import FilmReel from '../portfolio/FilmReel.vue'
import PhotoViewer from '../gallery/PhotoViewer.vue'
import { groupAlbumClusters } from '../../utils/albumDays'
import { activeCount, applyFilter, computeFacets, emptyFilter, pruneFilter } from '../../utils/albumFilter'
import { useViewerExit } from '../../composables/viewerExit'
import { useMotion } from '../../composables/motion'
import { returnReaderFocus } from '../../composables/readerFocus'
import { useNotice } from '../../composables/useNotice'

const props = defineProps<{
  photos: Photo[]
  title: string
  /** 这是哪本相册；有了才显示抬头的「⋯」菜单（预览页、散页没有） */
  album?: AlbumSummary | null
  /** 进入页面时就切到拆分的选择状态（从相册墙的菜单选「拆分」过来） */
  startSplit?: boolean
}>()
const emit = defineEmits<{ (e: 'deleted', album: AlbumSummary): void }>()

// ---- 相册菜单：抬头的「⋯」 ----
const actions = ref<InstanceType<typeof AlbumActions> | null>(null)
const moreBtn = ref<HTMLElement | null>(null)

function openMenu() {
  const r = moreBtn.value?.getBoundingClientRect()
  if (!r || !props.album) return
  actions.value?.open(props.album, { x: r.right, y: r.bottom + 8, align: 'right' })
}

// ---- 拆分：选择状态 ----
// 进入后点照片或「选这一团」勾选；勾选只算当前看得到的照片（被筛选藏起来的不会被带走）；Esc 或「取消」退出（Esc 的层次见 onEscape）
const splitting = ref(false)
const picked = ref<ReadonlySet<string>>(new Set())
const splitAction = ref<'move' | 'copy' | null>(null)
const { notice, notify, clear } = useNotice()

function startSplit() {
  anchorId = null
  if (splitting.value || !props.album || !props.photos.length) return
  picked.value = new Set()
  splitting.value = true
}

function exitSplit() {
  anchorId = null
  splitting.value = false
  splitAction.value = null
  picked.value = new Set()
}

// 点一张：勾选 / 取消；按着 Shift 点另一张：把上一次点的那张到这一张之间（按当前排布的先后）整段设成和上一次点的那张一样的状态
let anchorId: string | null = null

function onPick(id: string, range: boolean) {
  const next = new Set(picked.value)
  const order = orderIds.value
  const from = range && anchorId ? order.indexOf(anchorId) : -1
  const to = order.indexOf(id)
  if (from >= 0 && to >= 0) {
    const on = next.has(anchorId as string)
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
      if (on) next.add(order[i])
      else next.delete(order[i])
    }
  } else if (!next.delete(id)) next.add(id)
  picked.value = next
  anchorId = id
}

function togglePickGroup(key: string) {
  const c = clusters.value.find((x) => x.key === key)
  if (!c) return
  const next = new Set(picked.value)
  if (c.photos.every((p) => next.has(p.id))) for (const p of c.photos) next.delete(p.id)
  else for (const p of c.photos) next.add(p.id)
  picked.value = next
}

// 实际要拆出去的：勾选过、且此刻在画布上看得到的照片
const orderIds = computed(() => clusters.value.flatMap((c) => c.photos.map((p) => p.id)))
const pickedIds = computed(() => clusters.value.flatMap((c) => c.photos.filter((p) => picked.value.has(p.id)).map((p) => p.id)))
const pickedCount = computed(() => pickedIds.value.length)

function openSplit(action: 'move' | 'copy') {
  if (pickedCount.value) splitAction.value = action
}

function onSplitDone(source: number, action: 'move' | 'copy', result: SplitResult) {
  if (source !== props.album?.id) return
  exitSplit()
  const { album, changed, created, undo } = result
  const text = ui('已把 {0} 张照片{1}{2}「{3}」', changed,
    isEnglish.value ? action === 'move' ? 'Moved' : 'Copied' : action === 'move' ? '移到' : '复制到',
    created ? isEnglish.value ? 'new album ' : '新相册' : '', album.name)
  if (action !== 'move' || !undo) return notify(text)
  notify(text, false, {
    label: ui('撤销'),
    async run() {
      // 提示淡出时仍可能收到点击。只响应当前这一条，晚到的结果也不盖掉下一次操作。
      if (notice.value?.id !== id) return
      clear()
      try {
        const { restored, skipped, returnedIds } = await undoAlbumMove(source, undo)
        if (!notice.value && source === props.album?.id) {
          onUndone(skipped ? ui('已撤销 {0} 张，跳过 {1} 张。', restored, skipped) : ui('已撤销移动 {0} 张照片', restored), returnedIds)
        }
      } catch (e) {
        if (!notice.value && source === props.album?.id) notify(ui('撤销失败：{0}', (e as Error).message), true)
      }
    },
  })
  const id = notice.value!.id
}

// ---- 仅给实际回到当前相册的照片短暂描边 ----
const removedOpen = ref(false)
const removedBtn = ref<HTMLElement | null>(null)
let pendingPulse = new Set<string>()
let pendingPulseTimer = 0

function clearPendingPulse() {
  clearTimeout(pendingPulseTimer)
  pendingPulseTimer = 0
  pendingPulse = new Set()
}

function onUndone(text: string, returnIds: string[]) {
  notify(text)
  clearPendingPulse()
  if (returnIds.length) {
    pendingPulse = new Set(returnIds)
    pendingPulseTimer = window.setTimeout(clearPendingPulse, 6000)
    tryPulseRestored()
  }
}

function tryPulseRestored() {
  if (!pendingPulse.size) return
  const pending = pendingPulse
  const present = props.photos.filter((p) => pending.has(p.id)).map((p) => p.id)
  if (!present.length) return
  nextTick(() => {
    requestAnimationFrame(() => {
      if (pending !== pendingPulse) return
      canvasRef.value?.pulsePhotos(present)
      for (const id of present) pendingPulse.delete(id)
      if (!pendingPulse.size) clearPendingPulse()
    })
  })
}

watch(() => props.photos, () => {
  if (pendingPulse.size) tryPulseRestored()
})

watch(() => props.album?.id, () => {
  showText('', null, false)
  clear()
  removedOpen.value = false
  clearPendingPulse()
})

// ---- 扉页：读说明全文 ----
const description = ref<InstanceType<typeof AlbumDescription> | null>(null)
const titleEl = ref<HTMLElement | null>(null)
const reading = ref(false)
const readTo = ref(0) // 读到哪里：看完照片再打开时接着读，换相册或改了说明从头读
const coverPhoto = computed(() => props.photos.find((p) => p.id === props.album?.coverPhotoId))

watch(() => [props.album?.id, props.album?.description], ([id], [oldId]) => {
  readTo.value = 0
  if (id !== oldId || !props.album?.description?.trim()) stopReading(false)
})

// 焦点回到「全文」；说明改短、清空或窗口变宽后它已经不在，就回到标题
function stopReading(manual: boolean) {
  if (!reading.value) return
  returnReaderFocus(() => { reading.value = false }, () => description.value?.trigger ?? titleEl.value, manual)
}

const closeReader = () => stopReading(true)

// Esc 一层一层关：菜单、对话框、弹层各自在捕获阶段先处理并拦下 Esc；查看器开着时 Esc 归它（它会依次还原缩放、关闭）。
// 再关上扉页或退出拆分，最后才回到来处。
const router = useRouter()
const store = usePhotosStore()
let initialQuery = takeAlbumSearch(router.currentRoute.value, store)
const fromGallery = initialQuery !== undefined
const finding = ref(!!initialQuery?.trim())

function onEscape(e: KeyboardEvent) {
  if (picksWindow.value) return
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing || viewerId.value) return
  // 焦点在输入框里：Esc 只让它失焦，不退出选择也不退页
  const t = e.target as HTMLElement | null
  if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) {
    t.blur()
    return
  }
  if (reading.value) closeReader()
  else if (splitting.value) exitSplit()
  else if (fromGallery) router.back()
  else router.push('/albums')
}

onMounted(() => {
  window.addEventListener('keydown', onEscape)
  if (initialQuery !== undefined) {
    textSearch.value?.openWith(initialQuery)
    initialQuery = undefined
  }
  if (props.startSplit) startSplit()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onEscape)
  clearPendingPulse()
})

// ---- 筛选（含「只看成片」）与排布：只管这次查看，不改相册成员，也不记住；切换相册（页面重新挂载）时回到默认 ----
const filter = ref(emptyFilter())
const onlyEdited = computed(() => filter.value.onlyEdited)
const layoutMode = ref<LayoutMode>('day')
const facets = computed(() => computeFacets(props.photos))
const activeN = computed(() => activeCount(filter.value))

// 相册内容变了（照片被移出、地点被改）后，去掉已经不存在的已选项
watch(facets, (f) => { filter.value = pruneFilter(filter.value, f) })

const textSearch = ref<InstanceType<typeof AlbumText> | null>(null)
const textQuery = ref('')
const textIds = ref<Set<string> | null>(null)
const incomplete = ref<boolean | null>(false)
function showText(query: string, ids: Set<string> | null, partial: boolean | null) {
  finding.value = false
  textQuery.value = query
  textIds.value = ids
  incomplete.value = partial
}

function clearFilter() {
  textSearch.value?.reset()
  showText('', null, false)
  filter.value = emptyFilter()
}

const filtered = computed(() => {
  const ids = textIds.value
  return applyFilter(ids ? props.photos.filter(p => ids.has(p.id)) : props.photos, filter.value)
})
const clusters = computed(() => groupAlbumClusters(filtered.value, layoutMode.value, onlyEdited.value))
const matchedCount = computed(() => clusters.value.reduce((n, c) => n + c.photos.length, 0))
// ---- 看大图 ----
// 打开时把当前筛选与排布下的顺序记下来，看图期间列表固定：在查看器里取消成片、移出相册，
// 这一张也不会从胶片条里消失，退出后画布再按最新数据排
interface ReelEntry { photo: Photo; title: string; divider?: string }
const viewerId = ref<string | null>(null)
const entries = ref<ReelEntry[]>([])
const openFrom = ref<{ x: number; y: number; w: number; h: number } | null>(null)

function snapshot(): ReelEntry[] {
  const out: ReelEntry[] = []
  clusters.value.forEach((c, ci) => c.photos.forEach((p, i) => {
    out.push({ photo: p, title: c.title, divider: ci > 0 && i === 0 ? c.tag : undefined })
  }))
  return out
}

// 照片对象以最新数据为准（如修改了地点），已不在本相册的沿用打开时的那份；照片库里已经没有的（图库被移除）去掉
const byId = computed(() => new Map(props.photos.map((p) => [p.id, p])))
const liveEntries = computed(() => {
  const inLibrary = new Set(store.items.map((p) => p.id))
  return entries.value.filter((e) => inLibrary.has(e.photo.id))
})
const viewerPhotos = computed(() => liveEntries.value.map((e) => byId.value.get(e.photo.id) ?? e.photo))

// 胶片栏：每组第一张前加竖排的分隔（第一组不加）：按天是月.日，其余是简短的分组名
const reelItems = computed(() => liveEntries.value.map((e, i) => {
  const p = viewerPhotos.value[i]
  return {
    id: p.id,
    thumb: p.thumbnailUrl,
    label: `${e.title} ${p.locationName || ''}`.trim(),
    divider: e.divider,
  }
}))

function openPhoto(id: string, rect: { x: number; y: number; w: number; h: number } | null) {
  entries.value = snapshot()
  openFrom.value = rect
  viewerId.value = id
}

// ---- 退出看图：按设置定位到最后看的那张，或留在原处 ----
const canvasRef = ref<InstanceType<typeof AlbumCanvas> | null>(null)
const { albumExitBehavior } = useViewerExit()

function onViewerExit(lastId: string) {
  if (albumExitBehavior.value !== 'follow') return
  // 等查看器开始淡出再移动画布，动画在它下面进行
  requestAnimationFrame(() => canvasRef.value?.focusPhoto(lastId))
}

watch(viewerId, (id) => {
  if (id) return
  entries.value = []
  openFrom.value = null
})

// ---- 进出相册页的过渡：只保留透明度和轻微缩放（去掉 filter: blur 减少整层合成开销）；低动效时直接切换 ----
const { isLow } = useMotion()
const leaving = ref(false)
const LEAVE_MS = 220
onBeforeRouteLeave(() => {
  if (viewerId.value || isLow.value || leaving.value) return true
  leaving.value = true
  return new Promise<boolean>((resolve) => setTimeout(() => resolve(true), LEAVE_MS))
})
</script>

<style scoped>
.album {
  /* 抬头的上下沿：顶栏高 76px，抬头紧贴在它下方。画布渐隐、小地图、单幅页留白、适应视图都以下沿为准 */
  --album-head-top: 76px;
  --album-head-bottom: 124px; /* AlbumCanvas 也读它，算适应视图的顶部留白；只写纯 px 值 */
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  animation: album-focus-in 0.5s cubic-bezier(0.2, 0.7, 0.2, 1) both;
}

/* 进入时从略放大淡入；离开时略缩小淡出（不做模糊以保持合成轻量） */
@keyframes album-focus-in {
  from { opacity: 0; transform: scale(1.025); }
  to { opacity: 1; transform: none; }
}

.album.leaving {
  animation: album-focus-out 0.22s ease-in both;
  pointer-events: none;
}

@keyframes album-focus-out {
  from { opacity: 1; transform: none; }
  to { opacity: 0; transform: scale(0.985); }
}

.canvas-layer {
  position: absolute;
  inset: 0;
}

.top-fade {
  position: absolute;
  z-index: 4;
  top: 0;
  left: 0;
  right: 0;
  height: calc(var(--album-head-bottom) + 28px);
  background: linear-gradient(var(--p-bg) var(--album-head-bottom), transparent);
  pointer-events: none;
}

/* ---- 拆分的选择状态：抬头里摘要的位置换成已选张数和操作 ---- */
.split-bar {
  flex: none;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.split-count {
  margin: 0 6px 0 0;
  min-width: 8.6em; /* 够放三位数的张数：数字变多时后面的按钮不跟着挪 */
  font-size: 14px;
  white-space: nowrap;
  color: var(--p-text);
}

.split-count b {
  font-family: var(--font-mono);
  font-weight: 600;
}

.tool-btn {
  height: 32px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--p-line);
  border-radius: 16px;
  background: transparent;
  color: var(--p-text);
  font-family: var(--font-kaiti);
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.tool-btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--p-text) 40%, transparent);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.tool-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.tool-btn:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 1px;
}

/* ---- 抬头 ---- */
.album-head {
  position: absolute;
  z-index: 5;
  top: var(--album-head-top);
  /* 和相册墙内容区同宽同对齐（styles.css 的 --page-inset），分隔线也随之收短 */
  left: var(--page-inset);
  right: calc(var(--page-inset) + var(--scrollbar-w));
  box-sizing: border-box;
  height: calc(var(--album-head-bottom) - var(--album-head-top));
  display: flex;
  align-items: center;
  gap: 24px;
  border-bottom: 1px solid var(--p-line);
}

/* 最左的「← 相册」：箭头 + 文字的返回链接，可点区域高 32px；左移 6px 让箭头和下面的分隔线左端对齐 */
button.back-link { background: transparent; border: 0; font-family: inherit; }
.back-link {
  flex: none;
  height: 32px;
  margin: 0 -8px 0 -6px; /* 和标题的距离收到 16px */
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 6px;
  color: var(--p-muted);
  font-size: 14px;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: color 0.2s ease;
}

.back-link svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.2s ease;
}

.back-link:hover {
  color: var(--p-text);
}

.back-link:hover svg {
  transform: translateX(-2px);
}

.back-link:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 1px;
}

/* 右侧的操作区：排布、筛选 */
.head-tools {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
}

/* 「⋯」：常见图标，不加悬停提示，名称写在 aria-label 里；高度和左边的排布、筛选按钮一致 */
.more-btn {
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--p-line);
  border-radius: 16px;
  background: transparent;
  color: var(--p-text);
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

.more-btn svg {
  width: 18px;
  height: 18px;
  fill: currentColor;
}

.more-btn:hover {
  border-color: color-mix(in srgb, var(--p-text) 40%, transparent);
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.more-btn:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 1px;
}

/* 中间：标题、摘要按基线排成一行；撑满剩余宽度，把操作区推到右侧 */
.head-main {
  --read-width: 56px;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 20px;
}

.head-main:lang(en) {
  --read-width: 104px;
}

.album-title {
  margin: 0;
  min-width: 0;
  flex: 0 0 auto; /* 标题不让位给说明：哪怕只缩不到一像素也会出省略号 */
  max-width: 100%;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: 0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 只在关上扉页、「全文」已不在时接住焦点 */
.album-title:focus {
  outline: none;
}

.album-title:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
  border-radius: 3px;
}

/* 标题仍优先，极长时保留间距和「全文」的点击范围。 */
.album-title:has(+ .album-sub) {
  max-width: calc(100% - 20px - var(--read-width));
}

.text-btn {
  padding: 0;
  border: none;
  background: none;
  color: var(--p-text);
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 0.2s ease;
}

.text-btn:hover {
  opacity: 0.6;
}

.text-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

/* ---- 空状态 ---- */
.empty-actions {
  display: flex;
  gap: 16px;
}

.empty-actions .text-btn {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 6px;
}

.text-btn:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 1px;
}

.empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.empty-title {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
}

@media (max-width: 900px) {
  .album {
    --album-head-bottom: 148px;
  }

  .album-head {
    gap: 16px;
  }

  /* 窄屏：说明换到标题下面一行 */
  .head-main {
    flex-wrap: wrap;
    row-gap: 4px;
    column-gap: 16px;
  }

  .album-title:has(+ .album-sub) {
    max-width: 100%;
    flex-basis: 100%;
  }

  .split-bar {
    flex-basis: 100%;
  }
}

/* 很窄的屏：操作区另起一行靠右，弹层以抬头为准铺满宽度 */
@media (max-width: 640px) {
  .album {
    --album-head-bottom: 184px;
  }

  .album-head {
    flex-wrap: wrap;
    align-content: center;
    row-gap: 10px;
  }

  .head-main {
    flex-basis: 0;
  }

  .head-tools {
    flex-basis: 100%;
    justify-content: flex-end;
  }

  .head-tools :deep(.filter) {
    position: static;
  }

  .head-tools :deep(.panel) {
    left: 0;
    right: 0;
    width: auto;
    max-width: none;
    max-height: calc(100vh - var(--album-head-bottom) - 24px);
  }
}

html[data-motion='low'] .album {
  animation: none;
}

html[data-motion='low'] .more-btn,
html[data-motion='low'] .tool-btn,
html[data-motion='low'] .back-link,
html[data-motion='low'] .back-link svg {
  transition: none;
}
</style>
