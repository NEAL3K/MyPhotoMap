<template>
  <div ref="rootEl" class="album-canvas" :aria-label="ui('相册概览画布')" @pointerdown="onDown" @pointermove="onMove"
    @pointerup="onUp" @pointercancel="onUp">
    <div ref="icons" hidden><LiveIcon /><TrashTag /></div>
    <canvas ref="overviewEl" hidden class="overview" aria-hidden="true"></canvas>
    <!-- 世界层：相机只改它的 transform，缩略图列表不依赖相机，平移缩放时不会重渲染 -->
    <div ref="worldEl" class="world" :class="{ overviewMode: inOverview }">
      <!-- 团：只留标签，位置写在容器上（可平移），缩放写在 .label 上，两者互不干扰 -->
      <div v-for="c in layout.shown.slice(0, mountedGroups)" :key="c.rkey" v-memo="[c, morph, selecting, selected, onlyEdited, isEnglish]" class="cluster" :class="{ morph }" :data-fresh="c.fresh ? '' : null"
        :style="{ transform: `translate(${c.x}px, ${c.y}px)` }">
        <!-- 拆分选择状态：整个标题区（两行字加方框）都是「选这一团」的点击区，未选 / 半选时全选，全选时取消 -->
        <div class="label" :class="{ pickable: selecting }" :data-group="selecting ? c.key : null" :data-w="c.fw + LABEL_SPILL"
          :style="{ maxWidth: c.fw + LABEL_SPILL + 'px' }">
          <div class="l1">
            <!-- 标题前的方框：全选是对勾，部分选中是一横。鼠标点击走画布的指针处理（画布捕获了指针），键盘空格、回车走 click -->
            <button v-if="selecting" type="button" role="checkbox" class="gbox" :class="groupState(c.cluster)"
              :aria-checked="groupState(c.cluster) === 'some' ? 'mixed' : groupState(c.cluster) === 'all'"
              :aria-label="ui('选择{0}的 {1} 张照片', c.cluster.title, c.n)" @click="onGroupClick($event, c.key)">
              <!-- 固定 viewBox 18×18 与方框外沿重合，勾和横线的外框中心都落在 (9, 9) -->
              <svg v-if="groupState(c.cluster) !== 'none'" class="gmark" viewBox="0 0 18 18" aria-hidden="true">
                <path v-if="groupState(c.cluster) === 'all'" d="M4.6 9.1L7.7 12L13.4 5.6" />
                <path v-else d="M4.6 9H13.4" />
              </svg>
            </button>
            <span class="l1-text" v-tooltip.overflow="c.cluster.sub ? `${c.cluster.title} · ${c.cluster.sub}` : c.cluster.title">{{ c.cluster.title }}<template v-if="c.cluster.sub"> · {{ c.cluster.sub }}</template></span>
          </div>
          <div class="l2">{{ countText(c.n, c.cluster.editedCount) }}</div>
        </div>
      </div>
      <!-- 照片：平铺在世界层，按照片 id 做 key，排布变化时同一张照片是同一个元素，位移才接得上 -->
      <div v-for="c in cards" :key="c.id" class="cell" tabindex="-1" :class="{
        morph, backed: hasBackdrop, picked: selecting && selected.has(c.id), trashed: trash.byId.has(c.id),
        dimmed: selecting && selected.size && !selected.has(c.id) && !trash.byId.has(c.id),
      }" :data-pid="c.id" :data-fresh="c.fresh ? '' : null"
        :style="[
          {
            transform: `translate(${c.x}px, ${c.y}px)`,
            opacity: c.gone ? 0 : undefined,
            pointerEvents: c.gone ? 'none' : undefined,
          },
          avgPlaceholderStyle(c.p),
        ]">
        <img v-if="camReady && !inOverview && c.p.thumbnailUrl" :src="initialThumbSrc(c.p)" alt="" loading="lazy" decoding="async"
          draggable="false" @load="onImgLoad" @error="onImgError($event, c.p)" @vue:mounted="onImgMounted" />
        <span v-if="c.p.isLivePhoto" class="live" role="img" :aria-label="ui('实况照片')" @vue:mounted="onTagMounted"><LiveIcon /></span>
        <TrashTag v-if="trash.byId.has(c.id)" @vue:mounted="onTagMounted" />
      </div>
    </div>

    <!-- 缩略总览：点击/拖动即把相机移到该处 -->
    <div ref="mmEl" class="minimap" aria-hidden="true" @pointerdown.stop="onMmDown" @pointermove="onMmMove"
      @pointerup="onMmUp" @pointercancel="onMmUp">
      <i v-for="r in layout.mm.rects.slice(0, mountedGroups)" :key="r.key" class="mm-cluster"
        :style="{ left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }"></i>
      <b ref="mmViewEl" class="mm-view"></b>
    </div>

    <div class="zoom-ctl" @pointerdown.stop>
      <button type="button" class="zbtn" :aria-label="ui('缩小')" @click="zoomBy(1 / 1.35)">−</button>
      <span ref="zoomEl" class="zoom-pct">100%</span>
      <button type="button" class="zbtn" :aria-label="ui('放大')" @click="zoomBy(1.35)">+</button>
      <button type="button" class="zbtn fit" @click="fit(true)">{{ ui('适应') }}</button>
    </div>

    <div v-if="selecting" class="hint">{{ ui('Shift 点另一张可连选') }}</div>
  </div>
</template>

<script lang="ts">
export type { AlbumCluster } from './types'
</script>

<script setup lang="ts">
import { createOverview, visibleCells } from '../../utils/albumViewport'
import { useFilterFields } from '../../composables/photoFields'
import { isEnglish, ui } from '../../composables/uiText'
import { onMounted, onUnmounted, shallowRef, watch, nextTick, ref, type VNode } from 'vue'
import LiveIcon from '../gallery/LiveIcon.vue'
import type { Photo } from '../../stores/photos'
import type { AlbumCluster } from './types'
import { useTrashStore } from '../../stores/trash'
import TrashTag from '../trash/TrashTag.vue'
import { decodeThumbHash, getCachedThumbHash, parseAvgColor } from '../../utils/thumbhash'

const trash = useTrashStore()

