<template>
    <Teleport to="body">
        <Transition name="viewer" @after-leave="releaseScrollLock">
            <div v-if="photo" class="viewer" :class="{ 'info-open': infoOpen, 'has-source': !!photo.fileKind, 'custom-strip': !!$slots.filmstrip }" role="dialog" aria-modal="true"
                :aria-label="photo.title || '照片查看'" @click.capture="onViewerClickCapture">
                <!-- 背景：打开查看器时固定为当前照片放大的 thumbhash（回退平均色 / 深色底），直到关闭都不再变动；去掉全屏 blur(48px) -->
                <div class="viewer-bg-wrap" aria-hidden="true">
                    <div class="viewer-bg" :style="lockedBgStyle"></div>
                    <div class="viewer-bg-dim"></div>
                </div>

                <div ref="mainViewRef" class="main-view">
                    <!-- 点图片以外的空白不再关闭查看器：左右两侧的热区切换上一张 / 下一张，上下的空白点了什么都不做 -->
                    <div ref="stageRef" class="stage" :class="{ zoomed: isZoomed, dragging: isDragging, 'in-trash': inTrash && !review, returning }"
                        :style="{ '--frame-w': frameWidth ? `${frameWidth}px` : '100%' }">
                        <div class="stage-inner">
                            <!-- 缩略图 → 屏幕尺寸预览 → 原图：缩略图先占位，预览画出来后淡入覆盖；
                                 原图只在放大到比预览更清晰时才加载，同样等画出来再淡入 -->
                            <div ref="frameRef" class="frame" :class="{ 'has-ratio': frameStyle }" :style="frameStyle" @pointerdown="onPhotoPointerDown">
                                <div class="zoom-layer" :style="transformStyle" @dblclick="onImageDblclick">
                                    <img v-if="photo.thumbnailUrl" class="img thumb-img" :src="photo.thumbnailUrl" alt="" decoding="async" draggable="false" />
                                    <img v-if="baseSrc && !baseFailed" :key="photo.id" class="img base-img"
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

                        <div v-if="!baseLoaded && !baseFailed" class="status">图片加载中…</div>
                        <div v-else-if="baseFailed" class="status">原图无法显示，当前为缩略图</div>
                        <button v-if="isZoomed" class="status zoom-indicator" @click="resetZoom()">
                            {{ scalePercent }}% · 还原
                        </button>
                    </div>

                    <button v-if="hasPrev" class="nav-btn nav-prev" :class="{ hint: zoneHover === -1 && !isZoomed }" aria-label="上一张" @click="go(-1)">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M15 6l-6 6 6 6" />
                        </svg>
                    </button>
                    <button v-if="hasNext" class="nav-btn nav-next" :class="{ hint: zoneHover === 1 && !isZoomed }" aria-label="下一张" @click="go(1)">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9 6l6 6-6 6" />
                        </svg>
                    </button>

                    <div class="trash-bar">
                        <slot v-if="review" name="review-actions" />
                        <template v-else>
                            <button v-if="canUndo" type="button" class="can-btn" v-tooltip.top.dark="'撤销'" aria-label="撤销放进垃圾桶" @click="undoTrash">
                                <UndoIcon />
                            </button>
                            <button v-if="inTrash" type="button" class="restore-btn" @click="toggleTrash">恢复</button>
                            <button v-else ref="canRef" type="button" class="can-btn can" :class="{ 'drag-to': draggingPhoto, over: overCan }"
                                v-tooltip.top.dark="'放进垃圾桶'" aria-label="放进垃圾桶" @click="toggleTrash">
                                <TrashIcon />
                                <span v-if="trash.count" class="can-count" aria-hidden="true">{{ trash.count }}</span>
                            </button>
                        </template>
                    </div>
                    <div v-if="ghost" class="drag-ghost" :class="{ over: overCan, dropped: ghost.dropped }" aria-hidden="true"
                        :style="{ left: `${ghost.x}px`, top: `${ghost.y}px` }"><img :src="ghost.src" alt="" draggable="false" /></div>

                    <!-- 显示哪个文件：两个都有的可切换；只有 RAW 的只标明，不能切换 -->
                    <div v-if="photo.fileKind" class="source-bar">
                        <div v-if="photo.fileKind === 'jpg+raw'" class="source-seg" role="group" aria-label="显示的文件">
                            <button :class="{ active: !rawOn }" :aria-pressed="!rawOn" @click="setRaw(false)">JPG</button>
                            <button :class="{ active: rawOn }" :aria-pressed="rawOn" @click="setRaw(true)">RAW</button>
                        </div>
                        <div v-else class="source-seg"><span class="active">RAW</span></div>
                        <span class="source-note" aria-live="polite">{{ rawNote }}</span>
                    </div>

                    <div class="top-actions">
                        <span class="counter">{{ index + 1 }} / {{ photos.length }}</span>
                        <!-- 相册：弹出选择器，勾选 / 取消勾选即时加入 / 移出当前这一张（连拍组里只影响当前这张） -->
                        <div class="album-anchor">
                            <button class="pill-btn" :class="{ active: albumPickerOpen || !!albumCount }"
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
                                v-tooltip.bottom.dark="inPf ? '取消成片' : '标为成片'"
                                :aria-label="inPf ? '取消成片' : '标为成片'" :aria-pressed="inPf" @click="togglePortfolio">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path class="flag-face" d="M5 4.5h12.5l-2.5 4.25 2.5 4.25H5z" />
                                    <path d="M5 21V4" />
                                </svg>
                            </button>
                            <button v-if="focusPoint" class="icon-btn" :class="{ active: focusView }" v-tooltip.bottom.dark="'放大到对焦点'"
                                aria-label="放大到对焦点" :aria-pressed="focusView" @click="toggleFocusZoom">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
                                    <path d="M12 9v6M9 12h6" />
                                </svg>
                            </button>
                            <button class="icon-btn" :class="{ active: infoOpen }"
                                aria-label="照片信息" :aria-pressed="infoOpen" @click="infoOpen = !infoOpen">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <circle cx="12" cy="12" r="9" />
                                    <path d="M12 11v6M12 7.5v.01" />
                                </svg>
                            </button>
                            <button class="icon-btn shortcuts-btn" :class="{ active: shortcutsOpen }"
                                aria-label="快捷键" :aria-expanded="shortcutsOpen" @click="shortcutsOpen = !shortcutsOpen">
                                <svg viewBox="0 0 24 24" aria-hidden="true">
                                    <rect x="2.5" y="6" width="19" height="12" rx="2" />
                                    <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
                                </svg>
                            </button>
                            <button class="icon-btn" aria-label="关闭" @click="close">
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
                                <template v-for="s in shortcutRows" :key="s.id">
                                    <div class="shortcut-keys">
                                        <span v-if="s.mouse" class="shortcut-mouse">{{ s.keys }}</span>
                                        <kbd v-else>{{ s.keys }}</kbd>
                                    </div>
                                    <div class="shortcut-desc">{{ s.desc }}</div>
                                </template>
                            </div>
                        </div>
                    </Transition>

                    <!-- 连拍 / 包围曝光：胶片条上方始终预留一格位置（图片不随之缩放）；
                         当前照片属于一组时，这一组的全部成员从主胶片条后方上滑出现，离开时下滑收起 -->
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

                    <!-- 底部胶片条：使用方可用 #filmstrip 插槽换成自己的条（如相册的齿孔胶片），不传时用下面的默认条。
                         默认条里一组连拍 / 包围只占一格（当前所在的组显示当前成员，其余显示封面） -->
                    <slot name="filmstrip" :photo="photo" :index="index" :select="selectIndex">
                        <div ref="filmstripRef" class="filmstrip" @wheel="filmSmooth.onWheel" @scroll.passive="filmSmooth.onScroll"
                            @pointerdown.passive="filmSmooth.cancel" @touchstart.passive="filmSmooth.cancel">
                            <button v-for="it in filmItems" :key="it.p.id" class="film-thumb"
                                :class="{ active: it.active, stacked: !!it.run }"
                                :data-active="it.active || undefined" v-tooltip.top.dark="it.p.title" @click="select(it.p.id)">
                                <img :src="it.p.thumbnailUrl" alt="" loading="lazy" />
                                <span v-if="it.run" class="film-count">{{ it.run.end - it.run.start + 1 }}</span>
                            </button>
                        </div>
                    </slot>
                </div>

                <div class="confirm-host">
                    <ConfirmDialog v-if="askingTrash" title="把这张照片放进垃圾桶？" confirm-label="放进垃圾桶" danger focus-confirm skip-id="trash.put"
                        @confirm="putInTrash()" @cancel="askingTrash = false" />
                </div>

                <!-- 照片信息卡片：悬浮在主视图右侧，上下让出顶栏与胶片条，四周留均匀呼吸间距。
                     打开时照片舞台（.stage）在卡片左侧的剩余区域重新居中适配（一次切换布局 + FLIP 合成层动画，
                     不在动画期间改布局或重绘大图）；始终渲染，开关靠 closed 类的 transform / opacity 过渡滑入 / 滑出。
                     内容超出时内部滚动，上下边缘用渐隐遮罩避免文字被硬切 -->
                <aside class="sidebar"
                    :class="{ closed: !infoOpen, 'fade-top': scrollFadeTop, 'fade-bottom': scrollFadeBottom }"
                    :inert="!infoOpen" aria-label="照片信息">
                    <div ref="sidebarScrollRef" class="sidebar-scroll" @scroll.passive="updateScrollFade">
                        <h2 class="sidebar-title">{{ heading }}</h2>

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
                                <!-- 路径行：照片所在文件夹，放不下时省略前面、保留末尾，悬停看全。
                                     图标复制带文件名的完整路径；JPG、RAW 都有时先选哪一个 -->
                                <div v-else-if="row.label === '路径'" class="info-row">
                                    <span class="info-label">{{ row.label }}</span>
                                    <span class="info-value path-value">
                                        <span class="path-text" v-tooltip.bottom.dark="row.value"><bdi>{{ row.value }}</bdi></span>
                                        <button ref="copyBtnRef" type="button" class="copy-btn" :class="{ done: copied }"
                                            aria-label="复制路径" :aria-haspopup="copyTargets.length > 1 ? 'menu' : undefined"
                                            :aria-expanded="copyTargets.length > 1 ? copyMenuOpen : undefined"
                                            @click="onCopyClick">
                                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                                <path v-if="copied" d="M5 12.5l4.5 4.5L19 7.5" />
                                                <template v-else>
                                                    <rect x="9" y="9" width="11" height="11" rx="2" />
                                                    <path d="M5 15V6a2 2 0 0 1 2-2h8" />
                                                </template>
                                            </svg>
                                        </button>
                                        <span v-if="copyMenuOpen" ref="copyMenuRef" class="copy-menu" role="menu"
                                            aria-label="复制哪个文件的路径" @keydown="onCopyMenuKey">
                                            <button v-for="t in copyTargets" :key="t.label" type="button" role="menuitem"
                                                :disabled="!t.path" @click="copyPath(t.path)">{{ t.label }}</button>
                                        </span>
                                        <span class="sr-only" role="status">{{ copied ? '已复制' : '' }}</span>
                                    </span>
                                </div>
                                <!-- 只有 RAW 的照片：大小下面写明自带预览图的情况 -->
                                <div v-else-if="row.label === '文件大小' && photo.fileKind === 'raw'" class="info-row">
                                    <span class="info-label">{{ row.label }}</span>
                                    <span class="info-value info-value-stack">
                                        {{ row.value }}
                                        <small>{{ rawFileNote || '\u00a0' }}</small>
                                    </span>
                                </div>
                                <div v-else class="info-row">
                                    <span class="info-label">{{ row.label }}</span>
                                    <span class="info-value">{{ row.value }}</span>
                                </div>
                            </template>
                        </section>

                        <!-- JPG、RAW 都有的照片：两个文件各自的名称和大小 -->
                        <section v-if="fileRows.length" class="info-group">
                            <h3 class="group-title">文件</h3>
                            <div v-for="row in fileRows" :key="row.name" class="info-row">
                                <span class="info-value file-name">
                                    {{ row.name }}
                                    <small v-if="row.note">{{ row.note }}</small>
                                </span>
                                <span class="info-label file-size">{{ row.size }}</span>
                            </div>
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
                    </div>
                </aside>
            </div>
        </Transition>
    </Teleport>

    <AlbumToast :notice="notice" variant="viewer" />

    <!-- 修改地点对话框 -->
    <PlaceEditDialog v-model:show="placeDialogOpen" :photo="photo" />
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted, type CSSProperties } from 'vue'
import { usePanZoom } from './usePanZoom'
import { useImagePreload } from './useImagePreload'
import { useTileLayer } from './useTileLayer'
import { afterPaint } from './afterPaint'
import type { Photo } from '../../stores/photos'
import PlaceEditDialog from './PlaceEditDialog.vue'
import PhotoMiniMap from './PhotoMiniMap.vue'
import AlbumPicker from '../album/AlbumPicker.vue'
import AlbumToast from '../album/AlbumToast.vue'
import { useNotice } from '../../composables/useNotice'
import { copyText } from '../../utils/copyText'
import { useAppEvents } from '../../composables/appEvents'
import { lockPageScroll } from '../settings/useScrollLock'
import { fetchMembership } from '../../utils/albumsApi'
import { placeholderStyle } from '../../utils/thumbhash'
import { useMotion } from '../../composables/motion'
import { useSmoothHScroll } from '../../composables/useSmoothHScroll'
import { usePhotosStore } from '../../stores/photos'
import { settingsOpen } from '../../composables/settingsControl'
import { SEQ_LABELS } from '../../utils/sequenceLabels'
import { libraryName, toDisplayPath } from '../../utils/libraryName'
import { formatPhotoFileSize } from '../../utils/fileSize'
import { instantWallTime, localWallTime, takenMs } from '../../utils/localDay'
import { SCOPES, getAction, keyLabel, keyOf, matches } from '../../composables/shortcuts'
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
import ConfirmDialog from '../album/ConfirmDialog.vue'
import TrashIcon from '../trash/TrashIcon.vue'
import UndoIcon from '../trash/UndoIcon.vue'
import { useViewerTrash } from '../trash/useViewerTrash'

