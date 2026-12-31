<template>
    <div class="photo-view" :class="{ 'has-source': !!photo?.fileKind || !!pick || live, 'has-scope': !!galleryScope, 'custom-strip': !!$slots.filmstrip }">
        <!-- 背景：打开查看器时固定为当前照片放大的 thumbhash（回退平均色 / 深色底），直到关闭都不再变动；去掉全屏 blur(48px) -->
        <div class="viewer-bg-wrap" aria-hidden="true">
            <div class="viewer-bg" :style="lockedBgStyle"></div>
            <div class="viewer-bg-dim"></div>
        </div>

        <div v-if="photo" ref="mainViewRef" class="main-view">
            <!-- 点图片以外的空白不再关闭查看器：左右两侧的热区切换上一张 / 下一张，上下的空白点了什么都不做 -->
            <div ref="stageRef" class="stage" :class="{ zoomed: isZoomed, scaled: scale > 1, dragging: isDragging }"
                :style="{ '--frame-w': frameWidth ? `${frameWidth}px` : '100%' }">
                <div class="stage-inner">
                    <!-- 缩略图 → 屏幕尺寸预览 → 原图：缩略图先占位，预览画出来后淡入覆盖；
                         原图只在放大到比预览更清晰时才加载，同样等画出来再淡入 -->
                    <div ref="frameRef" class="frame" @pointerdown="onFramePointerDown" :class="{ 'has-ratio': frameStyle }" :style="frameStyle">
                        <div class="zoom-layer" :style="[transformStyle, { '--photo-scale': scale }]" @dblclick="onImageDblclick">
                            <img v-if="photo.thumbnailUrl && !rawOnly(photo)" class="img thumb-img" :src="photo.thumbnailUrl" alt="" decoding="async" draggable="false" />
                            <img v-if="baseSrc && !baseFailed" :key="photoId" class="img base-img"
                                :class="{ loaded: baseLoaded, instant: baseInstant }" :src="baseSrc" :alt="photo.title || ''" decoding="async" draggable="false"
                                @load="onBaseLoad" @error="onBaseError" />
                            <!-- 放大时的瓦片：位置用占画框的百分比，随 zoom-layer 一起缩放，拖动和缩放时不需要逐帧更新 -->
                            <div v-if="tileLayer.tiles.value.length" class="tile-layer" aria-hidden="true">
                                <img v-for="t in tileLayer.tiles.value" :key="t.key" class="tile-img" :src="t.src" :style="t.style"
                                    alt="" decoding="async" draggable="false" />
                            </div>
                            <img v-if="hiResSrc && !originalFailed" :key="`${photo.id}:hi`" class="img original-img"
                                :class="{ loaded: originalLoaded }" :src="hiResSrc" alt="" decoding="async" draggable="false"
                                @load="onOriginalLoad" @error="originalFailed = true" />
                            <!-- 实况照片的视频：和照片一样大，随照片缩放，放完淡出 -->
                            <LiveVideo v-if="livePlay.clip.value" :key="livePlay.clip.value.n" :ref="livePlay.player" class="live-video" :class="{ shown: livePlay.shown.value }"
                                :src="liveVideoUrl(livePlay.clip.value.id)" :muted="!livePlay.sound.value"
                                @playing="livePlay.onPlaying" @ended="livePlay.onEnded" @fail="livePlay.onFail" />
                            <!-- 使用方叠在画面上的内容（如人脸框）：按画面的比例定位，随照片缩放 -->
                            <slot name="frame-overlay" :raw="rawShown" />
                            <svg v-if="markStyle" class="focus-mark" :style="markStyle" viewBox="0 0 64 64" aria-hidden="true">
                                <g>
                                    <path v-for="color in ['#000000b3', '#fff']" :key="color" :stroke="color"
                                        d="M10 21V10H21 M43 10H54V21 M54 43V54H43 M21 54H10V43" />
                                </g>
                            </svg>
                        </div>
                    </div>
                </div>

                <!-- 左右点击热区：图片左右两侧的空白（至少 48px 宽），从顶栏下方到胶片条上方。
                     放大后隐藏，空白处的拖动 / 滚轮交给缩放；键盘与读屏仍用下面的翻页按钮，热区不进 Tab 顺序 -->
                <template v-if="!isZoomed">
                    <button v-if="hasPrev" type="button" class="nav-zone nav-zone-prev" tabindex="-1"
                        :aria-label="ui('上一张（←）')" @mousedown.prevent @click="go(-1)"
                        @mouseenter="zoneHover = -1" @mouseleave="zoneHover = 0"></button>
                    <button v-if="hasNext" type="button" class="nav-zone nav-zone-next" tabindex="-1"
                        :aria-label="ui('下一张（→）')" @mousedown.prevent @click="go(1)"
                        @mouseenter="zoneHover = 1" @mouseleave="zoneHover = 0"></button>
                </template>

                <div v-if="!baseLoaded && !baseFailed" class="status">{{ ui('图片加载中…') }}</div>
                <div v-else-if="baseFailed" class="status">{{ rawOnly(photo) ? ui('RAW 读取失败') : ui('原图无法显示，当前为缩略图') }}</div>
                <button v-if="isZoomed" class="status zoom-indicator" @click="resetZoom()">
                    {{ scalePercent }}% · {{ ui('还原') }}
                </button>
            </div>

            <button v-if="hasPrev" class="nav-btn nav-prev" :class="{ hint: zoneHover === -1 && !isZoomed }" :aria-label="ui('上一张')" @click="go(-1)">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M15 6l-6 6 6 6" />
                </svg>
            </button>
            <button v-if="hasNext" class="nav-btn nav-next" :class="{ hint: zoneHover === 1 && !isZoomed }" :aria-label="ui('下一张')" @click="go(1)">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9 6l6 6-6 6" />
                </svg>
            </button>

            <slot name="stage-actions" />
            <div v-if="photo.fileKind || pick || live || galleryScope" class="source-bar">
                <div v-if="galleryScope" class="source-seg scope" role="group" :aria-label="ui('翻看范围')">
                    <button :class="{ active: galleryScope === 'results' }" :aria-pressed="galleryScope === 'results'"
                        @click="emit('gallery-scope', 'results')">{{ ui('筛选结果') }}</button>
                    <button :class="{ active: galleryScope === 'all' }" :aria-pressed="galleryScope === 'all'"
                        @click="emit('gallery-scope', 'all')">{{ ui('整个画廊') }}</button>
                </div>
            <!-- 显示哪个文件：两个都有的可切换；只有 RAW 的只标明，不能切换 -->
                <div v-if="canSwitch" class="source-seg" role="group" :aria-label="ui('显示的文件')">
                    <button :class="{ active: !rawOn }" :aria-pressed="!rawOn" @click="setRaw(false)">JPG</button>
                    <button :class="{ active: rawOn }" :aria-pressed="rawOn" @click="setRaw(true)">RAW</button>
                </div>
                <div v-else-if="photo.fileKind || pick" class="source-seg"><span class="active">{{ pick?.jpg ? 'JPG' : 'RAW' }}</span></div>
                <!-- 实况照片：点「实况」播放一次，喇叭开关声音 -->
                <div v-if="live" class="source-seg live">
                    <button class="live-play" :class="{ active: livePlaying }" :aria-pressed="livePlaying"
                        v-tooltip.bottom.dark="livePlaying ? ui('停止播放') : ui('播放实况')" @click="livePlay.toggle">
                        <LiveIcon :playing="livePlaying" :video="livePlay.player.value?.el" />{{ ui('实况') }}
                    </button>
                    <button class="live-sound" :class="{ off: !livePlay.sound.value }" :aria-label="livePlay.sound.value ? ui('关闭声音') : ui('打开声音')"
                        v-tooltip.bottom.dark="livePlay.sound.value ? ui('关闭声音') : ui('打开声音')" @click="livePlay.toggleSound">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z" />
                            <path v-if="livePlay.sound.value" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />
                            <path v-else d="m16 9.5 5 5m0-5-5 5" />
                        </svg>
                    </button>
                </div>
                <span v-if="photo.fileKind || pick" class="source-note" aria-live="polite">{{ rawNote }}</span>
            </div>

            <div class="top-actions">
                <span class="counter">{{ index + 1 }} / {{ photos.length }}</span>
                <slot name="actions" />
                <!-- 图标按钮组：对焦点前后由使用方补上自己的按钮，间距统一 -->
                <div class="icon-group">
                    <slot name="icons-before" />
                    <button v-if="focusPoint" class="icon-btn" :class="{ active: focusView }" v-tooltip.bottom.dark="ui('放大到对焦点')"
                        :aria-label="ui('放大到对焦点')" :aria-pressed="focusView" @click="toggleFocusZoom">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
                            <circle class="fill" cx="12" cy="12" r="5" />
                            <path class="on-fill" d="M12 9v6M9 12h6" />
                        </svg>
                    </button>
                    <slot name="icons-after" />
                </div>
            </div>

            <!-- 照片下方的两排放在一起：占满屏幕时一起滑出来，盖在照片上 -->
            <div class="bottom-bar">
                <!-- 胶片条上方那一格：使用方可用 #strip-top 换成自己的内容 -->
                <slot name="strip-top">
                    <!-- 连拍 / 包围曝光：胶片条上方始终预留一格位置（图片不随之缩放）；
                         当前照片属于一组时，这一组的全部成员从主胶片条后方上滑出现，离开时下滑收起 -->
                    <div class="seq-row">
                        <div class="seq-wrap" :class="{ open: !!curRun }" :inert="!curRun">
                            <div ref="seqStripRef" class="seq-strip" @wheel="seqSmooth.onWheel" @scroll.passive="seqSmooth.onScroll"
                                @pointerdown.passive="seqSmooth.cancel" @touchstart.passive="seqSmooth.cancel">
                                <template v-if="shownRun">
                                    <span class="seq-label">{{ SEQ_LABELS[shownRun.kind] }} · {{ shownPos }} / {{ shownRun.end - shownRun.start + 1 }}</span>
                                    <button v-for="m in shownMembers" :key="m.id" class="seq-thumb" :class="{ active: m.id === photoId }"
                                        :data-active="m.id === photoId || undefined" v-tooltip.top.dark="m.title" @click="select(m.id)">
                                        <img :src="m.thumbnailUrl" alt="" loading="lazy" />
                                    </button>
                                </template>
                            </div>
                        </div>
                        <!-- 这一格的最右边：位置固定，连拍那一排用左边剩下的宽度 -->
                        <slot name="strip-end" />
                    </div>
                </slot>

                <!-- 底部胶片条：使用方可用 #filmstrip 插槽换成自己的条（如相册的齿孔胶片），不传时用下面的默认条。
                     默认条里一组连拍 / 包围只占一格（当前所在的组显示当前成员，其余显示封面） -->
                <slot name="filmstrip" :photo="photo" :index="index" :select="selectIndex">
                    <div ref="filmstripRef" class="filmstrip" @wheel="filmSmooth.onWheel" @scroll.passive="filmSmooth.onScroll"
                        @pointerdown.passive="filmSmooth.cancel" @touchstart.passive="filmSmooth.cancel">
                        <template v-for="it in filmItems" :key="viewKey(it.p)">
                            <button class="film-thumb"
                                :class="{ active: it.active, stacked: !!it.run }"
                                :data-active="it.active || undefined" v-tooltip.top.dark="thumbTip ? thumbTip(it.p) : it.p.title"
                                :tabindex="$slots.thumb && !it.active ? -1 : undefined" @click="select(viewKey(it.p))">
                                <img :src="it.p.thumbnailUrl" alt="" loading="lazy" />
                                <span v-if="it.run" class="film-count">{{ it.run.end - it.run.start + 1 }}</span>
                            </button>
                            <!-- 使用方叠在缩略图上的内容（如勾选圆圈），宽高与缩略图相同 -->
                            <slot v-if="$slots.thumb" name="thumb" :photo="it.p" :active="it.active" />
                        </template>
                    </div>
                </slot>
            </div>
        </div>

        <!-- 使用方叠在上面的内容（信息卡片、快捷键面板等） -->
        <slot />
    </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 看图：背景、缩略图 → 预览 → 原图、缩放与瓦片、对焦点、翻页、JPG / RAW 切换、底部胶片条。
 * 照片查看器（PhotoViewer.vue）和「地点」界面共用；顶栏按钮、胶片条上的附加内容由使用方用插槽补上
 */