// ---- 迷你缩略图档选档（按世界层 transform 后的屏幕像素边长，不用 srcset/sizes） ----
// 升档阈值 160px，回差下限 140px，避免在档位边界来回切；只做「先小后大」，大图 decode() 完成后再替换
const MINI_UP_PX = 160
const MINI_DOWN_PX = 140
const camReady = ref(false)
let thumbBand: 'mini' | 'full' = 'mini'
const upgradedIds = new Set<string>()
const upgradingIds = new Set<string>()
const effPx = (k = cam.k) => CELL * k * (window.devicePixelRatio || 1)
function syncThumbBand(k = cam.k) {
  const px = effPx(k)
  if (thumbBand === 'mini' && px > MINI_UP_PX) thumbBand = 'full'
  else if (thumbBand === 'full' && px < MINI_DOWN_PX) thumbBand = 'mini'
}
function initialThumbSrc(p: Photo): string | undefined {
  if (!p.thumbnailUrl) return undefined
  if (!p.miniThumbnailUrl) upgradedIds.add(p.id)
  if (thumbBand === 'mini' && !upgradedIds.has(p.id) && p.miniThumbnailUrl) return p.miniThumbnailUrl
  return p.thumbnailUrl
}
function onImgError(e: Event, p: Photo) {
  const el = e.target as HTMLImageElement | null
  if (!el || !p.thumbnailUrl) return
  if (el.getAttribute('src') !== p.thumbnailUrl) {
    upgradedIds.add(p.id)
    el.src = p.thumbnailUrl
  }
}
function maybeUpgradeThumbs() {
  if (holding || animating || interacting || morph.value) return
  syncThumbBand()
  if (thumbBand !== 'full') return
  const root = worldEl.value
  if (!root || !cw || !ch) return
  const pad = CELL * 1.5
  const minX = -cam.x / cam.k - pad
  const maxX = (cw - cam.x) / cam.k + pad
  const minY = -cam.y / cam.k - pad
  const maxY = (ch - cam.y) / cam.k + pad
  for (const c of cards.value) {
    if (c.gone || upgradedIds.has(c.id) || upgradingIds.has(c.id)) continue
    if (!c.p.thumbnailUrl || !c.p.miniThumbnailUrl) {
      upgradedIds.add(c.id)
      continue
    }
    if (c.x + CELL < minX || c.x > maxX || c.y + CELL < minY || c.y > maxY) continue
    upgradingIds.add(c.id)
    const fullUrl = c.p.thumbnailUrl
    const pid = c.id
    const probe = new Image()
    probe.decoding = 'async'
    probe.src = fullUrl
    probe.decode()
      .then(() => {
        upgradingIds.delete(pid)
        upgradedIds.add(pid)
        const img = worldEl.value?.querySelector(`.cell[data-pid="${CSS.escape(pid)}"] img`) as HTMLImageElement | null
        if (!img) return
        if (img.getAttribute('src') !== fullUrl) {
          img.src = fullUrl
          img.classList.add('is-loaded')
        }
      })
      .catch(() => {
        upgradingIds.delete(pid)
      })
  }
}

