<template>
    <Teleport to="body">
        <Transition name="viewer">
            <div v-if="photo" class="viewer" :class="{ 'info-open': infoOpen }" role="dialog" aria-modal="true"
                :aria-label="photo.title || '照片查看'" @click.capture="onViewerClickCapture">
                <!-- 背景：当前照片缩略图放大模糊 -->
                <div class="viewer-bg-wrap">
                    <Transition name="bg-fade">
                        <div :key="photo.id" class="viewer-bg" :style="{ backgroundImage: photo.thumbnailUrl ? `url(&quot;${photo.thumbnailUrl}&quot;)` : undefined }"></div>
                    </Transition>
                </div>

                <div ref="mainViewRef" class="main-view">
                    <!-- 点图片以外的空白不再关闭查看器：左右两侧的热区切换上一张 / 下一张，上下的空白点了什么都不做 -->
                    <div ref="stageRef" class="stage" :class="{ zoomed: isZoomed, dragging: isDragging }"
                        :style="{ '--frame-w': frameWidth ? `${frameWidth}px` : '100%' }">
                        <div class="stage-inner">
                            <!-- 先显示缩略图占位，原图加载完成后淡入覆盖 -->
                            <div ref="frameRef" class="frame" :class="{ 'has-ratio': frameStyle }" :style="frameStyle">
                                <div class="zoom-layer" :style="transformStyle" @dblclick="onImageDblclick">
                                    <img v-if="photo.thumbnailUrl" class="img thumb-img" :src="photo.thumbnailUrl" alt="" decoding="async" draggable="false" />
                                    <img v-if="originalSrc && !originalFailed" :key="photo.id" class="img original-img"
                                        :class="{ loaded: originalLoaded }" :src="originalSrc" :alt="photo.title || ''" decoding="async" draggable="false"
                                        @load="onOriginalLoad" @error="originalFailed = true" />
                                </div>
                            </div>
                        </div>

                        <!-- 左右点击热区：图片左右两侧的空白（至少 48px 宽），从顶栏下方到胶片条上方。
                             放大后隐藏，空白处的拖动 / 滚轮交给缩放；键盘与读屏仍用下面的翻页按钮，热区不进 Tab 顺序 -->
                        <template v-if="!isZoomed">
                            <button v-if="hasPrev" type="button" class="nav-zone nav-zone-prev" tabindex="-1"
                                aria-label="上一张（←）" @mousedown.prevent @click="go(-1)"
                                @mouseenter="zoneHover = -1" @mouseleave="zoneHover = 0"></button>
                            <button v-if="hasNext" type="button" class="nav-zone nav-zone-next" tabindex="-1"
                                aria-label="下一张（→）" @mousedown.prevent @click="go(1)"
                                @mouseenter="zoneHover = 1" @mouseleave="zoneHover = 0"></button>
                        </template>

                        <div v-if="!originalLoaded && !originalFailed" class="status">原图加载中…</div>
                        <div v-else-if="originalFailed" class="status">原图无法显示，当前为缩略图</div>
                        <button v-if="isZoomed" class="status zoom-indicator" v-tooltip.top.dark="'还原（Esc）'" @click="resetZoom()">
                            {{ scalePercent }}% · 还原
                        </button>
                    </div>

                    <button v-if="hasPrev" class="nav-btn nav-prev" :class="{ hint: zoneHover === -1 && !isZoomed }"
                        v-tooltip.top.dark="'上一张（←）'" aria-label="上一张" @click="go(-1)">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M15 6l-6 6 6 6" />
                        </svg>
                    </button>
                    <button v-if="hasNext" class="nav-btn nav-next" :class="{ hint: zoneHover === 1 && !isZoomed }"
                        v-tooltip.top.dark="'下一张（→）'" aria-label="下一张" @click="go(1)">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9 6l6 6-6 6" />
                        </svg>
                    </button>

                    <div class="top-actions">
                        <span class="counter">{{ index + 1 }} / {{ photos.length }}</span>
                        <!-- 相册：弹出选择器，勾选 / 取消勾选即时加入 / 移出当前这一张（连拍组里只影响当前这张） -->
                        <div class="album-anchor">
                            <button class="pill-btn" :class="{ active: albumPickerOpen || !!albumCount }"
                                v-tooltip.bottom.dark="albumPickerOpen ? '' : '加入或移出相册'"
                                :aria-expanded="albumPickerOpen" @click="albumPickerOpen = !albumPickerOpen">
                                相册{{ albumCount ? ` · ${albumCount}` : '' }}
                            </button>
                            <AlbumPicker v-if="albumPickerOpen" mode="toggle" variant="viewer" placement="down"
                                align="right" :photo-ids="[photo.id]" @close="albumPickerOpen = false"
                                @notice="notify" />
                        </div>
                        <!-- 图标按钮组：成片旗标、对焦点、照片信息、快捷键、关闭，间距统一 -->
                        <div class="icon-group">
                            <!-- 成片开关：旗标，标记后点亮并填充旗面 -->
                            <button class="icon-btn pf-btn" :class="{ active: inPf }"
                                v-tooltip.bottom.dark="inPf ? '取消成片（P）' : '标为成片（P）'"
                                :aria-label="inPf ? '取消成片' : '标为成片'" :aria-pressed="inPf" @click="togglePortfolio">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path class="flag-face" d="M5 4.5h12.5l-2.5 4.25 2.5 4.25H5z" />
                                    <path d="M5 21V4" />
                                </svg>
                            </button>
                            <button v-if="focusPoint" class="icon-btn" :class="{ active: focusView }" v-tooltip.bottom.dark="'放大到对焦点（F）'"
                                aria-label="放大到对焦点" :aria-pressed="focusView" @click="toggleFocusZoom">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
                                    <path d="M12 9v6M9 12h6" />
                                </svg>
                            </button>
                            <button class="icon-btn" :class="{ active: infoOpen }" v-tooltip.bottom.dark="'照片信息（I）'"
                                aria-label="照片信息" :aria-pressed="infoOpen" @click="infoOpen = !infoOpen">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <circle cx="12" cy="12" r="9" />
                                    <path d="M12 11v6M12 7.5v.01" />
                                </svg>
                            </button>
                            <button class="icon-btn shortcuts-btn" :class="{ active: shortcutsOpen }" v-tooltip.bottom.dark="'快捷键'"
                                aria-label="快捷键" :aria-expanded="shortcutsOpen" @click="shortcutsOpen = !shortcutsOpen">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <rect x="2.5" y="6" width="19" height="12" rx="2" />
                                    <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
                                </svg>
                            </button>
                            <button class="icon-btn" v-tooltip.bottom.dark="'关闭（Esc）'" aria-label="关闭" @click="close">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M6 6l12 12M18 6L6 18" />
                                </svg>
                            </button>
                        </div>
                    </div>

                    <!-- 快捷键面板 -->
                    <Transition name="fade">
                        <div v-if="shortcutsOpen" class="shortcuts-panel">
                            <h3 class="group-title">快捷键</h3>
                            <div class="shortcut-list">
                                <template v-for="s in shortcuts" :key="s.desc">
                                    <div class="shortcut-keys">
                                        <span v-if="s.mouse" class="shortcut-mouse">{{ s.keys[0] }}</span>
                                        <template v-else>
                                            <kbd v-for="k in s.keys" :key="k">{{ k }}</kbd>
                                        </template>
                                    </div>
                                    <div class="shortcut-desc">{{ s.desc }}</div>
                                </template>
                            </div>
                        </div>
                    </Transition>

                    <!-- 连拍 / 包围曝光：胶片条上方始终预留一格位置（图片不随之缩放）；
                         当前照片属于一组时，这一组的全部成员从主胶片条后方上滑出现，离开时下滑收起 -->
                    <div class="seq-wrap" :class="{ open: !!curRun }" :inert="!curRun">
                        <div ref="seqStripRef" class="seq-strip" @wheel="onSeqStripWheel">
                            <template v-if="shownRun">
                                <span class="seq-label">{{ SEQ_LABELS[shownRun.kind] }} · {{ shownPos }} / {{ shownRun.end - shownRun.start + 1 }}</span>
                                <button v-for="m in shownMembers" :key="m.id" class="seq-thumb" :class="{ active: m.id === photoId }"
                                    :data-active="m.id === photoId || undefined" v-tooltip.top.dark="m.title" @click="select(m.id)">
                                    <img :src="m.thumbnailUrl" alt="" loading="lazy" />
                                </button>
                            </template>
                        </div>
                    </div>

                    <!-- 底部胶片条：一组连拍 / 包围只占一格（当前所在的组显示当前成员，其余显示封面） -->
                    <div ref="filmstripRef" class="filmstrip" @wheel="onFilmstripWheel">
                        <button v-for="it in filmItems" :key="it.p.id" class="film-thumb"
                            :class="{ active: it.active, stacked: !!it.run }"
                            :data-active="it.active || undefined" v-tooltip.top.dark="it.p.title" @click="select(it.p.id)">
                            <img :src="it.p.thumbnailUrl" alt="" loading="lazy" />
                            <span v-if="it.run" class="film-count">{{ it.run.end - it.run.start + 1 }}</span>
                        </button>
                    </div>
                </div>

                <!-- 右侧信息栏：始终渲染，开关靠 closed 类的 transform 过渡滑入 / 滑出
                     （CSS 过渡在中途反向时从当前位置接着走，连续快速开关不会跳）。
                     宽屏下主视图让出的宽度一次到位，图片和右侧按钮用 FLIP 动画平滑移过去，见 flipMainView -->
                <aside class="sidebar" :class="{ closed: !infoOpen }" :inert="!infoOpen">
                    <h2 class="sidebar-title">{{ photo.title || fileName }}</h2>

                    <section class="info-group">
                        <h3 class="group-title">基本信息</h3>
                        <template v-for="row in basicRows" :key="row.label">
                            <!-- 地点行：可修改时地名本身就是按钮（虚线下划线提示），点击打开修改地点对话框 -->
                            <div v-if="row.label === '地点'" class="info-row">
                                <span class="info-label">{{ row.label }}</span>
                                <span class="info-value">
                                    <button v-if="photo.placeGroupId" class="place-name-btn"
                                        :class="{ active: placeDialogOpen }" v-tooltip.bottom.dark="'修改地点'"
                                        @click="placeDialogOpen = true">{{ row.value }}</button>
                                    <template v-else>{{ row.value }}</template>
                                </span>
                            </div>
                            <!-- 图库行：悬停显示这张照片的完整文件路径 -->
                            <div v-else-if="row.label === '图库'" class="info-row">
                                <span class="info-label">{{ row.label }}</span>
                                <span class="info-value info-value-hint"
                                    v-tooltip.bottom.dark="filePath">{{ row.value }}</span>
                            </div>
                            <div v-else class="info-row">
                                <span class="info-label">{{ row.label }}</span>
                                <span class="info-value">{{ row.value }}</span>
                            </div>
                        </template>
                    </section>

                    <section v-if="shootingRows.length" class="info-group">
                        <h3 class="group-title">拍摄参数</h3>
                        <template v-for="row in shootingRows" :key="row.label">
                            <div class="info-row">
                                <span class="info-label">{{ row.label }}</span>
                                <span class="info-value">{{ row.value }}</span>
                            </div>
                        </template>
                    </section>

                    <section v-if="gps" class="info-group">
                        <h3 class="group-title">拍摄位置</h3>
                        <PhotoMiniMap :latitude="gps.lat" :longitude="gps.lng" :thumbnail-url="photo.thumbnailUrl"
                            :active="infoOpen" />
                    </section>

                    <!-- 后期：成片显示修图信息与原片入口；有成片指向的原片显示「未修图」与成片入口 -->
                    <section v-if="postProcess" class="info-group">
                        <h3 class="group-title">
                            后期
                            <span v-if="postProcess.basis" class="basis-hint"
                                v-tooltip.bottom.dark="postProcess.basis">ⓘ</span>
                        </h3>
                        <div v-if="postProcess.software" class="info-row">
                            <span class="info-label">软件</span>
                            <span class="info-value">{{ postProcess.software }}</span>
                        </div>
                        <div v-if="postProcess.exportTime" class="info-row">
                            <span class="info-label">导出时间</span>
                            <span class="info-value info-value-stack">
                                {{ postProcess.exportTime }}
                                <small v-if="postProcess.exportDelay">{{ postProcess.exportDelay }}</small>
                            </span>
                        </div>
                        <button v-for="c in postProcess.cards" :key="c.id" class="link-card" @click="select(c.id)">
                            <img class="link-card-thumb" :src="c.thumbnailUrl" alt="" />
                            <span class="link-card-text">
                                <span class="link-card-title">{{ c.title }}</span>
                                <small>{{ c.sub }}</small>
                            </span>
                            <svg class="link-card-arrow" viewBox="0 0 16 16" width="14" height="14" fill="none"
                                stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M6 3l5 5-5 5" />
                            </svg>
                        </button>
                    </section>
                </aside>
            </div>
        </Transition>
    </Teleport>

    <AlbumToast :notice="notice" variant="viewer" />

    <!-- 修改地点对话框 -->
    <PlaceEditDialog v-model:show="placeDialogOpen" :photo="photo" />
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { usePanZoom } from './usePanZoom'
import { useOriginalPreload } from './useOriginalPreload'
import type { Photo } from '../../stores/photos'
import PlaceEditDialog from './PlaceEditDialog.vue'
import PhotoMiniMap from './PhotoMiniMap.vue'
import AlbumPicker from '../album/AlbumPicker.vue'
import AlbumToast from '../album/AlbumToast.vue'
import { useNotice } from '../../composables/useNotice'
import { useAppEvents } from '../../composables/appEvents'
import { fetchMembership } from '../../utils/albumsApi'
import { useMotion } from '../../composables/motion'
import { usePhotosStore } from '../../stores/photos'
import { inPortfolio } from '../../utils/portfolio'
import { cameraName, lensName } from '../../utils/cameraNames'
import { SEQ_LABELS } from '../../utils/sequenceLabels'
import { libraryName, toDisplayPath } from '../../utils/libraryName'
import {
    formatCreativeStyle,
    formatExposureComp,
    formatExposureProgram,
    formatFlash,
    formatFocusDistance,
    formatMetering,
    formatShutterCount,
    formatStabilization,
    formatWhiteBalance,
} from '../../utils/shootingInfo'
import type { SequenceKind } from '../../stores/photos'