import { ref, computed, watch, nextTick, onMounted, onUnmounted, type CSSProperties } from 'vue'
import LiveIcon from './LiveIcon.vue'
import LiveVideo from './LiveVideo.vue'
import { useLivePlay } from './useLivePlay'
import { liveVideoUrl } from '../../utils/liveVideo'
import { usePanZoom } from './usePanZoom'
import { useFocusMark } from '../../composables/focusMark'
import { useImagePreload } from './useImagePreload'
import { useTileLayer } from './useTileLayer'
import { afterPaint } from './afterPaint'
import { viewKey, type ViewPhoto } from '../../utils/pickFolders'
import type { Photo, SequenceKind } from '../../stores/photos'
import type { GalleryScope } from '../../utils/galleryViewer'
import { placeholderStyle } from '../../utils/thumbhash'
import { useMotion } from '../../composables/motion'
import { useSmoothHScroll } from '../../composables/useSmoothHScroll'
import { SEQ_LABELS } from '../../utils/sequenceLabels'
import { matches } from '../../composables/shortcuts'

const props = defineProps<{
    photos: Photo[]
    photoId: string
    // 把列表里相邻、属于同一组连拍 / 包围曝光的照片当作一组：显示组内胶片条，主胶片条里一组只占一格
    groupSequences?: boolean
    galleryScope?: GalleryScope
    // 打开时从这块屏幕区域（通常是被点的缩略图）平滑展开到画框
    openFrom?: { x: number; y: number; w: number; h: number } | null
    // 胶片条缩略图的悬停提示，不传时是照片标题
    thumbTip?: (p: Photo) => string
}>()