// 首帧只设平均色（或已有缓存的 thumbhash），避免 500 张同步解码卡住进页首帧；
// 未命中缓存的 thumbhash 按帧时间片异步解码写入格子背景。
function avgPlaceholderStyle(p: Photo) {
  const cached = getCachedThumbHash(p.thumbhash)
  if (cached) return { backgroundImage: `url("${cached}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
  const avg = parseAvgColor(p.thumbnailHash)
  return avg ? { backgroundColor: avg } : undefined
}

// 缩略图加载完后直接改 DOM class 淡入，避免几百张图触发响应式状态重渲染
function onImgLoad(e: Event) {
  const el = e.target as HTMLImageElement | null
  el?.classList.add('is-loaded')
}
function onImgMounted(vnode: { el: Node | null }) {
  const el = vnode.el as HTMLImageElement | null
  if (el && el.complete && el.naturalWidth > 0) el.classList.add('is-loaded')
}

// 按每帧 ~4ms 预算分批解码未缓存且未加载完成的格子 thumbhash，避免进页首帧被同步解码阻塞
let thQueue: Photo[] = []
let thRaf = 0
let thEls: Map<string, HTMLElement> | null = null
function pumpThumbhashes() {
  thRaf = 0
  const root = worldEl.value
  if (!root || !thQueue.length) {
    thQueue = []
    thEls = null
    return
  }
  if (!thEls) {
    thEls = new Map()
    root.querySelectorAll<HTMLElement>('.cell[data-pid]').forEach((el) => {
      const id = el.dataset.pid
      if (id) thEls!.set(id, el)
    })
  }
  const t0 = performance.now()
  while (thQueue.length && performance.now() - t0 < 4) {
    const p = thQueue.shift()!
    if (!p.thumbhash) continue
    const cell = thEls.get(p.id)
    if (!cell) continue
    const img = cell.querySelector('img')
    if (img && img.classList.contains('is-loaded')) continue
    const url = decodeThumbHash(p.thumbhash)
    if (url) {
      cell.style.backgroundImage = `url("${url}")`
      cell.style.backgroundSize = 'cover'
      cell.style.backgroundPosition = 'center'
    }
  }
  if (thQueue.length) thRaf = requestAnimationFrame(pumpThumbhashes)
  else thEls = null
}
function scheduleThumbhashes(list: Cell[]) {
  thEls = null
  thQueue = list.filter((c) => !c.gone && !!c.p.thumbhash && !getCachedThumbHash(c.p.thumbhash)).map((c) => c.p)
  if (thQueue.length && !thRaf) thRaf = requestAnimationFrame(pumpThumbhashes)
}

// mode：当前排布方式。换排布时团的标签直接换掉；同一种排布下改筛选，团的标签平移到新位置
// selecting：拆分的选择状态，点照片不再看大图而是勾选 / 取消勾选；selected 是已勾选的照片 id
const props = withDefaults(defineProps<{
  clusters: AlbumCluster[]
  onlyEdited: boolean
  mode?: string
  selecting?: boolean
  selected?: ReadonlySet<string>
}>(), { mode: '', selecting: false, selected: () => new Set<string>() })

/** 分组标题下的张数：没有成片不写，全是成片只写一个数 */
function countText(n: number, edited: number) {
  if (props.onlyEdited || (n > 0 && edited === n)) return ui('{0} 张成片', n)
  return edited ? ui('{0} 张 · 成片 {1}', n, edited) : ui('{0} 张', n)
}

// open：点了某张照片，rect 是这一格当时在屏幕上的位置（查看器从这里展开）
// pick：选择状态下点了某张照片（range：按着 Shift，连选到上一次点的那张）；pick-group：点了某一团的标题区（含方框）
const emit = defineEmits<{
  (e: 'open', photoId: string, rect: { x: number; y: number; w: number; h: number } | null): void
  (e: 'pick', photoId: string, range: boolean): void
  (e: 'pick-group', clusterKey: string): void
}>()

function groupState(c: AlbumCluster): 'all' | 'some' | 'none' {
  const n = c.photos.reduce((k, p) => k + (props.selected.has(p.id) ? 1 : 0), 0)
  return n === 0 ? 'none' : n === c.photos.length ? 'all' : 'some'
}
function onGroupClick(e: MouseEvent, key: string) {
  if (e.detail === 0) emit('pick-group', key) // 键盘触发；鼠标点击在 onUp 里处理
}

// ---- 版式常量（世界坐标，单位 px） ----
const CELL = 66
const GAP = 5
const COL_GAP = 90
const ROW_GAP = 90
const LABEL_H = 50 // 簇上方给文字留的高度
const LABEL_MIN_W = 200 // 每团至少占这么宽，日期和地点不至于被截得只剩一两个字
const LABEL_SPILL = 30 // 标签最多伸进右侧间距这么宽，再长（多个城市）就截断
const MAX_COLS = 40 // 单日照片极多时别摊得太宽
// 适应视图的留白：顶部给相册抬头，底部给控件
const HEAD_BOTTOM = 56 // 外层没给 --album-head-bottom 时的抬头下沿
const HEAD_GAP = 40 // 抬头下沿到照片簇顶的距离，簇上方的日期标签在这里
const PAD_B = 80
const PAD_X = 60
const K_MAX = 4
const FIT_K_CAP = 2 // 照片很少时别把画面放大到离谱
const MM_W = 170
const MM_H = 110
const MM_PAD = 8
const CLICK_SLOP = 4
// 排布变化的位移动画：照片的位移与相机移到适应视图同时、同时长、同一条缓出曲线（与 animateTo 的 cubic-out 一致）
const MORPH_MS = 500
const MORPH_MAX = 500 // 前后任一边超过这个张数就不做位移动画，直接切换（几百张同时位移，压在 1080p 高分屏的合成上会掉帧，见 PR 里的实测）

interface Cluster {
  key: string
  rkey: string // 渲染用的 key：排布方式 + 团 key。换排布时全部不同，旧标签直接移除
  fresh?: boolean // 本次排布新出现的团：标签晚一点淡入
  x: number // 网格左上角（世界坐标）
  y: number
  w: number
  fw: number // 排版占位宽（≥ w，给标签留位）
  h: number
  cols: number
  n: number
  cluster: AlbumCluster
}
// 一张照片：位置是它在世界坐标里的左上角
interface Cell {
  id: string
  p: Photo
  x: number
  y: number
  gone?: boolean // 被筛掉了，原地淡出，淡完再移除
  fresh?: boolean // 本次新出现，淡入
}
interface Layout {
  clusters: Cluster[] // 按排版顺序，缩略总览用
  shown: Cluster[] // 渲染用，顺序保持稳定（元素在 DOM 里被挪动会打断它的过渡）
  W: number
  H: number
  mm: { s: number; ox: number; oy: number; rects: { key: string; x: number; y: number; w: number; h: number }[] }
}
const EMPTY: Layout = { clusters: [], shown: [], W: 1, H: 1, mm: { s: 1, ox: 0, oy: 0, rects: [] } }

const rootEl = ref<HTMLElement | null>(null)
const worldEl = ref<HTMLElement | null>(null)
const mmEl = ref<HTMLElement | null>(null)
const mmViewEl = ref<HTMLElement | null>(null)
const zoomEl = ref<HTMLElement | null>(null)

// 版式只在照片集变化时重算，相机状态全部放在普通变量里，避免触发渲染
const layout = shallowRef<Layout>(EMPTY)
// 超大相册可能有数千个日期。标题和小地图按帧挂载，首批照片不等所有标题完成。
const mountedGroups = ref(0)
let groupFrame = 0
function mountGroups() {
  cancelAnimationFrame(groupFrame)
  mountedGroups.value = Math.min(layout.value.shown.length, mountedGroups.value + 64)
  nextTick(() => {
    if (!worldEl.value) return
    collectLabels()
    lastInv = NaN
    syncCamera()
  })
  if (mountedGroups.value < layout.value.shown.length) groupFrame = requestAnimationFrame(mountGroups)
}
const cells = shallowRef<Cell[]>([]) // 顺序稳定：留下的照片保持原有先后，新来的追加在后面
const morph = ref(false) // 位移动画进行中：照片和团标签加上过渡
const cards = shallowRef<Cell[]>([])
const hasBackdrop = ref(false)
const inOverview = ref(false)
const overviewEl = ref<HTMLCanvasElement | null>(null)
const overview = createOverview()
const icons = ref<HTMLElement | null>(null)
let dense: Cell[] = []
let firstPaint = 0
let buffered: { x: number; y: number; k: number } | undefined
const hovered = shallowRef<Cell>()
let repaint = true
function updateViewport() {
  // 小相册保留所有原生卡片，平移和缩放不重建图片。
  if (cells.value.length <= 2000) {
    cards.value = cells.value
    dense = []
    inOverview.value = false
    if (!hasBackdrop.value) return
  }
  // 数万张同屏时，预画四周各三成的余量。只有旧画面完整覆盖新视口时才可平移复用。
  if (!repaint && interacting && buffered && overviewEl.value && !overviewEl.value.hidden) {
    const ratio = cam.k / buffered.k
    const x = cam.x - buffered.x * ratio, y = cam.y - buffered.y * ratio
    if (x <= 0 && y <= 0 && x + cw * ratio >= cw && y + ch * ratio >= ch && ratio <= 2) {
      overviewEl.value.style.transform = `translate(${x}px,${y}px) scale(${ratio})`
      return
    }
  }
  const next = cells.value.length <= 2000
    ? { cards: cells.value, overview: [] as Cell[] }
    : visibleCells(cells.value, cam, cw, ch, CELL)
  buffered = undefined
  if (interacting && next.overview.length > 5000) {
    buffered = { x: (cam.x + cw * .3) / 1.6, y: (cam.y + ch * .3) / 1.6, k: cam.k / 1.6 }
    next.overview = visibleCells(cells.value, buffered, cw, ch, CELL).overview
  }
  repaint = false
  if (overviewEl.value) overviewEl.value.style.transform = buffered
    ? `translate(${-cw * .3}px,${-ch * .3}px) scale(1.6)` : ''
  const originals = new Map<string, HTMLImageElement>()
  if (next.overview.length && !dense.length) {
    worldEl.value?.querySelectorAll<HTMLImageElement>('.cell img.is-loaded').forEach(img => {
      const id = img.parentElement?.dataset.pid
      if (id) originals.set(id, img)
    })
  }
  dense = next.overview
  inOverview.value = !!dense.length
  if (dense.length && !hasBackdrop.value) {
    hasBackdrop.value = true
    // 首次全景在布局提交后再分配图集，避免与分组、测量标签挤在同一帧。
    firstPaint = requestAnimationFrame(schedule)
    cards.value = []
    return
  }
  hovered.value = undefined
  if (cards.value.length !== next.cards.length || next.cards.some((c, i) => cards.value[i] !== c)) cards.value = next.cards
  if (overviewEl.value && hasBackdrop.value) {
    const removed = trash.byId
    overview.paint(overviewEl.value, dense.length ? dense : next.cards, buffered ?? { ...cam }, cw, ch, CELL,
      props.selecting ? props.selected : null, id => removed.has(id), originals, !dense.length, cells.value)
  }
}
function hit(e: PointerEvent) {
  if (!dense.length || !rootEl.value) return
  const box = rootEl.value.getBoundingClientRect()
  const x = (e.clientX - box.left - cam.x) / cam.k
  const y = (e.clientY - box.top - cam.y) / cam.k
  return dense.find(c => x >= c.x && x < c.x + CELL && y >= c.y && y < c.y + CELL)
}
watch([() => props.selecting, () => props.selected, () => trash.rev], () => {
  repaint = true
  schedule()
})

const placeholders = useFilterFields(() => inOverview.value ? [] : cards.value.filter(c => !c.gone).map(c => c.p), 'card')
watch(placeholders.loading, loading => {
  if (!loading) nextTick(() => scheduleThumbhashes(cards.value))
})
let settleTimer = 0
const cellPos = new Map<string, { cx: number; cy: number }>()
let layoutSig = ''
let layoutGuess = false // 版式是用兜底尺寸算的，拿到真实尺寸后要重算

const cam = { x: 0, y: 0, k: 1 }
let cw = 0
let ch = 0
let fitK = 1
let kMin = 0.1
let userMoved = false // 自上次适应以来用户动过相机

// 适应视图的顶部留白：跟随外层抬头的下沿（宽窄屏不同）
function padT(): number {
  const el = rootEl.value
  const v = el ? parseFloat(getComputedStyle(el).getPropertyValue('--album-head-bottom')) : NaN
  return (Number.isFinite(v) && v > 0 ? v : HEAD_BOTTOM) + HEAD_GAP
}

const isLow = () => document.documentElement.dataset.motion === 'low'
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

// ---------- 版式 ----------
function buildLayout(animated = false) {
  repaint = true
  const w = cw || 1600
  const h = ch || 900
  layoutGuess = !cw
  const availW = Math.max(1, w - PAD_X * 2)
  const availH = Math.max(1, h - padT() - PAD_B)

  const items = props.clusters.map((d) => {
    const n = d.photos.length
    const cols = Math.max(1, Math.min(n, MAX_COLS, Math.max(2, Math.ceil(Math.sqrt(n * 1.4)))))
    const rows = Math.max(1, Math.ceil(n / cols))
    const w = cols * CELL + (cols - 1) * GAP
    // fw：排版占位宽度，照片很少的一团也给标签留出位置
    return { d, n, cols, w, fw: Math.max(w, LABEL_MIN_W), h: rows * CELL + (rows - 1) * GAP }
  })

  const flow = (width: number) => {
    const pos: { x: number; y: number }[] = []
    let x = 0
    let rowTop = 0
    let rowStart = 0
    let rowMaxH = 0
    let W = 0
    const closeRow = (end: number) => {
      for (let i = rowStart; i < end; i++) pos[i].y = rowTop + LABEL_H
    }
    items.forEach((it, i) => {
      if (x > 0 && x + it.fw > width) {
        closeRow(i)
        rowTop += LABEL_H + rowMaxH + ROW_GAP
        rowStart = i
        rowMaxH = 0
        x = 0
      }
      pos.push({ x, y: 0 })
      x += it.fw + COL_GAP
      W = Math.max(W, x - COL_GAP)
      rowMaxH = Math.max(rowMaxH, it.h)
    })
    closeRow(items.length)
    return { pos, W: Math.max(1, W), H: Math.max(1, rowTop + LABEL_H + rowMaxH) }
  }

  let best = flow(1)
  if (items.length) {
    const maxW = Math.max(...items.map((it) => it.fw))
    const totalW = items.reduce((s, it) => s + it.fw + COL_GAP, 0) - COL_GAP
    // 在“最窄”到“一行排完”之间试一批换行宽度，挑 fit 后放得最大的（即最贴合容器比例）
    const STEPS = 40
    let bestK = -1
    for (let i = 0; i < STEPS; i++) {
      const width = totalW > maxW ? maxW * Math.pow(totalW / maxW, i / (STEPS - 1)) : maxW
      const f = flow(width)
      const k = Math.min(availW / f.W, availH / f.H)
      if (k > bestK + 1e-9) {
        bestK = k
        best = f
      }
      if (totalW <= maxW) break
    }
  }

  const prevCells = cells.value
  const prevKeys = new Set(layout.value.shown.map((c) => c.rkey))
  const prevFresh = new Map(layout.value.shown.map((c) => [c.rkey, !!c.fresh]))

  cellPos.clear()
  const placed: Cell[] = []
  const clusters: Cluster[] = items.map((it, i) => {
    const { x, y } = best.pos[i]
    it.d.photos.forEach((p, j) => {
      if (cellPos.has(p.id)) return // 同一张照片只摆一次（按 id 做 key 的前提；正常数据里不会重复）
      const px = x + (j % it.cols) * (CELL + GAP)
      const py = y + Math.floor(j / it.cols) * (CELL + GAP)
      cellPos.set(p.id, { cx: px + CELL / 2, cy: py + CELL / 2 })
      placed.push({ id: p.id, p, x: px, y: py })
    })
    const rkey = `${props.mode}:${it.d.key}`
    return {
      key: it.d.key,
      rkey,
      fresh: animated && (!prevKeys.has(rkey) || prevFresh.get(rkey) === true),
      x,
      y,
      w: it.w,
      fw: it.fw,
      h: it.h,
      cols: it.cols,
      n: it.n,
      cluster: it.d,
    }
  })

  // 照片：留下的保持原有顺序，被筛掉的原地淡出（保留旧位置），新来的追加在后面淡入
  const nextCells: Cell[] = []
  if (animated) {
    const byId = new Map(placed.map((c) => [c.id, c]))
    for (const o of prevCells) {
      const n = byId.get(o.id)
      if (n) {
        n.fresh = !!o.fresh // 动画中途再次切换：还没淡完的继续淡
        nextCells.push(n)
        byId.delete(o.id)
      } else nextCells.push(o.gone ? o : { ...o, gone: true })
    }
    for (const c of placed) {
      if (byId.has(c.id)) {
        c.fresh = true
        nextCells.push(c)
      }
    }
  } else nextCells.push(...placed)
  cells.value = nextCells
  nextTick(() => scheduleThumbhashes(cards.value))

  // 团：同一种排布下改筛选，key 不变，标签平移；换排布时 rkey 全变，旧的直接换掉
  const keep = new Map(clusters.map((c) => [c.rkey, c]))
  const shown: Cluster[] = []
  for (const o of layout.value.shown) {
    const n = keep.get(o.rkey)
    if (n) {
      shown.push(n)
      keep.delete(o.rkey)
    }
  }
  for (const c of clusters) if (keep.has(c.rkey)) shown.push(c)

  const s = Math.min((MM_W - MM_PAD * 2) / best.W, (MM_H - MM_PAD * 2) / best.H)
  const mm = {
    s,
    ox: (MM_W - best.W * s) / 2,
    oy: (MM_H - best.H * s) / 2,
    rects: [] as { key: string; x: number; y: number; w: number; h: number }[],
  }
  mm.rects = clusters.map((c) => ({
    key: c.key,
    x: mm.ox + c.x * s,
    y: mm.oy + c.y * s,
    w: Math.max(1.5, c.w * s),
    h: Math.max(1.5, c.h * s),
  }))
  layout.value = { clusters, shown, W: best.W, H: best.H, mm }
  layoutSig = signature()
  mountGroups()
}

function signature() {
  return props.mode + '#' + props.clusters.map((d) => d.key + '|' + d.photos.map((p) => p.id).join(',')).join(';')
}

// ---------- 相机 ----------
function computeFit() {
  const L = layout.value
  const availW = Math.max(1, cw - PAD_X * 2)
  const top = padT()
  const availH = Math.max(1, ch - top - PAD_B)
  fitK = Math.min(availW / L.W, availH / L.H)
  kMin = Math.min(0.1, fitK * 0.5)
  const k = clamp(Math.min(fitK, FIT_K_CAP), kMin, K_MAX)
  return {
    k,
    x: PAD_X + (availW - L.W * k) / 2,
    y: top + (availH - L.H * k) / 2,
  }
}

function fit(animated: boolean, ms = 320) {
  const t = computeFit()
  userMoved = false
  if (animated) animateTo(t, ms)
  else {
    cancelAnim()
    cam.x = t.x
    cam.y = t.y
    cam.k = t.k
    applyNow()
  }
}

// ---------- 写入 DOM（相机唯一出口） ----------
let labels: HTMLElement[] = []
let lastInv = NaN
let lastPct = ''
let rafApply = 0

function collectLabels() {
  widthInv = NaN
  labels = worldEl.value ? Array.from(worldEl.value.querySelectorAll<HTMLElement>('.label')) : []
}

function schedule() {
  if (rafApply) return
  rafApply = requestAnimationFrame(() => {
    rafApply = 0
    applyNow()
  })
}

// 垃圾桶标记和实况图标跟着照片缩放，放大后不超过画廊里的大小。和标签一样直接写在各元素上，不用继承变量
const TAG_SCALE = 0.6
let tagScale = TAG_SCALE
const tagTransform = () => (tagScale === TAG_SCALE ? '' : `scale(${tagScale})`)
function onTagMounted(vnode: VNode) {
  ;(vnode.el as HTMLElement).style.transform = tagTransform()
}

function applyNow() {
  if (!worldEl.value) return
  updateViewport()
  syncCamera()
}
function syncCamera() {
  const w = worldEl.value
  if (!w) return
  w.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})`

  // 文字反向缩放，缩得很小时仍可读。直接写各标签而不是写继承变量，避免整棵缩略图树样式失效
  const inv = Math.max(1, 0.75 / cam.k)
  if (Math.abs(inv - lastInv) > 0.002 || Number.isNaN(lastInv)) {
    lastInv = inv
    const v = inv === 1 ? '' : `scale(${inv})`
    for (const el of labels) el.style.transform = v
  }
  const ts = Math.min(TAG_SCALE, 1 / cam.k)
  if (ts !== tagScale) {
    tagScale = ts
    for (const el of w.querySelectorAll<HTMLElement>('.trash-stamp, .live')) el.style.transform = tagTransform()
  }
  // 交互中只改 transform；收窄标签宽度要重排文字，几百个标签每帧做会超出帧预算，等停下来再做
  if (!interacting) syncLabelWidths()

  const pct = Math.round(cam.k * 100) + '%'
  if (pct !== lastPct && zoomEl.value) {
    lastPct = pct
    zoomEl.value.textContent = pct
  }

  // 缩略图里的视口框
  const v = mmViewEl.value
  if (v && cw) {
    const { s, ox, oy } = layout.value.mm
    const x = ox + (-cam.x / cam.k) * s
    const y = oy + (-cam.y / cam.k) * s
    v.style.width = Math.max(2, (cw / cam.k) * s) + 'px'
    v.style.height = Math.max(2, (ch / cam.k) * s) + 'px'
    v.style.transform = `translate(${x}px, ${y}px)`
  }
}

// 放大后的标签按比例收窄可用宽度，缩小视图时也不会压到右边那一团
let widthInv = NaN
function syncLabelWidths() {
  if (widthInv === lastInv) return
  widthInv = lastInv
  for (const el of labels) el.style.maxWidth = Number(el.dataset.w) / lastInv + 'px'
}

// interacting：平移 / 缩放 / 动画进行中，结束 200ms 后落定，补做标签宽度收窄。
// 世界层的 will-change: transform 常驻（见样式）：若只在交互期间开启，每次手势一开始浏览器要把整层升格成合成层，
// 几百上千张缩略图一起重新栅格化和解码，主线程会被卡住数百毫秒；常驻后手势开始时没有这一步，停下后浏览器照样按新缩放重新栅格化
let holding = false
let animating = false
let interacting = false
let willTimer = 0
function touchWill() {
  interacting = true
  clearTimeout(willTimer)
  if (!holding && !animating) {
    willTimer = window.setTimeout(() => {
      interacting = false
      updateViewport()
      syncLabelWidths()
      maybeUpgradeThumbs()
    }, 200)
  }
}

// ---------- 动画：rAF + 缓动，apply 仍是唯一出口 ----------
let animId = 0
let animTo: { x: number; y: number; k: number } | null = null

function cancelAnim() {
  const interrupted = animating
  if (animId) cancelAnimationFrame(animId)
  animId = 0
  animating = false
  animTo = null
  if (interrupted) touchWill()
}

function animateTo(to: { x: number; y: number; k: number }, ms: number, done?: () => void) {
  cancelAnim()
  const target = { x: to.x, y: to.y, k: clamp(to.k, kMin, K_MAX) }
  if (isLow() || ms <= 0) {
    cam.x = target.x
    cam.y = target.y
    cam.k = target.k
    applyNow()
    done?.()
    return
  }
  // 以视口中心的世界点 + 对数缩放插值，放大时不会“漂”
  const c0x = (cw / 2 - cam.x) / cam.k
  const c0y = (ch / 2 - cam.y) / cam.k
  const c1x = (cw / 2 - target.x) / target.k
  const c1y = (ch / 2 - target.y) / target.k
  const l0 = Math.log(cam.k)
  const l1 = Math.log(target.k)
  const t0 = performance.now()
  animating = true
  animTo = target
  touchWill()
  const step = (now: number) => {
    const p = Math.min(1, (now - t0) / ms)
    const e = 1 - Math.pow(1 - p, 3)
    const k = Math.exp(l0 + (l1 - l0) * e)
    cam.k = k
    cam.x = cw / 2 - (c0x + (c1x - c0x) * e) * k
    cam.y = ch / 2 - (c0y + (c1y - c0y) * e) * k
    applyNow()
    if (p < 1) {
      animId = requestAnimationFrame(step)
    } else {
      animId = 0
      animating = false
      animTo = null
      touchWill()
      done?.()
    }
  }
  animId = requestAnimationFrame(step)
}

// 以 (px,py)（容器坐标）为锚点缩放 cam，返回新的相机值，不写入
function zoomedAt(base: { x: number; y: number; k: number }, px: number, py: number, factor: number) {
  const k = clamp(base.k * factor, kMin, K_MAX)
  const r = k / base.k
  return { k, x: px - (px - base.x) * r, y: py - (py - base.y) * r }
}

function zoomBy(factor: number) {
  userMoved = true
  const base = animTo ?? cam
  animateTo(zoomedAt(base, cw / 2, ch / 2, factor), 200)
}

// ---------- 指针：拖动平移 / 点击照片 ----------
let pointerId: number | null = null
let startX = 0
let startY = 0
let lastX = 0
let lastY = 0
let moved = false
let downPid: string | null = null
let downGroup: string | null = null

function onDown(e: PointerEvent) {
  if (e.button !== 0 || pointerId !== null) return
  const t = e.target as HTMLElement | null
  downPid = t?.closest('.label') ? null : t?.closest('[data-pid]')?.getAttribute('data-pid') ?? hit(e)?.id ?? null
  downGroup = t?.closest('[data-group]')?.getAttribute('data-group') ?? null
  pointerId = e.pointerId
  startX = lastX = e.clientX
  startY = lastY = e.clientY
  moved = false
  rootEl.value?.setPointerCapture(e.pointerId)
  cancelAnim()
  holding = true
  touchWill()
}

function onMove(e: PointerEvent) {
  if (pointerId === null && dense.length) {
    const c = (e.target as Element | null)?.closest('.label') ? undefined : hit(e)
    if (hovered.value !== c) {
      hovered.value = c
      cards.value = c ? [c] : []
    }
  }
  if (e.pointerId !== pointerId) return
  if (!moved) {
    if (Math.hypot(e.clientX - startX, e.clientY - startY) < CLICK_SLOP) return
    moved = true
    userMoved = true
    // 拖动中：光标换成抓手。世界层不再切换 pointer-events：切换会让整层（几百上千个格子）重新绘制、重新栅格化，开始拖动时卡住数百毫秒
    rootEl.value?.classList.add('is-dragging')
  }
  cam.x += e.clientX - lastX
  cam.y += e.clientY - lastY
  lastX = e.clientX
  lastY = e.clientY
  schedule()
}

function onUp(e: PointerEvent) {
  if (e.pointerId !== pointerId) return
  pointerId = null
  holding = false
  touchWill()
  rootEl.value?.classList.remove('is-dragging')
  try {
    rootEl.value?.releasePointerCapture(e.pointerId)
  } catch {
    /* 已释放 */
  }
  if (!moved && e.type === 'pointerup') {
    if (downGroup != null) emit('pick-group', downGroup)
    else if (downPid) openPhoto(downPid, e.shiftKey)
  }
  downPid = null
  downGroup = null
}

// 点照片：相机不动，直接交给查看器从这一格展开；退出看图后画布还在原处
function openPhoto(id: string, range = false) {
  if (props.selecting) {
    emit('pick', id, range)
    return
  }
  const pos = cellPos.get(id)
  const box = rootEl.value?.getBoundingClientRect()
  const r = cellEl(id)?.getBoundingClientRect() ?? (pos && box ? {
    left: box.left + cam.x + (pos.cx - CELL / 2) * cam.k,
    top: box.top + cam.y + (pos.cy - CELL / 2) * cam.k,
    width: CELL * cam.k, height: CELL * cam.k,
  } : null)
  emit('open', id, r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null)
}

function cellEl(id: string): HTMLElement | null {
  return worldEl.value?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(id)}"]`) ?? null
}

