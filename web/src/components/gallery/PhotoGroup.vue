<template>
    <div ref="containerRef" class="photo-group" :class="{ collapsed, packed: isPacked }" :style="[LAYOUT_CSS_VARS, groupStyle]">
        <!-- 并排行的日期标签条：始终渲染（不随懒加载卸载），让时间轴与热力图按 id 找到的锚点一直存在；
             列网格与下方瀑布流一致，每个标签对齐到自己那天的起始列 -->
        <div v-if="packedDays" class="packed-labels" :data-month="monthOfDay(packedDays[0].fullDate)" :data-day="packedDays[0].fullDate" :style="labelsStyle">
            <span v-for="(d, di) in packedDays" :key="d.fullDate" :id="`day-${d.fullDate}`" class="packed-label"
                :class="{ selectable: selectMode }"
                :style="{ gridColumn: `${dayStarts[di] + 1} / span ${d.cards.length}` }"
                @click="selectMode && emit('select-day', d)">
                <!-- 选择模式：点日期标签全选 / 取消当天，标签前的勾选圈表示当天的选择情况 -->
                <span v-if="selectMode" class="day-mark" :class="daySelectState(d)" aria-hidden="true">
                    <svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.8"
                        stroke-linecap="round" stroke-linejoin="round">
                        <path v-if="daySelectState(d) === 'some'" d="M4 8h8" />
                        <path v-else d="M3 8.5l3.2 3.2L13 5" />
                    </svg>
                </span>
                <span class="packed-label-text" v-tooltip.overflow="dayTips[di]">{{ dayLabels[di] }}</span>
            </span>
        </div>
        <!-- 懒渲染：进入视窗附近才挂载瀑布流网格，远离视窗后卸载以释放 DOM 与已解码的位图；
             网格里也只放屏幕附近的卡片，每张按算好的位置绝对定位，放入、移除都不影响其他卡片和页面高度 -->
        <div v-if="shouldRender && !collapsed" class="photo-grid"
            :class="{ 'select-mode': selectMode }">
            <!-- 瀑布流：分列（masonry-col） -->
            <div v-if="estimate" class="masonry" :style="{ height: estimate.height - GRID_PADDING_Y + 'px' }">
                <div v-for="(cells, ci) in nearColumns" :key="ci" class="masonry-col">
                    <a class="card" :class="{ 'is-seq': !!seq, selected: selectMode && isSelected(p), trashed: allInTrash(p, seq) }" v-for="{ p, top, long, seq, imgStyle, phStyle } in cells" :key="p.id"
                        :style="{ top: top + 'px' }"
                        :data-pid="p.id"
                        :href="p.originalUrl" target="_blank"
                        rel="noreferrer" @click="onCardClick($event, p)" @auxclick="onCardAuxClick"
                        @mouseenter="onCardEnter(p)" @mouseleave="onCardLeave(p)"
                        @mousedown="onCardMouseDown" @contextmenu.prevent="emit('menu', p, $event)">
                        <div class="card-inner" :class="{
                            ready: !p.thumbnailUrl || readyIds.has(p.id),
                            seen: seenIds.has(p.id),
                            failed: !p.thumbnailUrl || failedIds.has(p.id),
                            'has-ph': !!phStyle,
                        }">
                            <div class="img-container" :class="{ long }" :style="imgStyle">
                                <!-- 占位（模糊图或平均色）：卡片一挂载就有，真图在它上面淡入 -->
                                <span v-if="phStyle" class="thumb-ph" :style="phStyle" aria-hidden="true"></span>
                                <img :src="p.thumbnailUrl" :alt="p.title || ''" class="lazy-img thumb-img" :loading="seenIds.has(p.id) ? 'eager' : 'lazy'"
                                    :decoding="seenIds.has(p.id) ? 'sync' : 'async'" @load="onThumbLoad($event, p)"
                                    @error="onThumbError($event, p.id)" />
                                <!-- GIF：悬浮时才挂载原图，加载完成前一直显示静态缩略图；离开即卸载，不在后台继续播放 -->
                                <img v-if="isGif(p) && gifHover === p.id" :src="p.originalUrl" alt=""
                                    class="lazy-img gif-live" :class="{ ready: gifReady }"
                                    @load="gifReady = true" />
                                <span v-if="isGif(p)" class="long-badge gif-badge" :class="{ 'with-long': long }">GIF</span>
                                <span v-if="long" class="long-badge">长图</span>
                                <span v-if="p.fileKind" class="long-badge" :class="{ 'raw-with-long': long }">{{ p.fileKind === 'raw' ? 'RAW' : 'JPG + RAW' }}</span>
                                <!-- 连拍 / 包围曝光：一组只占一张卡片，角标写明类型与张数 -->
                                <span v-if="seq" class="long-badge seq-badge">{{ SEQ_LABELS[seq.kind] }} · {{ seq.members.length }}</span>
                            </div>
                            <!-- 在垃圾桶里；一组连拍 / 包围写其中有几张 -->
                            <span v-if="trashedIn(p, seq)" class="trash-tag" role="img" :aria-label="seq ? `${trashedIn(p, seq)} 张在垃圾桶里` : '在垃圾桶里'">
                                <TrashIcon width="14" height="14" /><template v-if="seq">{{ trashedIn(p, seq) }}</template>
                            </span>
                            <!-- 选择模式：左上角的勾选圈（一组连拍 / 包围选中即选中全部成员） -->
                            <SelectionMark v-if="selectMode" :selected="isSelected(p)" />
                            <!-- 悬浮时从底部浮现的标题与时间 -->
                            <div class="overlay">
                                <div class="title">{{ p.title }}</div>
                                <div class="date">{{ formatDate(p) }}</div>
                            </div>
                        </div>
                        <!-- 叠放效果：组里第 2、3 张压暗后向右下斜向错开，叠在封面后面；只有两张时只叠一层 -->
                        <template v-if="seq">
                            <span v-if="seq.members[2]" class="stack-layer stack-2" aria-hidden="true">
                                <img :src="seq.members[2].thumbnailUrl" alt="" :loading="seenIds.has(p.id) ? 'eager' : 'lazy'" decoding="async" />
                            </span>
                            <span class="stack-layer stack-1" aria-hidden="true">
                                <img :src="seq.members[1].thumbnailUrl" alt="" :loading="seenIds.has(p.id) ? 'eager' : 'lazy'" decoding="async" />
                            </span>
                        </template>
                    </a>
                </div>
            </div>
        </div>
        <!-- 折叠时显示占位符 -->
        <div v-else-if="collapsed" class="collapsed-placeholder">
            已折叠 {{ collapsedPhotoCount }} 张照片
        </div>
        <!-- 未进入视窗时的占位 -->
        <!-- 曾经挂载过、卸载后的占位：一整块同样高的空白，避免滚动跳动 -->
        <div v-else-if="visited && estimate" class="loading-placeholder"
            :style="{ height: estimate.height + 'px' }"></div>
        <div v-else class="loading-placeholder" :style="estimate ? { height: estimate.height + 'px' } : undefined">
            <!-- 有估算时按真实列布局显示骨架；照片过多时只画一整块 -->
            <template v-if="estimate && photoList.length <= 40">
                <div class="skeleton-col" v-for="(col, ci) in estimate.columns" :key="ci">
                    <div class="skeleton" v-for="(h, i) in col" :key="i" :style="{ height: h + 'px' }"></div>
                </div>
            </template>
            <div v-else-if="estimate" class="skeleton skeleton-fill"></div>
            <template v-else>
                <div class="skeleton skeleton-fixed" v-for="n in Math.min(photoList.length, 6)" :key="n"></div>
            </template>
        </div>
    </div>