const props = defineProps<{
    // 查看器内切换的照片顺序（与画廊当前排序一致）
    photos: Photo[]
    // 当前查看的照片 id，为 null 时关闭
    photoId: string | null
    // 把列表里相邻、属于同一组连拍 / 包围曝光的照片当作一组：显示组内胶片条，主胶片条里一组只占一格。
    // 只有画廊这样传（它的列表把每组成员排在一起，且与画廊的正序 / 倒序一致）
    groupSequences?: boolean
    // 打开时从这块屏幕区域（通常是被点的缩略图）平滑展开到画框；不传则只淡入
    openFrom?: { x: number; y: number; w: number; h: number } | null
    // 垃圾桶审核页打开的：列表里全是垃圾桶里的照片，照片不变暗
    review?: boolean
    reviewBusy?: boolean
}>()

const emit = defineEmits<{
    (e: 'update:photoId', id: string | null): void
    // 退出查看器（Esc / 点空白 / 关闭按钮）：带上最后停留的那张，在 update:photoId 置空之前发出，供使用方定位
    (e: 'exit', lastId: string): void
}>()

const { isLow } = useMotion()

const index = computed(() => (props.photoId ? props.photos.findIndex((p) => p.id === props.photoId) : -1))
const photo = computed<Photo | null>(() => (index.value >= 0 ? props.photos[index.value] : null))
// 正在看的这张从列表里没了（图库被移除、数据库重置）：退出看图，回到列表
watch(photo, (next, prev) => {
    if (!next && prev && props.photoId === prev.id) emit('update:photoId', null)
})
// 背景从打开查看器到关闭都固定用打开时那张照片的 thumbhash（回退平均色 / 深色底）
const lockedBgStyle = ref<CSSProperties | undefined>(undefined)
watch(photo, (next, prev) => {
    if (next && !prev) lockedBgStyle.value = placeholderStyle(next)
    else if (!next) lockedBgStyle.value = undefined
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
const inPf = computed(() => !!photo.value && photo.value.isFinal === 1)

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
    if (photo.value) refreshAlbumCount()
})
onUnmounted(() => {
    if (albumCountTimer != null) clearTimeout(albumCountTimer)
})

