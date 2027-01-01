<template>
    <Teleport to="body">
        <!-- 筛选范围需要异步重读时也不露出底下的画廊。 -->
        <div v-if="restoringViewer && !photo" class="viewer photo-view restore-background" aria-hidden="true"></div>
        <Transition name="viewer" :css="!restoringViewer" @after-leave="releaseScrollLock">
            <PhotoView v-if="photo" ref="viewRef" class="viewer" tabindex="-1" @focusin="nestedKeys.remember"
                :class="{ nested, 'tools-on': toolsOn, 'top-on': topShown, 'bar-open': tools.bar.value, 'full-still': tools.still.value, 'info-open': infoOpen, returning }"
                full-window :top-shown="topShown" @back="close" role="dialog" aria-modal="true"
                :aria-label="photo.title || ui('照片查看')" :photos="photos" :current-detail="photo" :photo-index="index" :thumb-tip="pick ? pickTip : undefined" :group-sequences="groupSequences" :open-from="openFrom"
                :gallery-scope="galleryScope" :review="review"
                @pointerdown.capture="onViewerPointerDown" :panel-open="panelOpen" @toggle-tools="tools.toggle" @compare="openComparison" :inert="!!comparison" @frame-pointer-down="onPhotoPointerDown" @select="select" @notice="notify" @click.capture="onViewerClickCapture">
                <template #frame-overlay="{ raw }">
                    <TextBoxes v-if="textOn && textPanel && !raw" :lines="textPanel.lines" :selected="textPanel.selected" @pick="textPanel.pick" />
                    <FaceBoxes v-if="people.data.value && !raw" :faces="people.data.value.faces" :active="people.active.value" @pick="people.active.value = $event" />
                </template>
                <template #icons-after>
                    <button v-if="textOn" class="icon-btn active" aria-pressed="true"
                        v-tooltip.bottom.dark="ui('取文字')" :aria-label="ui('取文字')" @click="toggleText">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" />
                            <path class="on-fill" d="M8.2 9.6V8h7.6v1.6M12 8v8.2M10.3 16.2h3.4" />
                        </svg>
                    </button>
                    <button v-if="peopleOn" class="icon-btn active" aria-pressed="true"
                        v-tooltip.bottom.dark="ui('人物')" :aria-label="ui('人物')" @click="togglePeople">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path class="icon-face" :d="peopleIcon.front" /><path :d="peopleIcon.back" />
                        </svg>
                    </button>
                    <div class="album-anchor">
                        <button class="icon-btn" :disabled="readOnly" :class="{ active: albumPickerOpen || !!albumCount }"
                            v-tooltip.bottom.dark="albumLabel" :aria-label="albumLabel" :aria-expanded="albumPickerOpen" @click="albumPickerOpen = !albumPickerOpen">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path class="icon-face" :d="albumIcon.body" /><path :d="albumIcon.top" /><path class="on-fill" :d="albumIcon.line" />
                            </svg>
                            <span v-if="albumCount" class="album-count" aria-hidden="true">{{ albumCount }}</span>
                        </button>
                        <AlbumPicker v-if="albumPickerOpen" mode="toggle" variant="viewer" placement="down"
                            align="right" :photo-ids="[photo.id]" @close="albumPickerOpen = false"
                            @notice="notify" />
                    </div>
                    <!-- 成片开关：旗标，标记后点亮并填充旗面 -->
                    <button class="icon-btn pf-btn" :disabled="readOnly" :class="{ active: inPf }"
                        v-tooltip.bottom.dark="inPf ? ui('取消成片') : ui('标为成片')"
                        :aria-label="inPf ? ui('取消成片') : ui('标为成片')" :aria-pressed="inPf" @click="togglePortfolio">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path class="flag-face" d="M5 4.5h12.5l-2.5 4.25 2.5 4.25H5z" />
                            <path d="M5 21V4" />
                        </svg>
                    </button>
                    <button v-if="!review" :disabled="readOnly" class="icon-btn" :class="{ active: inPicks }" v-tooltip.bottom.dark="inPicks ? pickedLabel(photo.id) : ui('加入选片夹')"
                        :aria-label="inPicks ? pickedLabel(photo.id) : ui('加入选片夹')" :aria-busy="addingPicks.has(photo.id)" @click="addToPicks">
                        <PickIcon :added="inPicks" />
                    </button>
                    <TrashModePicker v-if="!review" ref="modePicker" dark align="center" down
                        :active="!draggingPhoto && !readOnly && !menu && (!inTrash || pair)" :only="onlyFile(photo)"
                        :item-files="trashItem?.files" @change="changeFiles">
                        <button ref="canRef" type="button" class="icon-btn can-btn" :disabled="readOnly"
                            :class="{ active: inTrash, 'drag-to': draggingPhoto, over: overCan }"
                            :aria-expanded="inTrash && !pair ? undefined : !!modePicker?.open"
                            v-tooltip.bottom.dark="inTrash && !pair ? ui('恢复') : ''" :aria-label="canLabel" @keydown.enter="blockRepeat" @click="onCanClick">
                            <TrashIcon :filled="inTrash" />
                            <span v-if="canFiles !== 'both'" class="can-files" aria-hidden="true">{{ canFiles.toUpperCase() }}</span>
                        </button>
                    </TrashModePicker>
                    <button class="icon-btn" :class="{ active: showingInfo }"
                        :aria-label="ui('照片信息')" :aria-pressed="showingInfo" @click="toggleInfo">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <circle cx="12" cy="12" r="9" />
                            <path class="on-fill" d="M12 11v6M12 7.5v.01" />
                        </svg>
                    </button>
                    <button ref="moreBtn" class="icon-btn more-btn" :class="{ active: menu === 'more' || shortcutsOpen }"
                        aria-haspopup="menu" :aria-label="ui('更多操作')" :aria-expanded="menu === 'more'" @click="toggleMenu('more')">
                        <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="none">
                            <circle v-for="x in [5, 12, 19]" :key="x" :cx="x" cy="12" r="1.7" />
                        </svg>
                    </button>
                    <div v-if="menu === 'more'" ref="menuRef" class="viewer-menu more-menu" role="menu" :aria-label="ui('更多操作')">
                        <button v-if="findSimilar" role="menuitem" :aria-label="ui('找相似')" @click="chooseMore(startSimilar)">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M8.3 4.9A2.1 2.1 0 0 1 10.3 3h8.6A2.1 2.1 0 0 1 21 5.1v5.4M10.2 20.5H5.1A2.1 2.1 0 0 1 3 18.4V9.8a2.1 2.1 0 0 1 2.1-2.1h8.8A2.1 2.1 0 0 1 16 9.8v.7M3.4 17.3l3.7-3.9 3 3.1" />
                                <circle cx="12.2" cy="11.3" r="1.1" fill="currentColor" stroke="none" />
                                <circle cx="16.4" cy="16.4" r="3.7" /><path d="m19.2 19.2 2.7 2.7" />
                            </svg>
                            {{ ui('找相似') }}
                        </button>
                        <button v-if="canText" role="menuitemcheckbox" :aria-checked="textOn" :aria-label="ui('取文字')" @click="chooseMore(toggleText)">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" />
                                <path class="on-fill" d="M8.2 9.6V8h7.6v1.6M12 8v8.2M10.3 16.2h3.4" />
                            </svg>
                            {{ ui('取文字') }}
                        </button>
                        <button v-if="people.available.value" role="menuitemcheckbox" :aria-checked="peopleOn" :aria-label="ui('人物')" @click="chooseMore(togglePeople)">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path class="icon-face" :d="peopleIcon.front" /><path :d="peopleIcon.back" />
                            </svg>
                            {{ ui('人物') }}
                        </button>
                        <hr v-if="findSimilar || canText || people.available.value">
                        <button role="menuitemcheckbox" :aria-checked="toolsOn" :aria-label="ui('固定顶栏和底栏')" @click="chooseMore(tools.toggle)">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M3 8.6h18M3 15.4h18" />
                            </svg>
                            {{ ui('固定顶栏和底栏') }}
                        </button>
                        <button role="menuitem" :aria-label="ui('快捷键')" @click="chooseMore(toggleShortcuts)">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <rect x="2.5" y="6" width="19" height="12" rx="2" />
                                <path class="on-fill" d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
                            </svg>
                            {{ ui('快捷键') }}
                        </button>
                    </div>
                </template>
                <template #stage-actions>
                    <div v-if="$slots['review-actions']" ref="trashBar" class="trash-bar">
                        <slot name="review-actions" :record="history.record" />
                    </div>
                    <div v-if="ghost" class="drag-ghost" :class="{ over: overCan, dropped: ghost.dropped }" aria-hidden="true"
                        :style="{ left: `${ghost.x}px`, top: `${ghost.y}px` }"><img :src="ghost.src" alt="" draggable="false" /></div>
                    <!-- 星星藏着时按数字键打星：亮一下打了几星 -->
                    <div v-if="starFlash" :key="starFlash.key" class="star-flash" aria-hidden="true">
                        <StarIcon v-for="n in 5" :key="n" :class="{ lit: n <= starFlash.n }" />
                    </div>
                </template>
                <template v-if="galleryScope" #strip-start>
                    <div class="scope-anchor">
                        <button ref="scopeBtn" class="icon-btn scope-btn" :class="{ active: galleryScope === 'results' }"
                            aria-haspopup="menu" :aria-expanded="menu === 'scope'" :aria-label="ui('翻看范围')"
                            v-tooltip.top.dark="menu === 'scope' ? '' : ui('翻看范围')" @click="toggleMenu('scope')">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M3 6h4m4 0h10M3 12h11m4 0h3M3 18h6m4 0h8" />
                                <circle cx="9" cy="6" r="2" /><circle cx="16" cy="12" r="2" /><circle cx="11" cy="18" r="2" />
                            </svg>
                        </button>
                        <div v-if="menu === 'scope'" ref="menuRef" class="viewer-menu scope-menu" role="menu" :aria-label="ui('翻看范围')">
                            <button v-for="scope in scopes" :key="scope" role="menuitemradio" :aria-checked="galleryScope === scope"
                                :aria-label="scopeLabel(scope)" @click="chooseScope(scope)">{{ scopeLabel(scope) }}</button>
                        </div>
                    </div>
                </template>
                <div class="confirm-host">
                    <ConfirmDialog v-if="askingTrash" :title="ui('把这张照片放进垃圾桶？')" :message="laterText(askedFiles) || undefined" :confirm-label="ui('放进垃圾桶')" danger skip-id="trash.put"
                        @confirm="tools.peek('top'); putInTrash(true, $event)" @cancel="askingTrash = false" />
                    <PersonPick v-if="picking" :title="picking.face ? ui('移到') : ui('添加人物')" :people="people.people.value ?? []" :exclude="people.pickExclude.value" :like="picking.face ? { refs: [picking.face.ref] } : undefined" create
                        :busy="people.busy.value" :error="people.pickError.value" @pick="people.pick" @close="people.picking.value = null" />
                </div>

                <!-- 底部胶片条：使用方可换成自己的条（如相册的齿孔胶片） -->
                <template v-if="$slots.filmstrip" #filmstrip="strip">
                    <slot name="filmstrip" v-bind="strip" />
                </template>

                <!-- 快捷键面板 -->
                <Transition name="fade">
                    <div v-if="shortcutsOpen" class="shortcuts-panel">
                        <h3 class="group-title">{{ ui('快捷键') }}</h3>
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

                <!-- 照片信息卡片：悬浮在主视图右侧，上下让出顶栏与胶片条，四周留均匀呼吸间距。
                     打开时照片舞台（.stage）在卡片左侧的剩余区域重新居中适配（一次切换布局 + FLIP 合成层动画，
                     不在动画期间改布局或重绘大图）；始终渲染，开关靠 closed 类的 transform / opacity 过渡滑入 / 滑出。
                     内容超出时内部滚动，上下边缘用渐隐遮罩避免文字被硬切 -->
                <aside class="sidebar"
                    :class="{ closed: !infoOpen, 'fade-top': scrollFadeTop, 'fade-bottom': scrollFadeBottom }"
                    :inert="!infoOpen" :aria-label="panelName">
                    <div class="sidebar-head">
                        <h2 class="sidebar-title" v-tooltip.overflow.dark="panelTitle">{{ panelTitle }}</h2>
                        <button type="button" class="panel-close" :aria-label="ui('关闭面板')" @click="closePanel">×</button>
                    </div>
                    <PhotoText v-if="textOn" :key="photo.id" ref="textPanel" :photo-id="photo.id" :query="textQuery"
                        :auto-extract="extractId === photo.id" :read-only="readOnly" @close="toggleText" />
                    <PhotoPeople v-else-if="peopleOn" :people="people" />
                    <div v-show="!peopleOn && !textOn" ref="sidebarScrollRef" class="sidebar-scroll" @scroll.passive="updateScrollFade">
                        <div v-if="!review" class="mark-bar">
                            <div class="rate">
                                <StarRow :value="rating" :disabled="readOnly" @pick="n => rate(n === rating ? 0 : n)" />
                                <button type="button" class="next-btn" :aria-pressed="nextAfter" :aria-label="ui('打完翻到下一张')"
                                    v-tooltip.top.dark="nextAfter ? ui('打完翻到下一张：开') : ui('打完翻到下一张：关')" @click="toggleNextAfter">
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h12m-5-5 5 5-5 5M20 5.5v13" /></svg>
                                </button>
                            </div>
                            <PhotoTags v-model:open="tagsOpen" :photo="photo" :record="history.record" :photo-key="viewKey(photo)" :read-only="readOnly" @fail="text => notify(text, true)" />
                        </div>

                        <PhotoScenes :scenes="photoScenes" :read-only="readOnly" />

                        <p v-if="detailFailed" role="alert">{{ ui('读取照片失败') }}</p>
                        <div v-if="detailPending" aria-hidden="true" class="detail-space"></div>
                        <template v-else-if="!detailFailed">
                        <section class="info-group">
                            <h3 class="group-title">{{ ui('基本信息') }}</h3>
                            <template v-for="row in basicRows" :key="row.label">
                                <!-- 地点行：可修改时地名本身就是按钮（虚线下划线提示），点击打开修改地点对话框 -->
                                <div v-if="row.label === '地点'" class="info-row">
                                    <span class="info-label">{{ infoLabel(row.label) }}</span>
                                    <span class="info-value">
                                        <button type="button" class="place-name-btn" :disabled="readOnly"
                                            :class="{ active: placeDialogOpen, suggested: !!suggestion }" v-tooltip.bottom.dark="placeTip"
                                            @click="placeDialogOpen = true">{{ row.value }}</button>
                                        <span v-if="suggestion" class="place-tag"
                                            v-tooltip.bottom.dark="isEnglish ? `Taken here ${offsetText(suggestion.offsetMs)}` : `${offsetText(suggestion.offsetMs)}在这里拍过`">{{ isEnglish ? 'Suggested' : '推荐' }}</span>
                                        <span v-else-if="isFilled(photo)" class="place-tag">{{ ui('手动填') }}</span>
                                        <button v-if="suggestion" type="button" class="place-confirm" :aria-label="ui('确认推荐的地点')"
                                            v-tooltip.bottom.dark="isEnglish ? `Confirm (${keyLabel(keyOf('viewer.confirmPlace'))})` : `确认（${keyLabel(keyOf('viewer.confirmPlace'))}）`" :disabled="readOnly || confirming" @click="confirmPlace">
                                            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
                                                stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
                                        </button>
                                    </span>
                                </div>
                                <!-- 路径行：照片所在文件夹，放不下时省略前面、保留末尾，悬停看全。
                                     图标复制带文件名的完整路径；JPG、RAW 都有时先选哪一个 -->
                                <div v-else-if="row.label === '路径'" class="info-row">
                                    <span class="info-label">{{ infoLabel(row.label) }}</span>
                                    <span class="info-value path-value">
                                        <span class="path-text" v-tooltip.bottom.dark="row.value"><bdi>{{ row.value }}</bdi></span>
                                        <button ref="copyBtnRef" type="button" class="copy-btn" :class="{ done: copied }"
                                            :aria-label="ui('复制路径')" :aria-haspopup="copyTargets.length > 1 ? 'menu' : undefined"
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
                                            :aria-label="ui('复制哪个文件的路径')" @keydown="onCopyMenuKey">
                                            <button v-for="t in copyTargets" :key="t.label" type="button" role="menuitem"
                                                :disabled="!t.path" @click="copyPath(t.path)">{{ t.label }}</button>
                                        </span>
                                        <span class="sr-only" role="status">{{ copied ? ui('已复制') : '' }}</span>
                                    </span>
                                </div>
                                <!-- 只有 RAW 的照片：大小下面写明自带预览图的情况 -->
                                <div v-else-if="row.label === '文件大小' && photo.fileKind === 'raw'" class="info-row">
                                    <span class="info-label">{{ infoLabel(row.label) }}</span>
                                    <span class="info-value info-value-stack">
                                        {{ row.value }}
                                        <small>{{ rawFileNote || '\u00a0' }}</small>
                                    </span>
                                </div>
                                <div v-else class="info-row">
                                    <span class="info-label">{{ infoLabel(row.label) }}</span>
                                    <span class="info-value">{{ row.value }}</span>
                                </div>
                            </template>
                        </section>

                        <!-- 不止一个文件的照片（JPG + RAW、实况）：每个文件的名称和大小 -->
                        <section v-if="fileRows.length" class="info-group">
                            <h3 class="group-title">{{ ui('文件') }}</h3>
                            <div v-for="row in fileRows" :key="row.name" class="info-row">
                                <span class="info-value file-name">
                                    {{ row.name }}
                                    <small v-if="row.note">{{ row.note }}</small>
                                </span>
                                <span class="info-label file-size">{{ row.size }}</span>
                            </div>
                        </section>

                        <section v-if="shootingRows.length" class="info-group">
                            <h3 class="group-title">{{ ui('拍摄参数') }}</h3>
                            <template v-for="row in shootingRows" :key="row.label">
                                <div class="info-row">
                                    <span class="info-label">{{ infoLabel(row.label) }}</span>
                                    <span class="info-value">{{ row.value }}</span>
                                </div>
                            </template>
                        </section>

                        <section v-if="gps" class="info-group">
                            <h3 class="group-title">{{ ui('拍摄位置') }}</h3>
                            <PhotoMiniMap :latitude="gps.lat" :longitude="gps.lng" :thumbnail-url="photo.thumbnailUrl"
                                :active="infoOpen" />
                        </section>

                        <!-- 后期：成片显示修图信息与原片入口；有成片指向的原片显示「未修图」与成片入口 -->
                        <section v-if="postProcess" class="info-group">
                            <h3 class="group-title">
                                {{ ui('后期') }}
                                <span v-if="postProcess.basis" class="basis-hint"
                                    v-tooltip.bottom.dark="postProcess.basis">ⓘ</span>
                            </h3>
                            <div v-if="postProcess.software" class="info-row">
                                <span class="info-label">{{ ui('软件') }}</span>
                                <span class="info-value">{{ postProcess.software }}</span>
                            </div>
                            <div v-if="postProcess.exportTime" class="info-row">
                                <span class="info-label">{{ ui('导出时间') }}</span>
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
                        </template>
                    </div>
                </aside>
            </PhotoView>
        </Transition>
    </Teleport>

    <ComparePick v-if="comparison" :order="comparison.order" :first="comparison.first" :history="history" :read-only="readOnly" @close="closeComparison" />
    <AlbumToast v-if="!comparison" :notice="readOnly && notice?.action ? null : notice" variant="viewer" />

    <!-- 修改地点对话框 -->
    <PlaceView v-model:show="placeDialogOpen" :photo="photo" :writes-blocked="readOnly" :read-notice="readNotice" />