// 定位到某张照片（退出看图时用）：平移到可用画布视觉中央，并把该区域合理放大到一眼看清内容且保留邻近上下文；
// 若用户原本已放得更大则保持原缩放不缩小。到位后在目标格上方播一次琥珀描边脉冲
const FOCUS_VIEW_RATIO = 0.16 // 目标单格在屏幕上约占视口短边的比例（1080p 约 173px，1440p 约 185px）
const FOCUS_K_MIN = 2.0
const FOCUS_K_MAX = 2.8
function focusPhoto(id: string) {
  const pos = cellPos.get(id)
  if (!pos || !cw || !ch) return
  userMoved = true
  const base = animTo ?? cam
  const targetK = clamp((Math.min(cw, ch) * FOCUS_VIEW_RATIO) / CELL, FOCUS_K_MIN, Math.min(FOCUS_K_MAX, K_MAX))
  const k = Math.max(base.k, targetK)
  const headBottom = padT() - HEAD_GAP
  const viewCy = headBottom + Math.max(0, ch - headBottom - PAD_B) / 2
  animateTo({ k, x: cw / 2 - pos.cx * k, y: viewCy - pos.cy * k }, 460, () => pulse(id))
}

let pulseTimer = 0
let pulsed: HTMLElement | null = null
function pulse(id: string) {
  clearTimeout(pulseTimer)
  pulsed?.classList.remove('pulse')
  const el = cellEl(id)
  if (!el) return
  void el.offsetWidth // 同一格连续两次也重新播放
  el.classList.add('pulse')
  pulsed = el
  pulseTimer = window.setTimeout(() => {
    el.classList.remove('pulse')
    pulsed = null
  }, 1750)
}