const props = defineProps<{
    // 查看器内切换的照片顺序（与画廊当前排序一致）
    photos: Photo[]
    // 当前查看的照片 id，为 null 时关闭
    photoId: string | null
    // 把列表里相邻、属于同一组连拍 / 包围曝光的照片当作一组：显示组内胶片条，主胶片条里一组只占一格。
    // 只有画廊这样传（它的列表把每组成员排在一起，且与画廊的正序 / 倒序一致）
    groupSequences?: boolean
}>()

const emit = defineEmits<{
    (e: 'update:photoId', id: string | null): void
}>()

const { isLow } = useMotion()

const index = computed(() => (props.photoId ? props.photos.findIndex((p) => p.id === props.photoId) : -1))
const photo = computed<Photo | null>(() => (index.value >= 0 ? props.photos[index.value] : null))
const hasPrev = computed(() => index.value > 0)
const hasNext = computed(() => index.value >= 0 && index.value < props.photos.length - 1)

// ---- 连拍 / 包围曝光 ----
// 列表里同一组的成员紧挨着排列：连续且 seqGroupId 相同的照片构成一个「段」（至少两张才算一组）
interface SeqRun {
    start: number // 在 photos 里的起止下标（含）
    end: number
    kind: SequenceKind
    cover: number // 封面（组内拍摄最早的一张）的下标
}