</template>

<script setup lang="ts">
import { ui, isEnglish, uiLabel } from '../../composables/uiText'
import { ref, shallowRef, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import PhotoView from './PhotoView.vue'
import type { Photo } from '../../stores/photos'
import { switchedGalleryScope, type GalleryScope } from '../../utils/galleryViewer'
import PlaceView from './PlaceView.vue'
import { placeWriteSignal, provideViewerPlaceWrites } from './place/placeWrites'
import { isFilled, isUnplaced, photoPoint } from '../../utils/photoPoint'
import { fetchSuggestions, fillPlaces, offsetText, restoreFill, suggestionPlace, UNNAMED_PLACE, type PlaceSuggestion } from '../../utils/placesApi'
import { placeFailure } from './place/placeText'
import PhotoMiniMap from './PhotoMiniMap.vue'
import { albumIcon, peopleIcon } from '../nav/photoIcons'
import AlbumPicker from '../album/AlbumPicker.vue'
import AlbumToast from '../album/AlbumToast.vue'
import PickIcon from './PickIcon.vue'
import { useViewerPick, picked, pickedLabel, usePicked, pickName, pickCaption } from '../../composables/picks'
import { viewKey, type ViewPhoto } from '../../utils/pickFolders'
import { useNotice, type Notice } from '../../composables/useNotice'
import { copyText } from '../../utils/copyText'
import { useAppEvents } from '../../composables/appEvents'
import { lockPageScroll } from '../settings/useScrollLock'
import { fetchMembership } from '../../utils/albumsApi'
import { useFilterFields, useViewerDetails } from '../../composables/photoFields'
import { usePhotosStore } from '../../stores/photos'
import { compareWindow, personWindow, settingsOpen } from '../../composables/settingsControl'
import { libraryName, toDisplayPath } from '../../utils/libraryName'
import { fileNameOf } from '../../utils/compareApi'
import { formatPhotoFileSize } from '../../utils/fileSize'
import { instantWallTime, localWallTime, takenMs, formatDateTime } from '../../utils/localDay'
import { RATING_KEYS, SCOPES, getAction, ignoreViewerKey, keyLabel, keyOf, matches, matchesUndo } from '../../composables/shortcuts'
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

import ConfirmDialog from '../album/ConfirmDialog.vue'
import TrashIcon from '../trash/TrashIcon.vue'
import ComparePick from '../compare/ComparePick.vue'
import { viewerHistory, type RecordNotice } from './viewerHistory'
import TrashModePicker from '../trash/TrashModePicker.vue'
import { filesLabel, laterText, onlyFile } from '../../utils/trashFiles'
import { useViewerTrash } from '../trash/useViewerTrash'
import StarRow from '../rating/StarRow.vue'
import StarIcon from '../rating/StarIcon.vue'
import { escapeLayer, useFullView, useViewerTools } from './useFullView'
import PhotoTags from '../tags/PhotoTags.vue'
import { useViewerRating } from '../rating/useViewerRating'
import { useMotion } from '../../composables/motion'
import TextBoxes from '../ocr/TextBoxes.vue'
import PhotoScenes from '../scenes/PhotoScenes.vue'
import { usePhotoScenes } from '../scenes/usePhotoScenes'
import PhotoText from '../ocr/PhotoText.vue'
import FaceBoxes from '../people/FaceBoxes.vue'
import PersonPick from '../people/PersonPick.vue'
import { providePageText } from '../page/pageText'
import PhotoPeople from '../people/PhotoPeople.vue'
import { useViewerPeople } from '../people/useViewerPeople'

// 大图有自己的字号，从人物、选片夹、地点页打开时不跟着放大
providePageText(false)

const props = defineProps<{
    review?: boolean
    reviewBusy?: boolean
    // 查看器内切换的照片顺序（与画廊当前排序一致）
    photos: Photo[]
    // 当前照片的浏览键（选片夹用登记键，其余用照片 id），为 null 时关闭
    photoId: string | null
    // 把列表里相邻、属于同一组连拍 / 包围曝光的照片当作一组：显示组内胶片条，主胶片条里一组只占一格。
    // 只有画廊这样传（它的列表把每组成员排在一起，且与画廊的正序 / 倒序一致）
    groupSequences?: boolean
    // 仅从带筛选条件的画廊打开时提供
    galleryScope?: GalleryScope
    restoringViewer?: boolean
    findSimilar?: boolean
    readOnly?: boolean
    readNotice?: Notice | null
    // 打开时从这块屏幕区域（通常是被点的缩略图）平滑展开到画框；不传则只淡入
    openFrom?: { x: number; y: number; w: number; h: number } | null
    // 打开时标出这张脸（从人物窗口打开）
    faceRef?: string | null
    textQuery?: string
    // 从人物或对照窗口里打开的：盖在那个窗口上面，按键不传给下面的窗口和页面
    nested?: boolean
}>()

const emit = defineEmits<{
    // 去掉或恢复了一张照片的场景标签
    (e: 'scenes-changed'): void
    (e: 'update:photoId', id: string | null): void
    (e: 'gallery-scope', scope: GalleryScope): void
    (e: 'similar', id: string): void
    // 退出查看器（Esc / 返回按钮）：带上最后停留的那张，在 update:photoId 置空之前发出，供使用方定位
    (e: 'exit', lastId: string): void
}>()

// 看图部分：图片加载、缩放、翻页、胶片条都在里面
const viewRef = ref<InstanceType<typeof PhotoView> | null>(null)
// 同一张照片在挑片文件夹里可以出现多次。翻页按条目定位，原片和成片链接按照片定位。
const positions = computed(() => {
    const byKey = new Map<string, number>()
    const byId = new Map<string, ViewPhoto>()
    props.photos.forEach((p, i) => {
        const key = viewKey(p)
        if (!byKey.has(key)) byKey.set(key, i)
        if (!byId.has(p.id)) byId.set(p.id, p)
    })
    return { byKey, byId }
})
const index = computed(() => props.photoId ? positions.value.byKey.get(props.photoId) ?? -1 : -1)
const { photo, failed: detailFailed, pending: detailPending } = useViewerDetails(() => index.value >= 0 ? props.photos[index.value] : null)
// 正在看的这张从列表里没了（图库被移除、数据库重置）：退出看图，回到列表
watch(photo, (next, prev) => {
    if (!next && prev && props.photoId === viewKey(prev)) emit('update:photoId', null)
})

// ---- 成片：标记 / 取消（自动识别的修图默认已是成片）----
const store = usePhotosStore()
const history = viewerHistory((...args) => notify(...args))
const comparison = shallowRef<{ order: string[]; first: string } | null>(null)
function openComparison(members: Photo[]) {
    const first = photo.value?.id
    if (!first || members.length < 2 || props.review) return
    afterText(() => {
        stay()
        comparison.value = { order: members.map(p => p.id), first }
    })
}
function closeComparison(id?: string) {
    comparison.value = null
    if (id && positions.value.byId.has(id)) select(id)
}
watch(() => props.photoId, id => {
    if (!id) {
        history.clear()
        comparison.value = null
    }
})
watch(() => store.libraryRevision, history.clear)
onUnmounted(history.clear)

const inPf = computed(() => !!photo.value && photo.value.isFinal === 1)

const savingPortfolio = new Set<string>()
async function togglePortfolio() {
    const p = photo.value
    if (!p || props.readOnly || savingPortfolio.has(p.id)) return
    savingPortfolio.add(p.id)
    const was = inPf.value
    try {
        const saving = store.setPortfolioPick(p.id, was ? 'exclude' : 'add', Number(was))
        history.record({ key: viewKey(p) }, saving, changed =>
            changed ? () => store.setPortfolioPick(p.id, was ? 'add' : 'exclude', Number(!was)) : null)
        if (!await saving) notify(ui('照片已更改或移出图库'), true)
    } catch {
        notify(ui(was ? '取消成片失败' : '标为成片失败'), true)
    } finally {
        savingPortfolio.delete(p.id)
    }
}

// ---- 相册：加入 / 移出当前这一张 ----
// 选择器是弹出层；Esc 由它先处理（先收起新建输入，再关闭它），不会同时关闭查看器，输入框里敲字也不触发下面的快捷键
const albumPickerOpen = ref(false)
const { notice, notify, clear: clearNotice } = useNotice(undefined, undefined, () => !!props.readOnly)
const { isLow } = useMotion()
const textPanel = ref<InstanceType<typeof PhotoText> | null>(null)
const frameRef = computed(() => viewRef.value?.frameRef ?? null)
const isZoomed = computed(() => !!viewRef.value?.isZoomed)
// ---- 垃圾桶 ----
const {
    files: trashFiles, item: trashItem, pair, switchTo, changeFiles, askedFiles, canRef, inTrash, asking: askingTrash, returning, dragging: draggingPhoto, over: overCan, ghost,
    toggle: toggleTrash, askFromKey: askTrash, put: putInTrash, onPointerDown: onPhotoPointerDown,
} = useViewerTrash({
    readOnly: () => !!props.readOnly || !!textPanel.value?.editing, photo, record: history.record,
    review: () => !!props.review, isLow, isZoomed, frameRef, notify, notice, clearNotice,
    photos: () => props.photos, index, select,
})
const modePicker = ref<InstanceType<typeof TrashModePicker> | null>(null)
const canFiles = computed(() => trashItem.value?.files ?? trashFiles.value)
const canLabel = computed(() => [inTrash.value ? ui('恢复') : ui('放进垃圾桶'),
    canFiles.value !== 'both' && filesLabel(canFiles.value)].filter(Boolean).join(' · '))
function blockRepeat(event: KeyboardEvent) {
    if (event.repeat) event.preventDefault()
}
function onCanClick(event: MouseEvent) {
    if (event.detail > 1) return
    modePicker.value?.close()
    toggleTrash(event.detail === 0)
}
watch(draggingPhoto, () => modePicker.value?.close())

// ---- 选片夹：只加入当前这一张，和画廊里勾选的照片无关；再点一次不会移除 ----
if (!props.review) usePicked()
const inPicks = computed(() => !!photo.value && picked.value.has(photo.value.id))
const { addingPicks, addToPicks } = useViewerPick(() => photo.value, () => !!props.readOnly, notify)

// 当前照片所在的相册数，显示在按钮上；切换照片时稍等一下再读，连续翻页不会每张都请求
const albumCount = ref(0)
const albumLabel = computed(() => albumCount.value ? ui('已收进 {0} 本相册', albumCount.value) : ui('加入相册'))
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

// 窄窗口每次打开都收起，不覆盖宽窗口的偏好。
const narrowQuery = window.matchMedia('(max-width: 900px)')
const { toolsOn, setTools, savedInfo, setInfo } = useFullView()
const infoWanted = ref(false)
watch(() => !!photo.value, open => {
    if (open) infoWanted.value = !narrowQuery.matches && savedInfo.value
}, { immediate: true })

// ---- 人物：打开后标出每张脸，右侧卡片换成人物 ----
const recordNotice: RecordNotice = (request, back) =>
    history.recordNotice(viewKey(photo.value!), request, back)
const people = useViewerPeople(computed(() => photo.value?.id ?? null), () => props.faceRef, notify, recordNotice)
const peopleOn = people.on
const picking = people.picking
const textOn = ref(false)
const canText = computed(() => !props.review && !inTrash.value)
const infoOpen = computed(() => infoWanted.value || peopleOn.value || textOn.value)
const showingInfo = computed(() => infoOpen.value && !peopleOn.value && !textOn.value)
const panelName = computed(() => textOn.value ? ui('图中文字') : peopleOn.value ? ui('人物') : ui('照片信息'))
const panelTitle = computed(() => textOn.value || peopleOn.value ? panelName.value : heading.value || panelName.value)
function closePanel() {
    if (textOn.value) toggleText()
    else if (peopleOn.value) togglePeople()
    else toggleInfo()
}
const photoScenes = usePhotoScenes({
    recordNotice,
    photoId: () => (!props.review && showingInfo.value ? photo.value?.id ?? null : null),
    readOnly: () => !!props.readOnly,
    notify,
    changed: () => emit('scenes-changed'),
})
const extractId = ref<string | null>(null)
function afterText(next: () => void) {
    if (textPanel.value) textPanel.value.leave(next)
    else next()
}
function startSimilar() {
    const id = photo.value?.id
    if (!id) return
    afterText(() => {
        if (props.findSimilar && photo.value?.id === id) emit('similar', id)
    })
}
function toggleText() {
    afterText(() => {
        extractId.value = textOn.value ? null : props.photoId
        if (!textOn.value) peopleOn.value = false
        textOn.value = !textOn.value
    })
}
// 搜索命中时直接定位文字。翻页只查已存结果，不连续启动临时提取。
watch(photo, (p, prev) => {
    if (p?.id === prev?.id) return
    extractId.value = null
    if (!p) textOn.value = false
    else if (!prev && props.textQuery) textOn.value = true
}, { immediate: true })
function togglePeople() {
    afterText(() => {
        textOn.value = false
        peopleOn.value = !peopleOn.value
    })
}
function toggleInfo() {
    afterText(() => {
        infoWanted.value = !showingInfo.value
        if (!narrowQuery.matches) setInfo(infoWanted.value)
        peopleOn.value = textOn.value = false
    })
}

function select(id: string) {
    afterText(() => emit('update:photoId', id))
}

function close() {
    afterText(() => {
        const last = props.photoId
        if (last) emit('exit', last)
        emit('update:photoId', null)
    })
}

// ---- 上下的工具和菜单 ----
const tagsOpen = ref(false)
const menu = ref<'more' | 'scope' | null>(null)
const moreBtn = ref<HTMLButtonElement | null>(null)
const scopeBtn = ref<HTMLButtonElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)
const trashBar = ref<HTMLElement | null>(null)
const tools = useViewerTools({
    root: () => viewRef.value?.$el ?? null,
    open: () => !!photo.value && !comparison.value && !askingTrash.value && !picking.value,
    hold: {
        top: () => menu.value === 'more' || albumPickerOpen.value,
        bar: () => menu.value === 'scope' || !!trashBar.value?.querySelector('[aria-expanded="true"]'),
    },
})
const panelOpen = () => !!menu.value || shortcutsOpen.value || copyMenuOpen.value || albumPickerOpen.value || tagsOpen.value || !!trashBar.value?.querySelector('[aria-expanded="true"]')
const topShown = computed(() => tools.top.value || draggingPhoto.value)
function onViewerPointerDown(e: PointerEvent) {
    guardScopeClick(e)
    tools.onPointerDown(e)
}
// 顶栏和底栏一起固定，照片让出位置；再来一次一起收起。照片信息不跟着变
watch(toolsOn, () => { void viewRef.value?.animateLayout(true) })