const emit = defineEmits<{
    (e: 'frame-pointer-down', event: PointerEvent): void
    (e: 'select', id: string): void
    (e: 'gallery-scope', scope: GalleryScope): void
    (e: 'notice', text: string, error: boolean): void
}>()

const { isLow } = useMotion()

const index = computed(() => props.photos.findIndex((p) => viewKey(p) === props.photoId))
const photo = computed<ViewPhoto | null>(() => props.photos[index.value] ?? null)
// 背景从打开到关闭都固定用打开时那张照片的 thumbhash（回退平均色 / 深色底）；那张的数据还没读到时等它读到
const lockedBgStyle = ref<CSSProperties | undefined>(undefined)
const openedId = props.photoId
watch(photo, (p) => {
    if (!lockedBgStyle.value && p && viewKey(p) === openedId) lockedBgStyle.value = placeholderStyle(p)
}, { immediate: true })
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
watch(() => [curRun.value, index.value, props.photos] as const, ([r, i, photos], old) => {
    if (r) shown.value = { run: r, pos: i - r.start + 1 }
    else if (photos !== old?.[2]) shown.value = null // 旧组的下标不能套用到另一份列表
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

function select(id: string) {
    emit('select', id)
}

// 按 photos 里的下标切换（供 #filmstrip 插槽使用）
function selectIndex(i: number) {
    const target = props.photos[i]
    if (target) select(viewKey(target))
}

function go(delta: number) {
    selectIndex(index.value + delta)
}

// ---- 打开动画：从缩略图位置展开到画框（低动效时直接出现）----
onMounted(async () => {
    const from = props.openFrom
    if (!from || isLow.value) return
    await nextTick()
    const el = frameRef.value
    if (!el?.animate) return
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return
    // 等比缩放（缩略图是裁成方格的，按较大的一边对齐，和格子里看到的大小相当）
    const k = Math.max(from.w / r.width, from.h / r.height)
    const dx = from.x + from.w / 2 - (r.left + r.width / 2)
    const dy = from.y + from.h / 2 - (r.top + r.height / 2)
    el.animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${k})`, opacity: 0.6 }, { transform: 'none', opacity: 1 }],
        { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
})

// 鼠标停在左右点击热区上：对应一侧的翻页按钮点亮，提示点下去会翻到哪边（-1 左，1 右，0 都不在）
const zoneHover = ref<-1 | 0 | 1>(0)

// ---- 图片加载：缩略图 → 屏幕尺寸预览 → 原图 ----
// 有预览（像素很多的照片）时平时只显示预览；放大到比预览更清晰时才加载原图，换张时释放。
// 没有预览的照片（截图、手机直出、小图、HEIC 转出的 JPEG）本来就小，直接把原图当作平时显示的这一层。
const baseLoaded = ref(false) // 平时显示的那一层（预览或小图原图）已经画出来
const baseFailed = ref(false)
const originalLoaded = ref(false) // 原图（放大用）已经画出来
const originalFailed = ref(false)
// 预览读不出来（现场生成失败等）的那张照片，退回原图
const brokenPreviewId = ref<string | null>(null)

// ---- JPG / RAW 切换 ----
// 显示 RAW 就是显示 RAW 文件里相机自带的预览图。rawOn 是选中的，rawShown 是画面上的：读完才换，期间留着原来的画面
const rawOn = ref(false)
const rawShown = ref(false)
interface PhotoFiles {
    jpg: { name: string; size: number | null } | null
    raw: { name: string; size: number | null; readable: boolean; preview: { width: number; height: number } | null; small: boolean } | null
    video: { name: string; size: number | null } | null
}
const files = ref<PhotoFiles | null>(null)
// 选片夹里只有照片，没有视频
const live = computed(() => !!photo.value?.isLivePhoto && !photo.value.pick)
const livePlay = useLivePlay({
    liveId: computed(() => (live.value ? photo.value!.id : null)),
    onError: (text) => emit('notice', text, true),
})
const livePlaying = livePlay.playing
function onFramePointerDown(e: PointerEvent) {
    livePlay.onPointerDown(e)
    emit('frame-pointer-down', e)
}
watch(() => [photo.value?.id, photo.value?.fileKind, live.value] as const, async ([id, kind, video]) => {
    files.value = null
    if (!id || !(kind || video)) return
    try {
        const res = await fetch(`/api/photos/${encodeURIComponent(id)}/files`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as PhotoFiles
        if (photo.value?.id === id) files.value = data
    } catch (e) {
        console.error('读取文件信息失败', e)
    }
}, { immediate: true })
// 只选了配对中的 RAW 时，预读、放大和切图都沿用 RAW 预览链路，不回退到 JPG。
const pick = computed(() => photo.value?.pick)
const canSwitch = computed(() => photo.value?.fileKind === 'jpg+raw' && (!pick.value || !!(pick.value.jpg && pick.value.raw)))
function rawOnly(p?: ViewPhoto | null) {
    const item = p?.pick
    return p?.fileKind === 'jpg+raw' && !!item?.raw && !item.jpg
}
const rawUrlOf = (id: string) => `/api/photos/${encodeURIComponent(id)}/raw`
const viewingRaw = computed(() => rawOn.value || photo.value?.fileKind === 'raw')
const rawNote = computed(() => {
    const raw = files.value?.raw
    if (!viewingRaw.value || !raw) return ''
    if (!raw.readable) return ui('读取失败')
    if (!raw.preview) return ui('没有自带预览图')
    return raw.small ? `${ui('预览较小')} · ${raw.preview.width} × ${raw.preview.height}` : ui('相机自带预览图')
})
// 正在显示的自带预览图的尺寸；显示的不是 RAW 时为 null
const rawSize = computed(() => {
    const p = photo.value
    if (rawShown.value) return files.value?.raw?.preview ?? null
    return p?.fileKind === 'raw' && p.width && p.height ? { width: p.width, height: p.height } : null
})

async function setRaw(on: boolean) {
    const p = photo.value
    if (!p || !canSwitch.value || rawOn.value === on) return
    rawOn.value = on
    const url = on ? `${rawUrlOf(p.id)}?screen=1` : baseUrlOf(p)
    const src = await preload.load(url)
    if (photo.value?.id !== p.id || rawOn.value !== on) return
    // 读不出来时预读给回原地址
    if (on && !src.startsWith('blob:')) {
        preload.drop(url)
        rawOn.value = false
        emit('notice', ui('RAW 读取失败'), true)
        return
    }
    tileLayer.reset()
    releaseHiRes()
    // 对焦放大时保留视野，画框变化由 usePanZoom 按比例调整。等新画面读到宽度再判断是否需要瓦片。
    if (!fromFocus.value) resetZoom(false)
    previewWidth.value = 0
    rawShown.value = on
    baseInstant.value = true
    baseSrc.value = src
}

const hasPreview = computed(() => {
    if (rawShown.value) return !!rawSize.value && !!previewWidth.value && rawSize.value.width > previewWidth.value
    return !!photo.value?.previewUrl && brokenPreviewId.value !== photo.value.id
})
const baseUrlOf = (p: Photo | undefined) => p && rawOnly(p) ? `${rawUrlOf(p.id)}?screen=1`
    : (p?.previewUrl && brokenPreviewId.value !== p.id ? p.previewUrl : p?.originalUrl) || null

// ---- 预读 ----
// 当前与前后各一张的「平时显示那一层」读进内存（预览很小，只预读预览，不预读原图），切到相邻照片时直接用内存里的解码结果；
// 只留这三张，其余中止读取并释放，关闭查看器时全部释放
const preload = useImagePreload()
const baseSrc = ref<string | null>(null)
// 预读已经命中（切到相邻照片）时不再淡入：没有在等什么，淡入只会让清晰的图晚 0.3 秒才完全出现；
// 没命中（第一张、跳转、快翻）才保留从缩略图淡入到预览的过渡
const baseInstant = ref(false)

watch(() => [props.photoId, props.photos, brokenPreviewId.value, photo.value?.fileKind] as const, ([curId], old) => {
    const p = photo.value
    // 换张默认看 JPG，选片夹仅加入 RAW 时直接看 RAW。
    if (curId !== old?.[0] || !canSwitch.value) rawOn.value = rawShown.value = rawOnly(p)
    else if (rawOn.value) return
    if (!p) {
        preload.clear()
        baseSrc.value = null
        return
    }
    const cur = baseUrlOf(p)
    const prev = baseUrlOf(props.photos[index.value - 1])
    const next = baseUrlOf(props.photos[index.value + 1])
    preload.keep([cur, prev, next])
    if (!cur) {
        baseSrc.value = null
        return
    }
    // 已在内存里的直接用；否则先等当前这张读完，再读相邻的，避免和当前这张抢带宽
    const ready = preload.ready(cur)
    baseInstant.value = !!ready
    baseSrc.value = ready
    if (ready) {
        preload.load(next)
        preload.load(prev)
        return
    }
    const id = p.id
    const list = props.photos
    preload.load(cur).then((src) => {
        if (photo.value?.id !== id || props.photos !== list || baseUrlOf(photo.value) !== cur || (rawShown.value && !rawOnly(photo.value))) return
        baseSrc.value = src
        preload.load(next)
        preload.load(prev)
    })
}, { immediate: true })
onUnmounted(() => {
    preload.clear()
    hiResPreload.clear()
})

// 「画出来」的判断：decode() 完成后再等两帧（afterPaint）才把 loaded 置真，淡入动画才开始。
// 只等 load 事件不行：几千万像素的图在 load 之后还要解码、切块上传显存，画面卡住的那几百毫秒里淡入就已经开始播放了
function onBaseLoad(e: Event) {
    const img = e.target as HTMLImageElement
    const id = photo.value?.id
    previewWidth.value = img.naturalWidth
    // 不淡入时没有动画要保护，直接显示（浏览器自己画好前缩略图仍在下面垫着）
    if (baseInstant.value) {
        baseLoaded.value = true
        return
    }
    afterPaint(img).then(() => {
        if (photo.value?.id !== id) return // 等待期间已切走，忽略
        baseLoaded.value = true
    })
}

function onBaseError() {
    // 预览读不出来：改用原图；原图本身也读不出来才算失败
    if (!rawShown.value && hasPreview.value && photo.value?.originalUrl) {
        brokenPreviewId.value = photo.value.id
        baseLoaded.value = false
        return
    }
    baseFailed.value = true
}

// 预览图的像素宽度（按显示方向），用来判断放大到多少倍时预览不够清晰
const previewWidth = ref(0)

// ---- 原图（放大用）----
const hiResPreload = useImagePreload()
const hiResSrc = ref<string | null>(null)

function releaseHiRes() {
    hiResPreload.clear()
    hiResSrc.value = null
    originalLoaded.value = false
    originalFailed.value = false
}

async function loadHiRes() {
    const p = photo.value
    const url = p && rawShown.value ? rawUrlOf(p.id) : p?.originalUrl
    if (!p || !url || hiResSrc.value) return
    const id = p.id
    const raw = rawShown.value
    const src = await hiResPreload.load(url)
    if (photo.value?.id !== id || rawShown.value !== raw) return // 读取期间已经换张，那一份已随换张释放
    if (!hiResWanted.value && !isZoomed.value) return releaseHiRes() // 读取期间又还原了，不再需要
    hiResSrc.value = src
}

function onOriginalLoad(e: Event) {
    const img = e.target as HTMLImageElement
    const id = photo.value?.id
    afterPaint(img).then(() => {
        if (photo.value?.id !== id || hiResSrc.value === null) return
        originalLoaded.value = true
    })
}

watch([() => props.photoId, () => rawOnly(photo.value)], ([id], [previous]) => {
    // 同一张由仅 RAW 补齐为两种格式时，仍保留当前 RAW 画面。
    if (id === previous && canSwitch.value && rawShown.value) return
    baseLoaded.value = false
    baseFailed.value = false
    previewWidth.value = 0
    releaseHiRes() // 换张时释放原图
    tileLayer.reset() // 换张时释放瓦片，并通知服务器丢掉这张的整图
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
    // 服务器解码好的整图尺寸（瓦片模式）最准
    if (tileLayer.info.value) return tileLayer.info.value.width
    const hi = stageRef.value?.querySelector<HTMLImageElement>('.original-img.loaded')
    if (hi) return hi.naturalWidth
    // 没有预览时平时显示的就是原图（HEIC 是转出的 JPEG，尺寸以它为准）；有预览时用数据库记录的原图宽度
    const base = !hasPreview.value && stageRef.value?.querySelector<HTMLImageElement>('.base-img.loaded')
    return (base && base.naturalWidth) || rawSize.value?.width || photo.value?.width || 0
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
    if (props.galleryScope) {
        centerActive(filmstripRef.value, false, filmSmooth.scrollToX)
        if (curRun.value) centerActive(seqStripRef.value, false, seqSmooth.scrollToX)
    }
}

// 最大缩放：不小于 4 倍和对焦放大倍数，且原图可放大到 MAX_PIXEL_ZOOM
function maxScale(frameWidth: number) {
    return Math.max(4, 1 / FOCUS_ZOOM_SIZE, MAX_PIXEL_ZOOM * oneToOneScale(frameWidth))
}

const { transformStyle, isZoomed, isDragging, isMoving, focusView, scale, targetView, frameWidth, zoomAt, zoomToRegion, reset } =
    usePanZoom({ stageRef, frameRef, isLow, maxScale })
const { fromFocus, markStyle } = useFocusMark(focusPoint, focusView, isZoomed)

// ---- 放大瓦片 ----
// 有预览的照片放大到比预览更清晰时，不在浏览器里加载整张原图，而是向服务器按视口请求 512×512 的小块（见 useTileLayer.ts）；
// 瓦片不可用（服务器解码失败、图太大）时才退回加载原图

const tileLayer = useTileLayer({
    photoId: computed(() => photo.value?.id ?? null),
    raw: rawShown,
    stageRef, frameRef, target: targetView, frameWidth, dpr, moving: isMoving,
})
const useTiles = computed(() => hasPreview.value && !tileLayer.failed.value)

// 在一张照片上停留超过这么久，提前让服务器把原图解码好，第一次放大就不用等（解码约 0.3 秒、占服务器内存约 200MB，随换张释放）
const WARM_AFTER_MS = 1000
let warmTimer: ReturnType<typeof setTimeout> | null = null
function cancelWarm() {
    if (warmTimer) clearTimeout(warmTimer)
    warmTimer = null
}
watch([() => photo.value?.id, baseLoaded, useTiles, rawShown], ([id, loaded, usable]) => {
    cancelWarm()
    if (!id || !loaded || !usable) return
    warmTimer = setTimeout(() => {
        warmTimer = null
        if (photo.value?.id === id) tileLayer.warm()
    }, WARM_AFTER_MS)
})
onUnmounted(cancelWarm)

// 按原图像素计算的显示百分比。缩放比 k 相对适应画框，窗口或信息栏改变画框宽度时 k 不变，
// 实际的像素倍率随之变化，因此这里依赖画框宽度、屏幕缩放比例和原图是否加载完成
const scalePercent = computed(() => {
    void originalLoaded.value
    void baseLoaded.value
    void tileLayer.info.value
    const base = oneToOneScale(frameWidth.value, dpr.value)
    return base ? Math.round((scale.value / base) * 100) : Math.round(scale.value * 100)
})

// ---- 放大到比预览更清晰时才加载原图 ----
// 画框宽 frameWidth（CSS 像素）× 缩放比 × 屏幕缩放 = 图片现在占的物理像素宽；超过预览本身的像素宽（留 15% 余量，
// 轻微放大预览看不出差别，不值得读几十 MB 的原图）就需要原图。放大期间一直保留，还原到适应画框后释放
const PREVIEW_UPSCALE_TOLERANCE = 1.15
const hiResWanted = computed(() => {
    if (!hasPreview.value || !previewWidth.value || !frameWidth.value) return false
    return frameWidth.value * scale.value * dpr.value > previewWidth.value * PREVIEW_UPSCALE_TOLERANCE
})
watch([hiResWanted, isZoomed, useTiles], ([wanted, zoomed, tiles]) => {
    if (wanted) {
        if (tiles) {
            releaseHiRes() // 瓦片在服务器失败后才会退回原图；成功时不加载原图
            tileLayer.activate()
        } else void loadHiRes()
    } else if (!zoomed) {
        releaseHiRes()
        tileLayer.deactivate() // 还原后释放页面里的瓦片；服务器的整图留着，闲置超时自己释放
    }
})

function resetZoom(animated = true) {
    reset(animated)
}

// 双击：放大时还原；未放大时以双击位置为中心放大到 100%（原图比屏幕小时改为放大 2 倍）
function onImageDblclick(e: MouseEvent) {
    if (livePlay.justHeld()) return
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
    const raw = rawSize.value
    const ratio = (rawShown.value && raw ? raw.width / raw.height : p?.aspectRatio) || (p?.width && p?.height ? p.width / p.height : undefined)
    if (!ratio) return undefined
    // RAW 的自带预览图可能很小：画框不超过它的实际像素，不放大
    return { '--ratio': String(ratio), ...(raw ? { '--max-w': `${raw.width / dpr.value}px` } : {}) }
})

// ---- 胶片条：当前项保持居中；滚轮与居中都走平滑滚动（带惯性，与相册胶片条同一套） ----
const filmstripRef = ref<HTMLElement | null>(null)
const filmSmooth = useSmoothHScroll(filmstripRef)

// 把条内的当前项滚到正中：目标 = 当前格中心 − 条宽 / 2
// 用屏幕坐标换算（不受内边距、粘性标签影响），并除以祖先的缩放比例（查看器进场动画期间可能带缩放）
function centerActive(strip: HTMLElement | null, smooth: boolean, scrollToX: (x: number, smooth: boolean) => void) {
    const el = strip?.querySelector<HTMLElement>('[data-active]')
    if (!strip || !el) return
    const s = strip.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const k = strip.offsetWidth ? s.width / strip.offsetWidth : 1
    const center = (r.left - s.left + r.width / 2) / k + strip.scrollLeft
    scrollToX(center - strip.clientWidth / 2, smooth)
}

// 刚打开时直接定位到当前项，之后切换照片才平滑滚动
watch(() => [index.value, props.galleryScope] as const, async ([i, scope], old) => {
    if (i < 0) return
    const opening = !old || old[0] < 0 || old[1] !== scope
    await nextTick()
    centerActive(filmstripRef.value, !opening && !isLow.value, filmSmooth.scrollToX)
}, { immediate: true })

// ---- 组内胶片条：当前成员保持居中（逻辑同主胶片条）----
const seqStripRef = ref<HTMLElement | null>(null)
const seqSmooth = useSmoothHScroll(seqStripRef)
watch(() => [index.value, curRun.value?.start ?? -1, props.galleryScope] as const, async ([i, start, scope], old) => {
    if (i < 0 || start < 0) return
    // 刚打开、或刚进入另一组时直接定位（此时条还在展开，平滑滚动没有意义）
    const entering = !old || old[1] !== start || old[2] !== scope
    await nextTick()
    centerActive(seqStripRef.value, !entering && !isLow.value, seqSmooth.scrollToX)
}, { immediate: true })

// ---- 信息卡片开关：照片舞台 FLIP ----
// 卡片展开时只有 .stage 让出右侧宽度（顶栏与底部胶片条保持全宽不重排）。
// 若直接过渡 .stage 的 margin-right，每帧都要重排并按新尺寸重新栅格化几千万像素的原图。
// 这里让 .stage 宽度一次切到位，再用 WAAPI transform 把画框与状态胶囊从旧位置平滑移 / 缩到新位置，
// 动画全程在合成层进行，与卡片和「下一张」按钮使用同一时长与缓动保持步调一致
const mainViewRef = ref<HTMLElement | null>(null)
const SIDEBAR_MS = 260 // 与样式里的 --v-sidebar-dur 一致
const SIDEBAR_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)' // 与样式里的 --v-sidebar-ease 一致
const FLIP_TARGETS = '.frame, .status'
let flipAnims: Animation[] = []

function cancelFlip() {
    if (!flipAnims.length) return
    flipAnims.forEach((a) => a.cancel())
    flipAnims = []
}

// 在改变舞台宽度的同一时刻（页面更新之前）调用
let flipping = false
async function animateLayout() {
    const root = mainViewRef.value
    // 同一时刻有两处一起改（占满屏幕时收起照片信息）只做一次
    if (!root || isLow.value || flipping) return
    flipping = true
    // 开关途中再按时，起点取当前动画所在的位置（getBoundingClientRect 含进行中的 transform）
    const first = new Map<HTMLElement, DOMRect>()
    root.querySelectorAll<HTMLElement>(FLIP_TARGETS).forEach((el) => first.set(el, el.getBoundingClientRect()))
    cancelFlip()
    await nextTick()
    flipping = false
    for (const [el, from] of first) {
        if (!el.isConnected) continue
        const to = el.getBoundingClientRect()
        if (!to.width || !to.height) continue
        const dx = from.left + from.width / 2 - (to.left + to.width / 2)
        const dy = from.top + from.height / 2 - (to.top + to.height / 2)
        const sx = from.width / to.width
        const sy = from.height / to.height
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002) continue
        // 元素自身已有的 transform（如状态胶囊居中用的 translateX(-50%)）叠在后面保留
        const base = getComputedStyle(el).transform
        const own = base === 'none' ? '' : ` ${base}`
        const anim = el.animate(
            [{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})${own}` }, { transform: base }],
            { duration: SIDEBAR_MS, easing: SIDEBAR_EASE },
        )
        anim.onfinish = () => { flipAnims = flipAnims.filter((a) => a !== anim) }
        flipAnims.push(anim)
    }
}
watch(() => photo.value?.id, cancelFlip)
onUnmounted(cancelFlip)