const seqRuns = computed(() => {
    const runs: SeqRun[] = []
    const runOf: number[] = new Array(props.photos.length).fill(-1)
    if (!props.groupSequences) return { runs, runOf }
    let i = 0
    while (i < props.photos.length) {
        const p = props.photos[i]
        let j = i
        if (p.seqGroupId && p.seqKind) {
            while (j + 1 < props.photos.length && props.photos[j + 1].seqGroupId === p.seqGroupId) j++
        }
        if (j > i) {
            let cover = i
            for (let k = i + 1; k <= j; k++) {
                if ((props.photos[k].seqIndex ?? Infinity) < (props.photos[cover].seqIndex ?? Infinity)) cover = k
            }
            for (let k = i; k <= j; k++) runOf[k] = runs.length
            runs.push({ start: i, end: j, kind: p.seqKind!, cover })
        }
        i = j + 1
    }
    return { runs, runOf }
})

// 当前照片所在的组；不在任何组里为 null
const curRun = computed<SeqRun | null>(() => {
    const r = index.value >= 0 ? seqRuns.value.runOf[index.value] : -1
    return r >= 0 ? seqRuns.value.runs[r] : null
})

// 组内胶片条展开 / 收起有高度过渡，收起期间内容要保留到过渡结束，所以记住最近一次所在的组与当前位置
const shown = ref<{ run: SeqRun; pos: number } | null>(null)
watch(() => [curRun.value, index.value] as const, ([r, i]) => {
    if (r) shown.value = { run: r, pos: i - r.start + 1 }
}, { immediate: true })
const shownRun = computed(() => shown.value?.run ?? null)
const shownPos = computed(() => shown.value?.pos ?? 0)
const shownMembers = computed(() => (shownRun.value ? props.photos.slice(shownRun.value.start, shownRun.value.end + 1) : []))

// 主胶片条的格子：每组只留一格
interface FilmItem {
    p: Photo
    active: boolean
    run: SeqRun | null
}
const filmItems = computed<FilmItem[]>(() => {
    const { runs, runOf } = seqRuns.value
    const items: FilmItem[] = []
    for (let i = 0; i < props.photos.length; i++) {
        const r = runOf[i]
        if (r < 0) {
            items.push({ p: props.photos[i], active: i === index.value, run: null })
            continue
        }
        const run = runs[r]
        const cur = index.value >= run.start && index.value <= run.end
        // 组内只在代表位置生成一格：当前所在的组用当前成员，其余用封面
        const rep = cur ? index.value : run.cover
        if (i === rep) items.push({ p: props.photos[i], active: cur, run })
    }
    return items
})

// ---- 成片：标记 / 取消（自动识别的修图默认已是成片）----
const store = usePhotosStore()
const inPf = computed(() => !!photo.value && inPortfolio(photo.value))

async function togglePortfolio() {
    const p = photo.value
    if (!p) return
    try {
        await store.setPortfolioPick(p.id, inPf.value ? 'exclude' : 'add')
    } catch (e) {
        console.error('更新成片标记失败', e)
    }
}

// ---- 相册：加入 / 移出当前这一张 ----
// 选择器是弹出层；Esc 由它先处理（先收起新建输入，再关闭它），不会同时关闭查看器，输入框里敲字也不触发下面的快捷键
const albumPickerOpen = ref(false)
const { notice, notify } = useNotice()

// 当前照片所在的相册数，显示在按钮上；切换照片时稍等一下再读，连续翻页不会每张都请求
const albumCount = ref(0)
let albumCountTimer: number | null = null
let albumCountSeq = 0
function refreshAlbumCount() {
    if (albumCountTimer != null) clearTimeout(albumCountTimer)
    const id = photo.value?.id
    if (!id) {
        albumCount.value = 0
        return
    }
    albumCountTimer = window.setTimeout(async () => {
        const seq = ++albumCountSeq
        try {
            const mem = await fetchMembership([id])
            if (seq === albumCountSeq && photo.value?.id === id) albumCount.value = mem.filter((m) => m.memberIds.length > 0).length
        } catch {
            // 读取失败就不显示数量，不影响其他功能
            if (seq === albumCountSeq) albumCount.value = 0
        }
    }, 200)
}
watch(() => photo.value?.id, refreshAlbumCount, { immediate: true })
watch(photo, (p) => {
    if (!p) albumPickerOpen.value = false
})
useAppEvents((e) => {
    if ((e.type === 'albums-changed' || e.type === 'reconnected') && photo.value) refreshAlbumCount()
})
onUnmounted(() => {
    if (albumCountTimer != null) clearTimeout(albumCountTimer)
})

// 宽屏默认展开信息栏，窄屏默认收起。窄屏断点与样式里 @media (max-width: 900px) 一致
const narrowQuery = window.matchMedia('(max-width: 900px)')
const infoOpen = ref(!narrowQuery.matches)

function select(id: string) {
    emit('update:photoId', id)
}

function go(delta: number) {
    const target = props.photos[index.value + delta]
    if (target) select(target.id)
}

function close() {
    emit('update:photoId', null)
}

// 鼠标停在左右点击热区上：对应一侧的翻页按钮点亮，提示点下去会翻到哪边（-1 左，1 右，0 都不在）
const zoneHover = ref<-1 | 0 | 1>(0)

// ---- 原图加载状态 ----
const originalLoaded = ref(false)
const originalFailed = ref(false)

// ---- 原图预读 ----
// 服务端对原图 no-store，浏览器不缓存，每次切回都要重读几十 MB。这里把当前与前后各一张原图读进内存，
// 切到相邻照片时直接用内存里的副本；只留这三张，其余中止读取并释放，关闭查看器时全部释放
const preload = useOriginalPreload()
const originalSrc = ref<string | null>(null)

watch(() => [photo.value?.id, props.photos] as const, () => {
    const p = photo.value
    if (!p) {
        preload.clear()
        originalSrc.value = null
        return
    }
    const cur = p.originalUrl || null
    const prev = props.photos[index.value - 1]?.originalUrl
    const next = props.photos[index.value + 1]?.originalUrl
    preload.keep([cur, prev, next])
    if (!cur) {
        originalSrc.value = null
        return
    }
    // 已在内存里的直接用；否则先等当前这张读完，再读相邻的，避免和当前这张抢带宽
    const ready = preload.ready(cur)
    originalSrc.value = ready
    if (ready) {
        preload.load(next)
        preload.load(prev)
        return
    }
    const id = p.id
    preload.load(cur).then((src) => {
        if (photo.value?.id !== id) return
        originalSrc.value = src
        preload.load(next)
        preload.load(prev)
    })
}, { immediate: true })
onUnmounted(() => preload.clear())

// 原图 3000 万像素级：img 用 decoding="async"，并等 decode() 完成再标记已加载，
// 否则浏览器在绘制时同步解码约 0.4s，期间画面停住、其他动画卡死
function onOriginalLoad(e: Event) {
    const img = e.target as HTMLImageElement
    const id = photo.value?.id
    const done = () => {
        if (photo.value?.id !== id) return // 解码期间已切走，忽略
        originalLoaded.value = true
    }
    if (img.decode) img.decode().then(done, done)
    else done()
}

watch(() => photo.value?.id, () => {
    originalLoaded.value = false
    originalFailed.value = false
    resetZoom(false)
})

// ---- 缩放 / 平移 ----
// 放大区域边长占整图宽高的比例
const FOCUS_ZOOM_SIZE = 0.2
const focusPoint = computed(() => photo.value?.exif?.FocusPoint ?? null)

const stageRef = ref<HTMLElement | null>(null)
const frameRef = ref<HTMLElement | null>(null)

// 最大缩放（按原图像素）：400%
const MAX_PIXEL_ZOOM = 4

// 原图宽度（像素，按显示方向）：优先取已加载原图的实际尺寸，其次用数据库记录的宽度
function imagePixelWidth() {
    const img = stageRef.value?.querySelector<HTMLImageElement>('.original-img.loaded')
    return img?.naturalWidth || photo.value?.width || 0
}