</template>

<script setup lang="ts">
import SelectionMark from './SelectionMark.vue'
import { ref, shallowRef, computed, watch, onMounted, onUnmounted, nextTick } from 'vue'
import type { Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import TrashIcon from '../trash/TrashIcon.vue'
import { localWallTime } from '../../utils/localDay'
import { decodeThumbHash, parseAvgColor } from '../../utils/thumbhash'
import { noteThumbReady } from '../../composables/irisTransition'
import type { DayGroup, PhotoCard } from '../../utils/groupPhotosByDate'
import { SEQ_LABELS } from '../../utils/sequenceLabels'
import { dayPlaceLabel, withPlace } from '../../utils/dayPlaceLabel'
import { monthOfDay } from './readingPosition'
import { isThumbSeen, markThumbSeen, forgetThumb } from './seenThumbs'
import {
    nextRange, onViewportChange, registerLocator, MOUNT_SCREENS, KEEP_SCREENS, type CardRange,
} from './cardWindow'
import {
    gridWidth, estimateMasonry, estimatePackedRow, photoRatio, isLongPhoto,
    registerGroupEl, unregisterGroupEl, PACKED_LABEL_HEIGHT, GRID_PADDING_TOP, GRID_PADDING_Y,
    GAP, LAYOUT_CSS_VARS,
} from './groupMetrics'

// 两种用法：cards = 单独成组的一天（瀑布流）；packedDays = 并排在同一行的若干小日期（每天占与卡片数相同的列数）。
// 卡片是单张照片，或一组连拍 / 包围曝光（只显示封面）
const props = defineProps<{
    cards?: PhotoCard[]
    packedDays?: DayGroup[]
    collapsed: boolean
    // 选择模式：点击卡片是勾选而不是打开；selectedKeys 是已选卡片（以封面照片 id 为键）
    selectMode?: boolean
    selectedKeys?: ReadonlySet<string>
}>()

const emit = defineEmits<{
    (e: 'open', photo: Photo): void
    // shift 为 true 表示 Shift+点击（选中与上一次点击之间的范围）
    (e: 'select', photo: Photo, shift: boolean): void
    // 并排行里某一天的全选 / 取消当天
    (e: 'select-day', day: DayGroup): void
    // 右键（或键盘菜单键、触屏长按）打开卡片菜单
    (e: 'menu', photo: Photo, event: MouseEvent): void
}>()

// 卡片里有几张在垃圾桶里；全部都在时整张卡片变淡
const trash = useTrashStore()
const trashedIn = (p: Photo, seq: PhotoCard['seq']) => (!trash.count ? 0 : seq ? seq.members.filter((m) => trash.byId.has(m.id)).length : Number(trash.byId.has(p.id)))
const allInTrash = (p: Photo, seq: PhotoCard['seq']) => trashedIn(p, seq) === (seq?.members.length ?? 1)

const isSelected = (p: Photo) => !!props.selectedKeys?.has(p.id)

// 某一天的选择情况：卡片全部选中为 all，全部没选为 none，其余 some
function daySelectState(d: DayGroup): 'none' | 'some' | 'all' {
    const n = d.cards.filter(c => isSelected(c.photo)).length
    return n === 0 ? 'none' : n === d.cards.length ? 'all' : 'some'
}

// 普通左键点击在页内查看器中打开；Ctrl/Shift/中键等保留浏览器默认行为（新标签打开原图）。
// 选择模式下任何点击都只勾选，不打开查看器、不跳转
function onCardClick(e: MouseEvent, p: Photo) {
    if (props.selectMode) {
        e.preventDefault()
        emit('select', p, e.shiftKey)
        return
    }
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    emit('open', p)
}

// 选择模式下 Shift+点击是选范围，不让浏览器顺带选中页面文字
function onCardMouseDown(e: MouseEvent) {
    if (props.selectMode && e.shiftKey) e.preventDefault()
}

// 选择模式下中键也不在新标签打开原图
function onCardAuxClick(e: MouseEvent) {
    if (props.selectMode) e.preventDefault()
}

// GIF 悬浮播放：gifHover = 当前悬浮的 GIF，gifReady = 它的原图是否已加载完成
const gifHover = ref<string | null>(null)
const gifReady = ref(false)
const isGif = (p: Photo) => p.mimeType === 'image/gif'
function onCardEnter(p: Photo) {
    if (!isGif(p)) return
    gifReady.value = false
    gifHover.value = p.id
}
function resetGif() {
    gifHover.value = null
    gifReady.value = false
}
function onCardLeave(p: Photo) {
    if (gifHover.value === p.id) gifHover.value = null
}

// 缩略图解码完成的照片 id：真图在此之前保持透明，下面露出占位。
// 刻意不用响应式：每张图就绪都会触发整组卡片重渲染（一天数百张时极卡），
// 改为直接给对应 .card-inner 加类；集合仅用于之后因其他原因重渲染时算出一致的 class
const readyIds = new Set<string>()
// 缩略图加载失败的照片 id：占位一直留着
const failedIds = new Set<string>()
// 放进网页时就已经看过的照片 id：图片从一开始就可见，不等加载事件和解码，也不淡入；没准备好时下面仍垫着占位。
// 在放进网页那一刻定下，之后重渲染不会打断第一次看的照片的淡入
const seenIds = new Set<string>()
function markReady(img: HTMLImageElement, id: string, failed: boolean) {
    // 解码期间该组可能已卸载又重新挂载，此时 img 已不在文档中，不记录
    if (!img.isConnected) return
    noteThumbReady()
    readyIds.add(id)
    if (failed) failedIds.add(id)
    else failedIds.delete(id)
    const inner = img.closest('.card-inner')
    inner?.classList.toggle('failed', failed)
    inner?.classList.add('ready')
}
// 加载完成后等位图解码好再显示：第一次看的此时开始淡入，看过的此时撤掉占位；解码失败也照常显示，但不算看过
function onThumbLoad(e: Event, p: Photo) {
    const img = e.target as HTMLImageElement
    const { id, thumbnailUrl: url } = p
    img.decode().then(() => {
        if (!img.isConnected) return
        markReady(img, id, false)
        if (url) markThumbSeen(id, url)
    }, () => markReady(img, id, false))
}
function onThumbError(e: Event, id: string) {
    forgetThumb(id)
    markReady(e.target as HTMLImageElement, id, true)
}

// 占位背景：thumbhash 模糊图 → 平均色 → 无（露出卡面的浅灰底）。
// 模糊图按原图比例铺开、顶端对齐，与真图的裁切一致（thumbhash 自带的比例很粗，直接 cover 会让长图错位）
function thumbPlaceholder(p: Photo): Record<string, string> | undefined {
    const url = decodeThumbHash(p.thumbhash)
    if (url) {
        const raw = p.aspectRatio || (p.width && p.height ? p.width / p.height : 0)
        return {
            backgroundImage: `url("${url}")`,
            backgroundSize: raw ? `100% ${(photoRatio(p) / raw) * 100}%` : 'cover',
            backgroundPosition: 'center top',
        }
    }
    const avg = parseAvgColor(p.thumbnailHash)
    return avg ? { backgroundColor: avg } : undefined
}

const containerRef = ref<HTMLElement | null>(null)
const shouldRender = ref(false)
// 曾经挂载过：卸载后的占位不再画骨架
const visited = ref(false)

const isPacked = computed(() => !!props.packedDays)
// 本组全部卡片（并排行为各天卡片按显示顺序拼接）
const cardList = computed<PhotoCard[]>(() =>
    props.packedDays ? props.packedDays.flatMap(d => d.cards) : (props.cards ?? [])
)
// 卡片的封面照片：布局估算与渲染都按它的宽高比
const photoList = computed<Photo[]>(() => cardList.value.map(c => c.photo))
// 折叠占位上显示的照片张数：一组连拍 / 包围按成员数计
const collapsedPhotoCount = computed(() =>
    cardList.value.reduce((n, c) => n + (c.seq ? c.seq.members.length : 1), 0)
)

// 瀑布流的布局：占位高度、挂载后的高度和每张卡片的位置都取自这里，三者一致，挂载与卸载不会引起跳动
const estimate = computed(() =>
    props.packedDays
        ? estimatePackedRow(props.packedDays, gridWidth.value)
        : estimateMasonry(cardList.value, gridWidth.value)
)

// 并排行：各天的起始列（0 起），以及日期标签条的列网格（与瀑布流的列数、列宽、间距一致）
const dayStarts = computed<number[]>(() => {
    const starts: number[] = []
    let col = 0
    for (const d of props.packedDays ?? []) {
        starts.push(col)
        col += d.cards.length
    }
    return starts
})
// 各天的标签文字：日期后附地点（如「7日 · 卡尔顿」）；有地点时悬浮显示完整标签，无地点则无提示。
// 按并排行缓存，只依赖这几天照片的地名与城市，地名被修改时自动更新
const dayPlaces = computed<string[]>(() => (props.packedDays ?? []).map(d => dayPlaceLabel(d.photos)))
const dayLabels = computed<string[]>(() =>
    (props.packedDays ?? []).map((d, i) => withPlace(`${d.date}日`, dayPlaces.value[i]))
)
const dayTips = computed<string[]>(() => dayLabels.value.map((l, i) => (dayPlaces.value[i] ? l : '')))
const labelsStyle = computed(() => {
    const n = estimate.value?.columnCount
    return n ? { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` } : undefined
})

// 渲染用的列结构：每列为其中的卡片。top 是卡片在列里的位置（px），
// long 表示被裁剪的长图
interface Cell {
    p: Photo
    top: number
    height: number
    long: boolean
    seq: PhotoCard['seq']
    imgStyle: Record<string, string | number>
    phStyle: Record<string, string> | undefined
}
const columns = computed<Cell[][]>(() => {
    const m = estimate.value
    if (!m) return []
    return m.items.map((col, ci) => {
        let y = 0
        return col.map((i, k) => {
            const p = photoList.value[i]
            const top = y
            const height = m.columns[ci][k]
            y += height + GAP
            return {
                p, top, height, long: isLongPhoto(p), seq: cardList.value[i].seq,
                imgStyle: { aspectRatio: photoRatio(p) },
                phStyle: thumbPlaceholder(p),
            }
        })
    })
})

// 只渲染屏幕附近的卡片：照片很多的一天不必整天都留在网页里
const range = shallowRef<CardRange | null>(null)
// 瀑布流顶端在屏幕上的位置
const gridTop = (el: HTMLElement) =>
    el.getBoundingClientRect().top + (isPacked.value ? PACKED_LABEL_HEIGHT : 0) + GRID_PADDING_TOP
function updateRange() {
    const el = containerRef.value
    const m = estimate.value
    if (!el || !m || !shouldRender.value || props.collapsed) return
    range.value = nextRange(range.value, gridTop(el), window.innerHeight, m.height - GRID_PADDING_Y)
}
// 上下多留一个卡片间距，连拍叠层伸出卡片外的部分也算在内
const nearColumns = computed<Cell[][]>(() => {
    const r = range.value
    if (!r) return columns.value.map(() => [])
    return columns.value.map(col => col.filter(c => c.top + c.height + GAP >= r[0] && c.top <= r[1]))
})
// 已经放进网页的照片 id
const nearIds = new Set<string>()
// 移除的卡片不再留就绪记录：再放回来是新的图片元素，要重新等它准备好。
// 新放进来的先判断是否看过（在渲染之前执行）
watch(nearColumns, (cols) => {
    const kept = new Set(cols.flatMap(col => col.map(c => c.p.id)))
    for (const ids of [readyIds, failedIds, seenIds, nearIds])
        for (const id of ids) if (!kept.has(id)) ids.delete(id)
    for (const col of cols)
        for (const { p } of col) {
            if (nearIds.has(p.id)) continue
            nearIds.add(p.id)
            if (p.thumbnailUrl && isThumbSeen(p.id, p.thumbnailUrl)) seenIds.add(p.id)
        }
    if (gifHover.value && !kept.has(gifHover.value)) resetGif()
})
const groupStyle = computed(() => {
    if (props.collapsed) return undefined
    const h = estimate.value?.height
    // 并排行的总高度还要加上日期标签条（估算高度只含下方网格）
    return h ? { minHeight: h + (isPacked.value ? PACKED_LABEL_HEIGHT : 0) + 'px' } : undefined
})

// 照片、宽度变化或重新展开后，按新的排版重算范围
watch([estimate, () => props.collapsed], () => {
    range.value = null
    updateRange()
}, { flush: 'post' })
// 折叠时 DOM 已被移除，同步清理 GIF 悬浮状态与淡入状态；并允许展开后重新按可见性挂载
watch(() => props.collapsed, (c) => {
    if (!c) return
    resetGif()
    readyIds.clear()
    failedIds.clear()
    seenIds.clear()
    nearIds.clear()
})

// 滞后区间：进入近区才挂载，离开远区才卸载，避免在边界来回挂载/卸载；与卡片的保留范围一致
const UNMOUNT_MARGIN = `${KEEP_SCREENS * 100}% 0px`

let unmountObserver: IntersectionObserver | null = null
let stopViewport: (() => void) | null = null
let stopLocator: (() => void) | null = null

function mountGroup() {
    if (shouldRender.value) return
    shouldRender.value = true
    visited.value = true
    updateRange()
}

// 在滚动事件里当场判断、当帧放入，不等 IntersectionObserver 的异步通知：跳到远处时不会晚一两帧
function onViewport() {
    if (shouldRender.value) updateRange()
    else if (containerRef.value && inMountRange(containerRef.value)) mountGroup()
}

function unmountGroup() {
    if (!shouldRender.value) return
    shouldRender.value = false
    range.value = null
    readyIds.clear()
    failedIds.clear()
    seenIds.clear()
    nearIds.clear()
    resetGif()
}

// 是否落在屏幕上下的挂载范围内
function inMountRange(el: HTMLElement) {
    const r = el.getBoundingClientRect()
    const margin = MOUNT_SCREENS * window.innerHeight
    return r.bottom >= -margin && r.top <= window.innerHeight + margin
}

// 卡片在屏幕上的位置，不要求它在网页里；供退出看图时滚回那张照片
function locate(id: string) {
    const el = containerRef.value
    if (!el || props.collapsed || !cardList.value.some(c => c.photo.id === id)) return null
    for (const col of columns.value)
        for (const c of col) if (c.p.id === id) return { top: gridTop(el) + c.top, height: c.height }
    return null
}

onMounted(() => {
    if (!containerRef.value) return
    registerGroupEl(containerRef.value)
    stopLocator = registerLocator(locate)
    stopViewport = onViewportChange(containerRef.value.parentElement ?? document.body, onViewport)

    unmountObserver = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) unmountGroup()
            }
        },
        { rootMargin: UNMOUNT_MARGIN, threshold: 0 }
    )

    unmountObserver.observe(containerRef.value)

    // 视窗内的分组首次渲染时直接挂载，避免先画一帧骨架；用 nextTick 等估算高度生效后再判断位置
    nextTick(() => {
        if (containerRef.value && inMountRange(containerRef.value)) mountGroup()
    })
})

onUnmounted(() => {
    unmountObserver?.disconnect()
    stopViewport?.()
    stopLocator?.()
    if (containerRef.value) unregisterGroupEl(containerRef.value)
})

// 复用格式化器：每次 toLocaleTimeString 都会新建一个，数百张卡片渲染时很慢
const timeFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hour12: false })

function formatDate(p: { dateTaken?: string }) {
    if (!p.dateTaken) return ''
    // 仅显示 HH:mm，按拍摄地时间
    const date = localWallTime(p.dateTaken)
    return date ? timeFormatter.format(date) : p.dateTaken
}
</script>

<style scoped src="./selectedCard.css"></style>
<style scoped>
.photo-group {
    min-height: 100px;
    padding-left: 32px;
}

.photo-grid {
    /* 间距与上下边距都来自 groupMetrics（根节点上的 CSS 变量），底部留出最后一行连拍卡片的叠层 */
    padding: var(--grid-pad-top) 0 var(--grid-pad-bottom);
}

/* 并排行顶部的日期标签条：高度须与 groupMetrics 的 PACKED_LABEL_HEIGHT 一致 */
.packed-labels {
    display: grid;
    column-gap: var(--grid-gap);
    align-items: center;
    box-sizing: border-box;
    height: 34px;
    padding-top: 2px;
}

/* 样式与 DateGroupHeader 的日级标签一致，但没有折叠箭头与数量；平时不可点击，选择模式下点击全选 / 取消当天 */
.packed-label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding-left: 4px;
    /* 时间轴/热力图跳转的落点：让开顶栏和固定行 */
    scroll-margin-top: var(--pin-scroll-margin, 88px);
    font-family: var(--font-kaiti);
    font-size: 15px;
    font-weight: 500;
    line-height: 22px;
    color: var(--g-text-muted, #888);
    white-space: nowrap;
    user-select: none;
    transition: color 0.4s;
}

/* 地点过长时在自己所占的列范围内单行省略，不侵入相邻日期 */
.packed-label-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}

/* 选择模式：并排行的日期标签可点击（全选 / 取消当天），勾选圈与日级标题一致 */
.packed-label.selectable {
    cursor: pointer;
}

.packed-label.selectable:hover {
    color: var(--g-accent, #a8812a);
}

.day-mark {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    box-sizing: border-box;
    border: 1.5px solid var(--g-text-muted, #888);
    border-radius: 50%;
    color: transparent;
    transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.packed-label.selectable:hover .day-mark,
.day-mark.some {
    border-color: var(--g-accent, #a8812a);
}

.day-mark.some {
    color: var(--g-accent, #a8812a);
}

.day-mark.all {
    border-color: var(--g-accent, #a8812a);
    background: var(--g-accent, #a8812a);
    color: #fff;
}

html.dark .day-mark.all {
    color: #05070f;
}

.masonry {
    display: flex;
    gap: var(--grid-gap);
}

.masonry-col {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
}

.collapsed-placeholder {
    padding: 14px;
    text-align: center;
    color: var(--g-text-muted, #888);
    font-family: var(--font-kaiti);
    font-size: 13px;
    background: var(--g-surface, rgba(128, 128, 128, 0.1));
    border: 1px dashed var(--g-border, rgba(128, 128, 128, 0.3));
    border-radius: 10px;
    margin: 8px 0;
    transition: background-color 0.4s, color 0.4s, border-color 0.4s;
}

.loading-placeholder {
    display: flex;
    flex-wrap: wrap;
    gap: var(--grid-gap);
    padding: var(--grid-pad-top) 0 var(--grid-pad-bottom);
    box-sizing: border-box;
}

/* 按真实列布局排列的骨架 */
.skeleton-col {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--grid-gap);
}

.skeleton-fill {
    flex: 1;
    height: 100%;
}

.skeleton-fixed {
    width: 200px;
    height: 150px;
}

.skeleton {
    background: var(--g-surface, #eee);
    border-radius: 10px;
}

.card {
    position: absolute;
    left: 0;
    right: 0;
    display: block;
    text-decoration: none;
    color: inherit;
}

.card-inner {
    position: relative;
    border-radius: 10px;
    overflow: hidden;
    background: var(--g-surface, #eee);
    box-shadow: var(--g-shadow, 0 2px 10px rgba(0, 0, 0, 0.12));
    transition: box-shadow 0.3s ease, background-color 0.4s;
}

.card:hover .card-inner {
    box-shadow: var(--g-shadow-hover, 0 10px 28px rgba(0, 0, 0, 0.28));
}

.img-container {
    position: relative;
    width: 100%;
    background: transparent;
    overflow: hidden;
}

.lazy-img {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    /* 过长的图片被裁剪时保留开头部分 */
    object-position: top;
    transform-origin: top;
    transition: transform 0.4s ease;
}

.card:hover .lazy-img {
    transform: scale(1.04);
}

/* 缩略图解码完成前透明，露出下面的占位；完成后在占位上淡入，期间不会露出空白 */
.thumb-img {
    opacity: 0;
    transition: transform 0.4s ease, opacity 0.2s ease;
}

.card-inner.ready .thumb-img {
    opacity: 1;
}

/* 本次打开网页期间已经显示过的照片：一开始就可见，不再淡入（悬浮放大的过渡保留） */
.card-inner:where(.seen) .thumb-img {
    opacity: 1;
    transition: transform 0.4s ease;
}

.thumb-ph {
    position: absolute;
    inset: 0;
    background-repeat: no-repeat;
}

/* 真图淡入完成后撤掉占位，免得透明图片透出模糊的底 */
.card-inner.ready:not(.failed) .thumb-ph {
    visibility: hidden;
    transition: visibility 0s linear 0.2s;
}

/* 加载失败：有占位就一直显示占位，不露出破图标记 */
.card-inner.failed.has-ph .thumb-img {
    visibility: hidden;
}

/* 长图标记：底部渐变暗示下方还有内容，右上角显示“长图”角标 */
.img-container.long::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 48px;
    background: linear-gradient(to top, rgba(0, 0, 0, 0.35), transparent);
    pointer-events: none;
}

.long-badge {
    position: absolute;
    top: 8px;
    right: 8px;
    z-index: 1;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    line-height: 1.6;
    color: #fff;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
    letter-spacing: 1px;
    pointer-events: none;
}

/* 连拍 / 包围曝光角标：样式同「长图」，放在左上角避免与右上角的长图角标重叠 */
/* 全局 body 是系统字体，角标须显式用楷体，与画廊其他文字一致 */
.seq-badge {
    right: auto;
    left: 8px;
    font-family: var(--font-kaiti);
}

/* 叠放卡片：封面与单张一样大，后面两层是组里的第 2、3 张，逐层压暗并向右下斜向错开，画在卡片间距里（不占布局）；
   错开量来自 groupMetrics 的 STACK_STEP（静止时每层错开）与 STACK_SPREAD（悬浮时向左上、右下各伸出），
   经根节点的 CSS 变量 --stack-step、--stack-spread 传入，在那里调整。
   isolation 让 .card 自成层叠上下文，负 z-index 不会漏到卡片之外 */
.card.is-seq {
    isolation: isolate;
}

.stack-layer {
    position: absolute;
    z-index: -1;
    inset: 0;
    border-radius: 10px;
    overflow: hidden;
    background: var(--g-surface, #eee);
    box-shadow: var(--g-shadow, 0 2px 10px rgba(0, 0, 0, 0.12));
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s ease, transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1), filter 0.45s ease;
}

.stack-layer img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
}

.stack-1 {
    transform: translate(var(--stack-step), var(--stack-step));
    filter: brightness(0.62) saturate(0.8);
}

.stack-2 {
    transform: translate(calc(var(--stack-step) * 2), calc(var(--stack-step) * 2));
    filter: brightness(0.42) saturate(0.6);
}

/* 封面就绪后叠层才淡入，与卡面同步 */
.card-inner.ready ~ .stack-layer {
    opacity: 1;
}

/* 封面不淡入时叠层也直接出现，只保留悬浮展开的过渡 */
.card-inner.seen ~ .stack-layer {
    opacity: 1;
    transition: transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1), filter 0.45s ease;
}

/* 悬浮：不像单张那样放大图片，而是整叠沿对角线展开并回到卡片格子的正中——静止时封面与其他卡片对齐、叠层只向右下伸出；
   悬浮后中间一层落在格子中心，封面向左上、最后一层向右下各伸出 --stack-spread，层间距随之拉大，停下时两侧对称 */
.card.is-seq .card-inner {
    transition: box-shadow 0.3s ease, background-color 0.4s,
        transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.card.is-seq:hover .card-inner {
    transform: translate(calc(var(--stack-spread) * -1), calc(var(--stack-spread) * -1));
}

.card.is-seq:hover .lazy-img {
    transform: none;
}

.card.is-seq:hover .stack-1 {
    transform: none;
    filter: brightness(0.72) saturate(0.85);
}

.card.is-seq:hover .stack-2 {
    transform: translate(var(--stack-spread), var(--stack-spread));
    filter: brightness(0.5) saturate(0.65);
}

/* 只有两张的组：层间距与三张组悬浮时相同（--stack-spread），只是少一层，所以整叠只伸出一半；
   封面与后层的中点落在格子中心，各向左上、右下伸出 --stack-spread / 2 */
.card.is-seq:not(:has(.stack-2)):hover .card-inner {
    transform: translate(calc(var(--stack-spread) / -2), calc(var(--stack-spread) / -2));
}

.card.is-seq:not(:has(.stack-2)):hover .stack-1 {
    transform: translate(calc(var(--stack-spread) / 2), calc(var(--stack-spread) / 2));
}

/* ---- 在垃圾桶里：图片变淡，右下角标出（右上角是 RAW、长图角标） ---- */
.card.trashed .lazy-img,
.card.trashed .stack-layer img {
    opacity: 0.32;
    filter: grayscale(0.6);
}

.trash-tag {
    position: absolute;
    right: 8px;
    bottom: 8px;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 26px;
    height: 26px;
    box-sizing: border-box;
    justify-content: center;
    padding: 0 6px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.62);
    color: #fff;
    font-family: var(--font-kaiti);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
}

/* ---- 选择模式 ---- */
.select-mode .card {
    cursor: pointer;
    user-select: none;
}

/* 左上角的勾选圈：未选中是空心半透明圈，选中是实心强调色加对勾；选中的卡片再加一圈强调色描边 */
/* 选中的卡片压暗一点，和没选中的区分得更清楚；悬浮时恢复 */
.card.selected .img-container {
    filter: brightness(0.82);
    transition: filter 0.2s ease;
}

.card.selected:hover .img-container {
    filter: none;
}

/* 选择模式下左上角留给勾选圈，连拍 / GIF 角标右移 */
.select-mode .seq-badge,
.select-mode .gif-badge {
    left: 40px;
}

/* 选择模式：悬浮时不播放 GIF、不放大图片、不弹出标题遮罩，不干扰点选 */
.select-mode .card:hover .lazy-img {
    transform: none;
}

.select-mode .card:hover .overlay {
    opacity: 0;
}

.select-mode .gif-live {
    display: none;
}

/* 连拍叠放卡片在选择模式下保持静止的错开位置，悬浮不展开，免得点选时卡片自己移动 */
.photo-grid.select-mode .card.is-seq:hover .card-inner {
    transform: none;
}

.photo-grid.select-mode .card.is-seq:hover .stack-1 {
    transform: translate(var(--stack-step), var(--stack-step));
    filter: brightness(0.62) saturate(0.8);
}

.photo-grid.select-mode .card.is-seq:hover .stack-2 {
    transform: translate(calc(var(--stack-step) * 2), calc(var(--stack-step) * 2));
    filter: brightness(0.42) saturate(0.6);
}

/* GIF 原图叠在静态缩略图上，加载完成且悬浮时才显示 */
.gif-live {
    opacity: 0;
    transition: transform 0.4s ease;
    pointer-events: none;
}

.gif-live.ready {
    opacity: 1;
}

/* 与长图角标并排，放在它左边 */
.raw-with-long {
    right: 56px;
}

/* 角标放左上角，避免与右上角的长图角标重叠 */
.gif-badge {
    right: auto;
    left: 8px;
}

/* 底部渐变遮罩：悬浮时淡入并上滑 */
.overlay {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 28px 12px 10px;
    color: #fff;
    background: linear-gradient(to top, rgba(0, 0, 0, 0.72), rgba(0, 0, 0, 0));
    opacity: 0;
    transform: translateY(8px);
    transition: opacity 0.3s ease, transform 0.3s ease;
    pointer-events: none;
}

.card:hover .overlay {
    opacity: 1;
    transform: translateY(0);
}

.title {
    font-family: var(--font-kaiti);
    font-weight: 600;
    font-size: 15px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

/* 与上方标题同为楷体，避免数字回落到系统默认字体 */
.date {
    font-family: var(--font-kaiti);
    opacity: 0.8;
    font-size: 12px;
}

/* 低动效：悬浮不缩放图片（保留遮罩淡入） */

:global(html[data-motion='low'] .photo-group .card-inner) {
    transition: box-shadow 0.3s ease, background-color 0.4s;
}

/* 低动效：真图好了直接换上 */
:global(html[data-motion='low'] .photo-group .thumb-img) {
    transition: none;
}

:global(html[data-motion='low'] .photo-group .card:hover .lazy-img) {
    transform: none;
}

:global(html[data-motion='low'] .photo-group .overlay) {
    transform: none;
}

:global(html[data-motion='low'] .photo-group .card.is-seq .card-inner) {
    transition: box-shadow 0.3s ease, background-color 0.4s;
}

:global(html[data-motion='low'] .photo-group .stack-layer) {
    transition: opacity 0.2s ease, box-shadow 0.3s ease, background-color 0.4s;
}

:global(html[data-motion='low'] .photo-group .card-inner.seen ~ .stack-layer) {
    transition: none;
}

/* 低动效：叠层保持静止的错开位置，悬浮时不拉开、不抬起 */
:global(html[data-motion='low'] .photo-group .card.is-seq:hover .card-inner) {
    transform: none;
}

:global(html[data-motion='low'] .photo-group .card.is-seq:hover .stack-1) {
    transform: translate(var(--stack-step), var(--stack-step));
}

:global(html[data-motion='low'] .photo-group .card.is-seq:hover .stack-2) {
    transform: translate(calc(var(--stack-step) * 2), calc(var(--stack-step) * 2));
}
</style>