async function toggleMenu(which: 'more' | 'scope') {
    modePicker.value?.close()
    menu.value = menu.value === which ? null : which
    if (!menu.value) return
    await nextTick()
    menuRef.value?.querySelector('button')?.focus({ preventScroll: true })
}
function closeMenu() {
    const trigger = menu.value === 'more' ? moreBtn : scopeBtn
    menu.value = null
    trigger.value?.focus({ preventScroll: true })
}
function chooseMore(run: () => void) {
    closeMenu()
    run()
}
function toggleShortcuts() {
    afterText(() => shortcutsOpen.value = !shortcutsOpen.value)
}
const scopes = ['results', 'all'] as const
const scopeLabel = (scope: GalleryScope) => scope === 'results' ? ui('筛选结果') : ui('整个画廊')
function chooseScope(scope: GalleryScope) {
    closeMenu()
    if (scope !== props.galleryScope) afterText(() => emit('gallery-scope', scope))
}
watch([() => props.galleryScope, () => !!photo.value], (current, previous) => {
    if (!current[0] && menu.value === 'scope') menu.value = null
    // 从找相似返回时会重新传入范围，只有看图期间切换范围才临时显示底栏。
    if (switchedGalleryScope(previous, current)) tools.peek('bar', 2000)
})

const starFlash = ref<{ key: number; n: number } | null>(null)
let flashTimer = 0
function flashStars(n: number) {
    if (showingInfo.value) return
    clearTimeout(flashTimer)
    starFlash.value = { key: Date.now(), n }
    flashTimer = window.setTimeout(() => { starFlash.value = null }, 1100)
}
onUnmounted(() => clearTimeout(flashTimer))

