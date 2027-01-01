<template>
    <a class="card" :class="{ 'is-seq': !!seq, pair: seq?.members.length === 2, selecting: selectMode, selected: selectMode && selected, trashed: trashed === 'all' }"
        :style="box && { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }"
        :data-pid="p.id" :data-pick="pick?.key"
        :href="pick ? undefined : p.originalUrl" :target="pick ? undefined : '_blank'"
        :role="pick ? 'button' : undefined" :tabindex="pick ? 0 : undefined"
        :aria-label="pick ? pickCaption(pick) : undefined"
        @keydown="onKey"
        rel="noreferrer" @click="onClick" @auxclick="onAuxClick"
        @mouseenter="onEnter" @mouseleave="onLeave"
        @mousedown="onMouseDown" @contextmenu.prevent="emit('menu', p, $event)">
        <div :key="p.thumbnailUrl" class="card-inner" :class="{ ready: thumb.ready, seen: thumb.seen, failed: thumb.failed, 'has-ph': !!placeholder }">
            <div class="img-container" :class="{ long }" :style="box ? undefined : { aspectRatio: photoRatio(p) }">
                <!-- 占位（模糊图或平均色）：卡片一挂载就有，真图在它上面淡入 -->
                <span v-if="placeholder" class="thumb-ph" :style="placeholder" aria-hidden="true"></span>
                <img :src="p.thumbnailUrl" :alt="p.title || ''" class="lazy-img thumb-img" :loading="thumb.seen ? 'eager' : 'lazy'"
                    :decoding="thumb.seen ? 'sync' : 'async'" @load="onThumbLoad" @error="onThumbError" />
                <!-- GIF：悬浮时才挂载原图，加载完成前一直显示静态缩略图；离开即卸载，不在后台继续播放 -->
                <img v-if="isGif && gifHover" :src="p.originalUrl" alt=""
                    class="lazy-img gif-live" :class="{ ready: gifReady }"
                    @load="gifReady = true" />
                <!-- 实况照片：停留一会儿才取视频，静音循环；离开即卸载，中断下载 -->
                <LiveVideo v-if="liveOn" :src="liveVideoUrl(p.id)" muted loop class="lazy-img gif-live" :class="{ ready: liveReady }"
                    @playing="liveReady = true" @fail="stopLive" />
                <!-- 角标：左边是实况（只有图标）、动图和连拍 / 包围曝光（一组只占一张卡片，写明类型与张数），右边是格式和长图。窄照片一行放不下时右边的换到下一行 -->
                <div class="badges">
                    <span v-if="p.isLivePhoto && !pick" class="badge live" role="img" :aria-label="ui('实况照片')"><LiveIcon /></span>
                    <span v-if="isGif" class="badge">GIF</span>
                    <span v-if="seq" class="badge">{{ SEQ_LABELS[seq.kind] }} · {{ seq.members.length }}</span>
                    <span v-if="format || long" class="badges-end">
                        <span v-if="format" class="badge">{{ format }}</span>
                        <span v-if="long" class="badge">{{ ui('长图') }}</span>
                    </span>
                </div>
            </div>
            <TrashTag v-if="trashed" :count="trashed === 'all' ? undefined : trashed" />
            <!-- 选择模式：左上角的勾选圈（一组连拍 / 包围选中即选中全部成员） -->
            <SelectionMark v-if="selectMode" :selected="!!selected" :partial="partial" />
            <!-- 已加入选片夹；一组连拍 / 包围写其中有几张 -->
            <span v-if="!pick && pickedCount" class="trash-tag picked-tag" role="img"
                v-tooltip="seq ? ui('{0} 张已加入选片夹', pickedCount) : pickedLabel(p.id)"
                :aria-label="seq ? ui('{0} 张已加入选片夹', pickedCount) : pickedLabel(p.id)">
                <PickIcon added width="14" height="14" /><template v-if="seq">{{ pickedCount }}</template>
            </span>
            <!-- 星级；一组连拍 / 包围写组里最高的 -->
            <span v-if="!pick && stars" class="trash-tag star-tag" role="img" :aria-label="ui('{0} 星', stars)"><StarIcon />{{ stars }}</span>
            <!-- 悬浮时从底部浮现的标题与时间 -->
            <div v-if="pick" class="overlay pick-caption">
                <div class="title" v-tooltip.overflow="pickName(pick)">{{ pickName(pick) }}</div>
            </div>
            <div v-else class="overlay">
                <div class="title">{{ p.title }}</div>
                <div class="date">{{ timeOf(p) }}</div>
                <div v-if="tags.length" class="tags">{{ tags.join(' · ') }}</div>
            </div>
        </div>
        <!-- 叠放效果：组里第 2、3 张压暗后向右下斜向错开，叠在封面后面；只有两张时只叠一层 -->
        <template v-if="seq">
            <span v-if="seq.members[2]" class="stack-layer stack-2" aria-hidden="true">
                <img :src="seq.members[2].thumbnailUrl" alt="" :loading="thumb.seen ? 'eager' : 'lazy'" decoding="async" />
            </span>
            <span class="stack-layer stack-1" aria-hidden="true">
                <img :src="seq.members[1].thumbnailUrl" alt="" :loading="thumb.seen ? 'eager' : 'lazy'" decoding="async" />
            </span>
        </template>
    </a>