let multiPulseTimer = 0
let multiPulsed: HTMLElement[] = []
function pulsePhotos(ids: string[]) {
  clearTimeout(multiPulseTimer)
  for (const el of multiPulsed) el.classList.remove('pulse')
  multiPulsed = []
  for (const id of ids) {
    const el = cellEl(id)
    if (!el) continue
    void el.offsetWidth
    el.classList.add('pulse')
    multiPulsed.push(el)
  }
  if (!multiPulsed.length) return
  multiPulseTimer = window.setTimeout(() => {
    for (const el of multiPulsed) el.classList.remove('pulse')
    multiPulsed = []
  }, 1750)
}

// 空格收回时保留画布的缩放，只有目标格在可见区域外才把它移回来。
async function revealPhoto(id: string) {
  const pos = cellPos.get(id)
  if (!pos) return null
  const top = padT() - HEAD_GAP
  const half = CELL * cam.k / 2
  const x = cam.x + pos.cx * cam.k
  const y = cam.y + pos.cy * cam.k
  if (x - half < 0 || x + half > cw || y - half < top || y + half > ch) {
    userMoved = true
    animateTo({ k: cam.k, x: cw / 2 - pos.cx * cam.k, y: (top + ch) / 2 - pos.cy * cam.k }, 0)
  }
  const target = dense.find(c => c.id === id)
  if (target) cards.value = [target]
  await nextTick()
  return cellEl(id)
}