// 宽屏默认展开信息栏，窄屏默认收起。窄屏断点与样式里 @media (max-width: 900px) 一致；
// 极窄屏（<= 640px）才改为卡片覆盖在图片上，其余尺寸展开时都推开照片舞台
const narrowQuery = window.matchMedia('(max-width: 900px)')
const overlayQuery = window.matchMedia('(max-width: 640px)')
const infoOpen = ref(!narrowQuery.matches)

function select(id: string) {
    emit('update:photoId', id)
}

// 按 photos 里的下标切换（供 #filmstrip 插槽使用）
function selectIndex(i: number) {
    const target = props.photos[i]
    if (target) select(target.id)
}

function go(delta: number) {
    const target = props.photos[index.value + delta]
    if (target) select(target.id)
}

function close() {
    const last = props.photoId
    if (last) emit('exit', last)
    emit('update:photoId', null)
}

// ---- 打开动画：从缩略图位置展开到画框（低动效时直接出现）----
watch(() => photo.value !== null, async (open, was) => {
    const from = props.openFrom
    if (!open || was || !from || isLow.value) return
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
}, { flush: 'post' })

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
}
const files = ref<PhotoFiles | null>(null)
watch(() => [photo.value?.id, photo.value?.fileKind] as const, async ([id, kind]) => {
    files.value = null
    if (!id || !kind) return
    try {
        const res = await fetch(`/api/photos/${encodeURIComponent(id)}/files`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as PhotoFiles
        if (photo.value?.id === id) files.value = data
    } catch (e) {
        console.error('读取文件信息失败', e)
    }
}, { immediate: true })
const rawUrlOf = (id: string) => `/api/photos/${encodeURIComponent(id)}/raw`
const viewingRaw = computed(() => rawOn.value || photo.value?.fileKind === 'raw')
const rawNote = computed(() => {
    const raw = files.value?.raw
    if (!viewingRaw.value || !raw) return ''
    if (!raw.readable) return '读取失败'
    if (!raw.preview) return '没有自带预览图'
    return raw.small ? `预览较小 · ${raw.preview.width} × ${raw.preview.height}` : '相机自带预览图'
})
// 正在显示的自带预览图的尺寸；显示的不是 RAW 时为 null
const rawSize = computed(() => {
    const p = photo.value
    if (rawShown.value) return files.value?.raw?.preview ?? null
    return p?.fileKind === 'raw' && p.width && p.height ? { width: p.width, height: p.height } : null
})

async function setRaw(on: boolean) {
    const p = photo.value
    if (!p || p.fileKind !== 'jpg+raw' || rawOn.value === on) return
    rawOn.value = on
    const url = on ? `${rawUrlOf(p.id)}?screen=1` : baseUrlOf(p)
    const src = await preload.load(url)
    if (photo.value?.id !== p.id || rawOn.value !== on) return
    // 读不出来时预读给回原地址
    if (on && !src.startsWith('blob:')) {
        preload.drop(url)
        rawOn.value = false
        notify('RAW 读取失败', true)
        return
    }
    tileLayer.reset()
    releaseHiRes()
    resetZoom(false)
    rawShown.value = on
    baseInstant.value = true
    baseSrc.value = src
}

const hasPreview = computed(() => {
    if (rawShown.value) return !!rawSize.value && !!previewWidth.value && rawSize.value.width > previewWidth.value
    return !!photo.value?.previewUrl && brokenPreviewId.value !== photo.value.id
})
const baseUrlOf = (p: Photo | undefined) => (p?.previewUrl && brokenPreviewId.value !== p.id ? p.previewUrl : p?.originalUrl) || null

// ---- 预读 ----
// 当前与前后各一张的「平时显示那一层」读进内存（预览很小，只预读预览，不预读原图），切到相邻照片时直接用内存里的解码结果；
// 只留这三张，其余中止读取并释放，关闭查看器时全部释放
const preload = useImagePreload()
const baseSrc = ref<string | null>(null)
// 预读已经命中（切到相邻照片）时不再淡入：没有在等什么，淡入只会让清晰的图晚 0.3 秒才完全出现；
// 没命中（第一张、跳转、快翻）才保留从缩略图淡入到预览的过渡
const baseInstant = ref(false)

watch(() => [photo.value?.id, props.photos, brokenPreviewId.value, photo.value?.fileKind] as const, ([curId], old) => {
    const p = photo.value
    // 换张回到 JPG；同一张照片的数据刷新时不打断正在看的 RAW
    if (curId !== old?.[0] || p?.fileKind !== 'jpg+raw') rawOn.value = rawShown.value = false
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
    preload.load(cur).then((src) => {
        if (photo.value?.id !== id) return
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

watch(() => photo.value?.id, () => {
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
}

// 最大缩放：不小于 4 倍和对焦放大倍数，且原图可放大到 MAX_PIXEL_ZOOM
function maxScale(frameWidth: number) {
    return Math.max(4, 1 / FOCUS_ZOOM_SIZE, MAX_PIXEL_ZOOM * oneToOneScale(frameWidth))
}

const { transformStyle, isZoomed, isDragging, isMoving, focusView, scale, targetView, frameWidth, zoomAt, zoomToRegion, reset } =
    usePanZoom({ stageRef, frameRef, isLow, maxScale })

// ---- 垃圾桶 ----
const {
    trash, canRef, inTrash, asking: askingTrash, returning, canUndo, dragging: draggingPhoto, over: overCan, ghost,
    toggle: toggleTrash, ask: askTrash, put: putInTrash, undo: undoTrash, onPointerDown: onPhotoPointerDown,
} = useViewerTrash({ photo, photos: () => props.photos, index, review: () => !!props.review, isLow, isZoomed, frameRef, select, close, notify })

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
watch(index, async (i, prev) => {
    if (i < 0) return
    const opening = prev === undefined || prev < 0
    await nextTick()
    centerActive(filmstripRef.value, !opening && !isLow.value, filmSmooth.scrollToX)
}, { immediate: true })

// ---- 组内胶片条：当前成员保持居中（逻辑同主胶片条）----
const seqStripRef = ref<HTMLElement | null>(null)
const seqSmooth = useSmoothHScroll(seqStripRef)
watch(() => [index.value, curRun.value ? curRun.value.start : -1] as const, async ([i, start], old) => {
    if (i < 0 || start < 0) return
    // 刚打开、或刚进入另一组时直接定位（此时条还在展开，平滑滚动没有意义）
    const entering = !old || old[1] !== start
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

watch(infoOpen, async () => {
    const root = mainViewRef.value
    if (!root || isLow.value || overlayQuery.matches) return
    // 开关途中再按时，起点取当前动画所在的位置（getBoundingClientRect 含进行中的 transform）
    const first = new Map<HTMLElement, DOMRect>()
    root.querySelectorAll<HTMLElement>(FLIP_TARGETS).forEach((el) => first.set(el, el.getBoundingClientRect()))
    cancelFlip()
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
})
watch(() => photo.value?.id, cancelFlip)
onUnmounted(cancelFlip)

// ---- 信息卡片滚动边缘渐隐 ----
// 内容超出时在上下边缘显示柔和渐隐遮罩，避免文字被卡片底边硬切；滚到头时自动隐去
const sidebarScrollRef = ref<HTMLElement | null>(null)
const scrollFadeTop = ref(false)
const scrollFadeBottom = ref(false)
let sidebarRo: ResizeObserver | null = null

function updateScrollFade() {
    const el = sidebarScrollRef.value
    if (!el) {
        scrollFadeTop.value = false
        scrollFadeBottom.value = false
        return
    }
    scrollFadeTop.value = el.scrollTop > 2
    scrollFadeBottom.value = el.scrollTop + el.clientHeight < el.scrollHeight - 2
}

watch(sidebarScrollRef, (el) => {
    sidebarRo?.disconnect()
    sidebarRo = null
    if (el) {
        sidebarRo = new ResizeObserver(updateScrollFade)
        sidebarRo.observe(el)
        nextTick(updateScrollFade)
    } else {
        scrollFadeTop.value = false
        scrollFadeBottom.value = false
    }
})
watch(() => photo.value?.id, async () => {
    if (sidebarScrollRef.value) sidebarScrollRef.value.scrollTop = 0
    await nextTick()
    updateScrollFade()
})
watch(() => [photo.value?.locationName, infoOpen.value] as const, async () => {
    await nextTick()
    updateScrollFade()
})
onUnmounted(() => {
    sidebarRo?.disconnect()
    sidebarRo = null
})

// ---- 打开时锁定页面滚动 ----
// 经典滚动条（Windows 上约 15px）随 overflow: hidden 消失，页面会凭空变宽、固定元素右移；
// 用 'padding' 方式补上等宽的空白，位置纹丝不动。打开时在 DOM 变化之前量宽度并加锁，
// 退出淡出结束（@after-leave）才解锁：淡出期间滚动条不会提前冒出来把页面往左推。
// 持锁状态记在这里，淡出中又重新打开时不会重复加锁；低动效没有 CSS 过渡，Vue 下一帧就触发 after-leave，不会漏解。
let unlockScroll: (() => void) | null = null
function releaseScrollLock() {
    // 淡出结束时已经又打开了新的一张：锁继续持有，等下一次真正关闭
    if (photo.value !== null) return
    unlockScroll?.()
    unlockScroll = null
}
watch(() => photo.value !== null, (open) => {
    if (open && !unlockScroll) unlockScroll = lockPageScroll('padding')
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
// 复制路径的小菜单同样处理。
function onViewerClickCapture(e: MouseEvent) {
    const target = e.target as Element | null
    const inShortcuts = !shortcutsOpen.value || !!target?.closest('.shortcuts-panel, .shortcuts-btn')
    const inCopyMenu = !copyMenuOpen.value || !!target?.closest('.copy-menu, .copy-btn')
    if (!inShortcuts) shortcutsOpen.value = false
    if (!inCopyMenu) copyMenuOpen.value = false
    if (inShortcuts && inCopyMenu) return
    if (!target?.closest('button') || target.closest('.nav-zone')) e.stopPropagation()
}

// 快捷键面板：从统一清单读取，显示当前实际生效的按键（设置里改键后立即同步）
const shortcutRows = computed(() => {
    const scope = SCOPES.find((x) => x.id === 'viewer')!
    return scope.rows.flatMap((r, i) => {
        if (r.type === 'action') {
            const a = getAction(r.id)
            return [{ id: r.id, keys: keyLabel(keyOf(r.id)), desc: a.hint ? `${a.label}（${a.hint}）` : a.label, mouse: false }]
        }
        const desc = r.type === 'fixed' && r.hint ? `${r.label}：${r.hint}` : r.label
        return [{ id: `${r.type}-${i}`, keys: r.keys, desc, mouse: r.type === 'mouse' }]
    })
})

// ---- 键盘操作 ----
function onKeydown(e: KeyboardEvent) {
    if (!photo.value) return
    // 修改地点或设置对话框打开时不响应任何快捷键（对话框自身已拦截，这里兜底）
    if (props.reviewBusy || placeDialogOpen.value || settingsOpen.value || askingTrash.value) return
    // 输入框聚焦时不响应快捷键
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    if (e.key === 'Escape') {
        if (copyMenuOpen.value) closeCopyMenu()
        else if (shortcutsOpen.value) shortcutsOpen.value = false
        // 窄屏下信息卡片默认收起，打开后 Esc 先收起它；宽屏信息卡片常驻并排，不参与 Esc 顺序
        else if (infoOpen.value && narrowQuery.matches) infoOpen.value = false
        else if (isZoomed.value) reset(true)
        else close()
    }
    // matches 已排除带 Ctrl / Meta / Alt 的按键（如 Ctrl+P 打印不拦截）
    else if (matches(e, 'viewer.focusZoom')) {
        if (!focusPoint.value) return
        toggleFocusZoom()
    }
    else if (matches(e, 'viewer.portfolio')) {
        // 相册选择器打开时不响应；按住不放不重复切换
        if (albumPickerOpen.value || e.repeat) return
        togglePortfolio()
    }
    else if (matches(e, 'viewer.info')) {
        // 忽略规则与成片键一致
        if (albumPickerOpen.value || e.repeat) return
        infoOpen.value = !infoOpen.value
    }
    else if (matches(e, 'viewer.source')) {
        if (albumPickerOpen.value || e.repeat || photo.value.fileKind !== 'jpg+raw') return
        void setRaw(!rawOn.value)
    }
    else if (matches(e, 'viewer.trash')) {
        if (albumPickerOpen.value || e.repeat) return
        askTrash()
    }
    else if (matches(e, 'viewer.undoTrash')) {
        if (albumPickerOpen.value || e.repeat || !canUndo.value) return
        void undoTrash()
    }
    else if (matches(e, 'viewer.prev')) go(-1)
    else if (matches(e, 'viewer.next')) go(1)
    else return
    e.preventDefault()
}

// ---- 字体预热 ----
// 信息栏的标签与参数用新晰黑和 Geist Mono，画廊里几乎用不到，第一次打开查看器时才按需下载几十个字形分片；
// 每到一片，浏览器都要把整页（画廊在下面有上万个节点）重新排版一次，正好落在打开的淡入动画里，明显掉帧。
// 这里在画廊空闲时先把这些固定文字要用的分片取回来，打开时就不必再等字体、反复重排
const WARM_TEXT_CJK =
    '基本信息拍摄参数位置后期图库路径文件名大小分辨率像素时间时区色彩空间国家城市地点坐标相机镜头焦距光圈快门' +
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
    // 兜底：查看器开着时页面被切走（路由跳转等），不会再有 after-leave
    unlockScroll?.()
    unlockScroll = null
})

// ---- 信息栏内容 ----
type InfoRow = { label: string; value: string }

const fileName = computed(() => {
    const key = photo.value?.storageKey
    return key ? key.split('/').pop() || key : photo.value?.title || ''
})

// 标题写文件名：一个文件的带后缀；JPG、RAW 都有的不带，后缀在「文件」一组里写。
// 照片标题和文件名不同时标题写照片标题，文件名另起一行
const fileStem = computed(() => fileName.value.replace(/\.[^.]+$/, ''))
const ownTitle = computed(() => {
    const t = photo.value?.title
    return t && t !== fileName.value && t !== fileStem.value ? t : ''
})
const heading = computed(() => ownTitle.value || (photo.value?.fileKind === 'jpg+raw' ? fileStem.value : fileName.value))

// t 是 localDay.ts 给出的钟点；认不出时显示原文
function formatDateTime(t: Date | null, raw?: string | null) {
    if (!t) return raw ?? ''
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`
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
    const w = p.shotWidth || p.width || exif.ImageWidth
    const h = p.shotHeight || p.height || exif.ImageHeight
    const lat = p.latitude ?? exif.GPSLatitude
    const lng = p.longitude ?? exif.GPSLongitude
    return compactRows([
        // 旧记录没有扫描根目录，不显示这一行
        ['图库', p.scanRoot ? libraryName(p.scanRoot) : ''],
        ['路径', folderPath.value],
        // JPG、RAW 都有的照片在「文件」一组里分别列出
        ['文件名', ownTitle.value && p.fileKind !== 'jpg+raw' ? fileName.value : ''],
        ['文件大小', p.fileKind === 'jpg+raw' ? '' : formatPhotoFileSize(p.fileSize)],
        ['分辨率', w && h ? `${w} × ${h}` : ''],
        ['像素', w && h ? `${((w * h) / 1e6).toFixed(2)} MP` : ''],
        ['拍摄时间', formatDateTime(localWallTime(p.dateTaken), p.dateTaken)],
        ['时区', p.tzOffset ? `UTC${p.tzOffset}${p.tzInferred ? '（推断）' : ''}` : ''],
        ['色彩空间', exif.ColorSpace],
        ['国家', p.country],
        ['城市', p.city],
        ['地点', p.locationName],
        ['坐标', lat != null && lng != null ? `${toDeg(lat, 'N', 'S')}, ${toDeg(lng, 'E', 'W')}` : ''],
    ])
})

const rawFileNote = computed(() => {
    const raw = files.value?.raw
    if (!raw) return ''
    if (!raw.readable) return '读取失败'
    return raw.preview ? `自带预览图 ${raw.preview.width} × ${raw.preview.height}` : '没有自带预览图'
})

// JPG、RAW 都有的照片：每个文件一行，RAW 另写自带预览图的尺寸
const fileRows = computed(() => {
    const f = files.value
    if (photo.value?.fileKind !== 'jpg+raw' || !f) return []
    const rows: { name: string; size: string; note: string }[] = []
    if (f.jpg) rows.push({ name: f.jpg.name, size: formatPhotoFileSize(f.jpg.size ?? undefined), note: '' })
    if (f.raw) rows.push({ name: f.raw.name, size: formatPhotoFileSize(f.raw.size ?? undefined), note: rawFileNote.value })
    return rows
})

// ---- 路径与复制 ----
// storageKey 本身就是绝对路径；JPG 和同名 RAW 一定在同一个文件夹（见后端的配对规则）
const folderKey = computed(() => {
    const key = photo.value?.storageKey ?? ''
    return key.slice(0, key.lastIndexOf('/') + 1)
})
const folderPath = computed(() => {
    const dir = folderKey.value
    // 根目录（C:/ 或 /）保留末尾的斜杠
    return toDisplayPath(/^([A-Za-z]:)?\/$/.test(dir) ? dir : dir.slice(0, -1))
})
// 可以复制的文件；RAW 的文件名还没读到时 path 为空，不能选
const copyTargets = computed<{ label: string; path: string }[]>(() => {
    const p = photo.value
    if (!p?.storageKey) return []
    const own = toDisplayPath(p.storageKey)
    if (p.fileKind !== 'jpg+raw') return [{ label: '', path: own }]
    const raw = files.value?.raw?.name
    return [{ label: 'JPG', path: own }, { label: 'RAW', path: raw ? toDisplayPath(folderKey.value + raw) : '' }]
})
// 路径行在 v-for 里，模板 ref 是数组
const copyBtnRef = ref<HTMLButtonElement[]>([])
const copyMenuRef = ref<HTMLElement[]>([])
const copyMenuOpen = ref(false)
const copied = ref(false)
let copiedTimer = 0

function resetCopy() {
    clearTimeout(copiedTimer)
    copied.value = false
    copyMenuOpen.value = false
}
watch(() => [photo.value?.id, infoOpen.value], resetCopy)

function closeCopyMenu() {
    copyMenuOpen.value = false
    copyBtnRef.value[0]?.focus({ preventScroll: true })
}

function copyMenuItems() {
    return [...(copyMenuRef.value[0]?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
}

async function onCopyClick() {
    if (copyTargets.value.length < 2) return copyPath(copyTargets.value[0]?.path)
    copyMenuOpen.value = !copyMenuOpen.value
    if (!copyMenuOpen.value) return
    await nextTick()
    copyMenuItems()[0]?.focus({ preventScroll: true })
}

function onCopyMenuKey(e: KeyboardEvent) {
    if (e.key === 'Tab') return closeCopyMenu()
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    const items = copyMenuItems()
    const i = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(i + step + items.length) % items.length]?.focus()
}

async function copyPath(path?: string) {
    if (!path) return
    if (copyMenuOpen.value) closeCopyMenu()
    const id = photo.value?.id
    const ok = await copyText(path)
    if (!ok) {
        notify('复制路径失败', true)
        return
    }
    if (photo.value?.id !== id) return // 复制期间已经换了一张
    copied.value = true
    clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => (copied.value = false), 1500)
}
onUnmounted(() => clearTimeout(copiedTimer))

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
        ['相机', photo.value?.cameraName],
        ['镜头', photo.value?.lensName],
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
function formatDelay(from: number | null, to?: string | null) {
    if (from == null || !to) return ''
    const ms = new Date(to).getTime() - from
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
    const basisItems = [...new Set(reasons.map(reasonLabel))]
    if (viaDxo(p)) basisItems.push('DxO 中间文件')
    return {
        basis: basisItems.length ? `识别依据：${basisItems.join('、')}` : '',
        software: softwareChain(p),
        exportTime: p.modifyDate ? formatDateTime(instantWallTime(p.modifyDate, p.tzOffset), p.modifyDate) : '',
        exportDelay: formatDelay(takenMs(p), p.modifyDate),
        cards,
    }
})
</script>

<style scoped>
.viewer {
    /* 查看器挂在 body 下，继承不到画廊页的字体，这里同样默认楷体 */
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
    --v-nav-size: 44px;
    --v-nav-edge: var(--v-card-gap);
    --v-stage-pad-x: calc(var(--v-nav-edge) + var(--v-nav-size) + 16px);
    /* 顶栏下面另占一行的高度：只有窄屏且照片有 RAW 时才有（JPG / RAW 按钮移到第二行） */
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

    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    overflow: hidden;
    background: #000;
    color: var(--v-text);
}

.viewer.info-open {
    --v-stage-reserve: calc(var(--v-card-w) + var(--v-card-gap));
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
       未放大时画框在左侧剩余区域居中适配；放大后（.stage.zoomed）照片能自然延展到整个视口右缘、
       从卡片下方无缝穿过，不会在卡片左缘切出一条黑底竖边。
       这里不加 padding 过渡：布局一次切到位，画框的平滑位移 / 缩放由 FLIP 合成层动画完成 */
    padding:
        var(--v-stage-pad-top)
        calc(var(--v-stage-pad-x) + var(--v-stage-reserve))
        calc(var(--v-card-gap) + var(--v-seq-h))
        var(--v-stage-pad-x);
    margin-bottom: calc(-1 * var(--v-seq-h));
}

.stage.zoomed {
    overflow: hidden;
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
    right: var(--v-stage-reserve);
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
    top: calc((100% + var(--v-stage-pad-top) - var(--v-film-h) - var(--v-seq-h) - var(--v-card-gap)) / 2);
    transform: translateY(-50%);
    width: var(--v-nav-size);
    height: var(--v-nav-size);
    transition: background 0.2s ease, translate 0.2s ease, transform var(--v-sidebar-dur) var(--v-sidebar-ease);
}

/* 信息卡片展开时「下一张」随之平移到卡片左边（只动 transform，与卡片及画框 FLIP 同步滑动） */
.viewer.info-open .nav-next {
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
    width: var(--v-btn-size);
    height: var(--v-btn-size);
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
    height: var(--v-btn-size);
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

/* ---- 右下角：垃圾桶 ---- */
/* 垃圾桶里的照片变暗；从图标里出来的动画放完之前先不显示 */
.frame .zoom-layer {
    transition: opacity 0.2s ease;
}

.restore-btn {
    padding: 8px 20px;
    border-radius: 99px;
    border: 1px solid #fff6;
    background: #181818cc;
    font: inherit;
    color: white;
    cursor: pointer;
}

.stage.in-trash .zoom-layer {
    opacity: 0.35;
}

.stage.returning .frame {
    visibility: hidden;
}

.trash-bar {
    position: absolute;
    z-index: 2;
    right: var(--v-card-gap);
    bottom: calc(var(--v-film-h) + var(--v-seq-h) + 4px);
    display: flex;
    gap: 6px;
    transition: transform var(--v-sidebar-dur) var(--v-sidebar-ease);
}

/* 信息卡片展开时跟着「下一张」一起让开 */
.viewer.info-open .trash-bar {
    transform: translateX(calc(-1 * var(--v-stage-reserve)));
}

.can-btn {
    position: relative;
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--v-text);
    opacity: 0.5;
    cursor: pointer;
    transition: opacity 0.2s ease, background 0.2s ease, color 0.2s ease, scale 0.2s ease;
}

.can-btn svg {
    width: 22px;
    height: 22px;
    filter: drop-shadow(0 0 3px rgba(0, 0, 0, 0.7));
}

.can-btn:hover,
.can-btn:focus-visible {
    opacity: 1;
}

.can-btn:focus-visible {
    outline: 2px solid var(--v-text);
    outline-offset: 2px;
}

.can.drag-to {
    z-index: 1;
    background: #4a4744;
    opacity: 1;
    scale: 1.5;
}

.can.drag-to.over {
    background: #c4453a;
    scale: 1.72;
}

.can-count {
    position: absolute;
    top: 1px;
    right: 0;
    min-width: 16px;
    padding: 0 4px;
    border-radius: 999px;
    background: #f5f1eb;
    color: #1f1d1a;
    font-family: var(--font-kaiti);
    font-size: 11px;
    line-height: 16px;
    text-align: center;
    font-variant-numeric: tabular-nums;
}

.drag-ghost {
    position: fixed;
    z-index: 4;
    width: 150px;
    translate: -50% -50%;
    pointer-events: none;
    transition: transform 0.18s ease, opacity 0.18s ease;
}

.drag-ghost img {
    display: block;
    width: 100%;
    border-radius: 6px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6);
}

.drag-ghost.over {
    transform: scale(0.5);
}

.drag-ghost.dropped {
    transform: scale(0.05);
    opacity: 0;
}

/* 确认框跟随日夜模式，不用大图的深色 */
.confirm-host {
    --p-text: #1a1814;
    --p-muted: #7a7366;
    --p-line: rgba(26, 24, 20, 0.16);

    position: relative;
    z-index: 5;
    font-family: var(--font-kaiti);
}

html.dark .confirm-host {
    --p-text: #ece8df;
    --p-muted: #9d968a;
    --p-line: rgba(236, 232, 223, 0.18);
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

.source-note {
    color: var(--v-text-muted);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}

/* ---- 快捷键面板 ---- */
.shortcuts-panel {
    position: absolute;
    top: calc(var(--v-top-h) + 8px);
    right: var(--v-card-gap);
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

/* 使用方自带的胶片条（齿孔胶片）高 96px，翻页按钮按它居中 */
.viewer.custom-strip {
    --v-film-h: 96px;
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
.seq-wrap {
    flex: none;
    height: var(--v-seq-h);
    /* 叠在图片区（.stage 延伸进来的部分）之上 */
    position: relative;
    z-index: 1;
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

/* ---- 照片信息卡片 ---- */
/* 悬浮在主视图右侧，上方让出顶栏、下方始终让出主胶片条与组内胶片条槽位（与照片画框上下齐平，进出连拍组不跳动）。
   不透明双主题表面（日间暖纸色、夜间暖炭黑，与全站配色体系一致；不透出背后照片，不用 backdrop-filter），
   细描边与柔和多层阴影。高度随内容，超出上限后在 .sidebar-scroll 内部滚动，上下边缘用渐隐遮罩避免文字被硬切 */
.sidebar {
    /* 日间默认：暖纸展签质感 */
    --c-bg-top: #faf7f1;
    --c-bg-bottom: #f2ede3;
    --c-bg-bottom-fade: rgba(242, 237, 227, 0.86);
    --c-bg-top-zero: rgba(250, 247, 241, 0);
    --c-bg-bottom-zero: rgba(242, 237, 227, 0);
    --c-border: rgba(255, 252, 245, 0.65);
    --c-shadow:
        0 1px 0 rgba(255, 255, 255, 0.88) inset,
        0 20px 48px rgba(0, 0, 0, 0.42),
        0 4px 14px rgba(0, 0, 0, 0.24);
    --c-divider: rgba(26, 24, 20, 0.1);
    --c-title: #1a1814;
    --c-group: rgba(26, 24, 20, 0.5);
    --c-value: #221f1a;
    --c-link-bg: rgba(26, 24, 20, 0.05);
    --c-link-hover: rgba(26, 24, 20, 0.1);
    --c-link-thumb: rgba(26, 24, 20, 0.08);
    --c-scroll: rgba(26, 24, 20, 0.18);
    --c-scroll-hover: rgba(26, 24, 20, 0.34);
    /* 卡片内局部覆盖文字 / 边框 / 强调色，供文字、地点按钮、后期卡片与小地图继承 */
    --v-text: #1f1c17;
    --v-text-muted: #70695d;
    --v-border: rgba(26, 24, 20, 0.12);
    --v-accent: var(--ui-link);

    position: absolute;
    top: calc(var(--v-top-h) + var(--v-source-h) + var(--v-card-gap));
    right: var(--v-card-gap);
    z-index: 2;
    display: flex;
    flex-direction: column;
    width: var(--v-card-w);
    max-height: calc(100% - var(--v-top-h) - var(--v-source-h) - var(--v-film-h) - var(--v-seq-h) - 2 * var(--v-card-gap));
    overflow: hidden;
    border: 1px solid var(--c-border);
    border-radius: 16px;
    background: linear-gradient(180deg, var(--c-bg-top) 0%, var(--c-bg-bottom) 100%);
    color: var(--v-text);
    box-shadow: var(--c-shadow);
    /* 关闭后等滑出结束再 visibility: hidden，收起后不留看不见却挡点击的残影 */
    transition:
        transform var(--v-sidebar-dur) var(--v-sidebar-ease),
        opacity var(--v-sidebar-dur) ease-out,
        visibility 0s linear 0s;
}

/* 夜间：暖炭黑 */
:global(html.dark .viewer .sidebar) {
    --c-bg-top: #1f1d1a;
    --c-bg-bottom: #181614;
    --c-bg-bottom-fade: rgba(24, 22, 20, 0.84);
    --c-bg-top-zero: rgba(31, 29, 26, 0);
    --c-bg-bottom-zero: rgba(24, 22, 20, 0);
    --c-border: rgba(255, 245, 230, 0.11);
    --c-shadow:
        0 1px 0 rgba(255, 246, 232, 0.07) inset,
        0 20px 48px rgba(0, 0, 0, 0.52),
        0 4px 14px rgba(0, 0, 0, 0.34);
    --c-divider: rgba(255, 245, 230, 0.08);
    --c-title: #f8f4ee;
    --c-group: rgba(235, 224, 208, 0.52);
    --c-value: rgba(248, 244, 238, 0.94);
    --c-link-bg: rgba(255, 245, 230, 0.06);
    --c-link-hover: rgba(255, 245, 230, 0.12);
    --c-link-thumb: rgba(255, 245, 230, 0.08);
    --c-scroll: rgba(255, 244, 228, 0.14);
    --c-scroll-hover: rgba(255, 244, 228, 0.28);
    --v-text: #f5f1eb;
    --v-text-muted: rgba(235, 226, 214, 0.58);
    --v-border: rgba(255, 245, 230, 0.11);
    --v-accent: var(--ui-link);
}

.sidebar::before,
.sidebar::after {
    content: '';
    position: absolute;
    left: 0;
    right: 10px;
    z-index: 1;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.16s ease;
}

.sidebar::before {
    top: 0;
    height: 24px;
    background: linear-gradient(to bottom, var(--c-bg-top) 0%, var(--c-bg-top-zero) 100%);
}

.sidebar::after {
    bottom: 0;
    height: 44px;
    background: linear-gradient(to top, var(--c-bg-bottom) 0%, var(--c-bg-bottom-fade) 36%, var(--c-bg-bottom-zero) 100%);
}

.sidebar.fade-top::before,
.sidebar.fade-bottom::after {
    opacity: 1;
}

.sidebar.closed {
    /* 平移自身宽度再加右侧间距：整张卡片完全移出窗口右边缘 */
    transform: translateX(calc(100% + var(--v-card-gap)));
    opacity: 0;
    visibility: hidden;
    transition:
        transform var(--v-sidebar-dur) var(--v-sidebar-ease),
        opacity 0.2s ease-out,
        visibility 0s linear var(--v-sidebar-dur);
}

/* 内部滚动区：细滚动条贴在卡片内侧，不碰圆角；滚到头不带动下面的页面 */
.sidebar-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 20px 22px 26px;
    scrollbar-width: thin;
    scrollbar-color: var(--c-scroll) transparent;
}

.sidebar-scroll:hover {
    scrollbar-color: var(--c-scroll-hover) transparent;
}

/* 标题（文件名）与画廊卡片上的文件名同用霞鹜文楷，点开照片前后保持一致 */
.sidebar-title {
    margin: 0 0 16px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--c-divider);
    font-family: var(--font-kaiti);
    font-size: 19px;
    font-weight: 600;
    line-height: 1.35;
    letter-spacing: 0.01em;
    color: var(--c-title);
    overflow-wrap: anywhere;
}

.info-group + .info-group {
    margin-top: 18px;
    padding-top: 18px;
    border-top: 1px solid var(--c-divider);
}

.group-title {
    margin: 0 0 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--v-text-muted);
}

.sidebar .group-title {
    font-size: 11.5px;
    letter-spacing: 0.1em;
    color: var(--c-group);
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
    background: var(--c-link-bg);
    color: var(--v-text);
    text-align: left;
    cursor: pointer;
    transition: background 0.15s;
}

.link-card:hover {
    background: var(--c-link-hover);
}

.link-card:focus-visible {
    outline: 2px solid var(--v-text);
    outline-offset: 2px;
}

.link-card:focus:not(:focus-visible) {
    outline: none;
}

.link-card-thumb {
    width: 44px;
    height: 30px;
    flex: none;
    border-radius: 4px;
    object-fit: cover;
    background: var(--c-link-thumb);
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
    align-items: baseline;
    gap: 16px;
    padding: 4.5px 0;
    font-size: 13px;
    line-height: 1.5;
}

/* 分组标题与标签用新晰黑，参数值英文数字用 Geist Mono、中文同为新晰黑 */
.sidebar .group-title,
.info-label {
    font-family: var(--font-data-cjk);
}

.info-label {
    flex: none;
    font-size: 12.5px;
    color: var(--v-text-muted);
}

/* 等宽字体与表格数字对齐：按单词换行，单个词放不下时才在词内断开 */
.info-value {
    font-family: var(--font-data);
    font-variant-numeric: tabular-nums;
    color: var(--c-value);
    text-align: right;
    overflow-wrap: anywhere;
}

/* ---- 路径行 ---- */
.path-value {
    position: relative;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 2px;
}

/* 省略号放在开头：整体按从右往左排，文字本身仍从左往右 */
.path-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    direction: rtl;
}

.path-text bdi {
    direction: ltr;
    unicode-bidi: isolate;
}

/* 点击范围 32px，用负外边距抵消，不撑高这一行，图标右缘与其他数值对齐 */
.copy-btn {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    margin: -6px -8px -6px 0;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--v-text-muted);
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
}

.copy-btn:hover {
    background: var(--c-link-hover);
    color: var(--v-text);
}

.copy-btn:focus-visible,
.copy-menu button:focus-visible {
    outline: 2px solid var(--v-text);
    outline-offset: -2px;
}

.copy-btn svg {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
}

.copy-btn.done {
    color: #3d7a4c;
}

html.dark .copy-btn.done {
    color: #8ccf9a;
}

.copy-menu {
    position: absolute;
    top: calc(100% + 6px);
    right: -8px;
    z-index: 2;
    display: grid;
    min-width: 84px;
    padding: 4px;
    border: 1px solid var(--v-border);
    border-radius: 10px;
    background: color-mix(in srgb, var(--v-text) 6%, var(--c-bg-top));
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
}

.copy-menu button {
    min-height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: 6px;
    background: none;
    font: inherit;
    color: var(--v-text);
    text-align: left;
    cursor: pointer;
}

.copy-menu button:hover:not(:disabled) {
    background: var(--c-link-hover);
}

.copy-menu button:disabled {
    opacity: 0.4;
    cursor: default;
}

html[data-motion='low'] .copy-btn {
    transition: none;
}

/* 「文件」一组：左边完整文件名（RAW 下面带一行小字），右边大小 */
.file-name {
    min-width: 0;
    text-align: left;
}

.file-name small {
    display: block;
    font-size: 11px;
    color: var(--v-text-muted);
    opacity: 0.8;
}

.file-size {
    font-family: var(--font-data);
    font-variant-numeric: tabular-nums;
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

/* 窄窗口（含 800×900）：默认收起，但展开时依然推开照片，留出箭头与照片间距 */
@media (max-width: 900px) {
    .viewer {
        --v-top-gap: 14px;
        --v-card-gap: 14px;
        --v-nav-size: 38px;
        --v-nav-edge: 10px;
        --v-stage-pad-x: calc(var(--v-nav-edge) + var(--v-nav-size) + 8px);
    }

    .sidebar-scroll {
        padding: 16px 18px 24px;
    }

    .sidebar-title {
        font-size: 17px;
        padding-bottom: 12px;
        margin-bottom: 14px;
    }
}

/* 极窄屏（手机）：空间不足以并排，信息卡片改为覆盖在图片右侧 */
@media (max-width: 640px) {
    .viewer,
    .viewer.info-open {
        --v-card-gap: 12px;
        --v-card-w: min(320px, calc(100vw - 2 * var(--v-card-gap)));
        --v-stage-reserve: 0px;
        --v-stage-pad-x: 12px;
    }

    .viewer.info-open .nav-zone-next {
        right: calc(var(--v-card-w) + var(--v-card-gap));
    }

    /* 顶栏放不下，移到第二行；照片和信息卡片跟着下移，互不遮挡 */
    .viewer.has-source {
        --v-source-h: calc(var(--v-btn-size) + 6px);
    }

    .source-bar {
        top: calc(var(--v-top-h) + 6px);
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
:global(html[data-motion='low'] .viewer .tile-img),
:global(html[data-motion='low'] .viewer .shortcuts-panel),
:global(html[data-motion='low'] .viewer .seq-strip),
:global(html[data-motion='low'] .viewer .sidebar),
:global(html[data-motion='low'] .viewer .trash-bar),
:global(html[data-motion='low'] .viewer .can-btn),
:global(html[data-motion='low'] .viewer .drag-ghost),
:global(html[data-motion='low'] .viewer .zoom-layer),
:global(html[data-motion='low'] .viewer .sidebar::before),
:global(html[data-motion='low'] .viewer .sidebar::after),
:global(html[data-motion='low'] .viewer .nav-btn) {
    transition: none;
}
</style>