</template>

<script lang="ts">
import { localWallTime } from '../../utils/localDay'

// 所有卡片共用：每次新建一个格式化器很慢
const timeFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hour12: false })

/** 仅显示 HH:mm，按拍摄地时间 */
function timeOf(p: { dateTaken?: string }) {
    if (!p.dateTaken) return ''
    const date = localWallTime(p.dateTaken)
    return date ? timeFormatter.format(date) : p.dateTaken
}
</script>

<script setup lang="ts">
/** 一张照片的卡片，画廊和选片夹的等高行共用。一组连拍 / 包围曝光只显示封面 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { useCardFields } from '../../composables/photoFields'
import type { Photo } from '../../stores/photos'
import { trashMark } from '../../utils/trashFiles'
import { useTrashStore } from '../../stores/trash'
import type { PhotoCard } from '../../utils/groupPhotosByDate'
import type { ViewPhoto } from '../../utils/pickFolders'
import { SEQ_LABELS } from '../../utils/sequenceLabels'
import { liveVideoUrl } from '../../utils/liveVideo'
import { decodeThumbHash, parseAvgColor } from '../../utils/thumbhash'
import { noteThumbReady } from '../../composables/irisTransition'
import { picked, pickedLabel, pickName, pickFormat, pickCaption } from '../../composables/picks'
import TrashTag from '../trash/TrashTag.vue'
import LiveIcon from './LiveIcon.vue'
import LiveVideo from './LiveVideo.vue'
import PickIcon from './PickIcon.vue'
import StarIcon from '../rating/StarIcon.vue'
import SelectionMark from './SelectionMark.vue'
import { isLongPhoto, photoRatio } from './groupMetrics'
import { forgetThumb, isThumbSeen, markThumbSeen } from './seenThumbs'

const props = defineProps<{
    card: PhotoCard
    /** 等高行里的位置和大小。不传则宽度跟随外层，高度按比例 */
    box?: { left: number; top: number; width: number; height: number }
    // 选择模式：点击卡片是勾选而不是打开
    selectMode?: boolean
    selected?: boolean
    // 一组连拍 / 包围里只选了其中几张
    partial?: boolean
}>()

const emit = defineEmits<{
    (e: 'open', photo: Photo): void
    // shift 为 true 表示 Shift+点击（选中与上一次点击之间的范围）
    (e: 'select', photo: Photo, shift: boolean): void
    // 右键（或键盘菜单键、触屏长按）打开卡片菜单
    (e: 'menu', photo: Photo, event: MouseEvent): void
}>()

const p = computed<ViewPhoto>(() => props.card.photo)
useCardFields(() => p.value)
const pick = computed(() => p.value.pick)
const seq = computed(() => props.card.seq)
const long = computed(() => isLongPhoto(p.value))
const format = computed(() => pick.value ? pickFormat(pick.value) : !p.value.fileKind ? '' : p.value.fileKind === 'raw' ? 'RAW' : 'JPG + RAW')
const members = computed(() => seq.value?.members ?? [p.value])