// 从这张照片查找相同和相似的
function findSame() {
    const id = props.photoId
    if (!id || props.review || inTrash.value) return
    if (props.nested) return
    // 分组窗口会在关闭时把焦点还给打开它的元素。
    viewRef.value?.$el.focus({ preventScroll: true })
    compareWindow.value = id
}

watch(infoOpen, () => { void viewRef.value?.animateLayout() })
watch(showingInfo, shown => {
    if (!shown) tagsOpen.value = false
    else starFlash.value = null
})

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
watch(() => [photo.value?.locationName, photo.value?.userTags, tagsOpen.value, infoOpen.value] as const, async () => {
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
const { open: placeDialogOpen, signal: placeSignal } = provideViewerPlaceWrites(
    () => store.writesInvalid || !!props.readNotice, () => photo.value?.id, () => !!props.readOnly,
)
defineExpose({ notify, placeDialogOpen })
watch(() => props.readOnly, (blocked) => {
    if (!blocked) return
    albumPickerOpen.value = false
})
watch(placeSignal, () => {
    if (notice.value?.action) clearNotice()
}, { flush: 'sync' })

// ---- 标签和打星 ----
/** 加标签的小窗口开着：下面的快捷键都不响应，也不自动翻页 */
const { rating, rate, stay, nextAfter, toggleNextAfter } = useViewerRating({
    photo, record: history.record, readOnly: () => !!props.readOnly, notify,
    advance() {
        const next = props.photos[index.value + 1]
        if (next) select(viewKey(next))
    },
    busy: () => !!menu.value || askingTrash.value || draggingPhoto.value || placeDialogOpen.value || albumPickerOpen.value || tagsOpen.value || settingsOpen.value || !!picking.value || !!textPanel.value?.editing,
})

// ---- 快捷键面板 ----
const shortcutsOpen = ref(false)

watch(photo, (p) => {
    if (!p) {
        tagsOpen.value = false
        shortcutsOpen.value = false
        menu.value = null
        starFlash.value = null
    }
})

// 面板打开时，点击面板以外的地方先收起面板（捕获阶段处理）。
// 点在图片或空白处只收起面板，不放大、不还原；
// 点在按钮上（胶片条、顶栏）或翻页箭头附近照常生效。
// 复制路径的小菜单同样处理。
function guardScopeClick(e: PointerEvent) {
    // 在胶片外按下只准备关菜单，不启动照片拖动、实况长按或下层按钮的操作。
    if (menu.value === 'scope' && !(e.target as Element)?.closest('.scope-anchor')) {
        e.preventDefault()
        e.stopPropagation()
    }
}
function onViewerClickCapture(e: MouseEvent) {
    const target = e.target as Element | null
    if (menu.value) {
        const trigger = menu.value === 'scope' ? scopeBtn : moreBtn
        if (menuRef.value?.contains(target) || trigger.value?.contains(target)) return
        const scope = menu.value === 'scope'
        menu.value = null
        if (scope || !target?.closest('button, .nav-zone')) {
            e.stopPropagation()
            return
        }
    }
    const inShortcuts = !shortcutsOpen.value || !!target?.closest('.shortcuts-panel, .more-btn')
    const inCopyMenu = !copyMenuOpen.value || !!target?.closest('.copy-menu, .copy-btn')
    if (!inShortcuts) shortcutsOpen.value = false
    if (!inCopyMenu) copyMenuOpen.value = false
    if (inShortcuts && inCopyMenu) return
    if (!target?.closest('button, .nav-zone')) e.stopPropagation()
}

// 快捷键面板：从统一清单读取，显示当前实际生效的按键（设置里改键后立即同步）
const shortcutRows = computed(() => {
    const scope = SCOPES.find((x) => x.id === 'viewer')!
    return scope.rows.flatMap((r, i) => {
        if (r.type === 'action') {
            if (props.review && ['viewer.pick', ...RATING_KEYS, 'viewer.trash', 'viewer.trashJpg', 'viewer.trashRaw'].includes(r.id)) return []
            if (r.id === 'viewer.source' && pick.value && !(pick.value.jpg && pick.value.raw)) return []
            if (r.id === 'viewer.scope' && !props.galleryScope) return []
            if (r.id === 'viewer.compare' && props.nested) return []
            if (r.id === 'viewer.similar' && !props.findSimilar) return []
            const a = getAction(r.id)
            const desc = isEnglish.value
                ? [uiLabel(a.label), a.hint && uiLabel(a.hint)].filter(Boolean).join(' · ')
                : a.hint ? `${a.label}（${a.hint}）` : a.label
            return [{ id: r.id, keys: keyLabel(keyOf(r.id)), desc, mouse: false }]
        }
        const desc = r.type === 'fixed' && r.hint ? `${uiLabel(r.label)}${isEnglish.value ? ': ' : '：'}${uiLabel(r.hint)}` : uiLabel(r.label)
        return [{ id: `${r.type}-${i}`, keys: uiLabel(r.keys), desc, mouse: r.type === 'mouse' }]
    })
})

// 嵌套查看时，Tab 留在大图，收起后焦点还给对照窗口。Esc 仍由查看器逐层处理。
const nestedKeys = dialogKeys(() => viewRef.value?.$el, close)
watch(viewRef, (view, _, cleanup) => {
    if (!view) return
    if (props.nested) {
        nestedKeys.open()
        cleanup(nestedKeys.close)
    }
    view.$el.focus({ preventScroll: true })
}, { flush: 'post' })

// ---- 键盘操作 ----
function undoBlocked() {
    return !!(props.readOnly || props.reviewBusy || comparison.value || store.writesInvalid || store.refreshing ||
        albumPickerOpen.value || menu.value || shortcutsOpen.value || copyMenuOpen.value || draggingPhoto.value || tagsOpen.value ||
        placeDialogOpen.value || textPanel.value?.editing || textPanel.value?.modal || askingTrash.value || picking.value ||
        settingsOpen.value || document.querySelector('.help-tip-bubble') || trashBar.value?.querySelector('[aria-expanded="true"]'))
}
function onKeydown(e: KeyboardEvent) {
    if (!photo.value || comparison.value) return
    if (props.nested) {
        e.stopPropagation()
        if (e.key === 'Tab') return nestedKeys.onKey(e)
    }
    // 人物、重复与相似盖在这张大图上面，按键归它们
    else if (personWindow.value !== null || compareWindow.value !== null) return
    // 修改地点或设置对话框打开时不响应任何快捷键（对话框自身已拦截，这里兜底）
    if (textPanel.value?.modal || props.reviewBusy || placeDialogOpen.value || settingsOpen.value || askingTrash.value || picking.value || tagsOpen.value) return
    if (ignoreViewerKey(e)) return
    if (menu.value && e.key !== 'Escape') return
    if (e.key === 'Escape') {
        const layer = escapeLayer({
            menu: !!menu.value || !!modePicker.value?.open || copyMenuOpen.value,
            shortcuts: shortcutsOpen.value,
            text: textOn.value,
            people: peopleOn.value,
            zoom: isZoomed.value,
        })
        if (layer === 'menu') {
            if (menu.value) closeMenu()
            else if (modePicker.value?.open) {
                if (modePicker.value.$el.contains(document.activeElement)) canRef.value?.focus({ preventScroll: true })
                modePicker.value.close()
            } else closeCopyMenu()
        }
        else if (layer === 'shortcuts') shortcutsOpen.value = false
        else if (layer === 'text') textPanel.value?.escape()
        else if (layer === 'people') togglePeople()
        else if (layer === 'zoom') viewRef.value?.resetZoom()
        else close()
    }
    // matches 已排除带 Ctrl / Meta / Alt 的按键（如 Ctrl+P 打印不拦截）
    else if (!props.review && matches(e, 'viewer.pick')) {
        if (albumPickerOpen.value || e.repeat) return
        tools.peek('top')
        void addToPicks()
    }
    else if (matches(e, 'viewer.portfolio')) {
        // 相册选择器打开时不响应；按住不放不重复切换
        if (albumPickerOpen.value || e.repeat) return
        tools.peek('top')
        togglePortfolio()
    }
    else if (!props.review && RATING_KEYS.some((id) => matches(e, id))) {
        if (albumPickerOpen.value || e.repeat) return
        const stars = RATING_KEYS.findIndex((id) => matches(e, id))
        if (!props.readOnly) flashStars(stars)
        void rate(stars)
    }
    else if (matches(e, 'viewer.confirmPlace')) {
        if (albumPickerOpen.value || e.repeat || !suggestion.value) return
        void confirmPlace()
    }
    else if (matches(e, 'viewer.info')) {
        // 忽略规则与成片键一致
        if (albumPickerOpen.value || e.repeat) return
        toggleInfo()
    }
    else if (matches(e, 'viewer.full')) {
        if (albumPickerOpen.value || shortcutsOpen.value || copyMenuOpen.value || e.repeat) return
        tools.toggle()
    }
    else if (matches(e, 'viewer.compare')) {
        if (albumPickerOpen.value || e.repeat) return
        findSame()
    }
    else if (albumPickerOpen.value && matches(e, 'viewer.source')) return
    else if (matches(e, 'viewer.scope')) {
        if (!props.galleryScope || albumPickerOpen.value || shortcutsOpen.value || copyMenuOpen.value || e.repeat) return
        afterText(() => emit('gallery-scope', props.galleryScope === 'all' ? 'results' : 'all'))
    }
    else if (matches(e, 'viewer.similar')) {
        if (!props.findSimilar || albumPickerOpen.value || shortcutsOpen.value || copyMenuOpen.value || e.repeat) return
        startSimilar()
    }
    else if (!props.review && matches(e, 'viewer.trash')) {
        if (albumPickerOpen.value || e.repeat) return
        modePicker.value?.close()
        tools.peek('top')
        askTrash()
    }
    else if (!props.review && (matches(e, 'viewer.trashJpg') || matches(e, 'viewer.trashRaw'))) {
        // J、W 只换之后放进去的默认选项，不改桶内已有的记录。
        if (albumPickerOpen.value || e.repeat || props.readOnly || inTrash.value) return
        tools.peek('top', 1700)
        void switchTo(matches(e, 'viewer.trashJpg') ? 'jpg' : 'raw')
        modePicker.value?.flash()
    }
    else if (matchesUndo(e)) {
        if (e.repeat || undoBlocked()) return
        modePicker.value?.close()
        stay()
        void history.undo(undoBlocked, ({ key }) => {
            if (positions.value.byKey.has(key)) select(key)
        })
    }
    else if (!viewRef.value?.handleKey(e)) return
    else if (matches(e, 'viewer.source')) tools.peek('top')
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

// 页面的 Esc 在 window 上听；从人物窗口里打开时早一步在 document 上处理，下面的页面收不到
const keyTarget = props.nested ? document : window
onMounted(() => {
    keyTarget.addEventListener('keydown', onKeydown as EventListener)
    warmViewerFonts()
})
onUnmounted(() => {
    keyTarget.removeEventListener('keydown', onKeydown as EventListener)
    // 兜底：查看器开着时页面被切走（路由跳转等），不会再有 after-leave
    unlockScroll?.()
    unlockScroll = null
})

// ---- 信息栏内容 ----
// 分支判断和行键保留原字段，只有显示文字随语言切换。
function infoLabel(label: string) {
    if (isEnglish.value && label === '图库') return 'Library'
    if (isEnglish.value && label === '地点') return 'Place'
    return uiLabel(label)
}

type InfoRow = { label: string; value: string }

const pick = computed(() => photo.value?.pick)
function pickTip({ pick }: ViewPhoto) {
    return pick ? pickCaption(pick) : ''
}
const fileName = computed(() => photo.value ? fileNameOf(photo.value) : '')

// 成对文件的后缀留在「文件」里。标题与文件名不同时保留在基本信息里。
const fileStem = computed(() => fileName.value.replace(/\.[^.]+$/, ''))
const ownTitle = computed(() => {
    const t = photo.value?.title
    return t && t !== fileName.value && t !== fileStem.value ? t : ''
})
// 选片夹里只放照片，不带实况视频
const manyFiles = computed(() => photo.value?.fileKind === 'jpg+raw' || (!!photo.value?.isLivePhoto && !pick.value))
const heading = computed(() => pick.value ? pickName(pick.value) : (manyFiles.value ? fileStem.value : fileName.value))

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
    return compactRows([
        // 旧记录没有扫描根目录，不显示这一行
        ['图库', !pick.value && p.scanRoot ? libraryName(p.scanRoot) : ''],
        ['路径', folderPath.value],
        // 不止一个文件的照片在「文件」一组里分别列出
        ['照片标题', pick.value ? '' : ownTitle.value],
        ['文件大小', manyFiles.value ? '' : formatPhotoFileSize(p.fileSize)],
        ['分辨率', w && h ? `${w} × ${h}` : ''],
        ['像素', w && h ? `${((w * h) / 1e6).toFixed(2)} MP` : ''],
        ['拍摄时间', formatDateTime(localWallTime(p.dateTaken), p.dateTaken)],
        ['时区', p.tzOffset ? `UTC${p.tzOffset}${p.tzInferred ? ui('（推断）') : ''}` : ''],
        ['色彩空间', exif.ColorSpace],
        ['国家', p.country],
        ['城市', p.city],
        ['地点', p.locationName || (suggestion.value ? suggestion.value.name || ui(UNNAMED_PLACE) : isUnplaced(p) ? ui('未标地点') : ui(UNNAMED_PLACE))],
        [photo.value?.manualLat != null ? '手动坐标' : '坐标', gps.value ? `${toDeg(gps.value.lat, 'N', 'S')}, ${toDeg(gps.value.lng, 'E', 'W')}` : ''],
    ])
})

const files = computed(() => viewRef.value?.files)
const rawFileNote = computed(() => {
    const raw = files.value?.raw
    if (!raw) return ''
    return raw.preview && !viewRef.value?.rawProblem
        ? `${ui('自带预览图')} ${raw.preview.width} × ${raw.preview.height}`
        : viewRef.value?.rawProblem ?? ''
})

// 不止一个文件的照片：每个文件一行，RAW 另写自带预览图的尺寸
const fileRows = computed(() => {
    const f = files.value
    if (!manyFiles.value || !f) return []
    const rows: { name: string; size: string; note: string }[] = []
    if (f.jpg && (!pick.value || pick.value.jpg)) rows.push({ name: f.jpg.name, size: formatPhotoFileSize(f.jpg.size ?? undefined), note: '' })
    if (f.raw && (!pick.value || pick.value.raw)) rows.push({ name: f.raw.name, size: formatPhotoFileSize(f.raw.size ?? undefined), note: rawFileNote.value })
    if (f.video && !pick.value) rows.push({ name: f.video.name, size: formatPhotoFileSize(f.video.size ?? undefined), note: '' })
    return rows
})

// ---- 路径与复制 ----
// storageKey 本身就是绝对路径；JPG 和同名 RAW 一定在同一个文件夹（见后端的配对规则）
const folderKey = computed(() => {
    if (pick.value) return pick.value.folder + '/'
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
    if (pick.value) {
        const { jpg, raw } = pick.value
        return [
            ...(jpg ? [{ label: 'JPG', path: toDisplayPath(folderKey.value + jpg) }] : []),
            ...(raw ? [{ label: 'RAW', path: toDisplayPath(folderKey.value + raw) }] : []),
        ]
    }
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
watch(() => [props.photoId, infoOpen.value], resetCopy)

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
    const id = props.photoId
    const ok = await copyText(path)
    if (!ok) {
        notify(ui('复制路径失败'), true)
        return
    }
    if (props.photoId !== id) return // 复制期间已经换了一张
    copied.value = true
    clearTimeout(copiedTimer)
    copiedTimer = window.setTimeout(() => (copied.value = false), 1500)
}
onUnmounted(() => clearTimeout(copiedTimer))

// 小地图和「坐标」行用的位置；没有坐标时都不显示。推荐在确认前不算位置
const gps = computed(() => (photo.value ? photoPoint(photo.value) : null))

// ---- 没有地点的照片：推荐与确认 ----
const suggestion = shallowRef<PlaceSuggestion | null>(null)
const confirming = ref(false)
watch(() => (photo.value && infoOpen.value && isUnplaced(photo.value) ? photo.value.id : null), async (id, _old, onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    suggestion.value = null
    if (!id) return
    // 连续翻页时不逐张请求
    await new Promise((r) => setTimeout(r, 150))
    if (stale) return
    try {
        const list = await fetchSuggestions(id)
        if (!stale) suggestion.value = list[0] ?? null
    } catch { /* 读不到推荐时照常显示「未标地点」 */ }
}, { immediate: true })

const placeTip = computed(() => {
    const original = photo.value?.placeOriginalName
    return original ? isEnglish.value ? `Original name: ${original}` : `原地名：${original}` : ui('修改地点')
})

// 确认地点的撤销随本次看图保留。翻页只让旧提示失效，不作废同库的撤销凭据。
const confirmSignal = placeWriteSignal(() => !photo.value || store.writesInvalid || !!props.readNotice)
async function confirmPlace() {
    const p = photo.value
    const s = suggestion.value
    if (props.readOnly || !p || !s || confirming.value) return
    const signal = confirmSignal()
    const page = placeSignal()
    confirming.value = true
    try {
        const saving = fillPlaces([{ photoIds: [p.id], place: suggestionPlace(s) }], signal)
        const undo = recordNotice(saving, async ({ previous }) => {
            await restoreFill(previous, signal)
        })
        await saving
        if (page.aborted) return
        notify(ui('已确认'), false, {
            label: ui('撤销'),
            run: async () => {
                try {
                    if (props.readOnly || signal.aborted) return
                    clearNotice()
                    await undo()
                } catch (e: any) {
                    if (signal.aborted) return
                    notify(placeFailure('撤销失败', e), true)
                }
            },
        })
    } catch (e: any) {
        if (signal.aborted) return
        notify(placeFailure('确认失败', e), true)
    } finally {
        confirming.value = false
    }
}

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
    if (code.startsWith('software:')) return ui('修图软件')
    return REASON_LABELS[code] ? uiLabel(REASON_LABELS[code]) : code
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
    const [n, zh, en] = min < 60 ? [Math.max(1, Math.round(min)), '分钟', 'minute']
        : min < 24 * 60 ? [Math.round(min / 60), '小时', 'hour'] : [Math.round(min / 1440), '天', 'day']
    return isEnglish.value ? `${n} ${en}${n === 1 ? '' : 's'} after capture` : `拍摄后 ${n} ${zh}`
}

// 跳转目标必须在查看器当前的照片列表里，否则切过去会失效，此时不显示卡片
function linkTarget(id: string) {
    return positions.value.byId.get(id)
}

useFilterFields(() => {
    const p = photo.value
    if (!p) return []
    const ids = p.originalPhotoId ? [p.originalPhotoId] : p.editedPhotoIds ?? []
    return ids.flatMap(id => linkTarget(id) ?? [])
}, 'link')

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
            cards.push({ id: viewKey(t), title: ui('查看成片'), sub: sw ? `${name} · ${sw}` : name, thumbnailUrl: t.thumbnailUrl })
        }
        // 成片都不在当前列表里时没有卡片，整个区块不显示，避免只剩一个空标题
        return cards.length ? { basis: '', software: '', exportTime: '', exportDelay: '', cards } : null
    }

    if (p.originalPhotoId) {
        const t = linkTarget(p.originalPhotoId)
        if (t) cards.push({ id: viewKey(t), title: ui('查看原片'), sub: t.title || t.id, thumbnailUrl: t.thumbnailUrl })
    }
    let reasons: string[] = []
    try {
        const arr = p.editReasons ? JSON.parse(p.editReasons) : []
        if (Array.isArray(arr)) reasons = arr.map(String)
    } catch { /* 忽略解析失败 */ }
    const basisItems = [...new Set(reasons.map(reasonLabel))]
    if (viaDxo(p)) basisItems.push(ui('DxO 中间文件'))
    return {
        basis: basisItems.length ? isEnglish.value ? `Detected by: ${basisItems.join(', ')}` : `识别依据：${basisItems.join('、')}` : '',
        software: softwareChain(p),
        exportTime: p.modifyDate ? formatDateTime(instantWallTime(p.modifyDate, p.tzOffset), p.modifyDate) : '',
        exportDelay: formatDelay(takenMs(p), p.modifyDate),
        cards,
    }
})
</script>