onMounted(() => window.addEventListener('resize', onWindowResize))
onUnmounted(() => window.removeEventListener('resize', onWindowResize))

/** 看图的快捷键（两处共用，跟随用户改过的按键）；处理了返回 true */
function handleKey(e: KeyboardEvent): boolean {
    if (matches(e, 'viewer.focusZoom')) {
        if (!focusPoint.value) return false
        toggleFocusZoom()
    } else if (matches(e, 'viewer.source')) {
        if (e.repeat || !canSwitch.value) return false
        void setRaw(!rawOn.value)
    } else if (matches(e, 'viewer.live')) {
        if (e.repeat || !live.value) return false
        livePlay.toggle()
    } else if (matches(e, 'viewer.prev')) go(-1)
    else if (matches(e, 'viewer.next')) go(1)
    else return false
    return true
}

defineExpose({ frameRef, files, isZoomed, isDragging, resetZoom, handleKey, animateLayout })
</script>

<style scoped>
.photo-view {
    /* 使用方挂在 body 下，继承不到画廊页的字体，这里默认楷体 */
    font-family: var(--font-kaiti);
    --v-sidebar-dur: 0.26s;
    --v-sidebar-ease: cubic-bezier(0.2, 0.8, 0.2, 1);
    /* 顶栏：按钮距顶部的距离与按钮高度，信息卡片和舞台上边距按它们让出顶栏这一行 */
    --v-top-gap: clamp(14px, 0.85vw, 20px);
    --v-btn-size: 36px;
    --v-top-h: calc(var(--v-top-gap) + var(--v-btn-size));
    /* 信息卡片：宽度随窗口自适应（大屏充实、小屏克制），与窗口边、顶栏、胶片条、舞台之间留统一呼吸间距 */
    --v-card-w: clamp(272px, 17.5vw, 396px);
    --v-card-gap: clamp(16px, 1.05vw, 24px);
    /* 照片舞台在右侧让出的卡片占位宽：收起时为 0，展开时等于卡片宽 + 右间距 */
    --v-stage-reserve: 0px;
    /* 右侧点击热区让出的宽度 */
    --v-zone-right: var(--v-stage-reserve);
    --v-nav-size: 44px;
    --v-nav-edge: var(--v-card-gap);
    --v-stage-pad-x: calc(var(--v-nav-edge) + var(--v-nav-size) + 16px);
    /* 顶栏放不下时，为范围和文件切换留出高度 */
    --v-source-h: 0px;
    --v-stage-pad-top: calc(var(--v-top-h) + var(--v-source-h) + var(--v-card-gap));
    --v-film-h: 84px;
    /* 组内胶片条高度（含上下留白）；舞台与信息卡片底部均始终预留该槽位，照片与卡片上下齐平且不随进出连拍组跳动 */
    --v-seq-h: 62px;
    --v-text: #f5f1eb;
    --v-text-muted: rgba(235, 226, 214, 0.58);
    --v-accent: #6cb4ff;
    --v-panel: rgba(22, 20, 18, 0.86);
    --v-border: rgba(255, 245, 230, 0.11);
    --v-btn: rgba(255, 255, 255, 0.1);
    --v-btn-hover: rgba(255, 255, 255, 0.2);

    display: flex;
    overflow: hidden;
    background: #000;
    color: var(--v-text);
}