// 卡片里有几张在垃圾桶里；全部都在时封面变灰
const trash = useTrashStore()
const trashed = computed(() => trash.count ? trashMark(members.value, trash.byId) : 0)
const pickedCount = computed(() => (picked.value.size ? members.value.filter((m) => picked.value.has(m.id)).length : 0))
/** 一组连拍 / 包围写整组用到的标签 */
const tags = computed(() => [...new Set(members.value.flatMap((m) => m.userTags ?? []))])
const stars = computed(() => Math.max(...members.value.map((m) => m.rating ?? 0)))

function onKey(e: KeyboardEvent) {
    if (!pick.value || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    if (!e.repeat) emit('open', p.value)
}

// 普通左键点击在页内查看器中打开；Ctrl/Shift/中键等保留浏览器默认行为（新标签打开原图）。
// 选择模式下任何点击都只勾选，不打开查看器、不跳转
function onClick(e: MouseEvent) {
    if (props.selectMode) {
        e.preventDefault()
        emit('select', p.value, e.shiftKey)
        return
    }
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    emit('open', p.value)
}

// 选择模式下 Shift+点击是选范围，不让浏览器顺带选中页面文字
function onMouseDown(e: MouseEvent) {
    stopLive()
    if (props.selectMode && e.shiftKey) e.preventDefault()
}

// 选择模式下中键也不在新标签打开原图
function onAuxClick(e: MouseEvent) {
    if (props.selectMode) e.preventDefault()
}

// GIF 悬浮播放：gifReady = 原图是否已加载完成
const isGif = computed(() => p.value.mimeType === 'image/gif')
const gifHover = ref(false)
const gifReady = ref(false)
function onEnter() {
    if (hasLive.value) return waitLive()
    if (!isGif.value) return
    gifReady.value = false
    gifHover.value = true
}
function onLeave() {
    gifHover.value = false
    stopLive()
}

// 实况照片悬浮播放。鼠标扫过一排照片时不取视频，停留这么久才开始
const LIVE_HOVER_MS = 180
// 选片夹里只有照片，没有视频，不播放
const hasLive = computed(() => !!p.value.isLivePhoto && !props.selectMode && !pick.value)
const liveOn = ref(false)
const liveReady = ref(false)
let liveTimer = 0
function waitLive() {
    stopLive()
    window.addEventListener('blur', stopLive)
    liveTimer = window.setTimeout(() => { liveOn.value = true }, LIVE_HOVER_MS)
}
function stopLive() {
    clearTimeout(liveTimer)
    window.removeEventListener('blur', stopLive)
    liveOn.value = liveReady.value = false
}
watch([hasLive, () => p.value.id], stopLive)
onBeforeUnmount(stopLive)

// ready：缩略图已解码，可以盖住占位；seen：这张之前显示过，一开始就可见，不再淡入
function freshThumb() {
    const url = p.value.thumbnailUrl
    return { ready: !url, failed: !url, seen: isThumbSeen(p.value.id, url) }
}
const thumb = ref(freshThumb())
// 同一张照片换了缩略图：重新从占位开始
watch(() => p.value.thumbnailUrl, () => { thumb.value = freshThumb() })

let gone = false
onBeforeUnmount(() => { gone = true })

function settle(img: HTMLImageElement, failed: boolean) {
    // 解码期间卡片可能已经移除，或换了缩略图
    if (!img.isConnected) return
    noteThumbReady()
    thumb.value = { ...thumb.value, ready: true, failed }
}
// 加载完成后等位图解码好再显示；解码失败也照常显示，但不算看过
function onThumbLoad(e: Event) {
    // 远跳时，旧图片的 load 可能在卡片移除后才送达，不必再解码
    if (gone) return
    const img = e.target as HTMLImageElement
    const { id, thumbnailUrl: url } = p.value
    img.decode().then(() => {
        if (img.isConnected && url) markThumbSeen(id, url)
        settle(img, false)
    }, () => settle(img, false))
}
function onThumbError(e: Event) {
    if (gone) return
    forgetThumb(p.value.id)
    settle(e.target as HTMLImageElement, true)
}

// 占位背景：thumbhash 模糊图 → 平均色 → 无（露出卡面的浅灰底）。
// 模糊图按原图比例铺开、顶端对齐，与真图的裁切一致（thumbhash 自带的比例很粗，直接 cover 会让长图错位）
const placeholder = computed<Record<string, string> | undefined>(() => {
    const photo = p.value
    const url = decodeThumbHash(photo.thumbhash)
    if (url) {
        const raw = photo.aspectRatio || (photo.width && photo.height ? photo.width / photo.height : 0)
        return {
            backgroundImage: `url("${url}")`,
            backgroundSize: raw ? `100% ${(photoRatio(photo) / raw) * 100}%` : 'cover',
            backgroundPosition: 'center top',
        }
    }
    const avg = parseAvgColor(photo.thumbnailHash)
    return avg ? { backgroundColor: avg } : undefined
})
</script>

<style scoped src="./selectedCard.css"></style>
<style scoped>
.card {
    position: relative;
    display: block;
    text-decoration: none;
    color: inherit;
}

.card-inner {
    position: relative;
    height: 100%;
    border-radius: var(--card-radius, 10px);
    overflow: hidden;
    background: var(--g-surface, #eee);
    box-shadow: var(--card-shadow, var(--g-shadow, 0 2px 10px rgba(0, 0, 0, 0.12)));
    transition: box-shadow 0.3s ease, background-color 0.4s;
}

.card:hover .card-inner {
    box-shadow: var(--card-shadow, var(--g-shadow-hover, 0 10px 28px rgba(0, 0, 0, 0.28)));
}

.img-container {
    position: relative;
    width: 100%;
    height: 100%;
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
.card-inner.seen .thumb-img {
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

/* 长图标记：底部渐变暗示下方还有内容，右上角写“长图” */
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

.badges {
    position: absolute;
    top: 8px;
    left: 8px;
    right: 8px;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    pointer-events: none;
}

.badges-end {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px;
    margin-left: auto;
}

.badge {
    padding: 2px 8px;
    border-radius: 999px;
    font-family: var(--font-kaiti);
    font-size: var(--pf-badge, 11px);
    line-height: 1.6;
    letter-spacing: 1px;
    white-space: nowrap;
    color: #fff;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
}

/* 只有图标：正圆 */
.badge.live {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: 24px;
    height: 24px;
    padding: 0;
}

.badge.live svg {
    width: 16px;
    height: 16px;
    stroke-width: 1.9;
}

/* 叠放卡片：组里的第 2、3 张压暗后向右下斜向错开，叠在封面后面。整叠都在自己的格子里：封面和后层一样大，
   从格子的右边、下边让出错开的距离，不伸到旁边的照片上。--stack-step 是每层错开多少，--stack-room 是一共让出多少。
   isolation 让 .card 自成层叠上下文，负 z-index 不会漏到卡片之外 */
.card.is-seq {
    --stack-room: calc(var(--stack-step, 4px) * 2);
    isolation: isolate;
}

.card.is-seq.pair {
    --stack-room: var(--stack-step, 4px);
}

.card.is-seq .card-inner,
.stack-layer {
    position: absolute;
    inset: 0 var(--stack-room) var(--stack-room) 0;
    height: auto;
}

.stack-layer {
    z-index: -1;
    border-radius: var(--card-radius, 10px);
    overflow: hidden;
    background: var(--g-surface, #eee);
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
    transform: translate(var(--stack-step, 4px), var(--stack-step, 4px));
    filter: brightness(0.62) saturate(0.8);
}

.stack-2 {
    transform: translate(var(--stack-room), var(--stack-room));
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

/* 悬浮：不像单张那样放大图片，而是整叠向左上、右下各展开一点，伸进照片间距里，碰不到旁边的照片 */
.card.is-seq .card-inner {
    transition: background-color 0.4s, transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.card.is-seq:not(.selecting):hover .card-inner {
    transform: translate(-2px, -2px);
}

.card.is-seq:hover .lazy-img {
    transform: none;
}

.card.is-seq:not(.selecting):hover .stack-1 {
    filter: brightness(0.72) saturate(0.85);
}

.card.is-seq:not(.selecting):hover .stack-2,
.card.is-seq.pair:not(.selecting):hover .stack-1 {
    transform: translate(calc(var(--stack-room) + 2px), calc(var(--stack-room) + 2px));
}

.card.is-seq:not(.selecting):hover .stack-2 {
    filter: brightness(0.5) saturate(0.65);
}

/* 只有整组都在垃圾桶里时才处理封面和背后的照片。 */
.card.trashed :is(.lazy-img, .thumb-ph),
.card.trashed .stack-layer img {
    filter: var(--trash-filter);
}

/* 选片标记与部分在垃圾桶里的张数共用角标样式。 */
.trash-tag.picked-tag {
    pointer-events: auto;
    left: 8px;
    right: auto;
}

/* 星级在左下角，已加入选片夹时排在那个标记右边 */
.trash-tag.star-tag {
    left: 8px;
    right: auto;
    gap: 3px;
    padding: 0 9px 0 7px;
    font-size: 14px;
}

.star-tag svg {
    width: 14px;
    height: 14px;
    fill: #f8d766;
}

.picked-tag ~ .star-tag { left: 40px; }
.is-seq .picked-tag ~ .star-tag { left: 62px; }

/* 标题和时间给左下角的标记让位，悬停时仍能核对。 */
.picked-tag ~ .overlay { padding-left: 42px; }
.is-seq .picked-tag ~ .overlay { padding-left: 70px; }
.star-tag ~ .overlay { padding-left: 60px; }
.picked-tag ~ .star-tag ~ .overlay { padding-left: 92px; }
.is-seq .picked-tag ~ .star-tag ~ .overlay { padding-left: 114px; }
.trash-tag:not(.picked-tag, .star-tag) ~ .overlay { padding-right: 42px; }

.card[role="button"] { cursor: pointer; }
.card[role="button"]:focus-visible { outline: 2px solid var(--g-accent); outline-offset: 3px; }

/* ---- 选择模式 ---- */
.card.selecting {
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

/* 选择模式下左上角留给勾选圈，角标右移 */
.selecting .badges {
    left: 40px;
}

/* 选择模式：悬浮时不播放 GIF、不放大图片、不弹出标题遮罩，不干扰点选 */
.card.selecting:hover .lazy-img {
    transform: none;
}

.card.selecting:hover .overlay {
    opacity: 0;
}

.selecting .gif-live {
    display: none;
}

/* GIF 原图、实况视频叠在静态缩略图上，加载完成且悬浮时才显示 */
.gif-live {
    opacity: 0;
    transition: transform 0.4s ease;
    pointer-events: none;
}

.gif-live.ready {
    opacity: 1;
}

/* 底部渐变遮罩：悬浮时淡入并上滑 */
.overlay {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: var(--card-caption-pad, 28px 12px 10px);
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

.tags {
    margin-top: 2px;
    overflow: hidden;
    font-family: var(--font-kaiti);
    font-size: 14px;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0.9;
}

/* 低动效：悬浮不缩放图片（保留遮罩淡入），真图好了直接换上，叠层保持静止 */
html[data-motion='low'] .card-inner,
html[data-motion='low'] .card.is-seq .card-inner {
    transition: box-shadow 0.3s ease, background-color 0.4s;
}

html[data-motion='low'] .thumb-img,
html[data-motion='low'] .card-inner.seen .thumb-img {
    transition: none;
}

html[data-motion='low'] .card:hover .lazy-img,
html[data-motion='low'] .overlay,
html[data-motion='low'] .card.is-seq:hover .card-inner {
    transform: none;
}

html[data-motion='low'] .stack-layer {
    transition: opacity 0.2s ease;
}

html[data-motion='low'] .card-inner.seen ~ .stack-layer {
    transition: none;
}

html[data-motion='low'] .card.is-seq:hover .stack-2,
html[data-motion='low'] .card.is-seq.pair:hover .stack-1 {
    transform: translate(var(--stack-room), var(--stack-room));
}
</style>
<style scoped src="../trash/trashMark.css"></style>