<style src="./fullView.css"></style>
<style scoped>
/* 尺寸、配色变量（--v-*）在 PhotoView.vue */
.viewer {
    --star-dim: 0.5;
    position: fixed;
    inset: 0;
    z-index: 1000;
    outline: none;
}

.restore-background { background: var(--v-bg); }

.viewer.nested {
    z-index: 1020;
}

.album-anchor {
    position: relative;
}

/* 成片旗标：已标记时填充旗面 */
.pf-btn .flag-face {
    fill: transparent;
    transition: fill 0.2s ease;
}

.pf-btn.active .flag-face {
    fill: currentColor;
}

.album-count {
    position: absolute;
    top: 1px;
    right: -1px;
    min-width: 15px;
    padding: 0 3px;
    border-radius: 99px;
    background: var(--tool-ink);
    color: var(--tool-inverse);
    box-shadow: 0 0 0 2px var(--c-surface);
    font: 600 10px/15px system-ui, sans-serif;
    text-align: center;
}

/* ---- 照片信息：文件名、星级、标签 ---- */
.mark-bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
    margin: 0 0 18px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--c-divider);
}
.rate {
    --star-size: 19px;
    display: flex;
    align-items: center;
    margin-inline: -5px;
}
.rate :deep(.star-row button) {
    width: 32px;
}
.next-btn {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    margin-left: auto;
    padding: 0;
    border: 0;
    border-radius: 9px;
    background: none;
    color: var(--v-text-muted);
    cursor: pointer;
    transition: color 0.15s;
}