// 显示为 100% 时的缩放比：原图 1 像素对应屏幕 1 个物理像素。
// 缩放比 k 以"适应画框"为 1，画框宽 W 个 CSS 像素 = W × devicePixelRatio 个物理像素
function oneToOneScale(frameWidth: number, ratio = window.devicePixelRatio) {
    const natural = imagePixelWidth()
    if (!natural || !frameWidth) return 0
    return natural / (frameWidth * ratio)
}

// 屏幕缩放比例（窗口移到另一块屏幕、浏览器缩放时会变，此时会触发 resize）
const dpr = ref(window.devicePixelRatio)
function onWindowResize() {
    dpr.value = window.devicePixelRatio
}

// 最大缩放：不小于 4 倍和对焦放大倍数，且原图可放大到 MAX_PIXEL_ZOOM
function maxScale(frameWidth: number) {
    return Math.max(4, 1 / FOCUS_ZOOM_SIZE, MAX_PIXEL_ZOOM * oneToOneScale(frameWidth))
}

const { transformStyle, isZoomed, isDragging, focusView, scale, frameWidth, zoomAt, zoomToRegion, reset } =
    usePanZoom({ stageRef, frameRef, isLow, maxScale })

// 按原图像素计算的显示百分比。缩放比 k 相对适应画框，窗口或信息栏改变画框宽度时 k 不变，
// 实际的像素倍率随之变化，因此这里依赖画框宽度、屏幕缩放比例和原图是否加载完成
const scalePercent = computed(() => {
    void originalLoaded.value
    const base = oneToOneScale(frameWidth.value, dpr.value)
    return base ? Math.round((scale.value / base) * 100) : Math.round(scale.value * 100)
})

function resetZoom(animated = true) {
    reset(animated)
}

// 双击：放大时还原；未放大时以双击位置为中心放大到 100%（原图比屏幕小时改为放大 2 倍）
function onImageDblclick(e: MouseEvent) {
    if (isZoomed.value) {
        reset(true)
        return
    }
    const base = oneToOneScale(frameRef.value?.offsetWidth ?? 0)
    zoomAt(base > 1.05 ? base : 2, e.clientX, e.clientY)
}

// 已在对焦视图则还原，否则放大到对焦点（以对焦点为中心并限制在图内）
function toggleFocusZoom() {
    const fp = focusPoint.value
    if (!fp) return
    if (focusView.value) {
        reset(true)
        return
    }
    const s = FOCUS_ZOOM_SIZE
    const clamp = (v: number) => Math.min(Math.max(v, s / 2), 1 - s / 2)
    zoomToRegion(clamp(fp.x) - s / 2, clamp(fp.y) - s / 2, s)
}

// 按照片比例确定画框，缩略图与原图叠放在同一画框内，切换时不跳动
const frameStyle = computed(() => {
    const p = photo.value
    const ratio = p?.aspectRatio || (p?.width && p?.height ? p.width / p.height : undefined)
    return ratio ? { '--ratio': String(ratio) } : undefined
})

// ---- 胶片条：当前项保持居中 ----
const filmstripRef = ref<HTMLElement | null>(null)

// 刚打开时直接定位到当前项，之后切换照片才平滑滚动
watch(index, async (i, prev) => {
    if (i < 0) return
    const opening = prev === undefined || prev < 0
    await nextTick()
    const el = filmstripRef.value?.querySelector<HTMLElement>('[data-active]')
    const smooth = !opening && !isLow.value
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: smooth ? 'smooth' : ('instant' as ScrollBehavior) })
}, { immediate: true })

// 竖向滚轮转成横向滚动；触控板的横向滑动本身就能滚，不处理
function wheelToHorizontal(el: HTMLElement | null, e: WheelEvent) {
    if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
    e.preventDefault()
    // deltaMode：0 像素，1 行，2 页
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientWidth : 1
    el.scrollLeft += e.deltaY * unit
}
function onFilmstripWheel(e: WheelEvent) {
    wheelToHorizontal(filmstripRef.value, e)
}

// ---- 组内胶片条：当前成员保持居中（逻辑同主胶片条）----
const seqStripRef = ref<HTMLElement | null>(null)
watch(() => [index.value, curRun.value ? curRun.value.start : -1] as const, async ([i, start], old) => {
    if (i < 0 || start < 0) return
    // 刚打开、或刚进入另一组时直接定位（此时条还在展开，平滑滚动没有意义）
    const entering = !old || old[1] !== start
    await nextTick()
    const el = seqStripRef.value?.querySelector<HTMLElement>('[data-active]')
    const smooth = !entering && !isLow.value
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: smooth ? 'smooth' : ('instant' as ScrollBehavior) })
}, { immediate: true })
function onSeqStripWheel(e: WheelEvent) {
    wheelToHorizontal(seqStripRef.value, e)
}

// ---- 信息栏开关：主视图 FLIP ----
// 宽屏下信息栏与主视图并排。若直接过渡主视图宽度，每一帧都要重新布局，画框随容器查询逐帧变大小，
// 几千万像素的原图也要逐帧按新尺寸重新栅格化，开关时明显卡顿。
// 现在主视图的宽度一次切到位，再用 transform 把画框和贴右边的控件从原位置平滑移到新位置（FLIP），
// 动画只在合成层上进行；信息栏本身用 translateX 滑入 / 滑出，两者时长与缓动一致
const mainViewRef = ref<HTMLElement | null>(null)
const SIDEBAR_MS = 250 // 与样式里的 --v-sidebar-dur 一致
const FLIP_TARGETS = '.frame, .top-actions, .nav-next, .status, .shortcuts-panel'
let flipAnims: Animation[] = []