defineExpose({ focusPhoto, pulsePhotos, revealPhoto, rootEl })

// ---------- 滚轮 ----------
function onWheel(e: WheelEvent) {
  e.preventDefault()
  const root = rootEl.value
  if (!root) return
  cancelAnim()
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
  let dy = e.deltaY * unit
  const factor = e.ctrlKey ? Math.exp(-clamp(dy, -60, 60) * 0.01) : Math.exp(-clamp(dy, -300, 300) * 0.0015)
  const r = root.getBoundingClientRect()
  const z = zoomedAt(cam, e.clientX - r.left, e.clientY - r.top, factor)
  cam.x = z.x
  cam.y = z.y
  cam.k = z.k
  userMoved = true
  touchWill()
  schedule()
}

// ---------- 缩略总览交互 ----------
let mmDrag = false
function mmRecenter(e: PointerEvent) {
  const el = mmEl.value
  if (!el) return
  const r = el.getBoundingClientRect()
  const { s, ox, oy } = layout.value.mm
  const wx = (e.clientX - r.left - el.clientLeft - ox) / s
  const wy = (e.clientY - r.top - el.clientTop - oy) / s
  cancelAnim()
  cam.x = cw / 2 - wx * cam.k
  cam.y = ch / 2 - wy * cam.k
  userMoved = true
  touchWill()
  schedule()
}
function onMmDown(e: PointerEvent) {
  if (e.button !== 0) return
  mmDrag = true
  mmEl.value?.setPointerCapture(e.pointerId)
  holding = true
  mmRecenter(e)
}
function onMmMove(e: PointerEvent) {
  if (mmDrag) mmRecenter(e)
}
function onMmUp(e: PointerEvent) {
  if (!mmDrag) return
  mmDrag = false
  holding = false
  touchWill()
  try {
    mmEl.value?.releasePointerCapture(e.pointerId)
  } catch {
    /* 已释放 */
  }
}