.viewer-bg {
    position: absolute;
    inset: 0;
    background-color: #111;
    background-size: cover;
    background-position: center;
}

/* 轻量暗色遮罩，替代原先的全屏 blur(48px) brightness(0.4) saturate(1.2) 滤镜 */
.viewer-bg-dim {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.58);
}

/* 背景容器：自成层叠上下文，保证内部 z-index 不会盖过 .main-view */
.viewer-bg-wrap {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
}

/* ---- 左侧主视图 ---- */
.main-view {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
}


.stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    /* 舞台始终保持全宽，信息卡片展开时仅通过右侧 padding 让出卡片区域（不改 margin-right）：
       未放大时画框在左侧剩余区域居中适配；放大后照片能自然延展到整个视口右缘、
       从卡片下方无缝穿过，不会在卡片左缘切出一条黑底竖边。
       这里不加 padding 过渡：布局一次切到位，画框的平滑位移 / 缩放由 FLIP 合成层动画完成 */
    padding:
        var(--v-stage-pad-top)
        calc(var(--v-stage-pad-x) + var(--v-stage-reserve))
        calc(var(--v-card-gap) + var(--v-seq-h))
        var(--v-stage-pad-x);
    margin-bottom: calc(-1 * var(--v-seq-h));
}

/* 还原时目标倍数立即回到 1，交互跟随目标，但舞台要裁到实际画面缩回为止。 */
.stage.scaled {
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

/* 缩放层：包裹缩略图与原图，变换由 usePanZoom 逐帧驱动。
   不加 will-change：手势中挂上、停下后撤掉的合成层，撤掉那一刻浏览器会重新光栅化，画面会平移 1–3 px 跳一下（真 Chrome 实测）；
   长期挂着又会让放大后发糊 */
.zoom-layer {
    position: absolute;
    inset: 0;
}

/* 位置跟着缩放层，抵消照片的放大倍数，只在出现时收拢四角。 */
.focus-mark {
    position: absolute;
    z-index: 1;
    width: 64px;
    height: 64px;
    transform: translate(-50%, -50%) scale(calc(1 / var(--photo-scale)));
    overflow: visible;
    pointer-events: none;
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
}

.focus-mark path:first-child { stroke-width: 4; }
.focus-mark path:last-child { stroke-width: 1.8; }

@media (prefers-reduced-motion: no-preference) {
    html:not([data-motion='low']) .focus-mark {
        animation: mark-fade 0.18s ease;
    }

    html:not([data-motion='low']) .focus-mark g {
        transform-origin: center;
        animation: mark-in 0.42s cubic-bezier(0.2, 0.8, 0.2, 1);
    }
}

@keyframes mark-fade { from { opacity: 0; } }
@keyframes mark-in { from { transform: scale(1.9); } }

.frame.has-ratio {
    width: min(100cqw, 100cqh * var(--ratio), var(--max-w, 100cqw));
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

.base-img,
.original-img {
    opacity: 0;
    transition: opacity 0.3s ease;
}

.live-video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
    transition: opacity 0.22s ease;
    pointer-events: none;
}

.live-video.shown {
    opacity: 1;
}

/* 放大瓦片：每块铺满画框，再用行内的 transform 平移 / 缩小到自己的位置。
   不用 left / top / width / height：浏览器会把它们在缩放层的局部坐标里取整到像素，放大 15 倍后瓦片相对底图会错开好几个像素，
   瓦片出现 / 撤掉时画面就「动一下」；transform 是小数，不取整。出现时淡入一下，低动效关闭 */
.tile-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
}