watch(infoOpen, async () => {
    const root = mainViewRef.value
    if (!root || isLow.value || narrowQuery.matches) return
    // 开关途中再按时，起点取当前动画所在的位置（getBoundingClientRect 含进行中的 transform）
    const first = new Map<HTMLElement, DOMRect>()
    root.querySelectorAll<HTMLElement>(FLIP_TARGETS).forEach((el) => first.set(el, el.getBoundingClientRect()))
    flipAnims.forEach((a) => a.cancel())
    flipAnims = []
    await nextTick()
    for (const [el, from] of first) {
        if (!el.isConnected) continue
        const to = el.getBoundingClientRect()
        if (!to.width || !to.height) continue
        const dx = from.left + from.width / 2 - (to.left + to.width / 2)
        const dy = from.top + from.height / 2 - (to.top + to.height / 2)
        const sx = from.width / to.width
        const sy = from.height / to.height
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002) continue
        // 元素自身已有的 transform（如居中用的 translateX(-50%)）叠在后面保留
        const base = getComputedStyle(el).transform
        const own = base === 'none' ? '' : ` ${base}`
        flipAnims.push(el.animate(
            [{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})${own}` }, { transform: base }],
            { duration: SIDEBAR_MS, easing: 'ease-out' },
        ))
    }
})
onUnmounted(() => flipAnims.forEach((a) => a.cancel()))

// ---- 打开时锁定页面滚动 ----
watch(() => photo.value !== null, (open) => {
    document.documentElement.style.overflow = open ? 'hidden' : ''
}, { immediate: true })

// 查看的照片因刷新等原因不存在时自动关闭
watch(index, (i) => {
    if (props.photoId && i < 0) close()
})

// ---- 地点 ----
// 修改地点对话框
const placeDialogOpen = ref(false)

// 切换照片或关闭查看器时关掉对话框
watch(() => photo.value?.id, () => {
    placeDialogOpen.value = false
})

// ---- 快捷键面板 ----
const shortcutsOpen = ref(false)

watch(photo, (p) => {
    if (!p) shortcutsOpen.value = false
})

// 面板打开时，点击面板以外的地方先收起面板（捕获阶段处理）。
// 点在图片、空白处或左右点击热区只收起面板，不翻页、不退出放大；
// 点在按钮上（翻页按钮、胶片条、顶栏）照常生效。
function onViewerClickCapture(e: MouseEvent) {
    if (!shortcutsOpen.value) return
    const target = e.target as Element | null
    if (target?.closest('.shortcuts-panel, .shortcuts-btn')) return
    shortcutsOpen.value = false
    if (!target?.closest('button') || target.closest('.nav-zone')) e.stopPropagation()
}

// 快捷键说明列表，修改 onKeydown 时需同步更新
const shortcuts: Array<{ keys: string[]; desc: string; mouse?: boolean }> = [
    { keys: ['←', '→'], desc: '上一张 / 下一张' },
    { keys: ['点击图片两侧'], desc: '上一张 / 下一张', mouse: true },
    { keys: ['F'], desc: '放大到对焦点 / 还原（仅限有对焦点的照片）' },
    { keys: ['P'], desc: '标为 / 取消成片' },
    { keys: ['I'], desc: '显示 / 隐藏照片信息' },
    { keys: ['Esc'], desc: '依次关闭本面板、照片信息（仅窄屏）、还原缩放、关闭查看器' },
    { keys: ['滚轮'], desc: '以指针为中心放大 / 缩小', mouse: true },
    { keys: ['拖动'], desc: '放大后平移查看', mouse: true },
    { keys: ['双击图片'], desc: '放大到 100%（原图像素）/ 还原', mouse: true },
]

// ---- 键盘操作 ----
function onKeydown(e: KeyboardEvent) {
    if (!photo.value) return
    // 修改地点对话框打开时不响应任何快捷键（对话框自身已拦截，这里兜底）
    if (placeDialogOpen.value) return
    // 输入框聚焦时不响应快捷键
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    if (e.key === 'Escape') {
        if (shortcutsOpen.value) shortcutsOpen.value = false
        // 窄屏下信息栏盖在图片上，先收起它；宽屏信息栏与图片并排，不参与 Esc 顺序
        else if (infoOpen.value && narrowQuery.matches) infoOpen.value = false
        else if (isZoomed.value) reset(true)
        else close()
    }
    else if (e.key === 'f' || e.key === 'F') {
        if (!focusPoint.value) return
        toggleFocusZoom()
    }
    else if (e.key === 'p' || e.key === 'P') {
        // 带修饰键（如 Ctrl+P 打印）不拦截；相册选择器打开时不响应；按住不放不重复切换
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (albumPickerOpen.value || e.repeat) return
        togglePortfolio()
    }
    else if (e.key === 'i' || e.key === 'I') {
        // 忽略规则与 P 键一致
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (albumPickerOpen.value || e.repeat) return
        infoOpen.value = !infoOpen.value
    }
    else if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
    else return
    e.preventDefault()
}

// ---- 字体预热 ----
// 信息栏的标签与参数用新晰黑和 Geist Mono，画廊里几乎用不到，第一次打开查看器时才按需下载几十个字形分片；
// 每到一片，浏览器都要把整页（画廊在下面有上万个节点）重新排版一次，正好落在打开的淡入动画里，明显掉帧。
// 这里在画廊空闲时先把这些固定文字要用的分片取回来，打开时就不必再等字体、反复重排
const WARM_TEXT_CJK =
    '基本信息拍摄参数位置后期图库文件名大小分辨率像素时间时区色彩空间国家城市地点坐标相机镜头焦距光圈快门' +
    '曝光补偿模式测光白平衡闪灯对焦距离防抖创意外观计数软件导出查看成片原未修图识别依据自动手动程序优先' +
    '中央重点平均多区点开关闭强制关闭未闪光约天小时分钟秒年月日'
const WARM_TEXT_LATIN = ' 0123456789.,:/×°+-()·ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
function warmViewerFonts() {
    if (!document.fonts?.load) return
    const run = () => {
        document.fonts.load('13px "LXGW Neo XiHei"', WARM_TEXT_CJK + WARM_TEXT_LATIN).catch(() => {})
        document.fonts.load('13px "Geist Mono"', WARM_TEXT_LATIN).catch(() => {})
    }
    if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 4000 })
    else setTimeout(run, 2000)
}

onMounted(() => {
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', onWindowResize)
    warmViewerFonts()
})
onUnmounted(() => {
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('resize', onWindowResize)
    document.documentElement.style.overflow = ''
})

// ---- 信息栏内容 ----
type InfoRow = { label: string; value: string }

const fileName = computed(() => {
    const key = photo.value?.storageKey
    return key ? key.split('/').pop() || key : photo.value?.title || ''
})

function formatBytes(bytes?: number) {
    if (!bytes) return ''
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

// 有拍摄时区（如 "+08:00"）时按照片当地时间显示，否则按本机时区显示
function formatDateTime(d?: string, offset?: string) {
    if (!d) return ''
    const date = new Date(d)
    if (isNaN(date.getTime())) return d
    const pad = (n: number) => String(n).padStart(2, '0')
    const m = offset?.match(/^([+-])(\d{2}):?(\d{2})$/)
    if (m) {
        const minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
        const t = new Date(date.getTime() + minutes * 60_000)
        return `${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`
    }
    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 十进制度数加南北 / 东西半球，如 31.4740°N；保留 4 位小数，精度约 10 米
function toDeg(value: number, pos: string, neg: string) {
    return `${Math.abs(value).toFixed(4)}°${value >= 0 ? pos : neg}`
}

function formatShutter(v?: number | string) {
    if (v == null || v === '') return ''
    if (typeof v === 'string') return v
    return v >= 1 ? `${v}s` : `1/${Math.round(1 / v)}`
}

function formatFocal(v?: number | string) {
    if (v == null || v === '') return ''
    return typeof v === 'number' ? `${v} mm` : v
}

function compactRows(rows: Array<[string, string | number | undefined | null]>): InfoRow[] {
    return rows
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([label, v]) => ({ label, value: String(v) }))
}

const basicRows = computed<InfoRow[]>(() => {
    const p = photo.value
    if (!p) return []
    const exif = p.exif || {}
    const w = p.width || exif.ImageWidth
    const h = p.height || exif.ImageHeight
    const offset = exif.OffsetTimeOriginal || exif.OffsetTime
    const lat = p.latitude ?? exif.GPSLatitude
    const lng = p.longitude ?? exif.GPSLongitude
    return compactRows([
        // 旧记录没有扫描根目录，不显示这一行
        ['图库', p.scanRoot ? libraryName(p.scanRoot) : ''],
        ['文件名', fileName.value],
        ['文件大小', formatBytes(p.fileSize)],
        ['分辨率', w && h ? `${w} × ${h}` : ''],
        ['像素', w && h ? `${((w * h) / 1e6).toFixed(2)} MP` : ''],
        ['拍摄时间', formatDateTime(p.dateTaken, offset)],
        ['时区', offset ? `UTC${offset}` : ''],
        ['色彩空间', exif.ColorSpace],
        ['国家', p.country],
        ['城市', p.city],
        ['地点', p.locationName],
        ['坐标', lat != null && lng != null ? `${toDeg(lat, 'N', 'S')}, ${toDeg(lng, 'E', 'W')}` : ''],
    ])
})

// 图库行悬停提示：照片文件的完整路径（storageKey 本身就是绝对路径）
const filePath = computed(() => {
    const p = photo.value
    const full = p?.storageKey || p?.scanRoot
    return full ? toDisplayPath(full) : ''
})

// 小地图用的 GPS：与「坐标」行取值一致，缺失或非有限数值时不显示地图
const gps = computed(() => {
    const p = photo.value
    if (!p) return null
    const exif = p.exif || {}
    const lat = Number(p.latitude ?? exif.GPSLatitude)
    const lng = Number(p.longitude ?? exif.GPSLongitude)
    if (p.latitude == null && exif.GPSLatitude == null) return null
    if (p.longitude == null && exif.GPSLongitude == null) return null
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
})

const shootingRows = computed<InfoRow[]>(() => {
    const exif = photo.value?.exif
    if (!exif) return []
    return compactRows([
        ['相机', cameraName(exif)],
        ['镜头', lensName(exif)],
        ['焦距', formatFocal(exif.FocalLength)],
        ['光圈', exif.FNumber ? `f/${exif.FNumber}` : ''],
        ['快门', formatShutter(exif.ExposureTime)],
        ['ISO', exif.ISO],
        ['曝光补偿', formatExposureComp(exif.ExposureCompensation)],
        ['曝光模式', formatExposureProgram(exif.ExposureProgram)],
        ['测光模式', formatMetering(exif.MeteringMode)],
        ['白平衡', formatWhiteBalance(exif.WhiteBalance, exif.ColorTemperature)],
        ['闪光灯', formatFlash(exif.Flash)],
        ['对焦距离', formatFocusDistance(exif.FocusDistance)],
        ['防抖', formatStabilization(exif.Stabilization)],
        ['创意外观', formatCreativeStyle(exif.CreativeStyle)],
        ['快门计数', formatShutterCount(photo.value?.shutterCount)],
    ])
})
// ---- 后期：修图信息 ----
const REASON_LABELS: Record<string, string> = {
    folder: '成片文件夹',
    'xmp-crs': 'Camera Raw 设置',
    'xmp-history': '编辑历史',
    derived: '找到原片',
    'modify-late': '修改时间晚于拍摄',
    filename: '文件名后缀',
    'size-mismatch': '尺寸与机型原生不同',
}

function reasonLabel(code: string) {
    if (code.startsWith('software:')) return '修图软件'
    return REASON_LABELS[code] ?? code
}

// 与服务端修图软件白名单同思路（前端只用来挑出“哪个字符串是修图软件”）
const EDITING_SOFTWARE_RE =
    /lightroom|photoshop|camera\s*raw|capture\s*one|\bdxo\b|photolab|luminar|affinity|\bgimp\b|darktable|rawtherapee|snapseed|vsco|pixelmator|醒图|hypic|美图|meitu|picsart|polarr|facetune|lensa|photoroom|topaz|skylum|nik\s*collection/i

// 去平台后缀与厂商前缀："Adobe Photoshop Lightroom Classic 14.5 (Macintosh)" -> "Lightroom Classic 14.5"
function cleanSoftware(raw: string) {
    return raw
        .replace(/\s*\((Macintosh|Windows|Mac OS X?|macOS)[^)]*\)\s*$/i, '')
        .replace(/\s+(Windows|Macintosh)$/i, '')
        .replace(/^Adobe\s+Photoshop\s+Lightroom/i, 'Lightroom')
        .replace(/^Adobe\s+/i, '')
        .trim()
}

function editingSoftware(p: Photo) {
    const hit = [p.software, p.creatorTool].find((v) => v && EDITING_SOFTWARE_RE.test(v))
    const raw = hit || p.creatorTool || p.software
    return raw ? cleanSoftware(raw) : ''
}

// 简称：去掉末尾版本号，如 "DxO PhotoLab 9.0.1" -> "DxO PhotoLab"
function shortSoftware(p: Photo) {
    return editingSoftware(p).replace(/\s+v?\d[\d.]*$/, '')
}

// 多软件流程：最终软件是 Lightroom / Photoshop，且 XMP 里有 DxO 命名空间字段，
// 或 Camera Raw 处理的文件名带 DxO（DxO 导出的 DNG），说明前面经过 DxO PhotoLab。
// 最终软件本身就是 DxO 时是单软件，不算
function viaDxo(p: Photo) {
    if (!/lightroom|photoshop/i.test(editingSoftware(p))) return false
    return p.hasDxoXmp === 1 || /dxo/i.test(p.rawFileName ?? '')
}

// 软件行："DxO PhotoLab → Lightroom Classic 15.4.1"（DxO 在 XMP 里不写版本号）
function softwareChain(p: Photo) {
    const sw = editingSoftware(p)
    return sw && viaDxo(p) ? `DxO PhotoLab → ${sw}` : sw
}

// 导出时间距拍摄多久，取最合适的单位
function formatDelay(from?: string, to?: string | null) {
    if (!from || !to) return ''
    const ms = new Date(to).getTime() - new Date(from).getTime()
    if (!Number.isFinite(ms) || ms <= 0) return ''
    const min = ms / 60_000
    if (min < 60) return `拍摄后 ${Math.max(1, Math.round(min))} 分钟`
    if (min < 24 * 60) return `拍摄后 ${Math.round(min / 60)} 小时`
    return `拍摄后 ${Math.round(min / 1440)} 天`
}

// 跳转目标必须在查看器当前的照片列表里，否则切过去会失效，此时不显示卡片
function linkTarget(id: string) {
    return props.photos.find((x) => x.id === id)
}

interface LinkCard { id: string; title: string; sub: string; thumbnailUrl?: string }

const postProcess = computed(() => {
    const p = photo.value
    if (!p) return null
    const edited = p.isEdited === 1
    const editedIds = p.editedPhotoIds ?? []
    if (!edited && !editedIds.length) return null

    const cards: LinkCard[] = []
    if (!edited) {
        for (const id of editedIds) {
            const t = linkTarget(id)
            if (!t) continue
            const sw = shortSoftware(t)
            const name = t.title || id
            cards.push({ id, title: '查看成片', sub: sw ? `${name} · ${sw}` : name, thumbnailUrl: t.thumbnailUrl })
        }
        // 成片都不在当前列表里时没有卡片，整个区块不显示，避免只剩一个空标题
        return cards.length ? { basis: '', software: '', exportTime: '', exportDelay: '', cards } : null
    }

    if (p.originalPhotoId) {
        const t = linkTarget(p.originalPhotoId)
        if (t) cards.push({ id: t.id, title: '查看原片', sub: t.title || t.id, thumbnailUrl: t.thumbnailUrl })
    }
    let reasons: string[] = []
    try {
        const arr = p.editReasons ? JSON.parse(p.editReasons) : []
        if (Array.isArray(arr)) reasons = arr.map(String)
    } catch { /* 忽略解析失败 */ }
    const offset = p.exif?.OffsetTimeOriginal || p.exif?.OffsetTime
    const basisItems = [...new Set(reasons.map(reasonLabel))]
    if (viaDxo(p)) basisItems.push('DxO 中间文件')
    return {
        basis: basisItems.length ? `识别依据：${basisItems.join('、')}` : '',
        software: softwareChain(p),
        exportTime: p.modifyDate ? formatDateTime(p.modifyDate, offset) : '',
        exportDelay: formatDelay(p.dateTaken, p.modifyDate),
        cards,
    }
})
</script>

<style scoped>
.viewer {
    /* 查看器挂在 body 下，继承不到画廊页的字体，这里同样默认楷体 */
    font-family: var(--font-kaiti);
    --v-sidebar-w: 320px;
    --v-sidebar-dur: 0.25s;
    --v-film-h: 84px;
    /* 组内胶片条高度（含上下留白）；该位置始终预留，翻页按钮按预留的高度居中 */
    --v-seq-h: 62px;
    --v-text: #f2f2f2;
    --v-text-muted: rgba(255, 255, 255, 0.55);
    --v-accent: #6cb4ff;
    --v-panel: rgba(18, 18, 22, 0.72);
    --v-border: rgba(255, 255, 255, 0.1);
    --v-btn: rgba(255, 255, 255, 0.1);
    --v-btn-hover: rgba(255, 255, 255, 0.2);

    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    overflow: hidden;
    background: #000;
    color: var(--v-text);
}

.viewer-bg {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center;
    filter: blur(48px) brightness(0.4) saturate(1.2);
    transform: scale(1.15);
}

/* 背景容器：自成层叠上下文，保证内部 z-index 不会盖过 .main-view */
.viewer-bg-wrap {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
}

/* 背景交叉淡入：新层在上方淡入，旧层保持不透明直到淡入结束（避免变暗闪烁）。
   leave-active 的 0.4s 延迟只是让 Vue 等到新层淡入完成后再卸载旧层 */
.bg-fade-enter-active {
    z-index: 1;
    transition: opacity 0.3s ease;
}

.bg-fade-leave-active {
    transition: opacity 0s linear 0.3s;
}

.bg-fade-enter-from {
    opacity: 0;
}

.bg-fade-leave-to {
    opacity: 0;
}

/* ---- 左侧主视图 ---- */
.main-view {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
}

/* 宽屏信息栏打开时主视图让出它的宽度。这里不加过渡：宽度一次到位，画框与右侧控件的移动由 FLIP 动画完成 */
.viewer.info-open .main-view {
    margin-right: var(--v-sidebar-w);
}

.stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    /* 向下延伸盖住组内胶片条的槽位（负 margin），底部留白相应加上槽位高度：
       图片位置不变，但裁剪范围到主胶片条为止，图片阴影在下方能自然淡出；放大时也可用这块区域 */
    padding: 72px 80px calc(12px + var(--v-seq-h));
    margin-bottom: calc(-1 * var(--v-seq-h));
    overflow: hidden;
}

.stage.zoomed {
    cursor: grab;
    touch-action: none;
}

.stage.dragging {
    cursor: grabbing;
}

/* 画框区域作为尺寸容器，画框按照片比例以 contain 方式适配 */
.stage-inner {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    container-type: size;
    pointer-events: none;
}

.frame {
    position: relative;
    /* 未知比例时铺满，图片自身 contain */
    width: 100%;
    height: 100%;
    box-shadow: 0 0 40px rgba(0, 0, 0, 0.6);
    pointer-events: auto;
}

/* 缩放层：包裹缩略图与原图，变换由 usePanZoom 逐帧驱动（不加 will-change，避免放大后发糊） */
.zoom-layer {
    position: absolute;
    inset: 0;
}

.frame.has-ratio {
    width: min(100cqw, 100cqh * var(--ratio));
    height: auto;
    aspect-ratio: var(--ratio);
}

.img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    user-select: none;
}

.original-img {
    opacity: 0;
    transition: opacity 0.3s ease;
}

.original-img.loaded {
    opacity: 1;
}

/* ---- 左右点击热区 ----
   宽度 = 图片左右两侧的空白（舞台宽减画框宽的一半），至少 48px；竖直方向从顶栏下方到组内胶片条槽位上方。
   本身透明，悬停时显示手形指针，并点亮同侧的翻页按钮作为提示 */
.nav-zone {
    position: absolute;
    top: 64px;
    bottom: var(--v-seq-h);
    width: max(48px, (100% - var(--frame-w, 100%)) / 2);
    padding: 0;
    border: none;
    background: none;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
}

.nav-zone-prev {
    left: 0;
}

.nav-zone-next {
    right: 0;
}

.nav-zone:focus {
    outline: none;
}

.status {
    position: absolute;
    left: 50%;
    bottom: calc(24px + var(--v-seq-h));
    transform: translateX(-50%);
    padding: 4px 12px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.5);
    color: var(--v-text-muted);
    font-family: var(--font-kaiti);
    font-size: 14px;
    pointer-events: none;
}

.zoom-indicator {
    bottom: calc(56px + var(--v-seq-h));
    border: none;
    cursor: pointer;
    pointer-events: auto;
    font-variant-numeric: tabular-nums;
}

.zoom-indicator:hover {
    background: rgba(0, 0, 0, 0.7);
    color: var(--v-text);
}

.nav-btn,
.icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: var(--v-btn);
    color: var(--v-text);
    cursor: pointer;
    backdrop-filter: blur(8px);
    transition: background 0.2s ease;
}

.nav-btn:hover,
.nav-btn.hint,
.icon-btn:hover,
.icon-btn.active {
    background: var(--v-btn-hover);
}

/* 键盘聚焦：2px 浅色描边（深色背景上看得清）；鼠标点击不显示 */
.nav-btn:focus-visible,
.icon-btn:focus-visible,
.pill-btn:focus-visible,
.zoom-indicator:focus-visible {
    outline: 2px solid var(--v-text);
    outline-offset: 2px;
}

.nav-btn:focus:not(:focus-visible),
.icon-btn:focus:not(:focus-visible),
.pill-btn:focus:not(:focus-visible),
.zoom-indicator:focus:not(:focus-visible) {
    outline: none;
}

.nav-btn svg,
.icon-btn svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
}

.nav-btn {
    position: absolute;
    top: calc((100% - var(--v-film-h) - var(--v-seq-h)) / 2);
    transform: translateY(-50%);
    width: 44px;
    height: 44px;
    transition: background 0.2s ease, translate 0.2s ease;
}

/* 悬停在点击热区上：按钮点亮，并朝翻页方向轻推一点 */
.nav-prev.hint {
    translate: -3px 0;
}

.nav-next.hint {
    translate: 3px 0;
}

.nav-prev {
    left: 20px;
}

.nav-next {
    right: 20px;
}

.top-actions {
    position: absolute;
    top: 14px;
    right: 16px;
    display: flex;
    align-items: center;
    gap: 8px;
}

.album-anchor {
    position: relative;
}

/* 图标按钮组：组内间距统一；与左侧「相册」文字按钮之间留出更宽的分组间隔 */
.icon-group {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: 6px;
}

.counter {
    margin-right: 4px;
    color: var(--v-text-muted);
    font-family: var(--font-kaiti);
    font-size: 15px;
    font-variant-numeric: tabular-nums;
}

.icon-btn {
    width: 36px;
    height: 36px;
}

/* 成片旗标：已标记时填充旗面 */
.pf-btn .flag-face {
    fill: transparent;
    transition: fill 0.2s ease;
}

.pf-btn.active .flag-face {
    fill: currentColor;
}

/* 相册按钮：与图标按钮同高的小胶囊，低调文字 */
.pill-btn {
    height: 36px;
    padding: 0 14px;
    border: none;
    border-radius: 999px;
    background: var(--v-btn);
    color: var(--v-text-muted);
    /* button 默认不继承字体，需显式指定楷体 */
    font-family: var(--font-kaiti);
    font-size: 14px;
    cursor: pointer;
    backdrop-filter: blur(8px);
    transition: background 0.2s ease, color 0.2s ease;
}

.pill-btn:hover,
.pill-btn.active {
    background: var(--v-btn-hover);
    color: var(--v-text);
}

/* ---- 快捷键面板 ---- */
.shortcuts-panel {
    position: absolute;
    top: 58px;
    right: 16px;
    z-index: 3;
    min-width: 240px;
    padding: 12px 14px;
    border: 1px solid var(--v-border);
    border-radius: 10px;
    background: var(--v-panel);
    backdrop-filter: blur(20px);
    font-family: var(--font-kaiti);
    font-size: 14px;
}

.shortcuts-panel .group-title {
    margin-bottom: 8px;
}

.shortcut-list {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 8px 14px;
}

.shortcut-keys {
    display: flex;
    gap: 4px;
}

.shortcut-keys kbd {
    min-width: 22px;
    padding: 1px 6px;
    border: 1px solid var(--v-border);
    border-radius: 4px;
    background: var(--v-btn);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
    text-align: center;
}

.shortcut-mouse {
    color: var(--v-text-muted);
}

.shortcut-desc {
    color: var(--v-text);
}

.fade-enter-active,
.fade-leave-active {
    transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
    opacity: 0;
}

/* ---- 胶片条 ---- */
.filmstrip {
    position: relative;
    flex: none;
    height: var(--v-film-h);
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 0 12px;
    overflow-x: auto;
    overflow-y: hidden;
    background: rgba(0, 0, 0, 0.45);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.film-thumb {
    flex: none;
    width: 64px;
    height: 56px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 6px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.06);
    cursor: pointer;
    opacity: 0.55;
    transition: opacity 0.2s ease, border-color 0.2s ease;
}

.film-thumb {
    position: relative;
}

.film-thumb:hover {
    opacity: 0.85;
}

/* 一组连拍 / 包围：缩略图右下角标出这组的张数 */
.film-count {
    position: absolute;
    right: 3px;
    bottom: 3px;
    min-width: 16px;
    padding: 0 4px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.65);
    color: #fff;
    font-family: var(--font-kaiti);
    font-size: 11px;
    line-height: 16px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
}

/* ---- 组内胶片条（连拍 / 包围曝光）：位于主胶片条上方 ----
   槽位始终预留（高度固定），图片区大小不随进出连拍组而变化；
   非连拍时槽位是透明空位，条带自身从主胶片条后方上滑出现 / 下滑收起 */
.seq-wrap {
    flex: none;
    height: var(--v-seq-h);
    /* 叠在图片区（.stage 延伸进来的部分）之上 */
    position: relative;
    z-index: 1;
    /* 用 clip 而不是 hidden：hidden 仍是可滚动容器，组内条居中时的 scrollIntoView 会把它纵向滚动，
       导致上滑时先冲过头再回落；clip 只裁剪、不可滚动 */
    overflow: clip;
}

.seq-strip {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 6px;
    height: var(--v-seq-h);
    padding: 0 12px;
    overflow-x: auto;
    overflow-y: hidden;
    /* 比主胶片条略亮，一眼看出这是「当前这组」 */
    background: rgba(255, 255, 255, 0.07);
    border-top: 1px solid var(--v-border);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
    /* 收起时下沉到槽位之外（被 .seq-wrap 裁掉，看起来缩进主胶片条后方） */
    transform: translateY(100%);
    transition: transform 0.5s ease;
}

.seq-wrap.open .seq-strip {
    transform: translateY(0);
}

.seq-label {
    flex: none;
    position: sticky;
    left: 0;
    z-index: 1;
    margin-right: 4px;
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--v-btn);
    color: var(--v-text-muted);
    font-family: var(--font-kaiti);
    font-size: 13px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}

.seq-thumb {
    flex: none;
    width: 56px;
    height: 46px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 6px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.06);
    cursor: pointer;
    opacity: 0.55;
    transition: opacity 0.2s ease, border-color 0.2s ease;
}

.seq-thumb:hover {
    opacity: 0.85;
}

.seq-thumb.active {
    border-color: #fff;
    opacity: 1;
}

.seq-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.film-thumb.active {
    border-color: #fff;
    opacity: 1;
}

.film-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}

/* ---- 右侧信息栏 ---- */
/* 叠在右侧（不参与 flex 布局），开关只动 transform / opacity，不逐帧改布局。
   宽屏下主视图用 margin-right 让出它的宽度（见 .viewer.info-open .main-view）；窄屏下盖在图片上 */
.sidebar {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 2;
    /* 全局 box-sizing: border-box，这就是整栏的外宽（含内边距与左边框） */
    width: var(--v-sidebar-w);
    overflow-y: auto;
    padding: 18px 20px 24px;
    background: var(--v-panel);
    border-left: 1px solid var(--v-border);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
    /* 关闭后等滑出结束再 visibility: hidden，收起后不留看不见却挡点击的残影 */
    transition:
        transform var(--v-sidebar-dur) ease-out,
        opacity var(--v-sidebar-dur) ease-out,
        visibility 0s linear 0s;
}

.sidebar.closed {
    /* 平移自身宽度的 100%：刚好整栏移出右边缘 */
    transform: translateX(100%);
    opacity: 0;
    visibility: hidden;
    transition:
        transform var(--v-sidebar-dur) ease-out,
        opacity var(--v-sidebar-dur) ease-out,
        visibility 0s linear var(--v-sidebar-dur);
}

/* 标题（文件名）与画廊卡片上的文件名同用霞鹜文楷，点开照片前后保持一致 */
.sidebar-title {
    margin: 0 0 18px;
    font-family: var(--font-kaiti);
    font-size: 16px;
    font-weight: 600;
    word-break: break-all;
}

.info-group + .info-group {
    margin-top: 22px;
}

.group-title {
    margin: 0 0 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--v-text-muted);
}

.basis-hint {
    margin-left: 4px;
    font-weight: 400;
    opacity: 0.35;
    cursor: default;
}

.basis-hint:hover {
    opacity: 0.7;
}

.info-value-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
}

.info-value-stack small {
    font-size: 11px;
    color: var(--v-text-muted);
    opacity: 0.8;
}

.link-card {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    margin-top: 8px;
    padding: 6px 10px 6px 6px;
    border: 0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.06);
    color: var(--v-text);
    text-align: left;
    cursor: pointer;
    transition: background 0.15s;
}

.link-card:hover {
    background: rgba(255, 255, 255, 0.12);
}

.link-card-thumb {
    width: 44px;
    height: 30px;
    flex: none;
    border-radius: 4px;
    object-fit: cover;
    background: rgba(255, 255, 255, 0.08);
}

.link-card-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
}

.link-card-text small {
    font-size: 11px;
    color: var(--v-text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.link-card-arrow {
    flex: none;
    color: var(--v-accent);
}

.info-row {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    padding: 5px 0;
    font-size: 13px;
}

/* 分组标题与标签用新晰黑，参数值英文数字用 Geist Mono、中文同为新晰黑 */
.sidebar .group-title,
.info-label {
    font-family: var(--font-data-cjk);
}

.info-label {
    flex: none;
    color: var(--v-text-muted);
}

/* 等宽字体较宽：按单词换行，单个词放不下时才在词内断开 */
.info-value {
    font-family: var(--font-data);
    text-align: right;
    overflow-wrap: anywhere;
}

/* 图库行：悬停有路径提示，用问号光标暗示可悬停 */
.info-value-hint {
    cursor: help;
}

/* ---- 地点行 ---- */
/* 地名即按钮：平时淡虚线下划线；悬停或对话框打开期间变实线并换成强调色。
   保持行内文字的排版（换行时下划线跟着每一行走） */
.place-name-btn {
    display: inline;
    padding: 0;
    border: none;
    background: none;
    font: inherit;
    text-align: inherit;
    color: inherit;
    cursor: pointer;
    text-decoration: underline dashed var(--v-text-muted);
    text-decoration-thickness: 1px;
    text-underline-offset: 4px;
    transition: color 0.15s, text-decoration-color 0.15s;
}

.place-name-btn:hover,
.place-name-btn:focus-visible,
.place-name-btn.active {
    color: var(--v-accent);
    text-decoration-style: solid;
    text-decoration-color: var(--v-accent);
    outline: none;
}

/* 窄屏：信息栏覆盖在右侧，图片区留白减小 */
@media (max-width: 900px) {
    .stage {
        padding: 56px 12px calc(12px + var(--v-seq-h));
    }

    /* 窄屏信息栏盖在图片上，主视图不让位 */
    .viewer.info-open .main-view {
        margin-right: 0;
    }

    .sidebar {
        width: min(var(--v-sidebar-w), 86vw);
        /* 顶部留出右上按钮组的高度，按钮组叠在信息栏上方 */
        padding-top: 64px;
        /* 盖在图片上，背后模糊让文字可读；宽屏下背后只是已模糊过的背景，不再叠一层模糊 */
        backdrop-filter: blur(20px);
    }

    /* 右上按钮组（含关闭、信息）层级高于信息栏，信息栏打开时仍可点 */
    .top-actions {
        z-index: 3;
    }

    .nav-btn {
        width: 38px;
        height: 38px;
    }

    .nav-prev {
        left: 8px;
    }

    .nav-next {
        right: 8px;
    }
}

/* ---- 打开 / 关闭过渡 ---- */
.viewer-enter-active,
.viewer-leave-active {
    transition: opacity 0.25s ease;
}

.viewer-enter-from,
.viewer-leave-to {
    opacity: 0;
}

/* 低动效：去掉过渡 */
:global(html[data-motion='low'] .viewer.viewer-enter-active),
:global(html[data-motion='low'] .viewer.viewer-leave-active),
:global(html[data-motion='low'] .viewer .original-img),
:global(html[data-motion='low'] .viewer .shortcuts-panel),
:global(html[data-motion='low'] .viewer .bg-fade-enter-active),
:global(html[data-motion='low'] .viewer .bg-fade-leave-active),
:global(html[data-motion='low'] .viewer .seq-strip),
:global(html[data-motion='low'] .viewer .sidebar) {
    transition: none;
}
</style>