// ---------- 尺寸 ----------
let ro: ResizeObserver | null = null

function measure() {
  const root = rootEl.value
  if (!root) return
  const w = root.clientWidth
  const h = root.clientHeight
  if (!w || !h) return // v-show 隐藏时为 0，忽略
  if (w === cw && h === ch) return
  cw = w
  ch = h
  if (layoutGuess) {
    // 首次拿到真实尺寸：按真实比例重排版式
    buildLayout()
    fit(false)
    return
  }
  const t = computeFit()
  if (!userMoved && !animating) {
    cam.x = t.x
    cam.y = t.y
    cam.k = t.k
  }
  // 用户动过相机则保持原样
  schedule()
}

onMounted(() => {
  const root = rootEl.value
  if (!root) return
  if (icons.value) {
    const [live, trash] = icons.value.querySelectorAll('svg')
    overview.setIcons(overview.icon(live), overview.icon(trash))
  }
  root.addEventListener('wheel', onWheel, { passive: false })
  cw = root.clientWidth
  ch = root.clientHeight
  buildLayout()
  fit(false)
  thumbBand = effPx(cam.k) > MINI_UP_PX ? 'full' : 'mini'
  camReady.value = true
  ro = new ResizeObserver(measure)
  ro.observe(root)
})

onUnmounted(() => {
  cancelAnimationFrame(firstPaint)
  cancelAnimationFrame(groupFrame)
  overview.cancel()
  rootEl.value?.removeEventListener('wheel', onWheel)
  ro?.disconnect()
  cancelAnim()
  if (rafApply) cancelAnimationFrame(rafApply)
  if (thRaf) cancelAnimationFrame(thRaf)
  thQueue = []
  thEls = null
  upgradingIds.clear()
  upgradedIds.clear()
  clearTimeout(willTimer)
  clearTimeout(pulseTimer)
  clearTimeout(multiPulseTimer)
  clearTimeout(settleTimer)
})

// 排布变化时是否做位移动画：低动效、首次排版（还没拿到真实尺寸）、没有旧照片可接、张数太多时都直接切换
function canMorph(): boolean {
  if (isLow() || !cw || !ch) return false
  const prev = cells.value.reduce((n, c) => n + (c.gone ? 0 : 1), 0)
  if (!prev) return false
  const next = props.clusters.reduce((n, c) => n + c.photos.length, 0)
  return Math.max(prev, next) <= MORPH_MAX
}

// 动画收尾：撤掉过渡，淡出完的照片移除，淡入标记清掉
function settle() {
  settleTimer = 0
  morph.value = false
  cells.value = cells.value.filter((c) => !c.gone).map((c) => (c.fresh ? { ...c, fresh: false } : c))
  updateViewport()
  maybeUpgradeThumbs()
  const L = layout.value
  const clear = (c: Cluster) => (c.fresh ? { ...c, fresh: false } : c)
  layout.value = { ...L, clusters: L.clusters.map(clear), shown: L.shown.map(clear) }
}

// 照片集变了：重排并回到适应视图（照片与相机一起平滑过去）；只是引用变了（内容相同）则只换数据、相机不动
watch(
  () => props.clusters,
  () => {
    if (!rootEl.value) return
    if (signature() === layoutSig) {
      repaint = true
      const L = layout.value
      const byKey = new Map(props.clusters.map((d) => [d.key, d]))
      const photoById = new Map(props.clusters.flatMap((d) => d.photos.map((p) => [p.id, p] as const)))
      const upd = (c: Cluster) => ({ ...c, cluster: byKey.get(c.key) ?? c.cluster })
      layout.value = { ...L, clusters: L.clusters.map(upd), shown: L.shown.map(upd) }
      cells.value = cells.value.map((c) => (c.gone ? c : { ...c, p: photoById.get(c.id) ?? c.p }))
      updateViewport()
      nextTick(collectLabels)
      return
    }
    measure()
    const animate = canMorph()
    clearTimeout(settleTimer)
    if (animate) {
      morph.value = true
      settleTimer = window.setTimeout(settle, MORPH_MS + 80)
    } else {
      morph.value = false
    }
    buildLayout(animate)
    if (animate) fit(true, MORPH_MS)
    else fit(false)
  },
)

</script>