.tile-img {
    position: absolute;
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
    transform-origin: 0 0;
    display: block;
    user-select: none;
    animation: tile-in 0.15s ease-out;
}

@keyframes tile-in {
    from {
        opacity: 0;
    }
}

.base-img.instant {
    transition: none;
}

.base-img.loaded,
.original-img.loaded {
    opacity: 1;
}

/* ---- 左右点击热区 ----
   宽度 = 图片左右两侧的空白（舞台宽减画框宽的一半），至少 48px；竖直方向从顶栏下方到组内胶片条槽位上方。
   本身透明，悬停时显示手形指针，并点亮同侧的翻页按钮作为提示 */
.nav-zone {
    position: absolute;
    top: var(--v-stage-pad-top);
    bottom: var(--v-seq-h);
    width: max(48px, (100% - var(--v-stage-reserve) - var(--frame-w, 100%)) / 2);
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
    right: var(--v-zone-right);
}

.nav-zone:focus {
    outline: none;
}

.status {
    position: absolute;
    left: calc((100% - var(--v-stage-reserve)) / 2);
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
.icon-btn,
:slotted(.icon-btn) {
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
.icon-btn.active,
:slotted(.icon-btn:hover),
:slotted(.icon-btn.active) {
    background: var(--v-btn-hover);
}

/* 键盘聚焦：2px 浅色描边（深色背景上看得清）；鼠标点击不显示 */
.nav-btn:focus-visible,
.icon-btn:focus-visible,
:slotted(.icon-btn:focus-visible),
.zoom-indicator:focus-visible {
    outline: 2px solid var(--v-text);
    outline-offset: 2px;
}

.nav-btn:focus:not(:focus-visible),
.icon-btn:focus:not(:focus-visible),
:slotted(.icon-btn:focus:not(:focus-visible)),
.zoom-indicator:focus:not(:focus-visible) {
    outline: none;
}

.nav-btn svg,
.icon-btn svg,
:slotted(.icon-btn svg) {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
}

/* 打开时才填实的那一块 */
.icon-btn .fill,
:slotted(.icon-btn .fill) {
    fill: none;
    stroke: none;
}

.nav-btn {
    position: absolute;
    top: calc((100% + var(--v-stage-pad-top) - var(--v-film-h) - var(--v-seq-h) - var(--v-card-gap)) / 2);
    transform: translateY(-50%);
    width: var(--v-nav-size);
    height: var(--v-nav-size);
    transition: background 0.2s ease, translate 0.2s ease, transform var(--v-sidebar-dur) var(--v-sidebar-ease);
}

/* 信息卡片展开时「下一张」随之平移到卡片左边（只动 transform，与卡片及画框 FLIP 同步滑动） */
.nav-next {
    transform: translate(calc(-1 * var(--v-stage-reserve)), -50%);
}

/* 悬停在点击热区上：按钮点亮，并朝翻页方向轻推一点 */
.nav-prev.hint {
    translate: -3px 0;
}

.nav-next.hint {
    translate: 3px 0;
}

.nav-prev {
    left: var(--v-nav-edge);
}

.nav-next {
    right: var(--v-nav-edge);
}

.top-actions {
    position: absolute;
    /* 高于信息卡片：相册弹层从顶栏向下展开时盖在卡片上面；右缘与信息卡片对齐 */
    z-index: 3;
    top: var(--v-top-gap);
    right: var(--v-card-gap);
    display: flex;
    align-items: center;
    gap: 8px;
}
/* 图标按钮组：组内间距统一；与左侧文字按钮之间留出更宽的分组间隔 */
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

.icon-btn,
:slotted(.icon-btn) {
    width: var(--v-btn-size);
    height: var(--v-btn-size);
}

/* ---- 左上角：显示的文件 ---- */
.source-bar {
    position: absolute;
    z-index: 2;
    top: var(--v-top-gap);
    left: var(--v-card-gap);
    display: flex;
    align-items: center;
    gap: 10px;
    height: var(--v-btn-size);
    font-family: var(--font-kaiti);
    font-size: 14px;
}

.source-seg {
    display: flex;
    padding: 2px;
    border-radius: 999px;
    background: var(--v-btn);
    backdrop-filter: blur(8px);
}

.source-seg > * {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 52px;
    height: 32px;
    padding: 0 10px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--v-text-muted);
    font: inherit;
}

.source-seg > button {
    cursor: pointer;
    transition: background 0.2s ease, color 0.2s ease;
}

.source-seg > button:hover,
.source-seg > .active {
    color: var(--v-text);
}

.source-seg > button.active {
    background: var(--v-btn-hover);
}

.source-seg > button:focus-visible {
    outline: 2px solid var(--v-text);
    outline-offset: 2px;
}

.source-seg.live > button {
    gap: 7px;
    padding: 0 13px 0 9px;
    color: var(--v-text);
}

.source-seg.live > .live-sound {
    min-width: 38px;
    padding: 0;
}

.source-seg.live > .live-sound.off:not(:hover) {
    color: var(--v-text-muted);
}

.source-seg.live svg {
    width: 18px;
    height: 18px;
}

.source-note {
    color: var(--v-text-muted);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}

/* 使用方自带的胶片条（齿孔胶片）高 96px，翻页按钮按它居中 */
.photo-view.custom-strip {
    --v-film-h: 96px;
}

/* ---- 照片下方的两排 ---- */
.bottom-bar {
    flex: none;
    position: relative;
    z-index: 1;
    /* 叠在图片区（.stage 延伸进来的部分）之上，空着的地方不挡点击 */
    pointer-events: none;
}

.bottom-bar > :deep(*) {
    pointer-events: auto;
}

/* 从这里弹出的小窗口（加标签）盖在照片信息和垃圾桶上面 */
.bottom-bar:has([aria-expanded='true']) {
    z-index: 3;
}

/* ---- 胶片条 ---- */
.filmstrip {
    position: relative;
    z-index: 1;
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
.seq-row {
    flex: none;
    display: flex;
    align-items: center;
    height: var(--v-seq-h);
    position: relative;
    z-index: 2;
}

.bottom-bar > .seq-row {
    pointer-events: none;
}

.seq-wrap {
    flex: 1;
    min-width: 0;
    height: var(--v-seq-h);
    position: relative;
    pointer-events: auto;
    /* 用 clip 而不是 hidden：hidden 仍是可滚动容器，组内条居中时的滚动定位可能把它纵向滚动，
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
    /* 滚动时压在缩略图上，底色不能透 */
    background: #23231f;
    color: var(--v-text);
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

@media (max-width: 900px) {
    .photo-view {
        --v-top-gap: 14px;
        --v-card-gap: 14px;
        --v-nav-size: 38px;
        --v-nav-edge: 10px;
        --v-stage-pad-x: calc(var(--v-nav-edge) + var(--v-nav-size) + 8px);
    }
}

@media (max-width: 960px) {
    .photo-view.has-scope {
        --v-source-h: calc(var(--v-btn-size) + 6px);
    }

    .has-scope .source-bar {
        top: calc(var(--v-top-h) + 6px);
    }
}

/* 为英文范围按钮和 RAW 预览尺寸留出空间，避免按钮文字折成两行。 */
@media (max-width: 600px) {
    .has-scope .counter {
        position: absolute;
        top: calc(var(--v-btn-size) + 6px);
        right: 0;
        line-height: var(--v-btn-size);
        white-space: nowrap;
    }

    .photo-view.has-scope.has-source {
        --v-source-h: calc(2 * (var(--v-btn-size) + 6px));
    }

    .has-scope.has-source .source-bar {
        display: grid;
        grid-template-columns: auto 1fr;
        row-gap: 6px;
        height: auto;
    }

    .has-scope .scope {
        grid-column: 1 / -1;
        justify-self: start;
    }

    /* 大图有多个文字操作时，计数和图标占第一行，第二行留给操作。
       范围、文件切换和信息卡片沿用顶栏高度定位。地点窗口有自己的工具栏。 */
    .viewer:has(.top-actions > :nth-child(4)) {
        --v-top-h: calc(var(--v-top-gap) + 2 * var(--v-btn-size) + 6px);
    }

    .viewer .top-actions:has(> :nth-child(4)) {
        left: var(--v-card-gap);
        justify-content: flex-end;
        padding-top: calc(var(--v-btn-size) + 6px);
        gap: 6px;
        white-space: nowrap;
    }

    .viewer .top-actions:has(> :nth-child(4)) .counter {
        position: absolute;
        inset: 0 auto auto 0;
        line-height: var(--v-btn-size);
    }

    .viewer .top-actions:has(> :nth-child(4)) .icon-group {
        position: absolute;
        top: 0;
        right: 0;
    }

    .viewer .top-actions:has(> :nth-child(4)) :deep(.pill-btn) {
        min-width: var(--v-btn-size);
        padding-inline: 8px;
    }
}

@media (max-width: 640px) {
    .photo-view {
        --v-card-gap: 12px;
        --v-card-w: min(320px, calc(100vw - 2 * var(--v-card-gap)));
        --v-stage-pad-x: 12px;
    }

    /* 顶栏放不下，移到第二行；照片和信息卡片跟着下移，互不遮挡 */
    .photo-view.has-source {
        --v-source-h: calc(var(--v-btn-size) + 6px);
    }

    .source-bar {
        top: calc(var(--v-top-h) + 6px);
    }
}

/* 低动效：去掉过渡 */
html[data-motion='low'] .original-img,
html[data-motion='low'] .tile-img,
html[data-motion='low'] .live-video,
html[data-motion='low'] .seq-strip,
html[data-motion='low'] .nav-btn {
    transition: none;
}
</style>