.next-btn svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
}

.next-btn:hover {
    color: var(--v-text);
}

.next-btn[aria-pressed='true'] {
    color: #f3c94b;
}

.next-btn:focus-visible {
    outline: 2px solid var(--v-text);
    outline-offset: 2px;
}

html[data-motion='low'] .rate :deep(.star-row button:hover svg) { transform: none; }

/* ---- 垃圾桶 ---- */
/* 从桶里恢复时，倒放结束前只显示动画。 */
.viewer.returning :deep(.frame) {
    visibility: hidden;
}

/* 只有垃圾桶页在右下角常驻操作。 */
.trash-bar {
    position: absolute;
    z-index: 3;
    right: var(--v-card-gap);
    bottom: var(--v-card-gap);
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    max-width: calc(100% - 2 * var(--v-card-gap));
    gap: 6px;
    translate: 0 calc(-1 * var(--bar-visible-h));
    transition: translate var(--full-ease), transform var(--v-sidebar-dur) var(--v-sidebar-ease), opacity var(--full-ease);
}
.viewer:not(.bar-open) .trash-bar {
    opacity: 0;
    translate: 0 24px;
    pointer-events: none;
}
@media (min-width: 760px) {
    .viewer.info-open .trash-bar {
        max-width: calc(100% - var(--v-stage-reserve) - 2 * var(--v-card-gap));
        transform: translateX(calc(-1 * var(--v-stage-reserve)));
    }
}