<style scoped>
.overview {
  transform-origin: top left;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.album-canvas {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  cursor: grab;
  /* 底色与静态点阵由页面外壳（AlbumPageShell 的看片台）画，画布本身透明 */
  color: var(--p-text);
}

.album-canvas.is-dragging {
  cursor: grabbing;
}

.world {
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.cluster {
  position: absolute;
  left: 0;
  top: 0;
  width: 0; /* 只托着标签，标签贴在它左上角的上方 */
  height: 0;
}

.label {
  position: absolute;
  left: 0;
  bottom: 100%;
  margin-bottom: 10px;
  white-space: nowrap;
  transform-origin: 0 100%;
  pointer-events: none;
}

.l1,
.l2 {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 方框的可点区域伸出标题行，所以 l1 自己不裁切，由文字那段负责省略 */
.l1 {
  overflow: visible;
}

.l1-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 全景里的两行标题都可能盖住照片，不能让点击穿透到画布。 */
.overviewMode .label { pointer-events: auto; }

/* 普通卡片模式下，被截断的第一行也要能悬浮出完整文字。 */
.l1 {
  display: flex;
  align-items: center;
  pointer-events: auto;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--p-text);
}

.l2 {
  margin-top: 2px;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.3;
  color: var(--p-muted);
}

.cell {
  position: absolute;
  left: 0;
  top: 0;
  width: 66px;
  height: 66px;
  overflow: hidden;
  cursor: pointer;
  background: color-mix(in srgb, var(--p-muted) 16%, transparent);
  contain: layout paint; /* 照片平铺后几百个元素同层，各自独立绘制，位移时互不牵连 */
}

/* 全景切到近景时，原有画面一直保留在卡片下，直到图片淡入。 */
.cell.backed { background: transparent !important; }

/* 缩放时以图标中心为原点，尺寸上限与实况标记一起由 tagTransform 控制。 */
.cell.trashed img { filter: var(--trash-filter); }
.cell .trash-stamp { transform: scale(0.6); }

/* 排布变化：团标签与照片的位置过渡，曲线与 animateTo 的 cubic-out 一致；被筛掉的照片原地淡出。
   只在位移动画进行时（.morph）开启，平移缩放和首次排版都是瞬间的 */
.cluster.morph,
.cell.morph {
  transition: transform 500ms cubic-bezier(0.33, 1, 0.68, 1);
}

.cell.morph {
  transition: transform 500ms cubic-bezier(0.33, 1, 0.68, 1), opacity 200ms linear;
}

/* 新出现的照片淡入，新出现的团标签在位移后半段淡入 */
.cell[data-fresh]:not(.pulse) {
  animation: cell-in 320ms ease-out 120ms both;
}

.cluster[data-fresh] .label {
  animation: cell-in 260ms ease-out 240ms both;
}

@keyframes cell-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.cell img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  -webkit-user-drag: none;
  opacity: 0;
  transition: opacity 180ms ease-out;
}

.cell .live {
  position: absolute;
  top: 3px;
  left: 3px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #0009;
  color: #fff;
  transform: scale(0.6);
  transform-origin: left top;
}
.cell .live svg { width: 16px; height: 16px; stroke-width: 1.9; }

.cell img.is-loaded {
  opacity: 1;
}

/* 拆分的选择状态：标题前的方框（整个标题区都可点），勾选整团。显示成 18px，可点区域扩到 32px；半选时画一横 */
.gbox {
  position: relative;
  flex: none;
  width: 18px;
  height: 18px;
  margin-right: 8px;
  padding: 0;
  box-sizing: border-box;
  border: 1.5px solid color-mix(in srgb, var(--p-text) 55%, transparent);
  border-radius: 4px;
  background: color-mix(in srgb, var(--p-bg) 70%, transparent);
  color: #1a1814;
  pointer-events: auto;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.gbox::before {
  content: '';
  position: absolute;
  inset: -7px;
}

.gbox:hover {
  border-color: var(--p-text);
}

.gbox.all,
.gbox.some {
  border-color: #e0a63a;
  background: #e0a63a;
}

/* 勾和横线是 SVG：viewBox 与方框外沿（18×18）重合，铺满外沿，所以图形的外框中心就是方框中心 */
.gmark {
  position: absolute;
  inset: -1.5px; /* 抵消 1.5px 的边框，铺到外沿 */
  width: 18px;
  height: 18px;
  pointer-events: none;
}

.gmark path {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 选择状态下整个标题区可点：光标变手形，悬停时底下浮一层淡底，方框边框同步加深 */
.label.pickable {
  pointer-events: auto;
  cursor: pointer;
}

.label.pickable::before {
  content: '';
  position: absolute;
  inset: -4px -8px -4px -6px;
  z-index: -1;
  border-radius: 6px;
  background: color-mix(in srgb, var(--p-text) 9%, transparent);
  opacity: 0;
  transition: opacity 0.15s ease;
  pointer-events: none;
}

.label.pickable:hover::before {
  opacity: 1;
}

.label.pickable:hover .gbox:not(.all):not(.some) {
  border-color: var(--p-text);
}

.gbox:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 2px;
}

/* 已选的照片：琥珀色内描边加右上角的对勾；有选中时，没选的略压暗，一眼分得出 */
.cell.picked::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  box-shadow: inset 0 0 0 3px #e0a63a;
  background:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='8' fill='%23e0a63a'/%3E%3Cpath d='M4.6 8.3l2.3 2.3 4.5-4.9' fill='none' stroke='%231a1814' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")
      no-repeat right 4px top 4px / 16px 16px;
}

.cell.dimmed img.is-loaded {
  opacity: 0.55;
}

/* 内描边，不会被格子的 overflow 裁掉 */
.cell:hover {
  outline: 2px solid color-mix(in srgb, var(--p-text) 60%, transparent);
  outline-offset: -2px;
}

/* 退出看图后定位到的那一格：用顶层伪元素画在照片上方，避免内阴影被 <img> 遮挡；日间/夜间皆一眼醒目 */
.cell.pulse {
  z-index: 2;
  outline: 1.5px solid rgba(224, 166, 58, 0.85);
  outline-offset: 1px;
  animation: cell-pulse-outline 1.7s ease-out both;
}

.cell.pulse::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  box-shadow: inset 0 0 0 2px rgba(224, 166, 58, 0.98), inset 0 0 0 3px rgba(0, 0, 0, 0.32);
  background: rgba(224, 166, 58, 0.08);
  animation: cell-pulse-ring 1.7s ease-out both;
}

@keyframes cell-pulse-outline {
  0% { outline-color: rgba(224, 166, 58, 0.35); }
  12%, 55% { outline-color: rgba(224, 166, 58, 0.85); }
  100% { outline-color: rgba(224, 166, 58, 0); }
}

@keyframes cell-pulse-ring {
  0% { opacity: 0.35; }
  12%, 55% { opacity: 1; }
  100% { opacity: 0; }
}

/* ---- 界面层：不随相机缩放 ---- */
.minimap {
  position: absolute;
  top: calc(var(--album-head-bottom, 56px) + 16px); /* 抬头下沿下方 */
  right: 24px;
  width: 170px;
  height: 110px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--p-line) 65%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--p-bg) 72%, transparent);
  backdrop-filter: blur(8px);
  cursor: pointer;
}

/* 每团一块：很淡的描边小块，不画成实心色块 */
.mm-cluster {
  position: absolute;
  box-sizing: border-box;
  border-radius: 1px;
  border: 1px solid color-mix(in srgb, var(--p-muted) 30%, transparent);
  background: color-mix(in srgb, var(--p-muted) 7%, transparent);
}

.mm-view {
  position: absolute;
  left: 0;
  top: 0;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--p-text) 55%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--p-text) 3%, transparent);
  pointer-events: none;
}

.zoom-ctl {
  position: absolute;
  right: 24px;
  bottom: 24px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 16px;
  border: 1px solid var(--p-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--p-bg) 80%, transparent);
  cursor: default;
}

.zbtn {
  padding: 0;
  border: none;
  background: none;
  color: var(--p-text);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.zbtn:hover {
  opacity: 0.6;
}

.zbtn.fit {
  margin-left: 4px;
  padding-left: 12px;
  border-left: 1px solid var(--p-line);
}

.zoom-pct {
  min-width: 38px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--p-muted);
}

.hint {
  position: absolute;
  left: 24px;
  bottom: 24px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--p-muted);
  pointer-events: none;
}

html[data-motion='low'] .cell img {
  opacity: 1;
  transition: none;
}

html[data-motion='low'] .cell.dimmed img {
  opacity: 0.55;
}

html[data-motion='low'] .gbox,
html[data-motion='low'] .label.pickable::before,
html[data-motion='low'] .zbtn {
  transition: none;
}

html[data-motion='low'] .world .cluster,
html[data-motion='low'] .world .cell {
  transition: none;
}

html[data-motion='low'] .cell[data-fresh],
html[data-motion='low'] .cluster[data-fresh] .label {
  animation: none;
}

/* 低动效：不闪动，清晰静态琥珀描边停留片刻后移除 */
html[data-motion='low'] .cell.pulse,
html[data-motion='low'] .cell.pulse::after {
  animation: none;
}

html[data-motion='low'] .cell.pulse {
  outline-color: rgba(224, 166, 58, 0.82);
}

html[data-motion='low'] .cell.pulse::after {
  opacity: 1;
}

/* 窄屏：抬头占满顶部宽度，缩略总览和操作提示会与它和缩放按钮重叠，收起 */
@media (max-width: 900px) {
  .minimap,
  .hint {
    display: none;
  }
}
</style>