.can-files {
    position: absolute;
    right: -3px;
    bottom: 3px;
    padding: 0 3px;
    border-radius: 4px;
    background: #f7ec9a;
    color: var(--tool-inverse);
    font: 700 10px/13px 'Segoe UI', system-ui, sans-serif;
    pointer-events: none;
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

.confirm-host {
    position: relative;
    z-index: 5;
    font-family: var(--font-kaiti);
    --p-text: #ece8df;
    --p-muted: #9d968a;
    --p-line: rgba(236, 232, 223, 0.18);
}

/* ---- 快捷键面板 ---- */
.shortcuts-panel {
    position: absolute;
    top: calc(var(--v-top-h) + 14px);
    right: var(--v-card-gap);
    z-index: 3;
    min-width: min(240px, 100% - 2 * var(--v-card-gap));
    max-width: min(520px, 100% - 2 * var(--v-card-gap));
    max-height: calc(100% - var(--v-top-h) - 24px);
    overflow-y: auto;
    scrollbar-gutter: stable;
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
/* ---- 照片信息卡片 ---- */
/* 悬浮在主视图右侧，上下让出顶栏与当前可见的胶片条。
   高度随内容，超出上限后在 .sidebar-scroll 内部滚动，上下边缘用渐隐遮罩避免文字被硬切 */
.sidebar {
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

    position: absolute;
    top: calc(var(--v-top-h) + var(--v-card-gap));
    right: var(--v-card-gap);
    z-index: 2;
    display: flex;
    flex-direction: column;
    width: var(--v-card-w);
    max-height: calc(100% - var(--v-top-h) - var(--bar-visible-h) - 2 * var(--v-card-gap));
    overflow: hidden;
    border: 1px solid var(--c-border);
    border-radius: 16px;
    background: var(--c-surface);
    color: var(--v-text);
    box-shadow: var(--c-shadow);
    /* 关闭后等滑出结束再 visibility: hidden，收起后不留看不见却挡点击的残影 */
    transition:
        transform var(--v-sidebar-dur) var(--v-sidebar-ease),
        opacity var(--v-sidebar-dur) ease-out,
        max-height var(--full-ease),
        visibility 0s linear 0s;
}

.sidebar-head::after,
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

.sidebar-head::after {
    top: 100%;
    height: 24px;
    background: linear-gradient(to bottom, var(--c-surface), transparent);
}

.sidebar::after {
    bottom: 0;
    height: 44px;
    background: linear-gradient(to top, var(--c-surface), color-mix(in srgb, var(--c-surface) 84%, transparent) 36%, transparent);
}

.sidebar.fade-top .sidebar-head::after,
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
.detail-space { min-height: 100%; }
.sidebar-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
    overscroll-behavior: contain;
    padding: 0 22px 26px;
    scrollbar-width: thin;
    scrollbar-color: var(--c-scroll) transparent;
}

.sidebar-scroll:hover {
    scrollbar-color: var(--c-scroll-hover) transparent;
}

/* 三种卡片共用头部，滚动内容时关闭按钮留在原位。 */
.sidebar-head {
    position: relative;
    display: flex;
    align-items: center;
    flex: none;
    gap: 8px;
    padding: 18px 14px 10px 22px;
}

.panel-close {
    flex: 0 0 32px;
    height: 32px;
    padding: 0;
    color: inherit;
    font: 22px/1 sans-serif;
    border: 0;
    border-radius: 50%;
    background: none;
    cursor: pointer;
}

.panel-close:hover { background: var(--c-link-hover); }
.panel-close:focus-visible { outline: 2px solid var(--v-accent); }

.sidebar-title {
    flex: 1;
    min-width: 0;
    margin: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-family: var(--font-kaiti);
    font-size: 19px;
    font-weight: 600;
    line-height: 1.35;
    letter-spacing: 0.01em;
    color: var(--c-title);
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
    background: color-mix(in srgb, var(--v-text) 6%, var(--c-surface));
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

html[data-motion='low'] .next-btn,
html[data-motion='low'] .pf-btn .flag-face,
html[data-motion='low'] .copy-btn,
:global(html[data-motion='low'] .viewer .trash-bar),
:global(html[data-motion='low'] .viewer .can-btn),
:global(html[data-motion='low'] .viewer .drag-ghost),
:global(html[data-motion='low'] .viewer .zoom-layer) {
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

/* 推荐还没确认，淡一些 */
.place-name-btn.suggested {
    opacity: 0.65;
}

.place-tag {
    margin-left: 6px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(128, 128, 128, 0.2);
    color: var(--v-text-muted);
    font-size: 11px;
    white-space: nowrap;
}

.place-confirm {
    display: inline-grid;
    place-items: center;
    width: 32px;
    height: 32px;
    margin: -8px -6px -8px 2px;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--v-accent);
    vertical-align: middle;
    cursor: pointer;
}

.place-confirm:hover:not(:disabled) {
    background: rgba(128, 128, 128, 0.2);
}

.place-confirm:focus-visible {
    outline: 2px solid var(--v-accent);
}

.place-confirm:disabled {
    opacity: 0.5;
    cursor: default;
}

@media (max-width: 900px) {
    .sidebar-scroll {
        padding: 0 18px 24px;
    }

    .sidebar-head {
        padding: 14px 10px 10px 18px;
    }

    .sidebar-title {
        font-size: 17px;
    }
}

/* 窄屏也给照片留出一块位置。审核按钮换行时让出右下角。 */
@media (max-width: 759px) {
    .viewer .trash-bar :deep(.file-menu) { position: static; }
    .viewer:has(.trash-bar) .sidebar {
        max-height: calc(100% - var(--v-top-h) - var(--bar-visible-h) - 116px);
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
:global(html[data-motion='low'] .viewer .shortcuts-panel),
:global(html[data-motion='low'] .viewer .sidebar),
:global(html[data-motion='low'] .viewer .sidebar-head::after),
:global(html[data-motion='low'] .viewer .sidebar::after) {
    transition: none;
}
</style>
