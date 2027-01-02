<template>
  <div class="gallery-page gray-page gallery-theme">
    <TopBar ref="topBar">
      <template #start>
        <GalleryDate v-if="!narrow" :position="position" :groups="groupedPhotos" :is-collapsed="isCollapsed"
          :select-mode="selectMode" :day-select-state="daySelectState" @jump="goToDay" @fold="foldYear" @select-day="selectDay" />
      </template>
      <template #search>
        <SearchBox v-model="finder.draft.value" :image="searchedImage" :disabled="readOnly || !!linkError || !photos.length"
          :filter-open="filterOpen" :filter-count="activeDimCount" :filter-disabled="scopeError"
          @submit="submitSearch" @clear="backToGallery()" @kind="changeKind" @image="searchImage" @reject="notify(ui('只能用 JPG、PNG 或 WebP 图片'), true)"
          @filter="filterOpen = true" @escape="leaveSearch" />
      </template>
      <!-- 选择模式：点击照片勾选，底部出现批量加入 / 移出相册的操作条 -->
      <button type="button" class="only" :aria-pressed="selectMode" :disabled="!selectMode && !displayPhotos.length"
        :aria-label="selectMode ? ui('退出选择') : ui('选择')" v-tooltip.bottom="selectMode ? ui('退出选择') : ui('选择')" @click="toggleSelectMode">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M8.5 12.3l2.5 2.5 4.5-5" />
        </svg>
      </button>
      <button v-if="!finding" type="button" :aria-label="sortAscending ? ui('时间正序') : ui('时间倒序')" @click="toggleSortOrder">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path v-if="sortAscending" d="M12 19V5M6 11l6-6 6 6" />
          <path v-else d="M12 5v14M18 13l-6 6-6-6" />
        </svg>
        <span class="tool-text">{{ sortAscending ? ui('时间正序') : ui('时间倒序') }}</span>
      </button>
      <button type="button" class="only" :aria-label="loading ? ui('加载中…') : ui('刷新')" :disabled="loading" @click="refresh">
        <svg class="refresh-icon" :class="{ spinning: loading }" viewBox="0 0 24 24" width="18" height="18"
          fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <polyline points="21 3 21 9 15 9" />
        </svg>
      </button>
      <RouterLink to="/gallery/trash" :aria-label="trashLabel(trash.count)">
        <TrashIcon width="19" height="19" />
        <span class="tool-text">{{ ui('垃圾桶') }}</span>
        <span v-if="trash.count" class="tool-n" aria-hidden="true">{{ trash.count }}</span>
      </RouterLink>
      <SegmentedControl v-model="rows.size.value" class="sizes" :options="SIZES" :aria-label="ui('照片大小')" />
    </TopBar>

    <GalleryConditions v-if="hasRow" ref="row" :conditions="reviewing ? [] : conditions" :scene-text="reviewing ? '' : sceneText"
      :can-save="!finding && !scenes.selected" :save-disabled="readOnly" :total="rowTotal"
      @drop="onDropDim($event.dim, $event.value)" @drop-scene="scenes.clear" @clear="clearFilter" @save="createOpen = true">
      <template v-if="narrow" #date>
        <GalleryDate :position="position" :groups="groupedPhotos" :is-collapsed="isCollapsed"
          :select-mode="selectMode" :day-select-state="daySelectState" @jump="goToDay" @fold="foldYear" @select-day="selectDay" />
      </template>
      <template v-if="!reviewing" #status>
        <template v-if="!finding && searching">
          <BackPill @click="backToGallery()" />
          <template v-if="text.active.value">
            <span v-if="text.found.value" class="kind">{{ ui('文本识别内容') }}<span class="n">{{ photoCountText(results.length) }}</span></span>
            <div class="text-status"><GalleryTextStatus :text="text" @toggle="toggleUnsearched" /></div>
          </template>
          <template v-else-if="all.active.value">
            <span v-if="all.busy.value && !all.found.value" class="text-status" role="status">{{ ui('查找中…') }}</span>
            <div v-else-if="all.error.value" class="text-status">
              <span role="alert">{{ all.error.value }}</span>
              <button type="button" class="pill" @click="all.retry">{{ ui('重试') }}</button>
            </div>
          </template>
          <span v-else-if="resultsReady" class="kind">{{ ui('文件名和文件夹') }}<span class="n">{{ photoCountText(results.length) }}</span></span>
        </template>
      </template>
    </GalleryConditions>

    <main :style="{ paddingTop: pinBottom, paddingBottom: selectionHeight ? `${selectionHeight + 40}px` : undefined }">
      <!-- 不查找时什么都不显示，仍要挂着：它接收「按这段描述找图」 -->
      <div v-show="!reviewing">
      <FindPhotos :finder="finder" :photos="photos" :has-photos-in-scope="!!scopePhotos.length"
        :disabled="readOnly || !!linkError" :host="row?.statusHost ?? null" />
      </div>

      <div v-if="linkError" class="zero">
        <p class="zero-line" role="alert">{{ linkError }}</p>
        <div class="zero-row">
          <button type="button" class="pill ghost" @click="clearFilter">{{ ui('清空条件') }}</button>
        </div>
      </div>
      <div v-else-if="!readNotice && (error || filterError)" class="error">{{ error || filterError }}</div>

      <!-- 空状态：图库空 vs 筛选后 0 张（含放宽建议） -->
      <GalleryEmptyState v-else-if="!loading && photos.length === 0" />
      <template v-else-if="reviewing" />
      <div v-else-if="textEmpty" class="zero">
        <p class="zero-line">{{ textEmpty }}</p>
      </div>
      <div v-else-if="scenes.selected && !displayPhotos.length && sceneScope.length && !scenes.loading" class="zero">
        <p class="zero-line">{{ ui('没有匹配的照片') }}</p>
      </div>
      <div v-else-if="nameNotFound || (mixing && all.found.value && !parts.length)" class="zero">
        <p class="zero-line">{{ ui('没有找到“{0}”', nameNotFound || all.query.value) }}</p>
      </div>
      <div v-else-if="showZeroResult" class="zero">
        <template v-if="zeroAdvice.kind === 'stale'">
          <p class="zero-line">{{ ui('没有符合条件的照片。') }}</p>
          <p class="zero-line">{{ ui('{0} 在图库里已经没有照片，可能已删除或移出图库。', zeroAdvice.namesText) }}</p>
          <div class="zero-row">
            <button type="button" class="pill" @click="onDropStale">{{ ui('去掉{0}', zeroAdvice.namesText) }}</button>
            <button type="button" class="pill ghost" @click="clearFilter">{{ ui('清空条件') }}</button>
          </div>
        </template>
        <template v-else-if="zeroAdvice.kind === 'one'">
          <p class="zero-line">{{ ui('没有符合条件的照片。去掉下面任意一项就有：') }}</p>
          <div class="zero-row">
            <button
              v-for="item in zeroAdvice.items"
              :key="item.dim + (item.value ?? '')"
              type="button"
              class="pill"
              @click="onDropDim(item.dim, item.value)"
            >
              {{ ui('去掉「{0}」', item.label) }}<span class="zero-n">{{ ui('{0} 张', item.count) }}</span>
            </button>
          </div>
          <div class="zero-row">
            <button type="button" class="pill ghost" @click="clearFilter">{{ ui('清空条件') }}</button>
          </div>
        </template>
        <template v-else-if="zeroAdvice.kind === 'two'">
          <p class="zero-line">{{ ui('没有符合条件的照片，去掉任何一项也还是 0 张。') }}</p>
          <p class="zero-line">{{ ui('同时去掉两项才有：') }}</p>
          <div class="zero-row">
            <button
              v-for="item in zeroAdvice.items"
              :key="item.labels.join('+')"
              type="button"
              class="pill"
              @click="onDropDims(item.dims, item.values)"
            >
              {{ ui('去掉「{0}」和「{1}」', item.labels[0], item.labels[1]) }}<span class="zero-n">{{ ui('{0} 张', item.count) }}</span>
            </button>
          </div>
          <div class="zero-row">
            <button type="button" class="pill ghost" @click="clearFilter">{{ ui('清空条件') }}</button>
          </div>
        </template>
        <template v-else>
          <p class="zero-line">{{ ui('没有符合条件的照片，去掉其中两项也还是没有。') }}</p>
          <div class="zero-row">
            <button type="button" class="pill ghost" @click="clearFilter">{{ ui('清空条件') }}</button>
          </div>
        </template>
      </div>

      <!-- 照片区：等高行，前面带日期标签。按相似程度排列的结果没有日期，综合搜索分成两段 -->
      <div class="gallery-content">
        <PhotoRows :rows="rows" :is-collapsed="isCollapsed" :select-mode="selectMode" :selected-keys="pickedKeys.all" :partial-keys="pickedKeys.some" :day-select-state="daySelectState"
          @open="(photo, part) => openViewer(photo.id, part)" @select="onCardSelect" @menu="openCardMenu" @toggle="toggleInPlace" @select-day="selectDay">
          <template #part="{ row: part }"><ResultPart :row="part" @fold="foldPart" @all="all.showAll" /></template>
        </PhotoRows>
        <div v-if="mixing && all.found.value" class="by-picture" :class="{ none: !parts.length }">
          <PillButton @click="searchPictures(all.query.value)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg>{{ ui('以文搜图：“{0}”', all.query.value) }}
          </PillButton>
        </div>
        <div v-if="finding && finder.more.value" class="find-pages">
          <button class="pill" @click="finder.showMore">{{ ui('查看更多') }}</button>
        </div>
        <div v-else-if="finding && finder.missing.value && missingPage && missingPage.pages > 1" class="find-pages">
          <button class="pill" :disabled="missingPage.page <= 1 || finder.busy.value"
            @click="finder.inspect(finder.missing.value, missingPage.page - 1)">{{ ui('上一页') }}</button>
          <span>{{ missingPage.page }} / {{ missingPage.pages }}</span>
          <button class="pill" :disabled="missingPage.page >= missingPage.pages || finder.busy.value"
            @click="finder.inspect(finder.missing.value, missingPage.page + 1)">{{ ui('下一页') }}</button>
        </div>
      </div>
    </main>

    <!-- 右侧时间轴定位条 -->
    <TimelineNav v-if="!undated" :style="{ top: pinBottom }" :groups="groupedPhotos" :position="position" />

    <!-- 选择模式的批量操作条 -->
    <SelectionBar :select-mode="selectMode" :total="displayPhotos.length" :count="selectedPhotoIds.length" :disabled="readOnly"
      :all-selected="allSelected" :outside="resultsReady ? outside.size : 0" :reviewing="!!reviewing" @review="toggleReview" @all="toggleSelectAll" @exit="exitSelectMode">
        <button class="pill" :disabled="readOnly || selectedPhotoIds.length < 2" :aria-label="ui('对照')" @click="comparePicked">{{ ui('对照') }}</button>
        <StarRow class="sel-stars" :value="pickedStars" :label="sayStars" tips :disabled="readOnly || !selectedPhotoIds.length" @pick="ratePicked" />
        <div class="sel-anchor">
          <button class="pill" :class="{ active: picker === 'tags' }" :disabled="readOnly || !selectedPhotoIds.length"
            :aria-expanded="picker === 'tags'" @click="togglePicker('tags')">{{ ui('标签') }}</button>
          <TagPicker v-if="picker === 'tags'" ref="tagPicker" variant="gallery" :photos="pickedPhotos" @pick="tagPicked" @close="picker = null" />
        </div>
        <button ref="pickButton" class="pill" :disabled="readOnly || !selectedPhotoIds.length" @click="openPicks">{{ ui('加入选片夹') }}</button>
        <div class="sel-anchor">
          <button class="pill" :class="{ active: picker === 'add' }" :disabled="readOnly || !selectedPhotoIds.length"
            @click="togglePicker('add')">{{ ui('加入相册…') }}</button>
          <AlbumPicker v-if="picker === 'add'" mode="add" variant="gallery" placement="up" align="left"
            :photo-ids="selectedPhotoIds" @close="picker = null" @notice="notify" />
        </div>
        <div class="sel-anchor">
          <button class="pill" :class="{ active: picker === 'remove' }" :disabled="readOnly || !selectedPhotoIds.length"
            @click="togglePicker('remove')">{{ ui('移出相册…') }}</button>
          <AlbumPicker v-if="picker === 'remove'" mode="remove" variant="gallery" placement="up" align="left"
            :photo-ids="selectedPhotoIds" :outside-ids="outside" @close="picker = null" @notice="notify" />
        </div>
        <!-- 标签只对当前这一类里的照片有意义，不在结果中的不改 -->
        <button v-if="scenes.current" class="pill" :disabled="scenes.blocked || !pickedInScene.length"
          @click="scenes.askChange(pickedInScene)">{{ scenes.action }}</button>
        <button v-if="similarId" class="pill" @click="findSimilar(similarId, finder.active.value ? 'results' : 'grid')">{{ ui('找相似') }}</button>
        <!-- 停上去展开三项，点一项只换选项；点按钮才放进去 -->
        <TrashModePicker ref="modePicker" align="center" :active="!readOnly && !moving && toPut.length > 0" :count="putCount">
          <button class="pill" :disabled="readOnly || !selectedPhotoIds.length || moving" @click="moveSelection">
            {{ restoring ? ui('恢复') : ui('放进垃圾桶') }}
            <span v-if="!restoring && trash.defaultFiles !== 'both'" class="pill-files">· {{ filesLabel(trash.defaultFiles) }}</span>
          </button>
        </TrashModePicker>
    </SelectionBar>
    <ConfirmDialog v-if="pendingPut" :title="ui('把 {0} 张照片放进垃圾桶？', pendingPut.ids.length)" :confirm-label="ui('放进垃圾桶')"
      :message="pendingText"
      danger :skip-id="pendingOutside ? undefined : 'trash.put'" @confirm="putPhotos(pendingPut, $event)" @cancel="pendingPut = null" />
    <AlbumToast v-if="!viewer?.placeDialogOpen" :notice="readNotice ?? notice" :variant="viewerPhotoId ? 'viewer' : 'gallery'" :style="!viewerPhotoId && selectionHeight ? { bottom: selectionHeight + tagPickerHeight + 36 + 'px' } : undefined" />

    <!-- 卡片右键菜单，以及从菜单里打开的选相册浮层 -->
    <AlbumMenu v-if="cardMenu" :key="cardMenu.id" :items="cardMenu.items" :x="cardMenu.x" :y="cardMenu.y"
      :label="ui('照片菜单')" @select="onCardMenuSelect" @close="cardMenu = null" />
    <PointAlbumPicker v-if="pointPicker" :key="pointPicker.id" :x="pointPicker.x" :y="pointPicker.y"
      :photo-ids="pointPicker.ids" @close="pointPicker = null" @notice="notify" />

    <PhotoPeek :host="rows.host.value" :items="() => peekItems(rows.layout.value)" :reveal="revealPeek" :blocked="modePicker?.open" />

    <!-- 页内照片查看器 -->
    <ComparePick v-if="comparison" :order="comparison" :read-only="readOnly" @close="comparison = null" />
    <PhotoViewer ref="viewer" v-model:photo-id="viewerPhotoId" :photos="viewerPhotos" :group-sequences="!undated"
      :restoring-viewer="restoringViewer" :find-similar="canFindSimilar" @similar="findSimilar($event)"
      :text-query="viewerText"
      @scenes-changed="scenes.load"
      :gallery-scope="galleryScope" :read-only="readOnly" :read-notice="readNotice" @gallery-scope="setGalleryScope" @exit="rememberExit" />
    <Teleport to="body">
      <PickDialog v-if="pickOpen" :photos="pickPhotos" @close="pickOpen = false" @done="onPicksAdded" />
    </Teleport>

    <GalleryFilterDialog v-if="filterOpen" ref="filterDialog" :filter="activeFilter" :facets="facets" :facets-loading="facetsLoading" :facets-error="facetsError"
      :scenes="scenes" :scene-total="sceneScope.length" :has-scenes="!finder.missing.value"
      :count="resultsReady ? results.length : undefined" :can-clear="hasConditions"
      @change="onFilterChange" @clear="clearFilter" @request-facets="ensureFacets(0)" @close="filterOpen = false" />

    <!-- 存成相册对话框（复用新建相册弹窗，带入当前条件） -->
    <SceneDialog :scenes="scenes" />
    <AlbumCreateDialog v-if="createOpen" :blocked="readOnly" :gallery="store" :initial-filter="activeFilter" @close="createOpen = false" @done="onAlbumCreated" />

    <!-- 入场光圈转场 -->
    <ApertureIntro v-if="playIris" />
  </div>
</template>

<script setup lang="ts">
import { useFirstPage } from '../composables/firstPage'
import { isEnglish, photoCountText, ui, uiLabel, trashLabel } from '../composables/uiText'
import { onMounted, onUnmounted, computed, ref, shallowRef, watch, nextTick } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { usePhotosStore, type Photo } from '../stores/photos'
import { useTrashStore } from '../stores/trash'
import SelectionBar from '../components/gallery/SelectionBar.vue'
import StarRow from '../components/rating/StarRow.vue'
import TagPicker from '../components/tags/TagPicker.vue'
import { usePickedRating } from '../components/rating/usePickedRating'
import GalleryTextStatus from '../components/ocr/GalleryTextStatus.vue'
import { useGalleryText } from '../components/ocr/useGalleryText'
import ConfirmDialog from '../components/album/ConfirmDialog.vue'
import { isSkipped, rememberConfirm, repeatedClick, type ConfirmChoice } from '../composables/confirmSkip'
import TrashIcon from '../components/trash/TrashIcon.vue'
import TrashModePicker from '../components/trash/TrashModePicker.vue'
import { filesLabel, isPair, laterText, putTail, type TrashFiles } from '../utils/trashFiles'
import { groupPhotosByDate } from '../utils/groupPhotosByDate'
import { transientReadError } from '../utils/photoSync'
import { galleryReturn, galleryViewerOrder, restoreSearchView, resultPhotoId, type GalleryScope } from '../utils/galleryViewer'
import TopBar from '../components/nav/TopBar.vue'
import SearchBox from '../components/nav/SearchBox.vue'
import { searchKind, type SearchKind } from '../components/nav/searchBox'
import { blockedReason } from '../components/nav/searchBlocked'
import { remember } from '../components/nav/searchHistory'
// 全局样式。两个页面都用 <style src> 引它时，插件会误给其中一份加上组件作用域，压过画廊的灰底
import '../components/gallery/galleryTheme.css'
import GalleryConditions, { CONDITIONS_HEIGHT } from '../components/gallery/GalleryConditions.vue'
import GalleryFilterDialog from '../components/gallery/GalleryFilterDialog.vue'
import SceneDialog from '../components/scenes/SceneDialog.vue'
import { useScenes } from '../components/scenes/useScenes'
import FindPhotos from '../components/gallery/find/FindPhotos.vue'
import { useFindPhotos } from '../components/gallery/find/useFindPhotos'
import { PARTS, refreshGallery, useAllSearch } from '../components/gallery/find/useAllSearch'
import BackPill from '../components/gallery/find/BackPill.vue'
import PillButton from '../components/gallery/find/PillButton.vue'
import ResultPart from '../components/gallery/find/ResultPart.vue'
import PhotoRows from '../components/gallery/PhotoRows.vue'
import SegmentedControl from '../components/settings/SegmentedControl.vue'
import { useGalleryRows, type ScreenBox } from '../components/gallery/useGalleryRows'
import PhotoPeek from '../components/gallery/PhotoPeek.vue'
import { findPhotoCard, peekItems, type PeekItem } from '../components/gallery/photoPeek'
import type { PhotoSize } from '../components/gallery/galleryRows'
import GalleryEmptyState from '../components/gallery/GalleryEmptyState.vue'
import TimelineNav from '../components/gallery/TimelineNav.vue'
import ComparePick from '../components/compare/ComparePick.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import { openPicks as goPicks, openRecognition } from '../composables/settingsControl'
import PickDialog from '../components/gallery/PickDialog.vue'
import { useReadingPosition } from '../components/gallery/useReadingPosition'
import { monthOfDay } from '../components/gallery/readingPosition'
import { provideDateJump } from '../components/gallery/useDateJump'
import GalleryDate from '../components/gallery/GalleryDate.vue'
import ApertureIntro from '../components/gallery/ApertureIntro.vue'
import { hasIrisPlayed, markIrisPlayed } from '../composables/irisTransition'
import AlbumCreateDialog from '../components/album/AlbumCreateDialog.vue'
import AlbumPicker from '../components/album/AlbumPicker.vue'
import AlbumToast from '../components/album/AlbumToast.vue'
import AlbumMenu, { type AlbumMenuItem } from '../components/album/AlbumMenu.vue'
import PointAlbumPicker from '../components/gallery/PointAlbumPicker.vue'
import type { AlbumSummary } from '../utils/albumsApi'
import { showResult, useNotice } from '../composables/useNotice'
import { outsideResults, pickAll, pickCard, pickedCards, pickedInLibrary, pickState, setPicked, type CardSpot } from '../utils/gallerySelection'
import { filterConditions } from '../utils/galleryConditions'
import type { DayGroup } from '../utils/groupPhotosByDate'
import { useViewerExit } from '../composables/viewerExit'
import { useMotion } from '../composables/motion'
import { predecodeThumbHashes } from '../utils/thumbhash'
import { cleanFilter, filterSignature, isFilterEmpty, removeCondition } from '../utils/filterSummary'
import { withoutPlaceGroups, readGalleryFilter, InvalidPlaceScopeError, mergeFilterIntoQuery } from '../utils/galleryFilterUrl'
import { displayError } from '../locales/errors'
import { computeZeroAdvice, removeStaleValues } from '../utils/galleryZeroAdvice'
import {
  fetchAlbumFacets,
  queryPhotoIds,
  type AlbumFacetsResult,
  type FacetDimKey,
  type PhotoFilter,
} from '../utils/suggestionsApi'

// 光圈只在首次进入画廊时播放，之后直接显示；setup 时决定一次并立即标记
const playIris = !hasIrisPlayed()
markIrisPlayed()

const route = useRoute()
const router = useRouter()
const store = usePhotosStore()
const trash = useTrashStore()
// 只有同一图库的临时读取失败能保留卡片，明确失效由 store 撤下。
const photos = computed(() => store.items)
const loading = computed(() => store.loading)
const error = computed(() => store.loadFailed ? ui('读取照片失败，请刷新画廊') : '')

// 空闲时提前解好占位模糊图，滚动或跳转到照片很多的一天时不用当场解码
let stopPredecode = () => {}
watch(
  photos,
  (list) => {
    stopPredecode()
    stopPredecode = predecodeThumbHashes(list.map((p) => p.thumbhash))
  },
  { immediate: true },
)
onUnmounted(() => stopPredecode())

// ---- 画廊筛选与搜索 ----
// 链接损坏时隐藏结果，地点组范围不明时还要暂停建册，避免误收整组。
const nav = router.options.history
const routeFilter = computed(() => 'pg' in route.query
  ? readGalleryFilter(route.query, store.databaseId, nav.state.galleryDatabase)
  : readGalleryFilter(route.query))
const scopeError = computed(() => routeFilter.value instanceof InvalidPlaceScopeError)
const linkError = computed(() => {
  const filter = routeFilter.value
  if (filter instanceof InvalidPlaceScopeError) return displayError(filter.message)
  return filter instanceof Error ? uiLabel(filter.message) : ''
})
const activeFilter = ref<PhotoFilter>(routeFilter.value instanceof Error ? {} : routeFilter.value)
const filterOpen = ref(false)
const filterDialog = ref<InstanceType<typeof GalleryFilterDialog> | null>(null)
watch(filterOpen, (open) => { if (open) ensureFacets(0) })
const createOpen = ref(false)

const hasActiveFilter = computed(() => !isFilterEmpty(activeFilter.value))
const conditions = computed(() => filterConditions(activeFilter.value, facets.value))
const activeDimCount = computed(() => conditions.value.length + Number(!!scenes.selected))
const hasConditions = computed(() => activeDimCount.value > 0)
// 顶部栏下面那一行：条件和查找状态。窗口窄时日期也在那里，所以一直有
const row = ref<InstanceType<typeof GalleryConditions> | null>(null)
const narrowScreen = window.matchMedia('(max-width: 1180px)')
const narrow = ref(narrowScreen.matches)
const onNarrow = () => { narrow.value = narrowScreen.matches }
narrowScreen.addEventListener('change', onNarrow)
onUnmounted(() => narrowScreen.removeEventListener('change', onNarrow))
const hasRow = computed(() => narrow.value || !reviewing.value && (hasConditions.value || finding.value || searching.value))
const conditionsHeight = computed(() => hasRow.value ? CONDITIONS_HEIGHT : 0)
const pinBottom = computed(() => `calc(var(--bar-h) + ${conditionsHeight.value}px)`)
// 前面已经写了张数的不重复：文件名和文件夹、文本识别内容写在类型后面，综合搜索写在每段标题里，搜图结果太多时写「最相似的 N 张」
const counted = computed(() => finding.value
  ? finder.capped.value && ['text', 'image'].includes(finder.layer.value?.source.kind ?? '') : searching.value)
const rowTotal = computed(() => linkError.value || reviewing.value || counted.value || !resultsReady.value ? undefined : results.value.length)
const sceneText = computed(() => !scenes.selected ? '' : scenes.excluded ? `${ui('已排除')} · ${scenes.label}` : scenes.label)
// 服务端匹配的照片 id（条件判断严格交给服务端 PhotoFilter）
const matchedIds = shallowRef<Set<string> | null>(null)
const filterError = ref('')
const filterLoading = ref(false)
// 改标签会让筛选结果重新查询，这段时间仍可以接着给选中的照片加标签
const tagsBlocked = computed(() => store.writesInvalid || store.refreshing || !!filterError.value ||
  (hasActiveFilter.value && matchedIds.value === null))
const readOnly = computed(() => tagsBlocked.value || filterLoading.value)
const readNotice = computed(() => {
  if (!(error.value || filterError.value) || (!displayPhotos.value.length && !viewerPhotoId.value)) return null
  const text = store.loadFailed ? ui('未能更新照片，暂时只能浏览') : ui('未能更新筛选结果，暂时只能浏览')
  return { id: -1, text, error: true, action: { label: ui('重试'), run: retryRead } }
})
function retryRead() {
  if (store.refreshing || filterLoading.value) return
  if (store.loadFailed) void refresh()
  else if (filterError.value) void queryMatches()
}
let queryTimer: number | null = null
let queryCtrl: AbortController | null = null

const facets = shallowRef<AlbumFacetsResult | null>(null)
const facetsLoading = ref(false)
const facetsError = ref('')
let facetsTimer: number | null = null
let facetsCtrl: AbortController | null = null
let urlTimer: number | null = null

// 无条件时直接透传 store.items（零开销，与原画廊性能完全一致）
const scopePhotos = computed(() => {
  if (linkError.value) return []
  if (!hasActiveFilter.value) return photos.value
  const ids = matchedIds.value
  if (!ids) return []
  return photos.value.filter((p) => ids.has(p.id))
})
const viewerPhotoId = ref<string | null>(null)
const origin = ref<string | null>(null)
const visited = new Set<string>()
const restoringViewer = ref(false)
const finder = useFindPhotos({
  database: () => store.databaseId,
  filter: () => cleanFilter(activeFilter.value),
  photos: () => scopePhotos.value,
  filteredResults: () => scenes.photos,
  viewing: () => !!viewerPhotoId.value,
  version: () => store.version,
  save: () => ({
    scene: scenes.capture(),
    filter: activeFilter.value, top: startTop ?? reviewing.value?.top ?? window.scrollY, viewer: viewerPhotoId.value,
    origin: origin.value, visited: [...visited], part: openedPart.value, card: openedCard, anchor,
  }),
  leave() {
    returnToGrid.cancel()
    restoredViewer = null
    viewerPhotoId.value = null
    reviewing.value = null
    picker.value = null
  },
  transition(frame, update) {
    return restoreSearchView(frame.viewer, isLow.value, async () => {
      restoringViewer.value = !!frame.viewer
      try { await update() }
      finally { restoringViewer.value = false }
    })
  },
  async restore(frame) {
    const revision = frame.scene.libraryRevision
    if (revision !== store.libraryRevision) return
    returnToGrid.cancel()
    reviewing.value = null
    if (filterSignature(activeFilter.value) !== filterSignature(frame.filter)) {
      onFilterChange(frame.filter)
      keepDay = null
      if (hasActiveFilter.value && !await queryMatches()) return
    }
    if (revision !== store.libraryRevision) return
    // 等上一层的分类重新读完，再打开大图。
    if (!await scenes.restore(frame.scene) || revision !== store.libraryRevision) return
    anchor = frame.anchor
    openedCard = frame.card
    openedPart.value = frame.part
    await nextTick()
    if (revision !== store.libraryRevision) return
    window.scrollTo({ top: frame.top, behavior: 'instant' })
    if (frame.viewer) {
      origin.value = frame.origin
      if (viewerPhotos.value.some(p => p.id === frame.viewer)) {
        for (const id of frame.visited) visited.add(id)
        restoredViewer = { id: frame.viewer, top: frame.top }
        viewerPhotoId.value = frame.viewer
        await nextTick()
        if (revision !== store.libraryRevision || viewerPhotoId.value !== frame.viewer) return
        window.scrollTo({ top: frame.top, behavior: 'instant' })
      } else origin.value = null
    }
  },
})
// 「查看」已选的照片时，照片区只显示它们，原来的结果和查找都留着。显示什么看 finding，查找是否还在看 finder.active
const reviewing = shallowRef<{ ids: ReadonlySet<string>; top: number } | null>(null)
const finding = computed(() => finder.active.value && !reviewing.value)
const text = useGalleryText()
const all = useAllSearch()
/** 正在看综合搜索的结果 */
const mixing = computed(() => all.active.value && !finding.value && !reviewing.value)
/** 照片区不按日期排 */
const undated = computed(() => finding.value || mixing.value)
/** 搜索结果开着：五种搜索里的任何一种 */
const searching = computed(() => finder.active.value || text.active.value || all.active.value || !!boxName.value)
const missingPage = finder.page
const sceneScope = computed(() => finder.active.value ? finder.ranked.value
  : all.active.value ? scopePhotos.value.filter(p => PARTS.some(key => all.found.value?.[key].has(p.id)))
  : text.active.value ? scopePhotos.value.filter(p => text.ids.value.has(p.id)) : scopePhotos.value)
const rankedCards = computed(() => finding.value ? displayPhotos.value.map(photo => ({ photo, seq: null })) : null)

const { notice, notify, clear: clearNotice } = useNotice()
const scenes = useScenes(sceneScope, readOnly, notify)
const displayPhotos = computed(() => {
  const only = reviewing.value?.ids
  if (only) return photos.value.filter(p => only.has(p.id))
  return finding.value ? finder.visible.value : scenes.photos
})
// 未分析照片没有场景标签。原来选的场景已随搜索层保存，返回时再恢复。
watch(finder.missing, group => { if (group) scenes.clear() })
const filtered = computed(() => hasActiveFilter.value || !!scenes.selected)
// 显示的不是整个画廊：有筛选条件，或正在看综合搜索、文本识别内容的结果
const narrowed = computed(() => filtered.value || !!text.found.value || !!all.found.value)
const textEmpty = computed(() => {
  const found = text.found.value
  if (finding.value || !text.active.value || !found || sceneScope.value.length || hasActiveFilter.value && !scopePhotos.value.length) return ''
  const { searchable, total, unavailable } = found.coverage
  return searchable < total - unavailable ? ui('已识别的文字中没有匹配项，部分照片尚未识别') : ui('没有匹配的照片文字')
})

// 第一次加条件、结果还没回来：这时没有可显示的照片，但不等于 0 张
const awaitingFirstMatch = computed(
  () => hasActiveFilter.value && matchedIds.value === null && filterLoading.value && !filterError.value,
)

const showZeroResult = computed(
  () =>
    hasActiveFilter.value &&
    !loading.value &&
    !error.value &&
    !filterError.value &&
    !filterLoading.value &&
    !facetsLoading.value &&
    facets.value !== null &&
    matchedIds.value !== null &&
    scopePhotos.value.length === 0,
)

const zeroAdvice = computed(() => computeZeroAdvice(activeFilter.value, facets.value))

function scheduleQuery(delay = 120) {
  if (queryTimer != null) clearTimeout(queryTimer)
  queryCtrl?.abort()
  queryCtrl = null
  if (!hasActiveFilter.value) {
    matchedIds.value = null
    filterError.value = ''
    filterLoading.value = false
    return
  }
  filterError.value = ''
  filterLoading.value = true
  queryTimer = window.setTimeout(() => void queryMatches(), delay)
}

let matchedVersion = -1
async function queryMatches() {
  if (queryTimer != null) clearTimeout(queryTimer)
  queryTimer = null
  queryCtrl?.abort()
  if (store.loadFailed) {
    filterLoading.value = false
    return false
  }
  const mine = (queryCtrl = new AbortController())
  const version = store.version
  filterLoading.value = true
  try {
    const r = await queryPhotoIds(cleanFilter(activeFilter.value), mine.signal)
    if (mine.signal.aborted || store.loadFailed || version !== store.version) return false
    if (!Array.isArray(r?.ids)) throw new Error('Invalid photo ids')
    matchedIds.value = new Set(r.ids)
    matchedVersion = version
    filterError.value = ''
    return true
  } catch (e: any) {
    if (mine.signal.aborted || version !== store.version) return false
    if (e?.status === 401 || e?.status === 403) store.invalidateLibrary()
    else {
      filterError.value = ui('更新筛选结果失败，请重试')
      if (!transientReadError(e)) {
        matchedIds.value = null
        viewerPhotoId.value = null
      }
    }
    return false
  } finally {
    if (mine === queryCtrl) filterLoading.value = false
  }
}

function ensureFacets(delay = 150) {
  if (facetsTimer != null) clearTimeout(facetsTimer)
  facetsLoading.value = true
  facetsError.value = ''
  facetsTimer = window.setTimeout(async () => {
    facetsTimer = null
    facetsCtrl?.abort()
    const mine = (facetsCtrl = new AbortController())
    try {
      const r = await fetchAlbumFacets(cleanFilter(activeFilter.value), mine.signal)
      if (mine !== facetsCtrl) return
      facets.value = r
      facetsLoading.value = false
    } catch (e: any) {
      if (mine !== facetsCtrl || e?.name === 'AbortError') return
      facetsError.value = e?.message || ui('读取可选条件失败')
      facetsLoading.value = false
    }
  }, delay)
}

// 只在本条浏览历史记下组号所属的库，不把库标识写进可分享的网址。
// 换库时连同尚未写入网址的旧组号一起撤下。浏览器后退同样先校验，再查询。
watch([() => route.fullPath, () => store.databaseId], ([, id], [, previous]) => {
  if (!id || route.path !== '/gallery') return
  const changed = previous && previous !== id
  if (changed) {
    filterDialog.value?.closePopover()
    activeFilter.value = withoutPlaceGroups(activeFilter.value)
  }
  if (nav.location !== route.fullPath) return
  if (changed && urlTimer != null) {
    clearTimeout(urlTimer)
    urlTimer = null
  } else {
    if (!('pg' in route.query) || routeFilter.value instanceof Error) return
    if (!nav.state.galleryDatabase) {
      nav.replace(route.fullPath, { galleryDatabase: id })
      return
    }
    if (nav.state.galleryDatabase === id) return
  }
  const filter = changed ? activeFilter.value : routeFilter.value
  if (filter instanceof Error) return
  void router.replace({ path: route.path, query: mergeFilterIntoQuery(route.query, filter), hash: route.hash })
}, { immediate: true })

function syncUrl(immediate = false) {
  if (urlTimer != null) clearTimeout(urlTimer)
  const run = () => {
    urlTimer = null
    const current = routeFilter.value
    if (current instanceof InvalidPlaceScopeError) return
    if (!(current instanceof Error) && filterSignature(activeFilter.value) === filterSignature(current)) return
    const nextQuery = mergeFilterIntoQuery(route.query, activeFilter.value)
    void router.push({ path: route.path, query: nextQuery, state: nextQuery.pg ? { galleryDatabase: store.databaseId } : undefined })
  }
  if (immediate) run()
  else urlTimer = window.setTimeout(run, 150)
}

function onFilterChange(next: PhotoFilter) {
  const cleaned = cleanFilter(next)
  activeFilter.value = cleaned
  scheduleQuery(120)
  if (hasActiveFilter.value || filterOpen.value) ensureFacets(150)
  syncUrl(!!linkError.value)
}

function clearFilter() {
  scenes.clear()
  if (scopeError.value) {
    void router.push({ path: route.path, query: mergeFilterIntoQuery(route.query, {}) })
    return
  }
  onFilterChange({})
}

function onDropStale() {
  if (zeroAdvice.value.kind !== 'stale') return
  onFilterChange(removeStaleValues(activeFilter.value, zeroAdvice.value.staleValues))
}

function onDropDim(dim: FacetDimKey, value?: string) {
  onFilterChange(removeCondition(activeFilter.value, dim, value))
}

function onDropDims(dims: [FacetDimKey, FacetDimKey], values?: [string | undefined, string | undefined]) {
  onFilterChange(removeCondition(removeCondition(activeFilter.value, dims[0], values?.[0]), dims[1], values?.[1]))
}

function onAlbumCreated(album: AlbumSummary) {
  createOpen.value = false
  notify(ui('已创建相册「{0}」', album.name))
}

// 浏览器前进 / 后退时同步网址里的条件
watch(
  routeFilter,
  (decoded) => {
    if (route.path !== '/gallery') return
    if (decoded instanceof Error) {
      if (urlTimer != null) clearTimeout(urlTimer)
      if (facetsTimer != null) clearTimeout(facetsTimer)
      facetsCtrl?.abort()
      facetsCtrl = null
      facets.value = null
      facetsLoading.value = false
      createOpen.value = filterOpen.value = false
      activeFilter.value = {}
      scheduleQuery(0)
      return
    }
    if (filterSignature(decoded) === filterSignature(activeFilter.value)) return
    if (urlTimer != null) clearTimeout(urlTimer)
    filterDialog.value?.closePopover()
    activeFilter.value = decoded
    scheduleQuery(0)
    if (hasActiveFilter.value || filterOpen.value) ensureFacets(0)
  },
)

// 排序方向状态（false = 倒序，true = 正序）
const sortAscending = ref(false)

function toggleSortOrder() {
  sortAscending.value = !sortAscending.value
}

// 将当前展示的照片（无筛选时为全量）按日期分组
function dateGroups(items: Photo[]) {
  return items === store.items && !sortAscending.value ? store.timeline.years : groupPhotosByDate(items, sortAscending.value)
}
const groupedPhotos = computed(() => undated.value ? [] : dateGroups(displayPhotos.value))

// ---- 照片区：等高行 ----
const SIZES: { value: PhotoSize; label: string }[] = [
  { value: 's', get label() { return ui('小') } },
  { value: 'm', get label() { return ui('中') } },
  { value: 'l', get label() { return ui('大') } },
]
// 综合搜索：每段按拍摄时间排，一张照片一格。只剩一段时直接全部显示
const partPhotos = computed(() => {
  const order = mixing.value ? galleryViewerOrder(dateGroups(displayPhotos.value), sortAscending.value) : []
  return PARTS.map(key => ({ key, photos: order.filter(p => all.found.value?.[key].has(p.id)) })).filter(part => part.photos.length)
})
const parts = computed(() => partPhotos.value.map(({ key, photos }) => ({
  key, cards: photos.map(photo => ({ photo, seq: null })),
  folded: all.folded.value.has(key), brief: partPhotos.value.length > 1 && !all.whole.value.has(key),
})))
const collapsedIds = ref(new Set<string>())
const isCollapsed = (id: string) => collapsedIds.value.has(id)
const rows = useGalleryRows({ groups: groupedPhotos, cards: rankedCards, parts: computed(() => mixing.value ? parts.value : null), isCollapsed, line })
const topBar = ref<InstanceType<typeof TopBar> | null>(null)
/** 照片在屏幕上露出来的那条线：顶部栏，有条件行时是条件行的下沿 */
function line() {
  return ((topBar.value?.$el as HTMLElement | undefined)?.offsetHeight ?? 0) + conditionsHeight.value
}
// 当前读到的位置（顶部栏的日期、时间轴上的点）：由滚动位置判定，排版变化后重新判定
const position = useReadingPosition(groupedPhotos, rows.layout, rows.host, line)

// 只有查看器切换范围。网格、选择、批量操作始终用 groupedPhotos。
const viewer = ref<InstanceType<typeof PhotoViewer> | null>(null)
const galleryScope = computed<GalleryScope | undefined>(() =>
  !finding.value && !reviewing.value && narrowed.value ? (origin.value ? 'all' : 'results') : undefined)
/** 大图从综合搜索的哪一段打开，就在哪一段里前后翻 */
const openedPart = ref<string>()
const gridOrder = computed(() => finding.value ? finder.results.value
  : mixing.value ? (partPhotos.value.find(part => part.key === openedPart.value) ?? partPhotos.value[0])?.photos ?? []
  : displayPhotos.value === store.items && !sortAscending.value ? store.viewerOrder
  : galleryViewerOrder(groupedPhotos.value, sortAscending.value))
// 只有第一次切到整个画廊才需要额外分组，反复切换时复用，照片或排序变动后自动失效。
const wholeOrder = computed(() => sortAscending.value ? galleryViewerOrder(dateGroups(photos.value), true) : store.viewerOrder)
const viewerPhotos = computed(() => galleryScope.value === 'all' ? wholeOrder.value : gridOrder.value)

// 从照片文字找来的，大图里标出这几个字
const viewerText = computed(() => {
  if (finding.value || reviewing.value) return ''
  if (all.active.value) return openedPart.value === 'ocr' ? all.query.value : ''
  return text.showUnsearched.value ? '' : text.query.value
})

// 在大图纠正当前照片后接着看相邻结果。最后一张退出，取消排除最后一张则回到该类别。
watch(viewerPhotos, (next, previous) => {
  const id = viewerPhotoId.value
  if (!scenes.selected || !id || origin.value || next.some(p => p.id === id)) return
  const index = previous.findIndex(p => p.id === id)
  if (index >= 0) viewerPhotoId.value = next[Math.min(index, next.length - 1)]?.id ?? null
})

let openedCard: string | null = null
let restoredViewer: { id: string; top: number } | null = null
function openViewer(id: string, part: string | undefined = mixing.value ? partPhotos.value.find(p => p.photos.some(x => x.id === id))?.key : undefined) {
  // 同条件重查期间卡片仍可打开，换条件或换库则同步撤下旧匹配。
  if (!cardPhotoIds.value.has(id)) return
  returnToGrid.cancel()
  openedCard = id
  restoredViewer = null
  openedPart.value = part
  viewerPhotoId.value = id
}

// 查询期间翻页、退出或再次选择范围，旧请求不得替用户换图。
let scopeRequest = 0
const returnToGrid = galleryReturn()
let exitTop = 0
function rememberExit(id: string) {
  const restored = restoredViewer
  restoredViewer = null
  if (id === restored?.id) {
    window.scrollTo({ top: restored.top, behavior: 'instant' })
    return
  }
  exitTop = window.scrollY
  returnToGrid.remember(id)
}
// 照片重新排版时，页面为停在原来那张会自己滚一点，不算用户滚走。要写在 useGalleryRows 之后，等它滚完再量
let topBeforeLayout = 0
watch(rows.layout, () => { topBeforeLayout = window.scrollY }, { flush: 'pre' })
watch(rows.layout, () => { exitTop += window.scrollY - topBeforeLayout }, { flush: 'post' })
function cancelOnScroll() {
  // 等筛选返回时，用户自己滚走就放弃定位。定位时为挂载卡片滚到日期的那一步不算。
  if (filterLoading.value && !viewerPhotoId.value && Math.abs(window.scrollY - exitTop) > 2) returnToGrid.cancel()
}
function discardResults() {
  returnToGrid.cancel()
  viewerPhotoId.value = null
  queryCtrl?.abort()
  if (queryTimer != null) clearTimeout(queryTimer)
  filterLoading.value = false
  filterError.value = ''
  matchedIds.value = null
  matchedVersion = -1
}
watch(() => filterSignature(activeFilter.value), discardResults, { flush: 'sync' })
watch(() => store.libraryRevision, () => {
  finder.reset()
  discardResults()
  exitSelectMode()
  createOpen.value = filterOpen.value = false
  facetsCtrl?.abort()
  if (facetsTimer != null) clearTimeout(facetsTimer)
  facetsCtrl = null
  facets.value = null
  facetsLoading.value = false
  clearNotice()
}, { flush: 'sync' })
watch(viewerPhotoId, (id) => {
  scopeRequest++
  if (id && finding.value) finder.reveal(id)
  if (!id) {
    origin.value = null
    visited.clear()
  } else if (narrowed.value) {
    visited.delete(id)
    visited.add(id)
  }
}, { flush: 'sync' })

async function setGalleryScope(scope: GalleryScope) {
  const request = ++scopeRequest
  const id = viewerPhotoId.value
  if (!id || !galleryScope.value || scope === galleryScope.value) return
  if (scope === 'all') {
    origin.value = id
    return
  }
  // 保留原来延迟刷新筛选的行为，直到明确切回或退出，避免标记时突然切图。
  if (hasActiveFilter.value && !store.loadFailed && (matchedVersion !== store.version || filterError.value || filterLoading.value)) {
    const ok = await queryMatches()
    if (request !== scopeRequest) return
    if (!ok || matchedVersion !== store.version) return
  }
  if (!origin.value) return
  const target = resultPhotoId(viewerPhotos.value, photoPlace.value, id, origin.value, visited)
  if (target && target !== id) {
    viewer.value?.notify(ui(target === origin.value ? '当前照片不符合条件，已回到切换前的照片'
      : visited.has(target) ? '已回到上次查看的筛选结果' : '已回到相邻的筛选结果'))
  }
  origin.value = null
  viewerPhotoId.value = target
}

let seenVersion = store.version
watch([viewerPhotoId, () => store.version, () => store.loadFailed], ([id, version, failed], [, previousVersion, wasFailed]) => {
  if (failed) {
    returnToGrid.cancel()
    return
  }
  if (id !== null) {
    if (hasActiveFilter.value && (wasFailed || (filterLoading.value && version !== previousVersion))) void queryMatches()
    return
  }
  if (seenVersion !== store.version) {
    seenVersion = store.version
    if (hasActiveFilter.value || filterOpen.value) ensureFacets(0)
  }
  const needsQuery = hasActiveFilter.value && (matchedVersion !== store.version || filterLoading.value || !!filterError.value)
  void returnToGrid.settle(needsQuery ? queryMatches() : Promise.resolve(true), onViewerExit)
})

// ---- 退出看图：按设置把最后看的那张（连拍组则是它所在的卡片）滚到视口中央，或停在原处 ----
const { galleryExitBehavior } = useViewerExit()
const { isLow } = useMotion()

// 照片 id → 它所在的卡片（以封面 id 为键）与日期
const photoPlace = computed(() => {
  const map = new Map<string, { card: string; date?: string }>()
  if (undated.value) for (const p of displayPhotos.value) map.set(p.id, { card: p.id })
  for (const y of groupedPhotos.value)
    for (const m of y.months)
      for (const d of m.days)
        for (const c of d.cards) {
          for (const p of c.seq ? c.seq.members : [c.photo]) map.set(p.id, { card: c.photo.id, date: d.fullDate })
        }
  return map
})

const findCard = (id: string, part = mixing.value ? openedPart.value : undefined) =>
  findPhotoCard(rows.host.value, id, part)
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))

async function revealPeek({ photo, part }: PeekItem) {
  const box = rows.cardBox(photo.id, part)
  if (!box) return null
  if (box.top < line() || box.top + box.height > window.innerHeight - selectionHeight.value) {
    rows.scrollBy(box.top + box.height / 2 - window.innerHeight / 2)
    await nextFrame()
    await nextTick()
  }
  return findCard(photo.id, part)
}

function centerOn(r: ScreenBox, instant: boolean) {
  const vh = window.innerHeight
  // 已经完整落在视口中间一段就不动
  if (r.top >= Math.max(vh * 0.12, line()) && r.top + r.height <= vh * 0.88) return
  const top = window.scrollY + r.top + r.height / 2 - vh / 2
  window.scrollTo({ top: Math.max(0, top), behavior: instant || isLow.value ? ('instant' as ScrollBehavior) : 'smooth' })
}

async function onViewerExit(lastId: string, cancelled: () => boolean) {
  if (Math.abs(window.scrollY - exitTop) > 2) return
  const place = galleryExitBehavior.value === 'follow' ? photoPlace.value.get(lastId) : null
  await nextTick() // 等查看器开始淡出（页面滚动此时仍锁着，视口被冻结时程序里的 scrollTo 照常生效）
  if (cancelled()) return
  if (!place) {
    if (openedCard) findCard(openedCard)?.focus({ preventScroll: true })
    return
  }
  if (photoPlace.value.get(lastId) !== place) return
  const box = rows.cardBox(place.card, openedPart.value)
  if (!box) {
    // 那一天被折叠了：停在它的日期标签处
    const top = place.date ? rows.dateTop(place.date) : null
    if (top !== null) rows.scrollBy(top - window.innerHeight / 3)
    return
  }
  // 卡片离屏幕太远、不在网页里时直接跳过去（查看器正在淡出，盖住这一跳）
  centerOn(box, !findCard(place.card))
  await nextFrame()
  if (!cancelled()) findCard(place.card)?.focus({ preventScroll: true })
}

// ---- 选择模式：批量加入 / 移出相册 ----
// 记的是照片 id，换条件、换搜索词、看相似结果都不变。点一张卡片选中它的全部成员（一组连拍 / 包围曝光是一张卡片）
const selectMode = ref(false)
const picked = shallowRef<ReadonlySet<string>>(new Set())
/** 批量操作作用在全部已选照片上，包括不在当前结果中的 */
const selectedPhotoIds = computed(() => [...picked.value])
const picker = ref<'tags' | 'add' | 'remove' | null>(null)
type PutPlan = { ids: string[]; files: TrashFiles; skipped: number }
const pendingPut = ref<PutPlan | null>(null)
const pendingOutside = computed(() => pendingPut.value?.ids.filter((id) => outside.value.has(id)).length ?? 0)
const pendingText = computed(() => {
  const plan = pendingPut.value
  return plan ? [
    pendingOutside.value && ui('其中 {0} 张不在当前结果中。', pendingOutside.value),
    laterText(plan.files),
    plan.skipped && ui('另外 {0} 张只有一种文件，不放进去。', plan.skipped),
  ].filter(Boolean).join(isEnglish.value ? ' ' : '') || undefined : undefined
})
const moving = ref(false)
const restoring = computed(() => selectedPhotoIds.value.length > 0 && selectedPhotoIds.value.every((id) => trash.has(id)))
// ---- 放进垃圾桶时要删的文件：和大图用同一个选项。只删一种时，只有一种文件的照片跳过 ----
const modePicker = ref<InstanceType<typeof TrashModePicker> | null>(null)
const pairIds = computed(() => new Set(store.items.filter(isPair).map((p) => p.id)))
const toPut = computed(() => selectedPhotoIds.value.filter((id) => !trash.has(id)))
function putPlan(files: TrashFiles): PutPlan {
  const ids = files === 'both' ? toPut.value : toPut.value.filter((id) => pairIds.value.has(id))
  return { ids, files, skipped: toPut.value.length - ids.length }
}
function putCount(files: TrashFiles) {
  const { ids, skipped } = putPlan(files)
  return { n: ids.length, skipped }
}

let galleryClosed = false
onUnmounted(() => { galleryClosed = true })
async function moveSelection() {
  if (readOnly.value || moving.value || pendingPut.value || !selectedPhotoIds.value.length) return
  modePicker.value?.close()
  picker.value = null
  const selection = picked.value
  if (restoring.value) return void restorePhotos(selectedPhotoIds.value)
  let files: TrashFiles
  try { files = trash.filesReady ? trash.defaultFiles : await trash.requireFiles() }
  catch (e) {
    if (!galleryClosed) notify(ui('放进垃圾桶失败：{0}', displayError((e as Error).message)), true)
    return
  }
  if (galleryClosed || selection !== picked.value || restoring.value || readOnly.value || moving.value || pendingPut.value) return
  const plan = putPlan(files)
  if (!plan.ids.length) return notify(ui('选中的 {0} 张只有一种文件，没有放进垃圾桶', plan.skipped))
  // 有看不到的照片时总要确认，不受「以后不再显示」影响
  if (!isSkipped('trash.put') || plan.ids.some((id) => outside.value.has(id))) pendingPut.value = plan
  else if (!repeatedClick('trash.put')) void putPhotos(plan)
}

const restorePhotos = (ids: string[]) => changePhotos(async () => {
  const undo = await trash.putBack(ids)
  return { text: ui('已恢复 {0} 张', undo.ids.length), undo: () => trash.add(undo) }
})
const putPhotos = (plan: PutPlan, remember?: ConfirmChoice) => changePhotos(async () => {
  // 网页里的照片信息可能旧了，放进去几张、跳过几张以服务端为准
  const { added, skipped } = await trash.add({ ids: plan.ids, files: plan.files })
  void rememberConfirm(remember)
  const missed = plan.skipped + skipped.length
  if (!added.length && skipped.length) return { text: ui('选中的 {0} 张只有一种文件，没有放进垃圾桶', missed) }
  return { text: ui('已放进垃圾桶 {0} 张', added.length) + putTail(plan.files, missed), undo: added.length ? () => trash.putBack(added) : undefined }
})

/** 打星和改标签后保留勾选。按提交时选中的张数决定是否给「撤销」，即使实际只改了一张。 */
async function changePhotos(run: () => Promise<{ text: string; undo?: () => Promise<unknown> } | undefined>, markIds?: string[]) {
  pendingPut.value = null
  if (markIds ? tagsBlocked.value : readOnly.value) return
  moving.value = true
  try {
    const done = await run()
    if (!done) return
    const { text, undo } = done
    if (!markIds) exitSelectMode()
    else if (markIds.length === 1) return notify(text)
    notify(text, false, undo && {
      label: ui('撤销'),
      run: async () => {
        clearNotice()
        if (readOnly.value) return
        try {
          await undo()
        } catch (e) {
          notify(ui('撤销失败：{0}', (e as Error).message), true)
        }
      },
    })
  } catch (e) {
    showResult(ui('操作失败：{0}', (e as Error).message), true)
  } finally {
    moving.value = false
  }
}
// 按服务端实际写回的张数报告撤销结果。其他窗口改过的照片可能被跳过。
const markCount = (groups: { ids: string[] }[]) => groups.reduce((sum, g) => sum + g.ids.length, 0)
async function undoMarks(count: number, request: Promise<{ ids: string[] }[]>) {
  const restored = markCount(await request)
  if (restored < count) notify(ui('已撤销 {0} 张，跳过 {1} 张。', restored, count - restored))
}

// ---- 给选中的照片打星：点了马上改 ----
const { value: pickedStars, target: starTarget, say: sayStars } = usePickedRating(selectedPhotoIds, () => store.items)
function ratePicked(n: number) {
  if (readOnly.value || moving.value || !selectedPhotoIds.value.length) return
  picker.value = null
  const rating = starTarget(n)
  const ids = selectedPhotoIds.value
  void changePhotos(async () => {
    const previous = await store.setRatings([{ rating, ids }])
    const count = markCount(previous)
    return {
      text: rating ? ui('{0} 张改成 {1} 星', count, rating) : ui('已清除 {0} 张的星级', count),
      undo: count ? () => undoMarks(count, store.setRatings(previous)) : undefined,
    }
  }, ids)
}
// ---- 给选中的照片加标签：点了马上改，小窗口一直开着 ----
const tagPicker = ref<InstanceType<typeof TagPicker>>()
/** 小窗口开着时占的高度：提示条排在它上面，不盖住标签 */
const tagPickerHeight = ref(0)
watch(tagPicker, (picker, _, cleanup) => {
  tagPickerHeight.value = 0
  if (!picker) return
  const el = picker.$el as HTMLElement
  const observer = new ResizeObserver(() => { tagPickerHeight.value = el.offsetHeight })
  observer.observe(el)
  cleanup(() => observer.disconnect())
})
const pickedPhotos = computed(() => {
  const ids = new Set(selectedPhotoIds.value)
  return store.items.filter((p) => ids.has(p.id))
})
function tagPicked(tag: string, on: boolean) {
  if (tagsBlocked.value || !selectedPhotoIds.value.length) return
  const ids = selectedPhotoIds.value
  void changePhotos(async () => {
    const previous = await store.setTag(ids, tag, on)
    const count = markCount(previous)
    if (!count) return
    return {
      text: on ? ui('已给 {0} 张加上「{1}」', count, tag) : ui('已从 {0} 张去掉「{1}」', count, tag),
      undo: () => undoMarks(count, store.restoreTags(previous)),
    }
  }, ids)
}
// ---- 加入选片夹 ----
const pickOpen = ref(false)
const comparison = shallowRef<string[] | null>(null)
function comparePicked() {
  if (readOnly.value || moving.value) return
  picker.value = null
  const order = mixing.value ? partPhotos.value.flatMap(part => part.photos) : gridOrder.value
  const ids = [...new Set(order.filter(p => picked.value.has(p.id)).map(p => p.id))]
  // 跨筛选勾选时，当前结果以外的照片按整个画廊的顺序接在后面。
  if (ids.length < picked.value.size) {
    const shown = new Set(ids)
    for (const p of pickPhotos.value) if (!shown.has(p.id)) ids.push(p.id)
  }
  if (ids.length >= 2) comparison.value = ids
}
const pickPhotos = computed(() => wholeOrder.value.filter((p) => picked.value.has(p.id)))
watch(readOnly, blocked => { if (blocked) pickOpen.value = false })
function openPicks() {
  if (readOnly.value) return
  picker.value = null
  pickOpen.value = true
}
function onPicksAdded() {
  pickOpen.value = false
  notify(ui('已加入选片夹'), false, { label: ui('查看'), run: () => {
    clearNotice()
    goPicks()
  } })
}
// 操作条随窗口宽度和语言换行，底部留出它的高度，不遮住最后一排照片
const pickButton = ref<HTMLButtonElement>()
const selectionHeight = ref(0)
watch(pickButton, (button, _, cleanup) => {
  const bar = button?.closest<HTMLElement>('.sel-bar')
  if (!bar) { selectionHeight.value = 0; return }
  const observer = new ResizeObserver(() => { selectionHeight.value = bar.offsetHeight })
  observer.observe(bar)
  cleanup(() => observer.disconnect())
})

// Shift+点击的起点：上一次点击的卡片
let anchor: CardSpot | null = null

// 卡片键 → 它代表的全部照片 id
const cardPhotoIds = computed(() => {
  const map = new Map<string, string[]>()
  if (undated.value) for (const p of displayPhotos.value) map.set(p.id, [p.id])
  for (const y of groupedPhotos.value)
    for (const m of y.months)
      for (const d of m.days)
        for (const c of d.cards) map.set(c.photo.id, c.seq ? c.seq.members.map((p) => p.id) : [c.photo.id])
  return map
})

// 当前显示出来的卡片，按显示顺序：折叠的年 / 月 / 日不算。Shift+点击按它取范围
const visibleCards = computed<CardSpot[]>(() => rows.layout.value.rows.flatMap((row) => row.cells.map((c) => ({ id: c.card.photo.id, part: c.part }))))

const pickedKeys = computed(() => pickedCards(cardPhotoIds.value, picked.value))
// 全选的范围是当前显示的全部卡片，折叠起来的也算
const allSelected = computed(() => cardPhotoIds.value.size > 0 && pickedKeys.value.all.size === cardPhotoIds.value.size)

// 当前结果的全部照片，「查看」已选时也还是原来的结果
const results = computed(() => finder.active.value ? finder.results.value : scenes.photos)
const outside = computed(() => outsideResults(picked.value, results.value))
// 结果还没回来时不写几张不在结果中，免得数字来回跳
const resultsReady = computed(() => !awaitingFirstMatch.value && !filterLoading.value && !(text.busy.value && !text.found.value) && !(all.busy.value && !all.found.value)
  && !(scenes.selected && (scenes.loading || !scenes.state)) 
  && !(finder.active.value && !results.value.length && (finder.busy.value || !finder.coverage.value && !finder.error.value)))
const pickedInScene = computed(() => selectedPhotoIds.value.filter((id) => scenes.ids.has(id)))

// ---- 「查看」：只显示已选的照片，再点一次回到原来的结果和位置 ----
// 进来时的那一批一直显示着，取消勾选的留在原处，点错了可以再勾上
function toggleReview() {
  const back = reviewing.value
  reviewing.value = back ? null : { ids: picked.value, top: window.scrollY }
  anchor = null
  scrollAfterRender(back ? back.top : 0)
}
function scrollAfterRender(top: number) {
  void nextTick(() => window.scrollTo({ top, behavior: 'instant' }))
}
// 条件或查找变了：接着看新的结果
watch([() => filterSignature(activeFilter.value), () => scenes.selected, () => scenes.excluded, text.query, all.query, () => finder.layer.value?.source],
  () => { reviewing.value = null }, { flush: 'sync' })

// 照片文字：看还没识别的照片，再点一次回到搜索结果和原来的位置
let textTop = 0
function toggleUnsearched() {
  const on = text.showUnsearched.value = !text.showUnsearched.value
  if (on) textTop = window.scrollY
  scrollAfterRender(on ? 0 : textTop)
}

function toggleSelectAll() {
  picked.value = pickAll(picked.value, cardPhotoIds.value)
  anchor = null
  picker.value = null
}

function exitSelectMode() {
  if (reviewing.value) toggleReview()
  selectMode.value = false
  picked.value = new Set()
  anchor = null
  picker.value = null
}

function toggleSelectMode() {
  if (selectMode.value) exitSelectMode()
  else selectMode.value = true
}

function togglePicker(kind: 'tags' | 'add' | 'remove') {
  picker.value = picker.value === kind ? null : kind
}

function onCardSelect(photo: Photo, shift: boolean, part?: string) {
  selectMode.value = true // 右键菜单的「选择」在选择模式外调用：进入选择模式并选中这张
  const at: CardSpot = { id: photo.id, part }
  picked.value = pickCard(picked.value, cardPhotoIds.value, visibleCards.value, at, anchor, shift)
  anchor = at
}

// 某一天照片的选择情况；全选当天 / 取消当天
const dayIds = (day: DayGroup) => day.cards.flatMap((c) => cardPhotoIds.value.get(c.photo.id) ?? [])
const daySelectState = (day: DayGroup) => pickState(dayIds(day), picked.value)

function selectDay(day: DayGroup) {
  picked.value = setPicked(picked.value, dayIds(day), daySelectState(day) !== 'all')
  anchor = null
}

// ---- 卡片右键菜单 ----
type CardMenu = { id: number; x: number; y: number; photo: Photo; part?: string; items: AlbumMenuItem[] }
const cardMenu = shallowRef<CardMenu | null>(null)
const pointPicker = shallowRef<{ id: number; x: number; y: number; ids: string[] } | null>(null)
let popupSeq = 0

function openCardMenu(photo: Photo, e: MouseEvent, part?: string) {
  // 键盘菜单键有时不带坐标：放在卡片左上角
  let { clientX: x, clientY: y } = e
  if (!x && !y) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    x = r.left + 12
    y = r.top + 12
  }
  const isSelected = pickedKeys.value.all.has(photo.id)
  // 在已选的多张上右键：针对全部已选
  const items: AlbumMenuItem[] = readOnly.value ? [{ key: 'open', label: ui('打开') }] : isSelected && picked.value.size > cardPhotoIds.value.get(photo.id)!.length
    ? [
        { key: 'add-selected', label: ui('加入相册…') },
        { key: 'clear-selected', label: ui('取消选择') },
      ]
    : [
        { key: 'open', label: ui('打开') },
        { key: 'select', label: isSelected ? ui('取消选择') : ui('选择') },
        { key: 'add', label: ui('加入相册…') },
        { key: 'portfolio', label: photo.isFinal ? ui('取消成片') : ui('标为成片') },
      ]
  picker.value = null
  pointPicker.value = null
  cardMenu.value = { id: ++popupSeq, x, y, photo, part, items }
}

function onCardMenuSelect(key: string) {
  const menu = cardMenu.value
  if (!menu || (readOnly.value && key !== 'open')) return
  cardMenu.value = null
  const { photo, part, x, y } = menu
  if (key === 'open') openViewer(photo.id)
  else if (key === 'select') onCardSelect(photo, false, part)
  else if (key === 'clear-selected') exitSelectMode()
  else if (key === 'portfolio') void togglePortfolio(photo)
  else {
    const ids = key === 'add-selected' ? selectedPhotoIds.value : (cardPhotoIds.value.get(photo.id) ?? [photo.id])
    pointPicker.value = { id: ++popupSeq, x, y, ids: [...ids] }
  }
}

// 一组连拍 / 包围只标它的封面（菜单里「打开」看到的那张）
async function togglePortfolio(photo: Photo) {
  const on = !!photo.isFinal
  try {
    await store.setPortfolioPick(photo.id, on ? 'exclude' : 'add')
    notify(on ? ui('已取消成片') : ui('已标为成片'))
  } catch {
    notify(on ? ui('取消成片失败') : ui('标为成片失败'), true)
  }
}

watch(tagsBlocked, (blocked) => {
  if (blocked) picker.value = null
})
watch(readOnly, (blocked) => {
  if (!blocked) return
  if (picker.value !== 'tags') picker.value = null
  pendingPut.value = null
  pointPicker.value = null
  cardMenu.value = null
  clearNotice()
})

// 照片刷新后，图库里已经没有的从已选里去掉
watch(photos, (list) => {
  picked.value = pickedInLibrary(picked.value, list)
  if (!picked.value.size) picker.value = null
})
watch(cardPhotoIds, (map) => {
  // 右键菜单和「加入相册」浮层对着的照片没了：收起
  if (cardMenu.value && !map.has(cardMenu.value.photo.id)) cardMenu.value = null
  if (pointPicker.value) {
    const inLibrary = new Set(store.items.map((p) => p.id))
    const ids = pointPicker.value.ids.filter((id) => inLibrary.has(id))
    if (!ids.length) pointPicker.value = null
    else if (ids.length !== pointPicker.value.ids.length) pointPicker.value = { ...pointPicker.value, ids }
  }
})

// Esc：先从「查看」回到原来的结果，再退出选择模式，最后返回上一层查找；查看器 / 对话框 / 输入框不抢
// 查看器先于这里处理同一次 Esc 并把 viewerPhotoId 清空，所以要在捕获阶段先记下它当时是否开着
let viewerWasOpen = false
function noteViewerOpen(e: KeyboardEvent) {
  if (e.key === 'Escape') viewerWasOpen = !!viewerPhotoId.value
}
function onSelectKeydown(e: KeyboardEvent) {
  if (scenes.asking || filterOpen.value) return
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229 || viewerWasOpen || createOpen.value) return
  // 右键菜单和选相册浮层更早在捕获阶段拦下
  if (selectMode.value) {
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    if (reviewing.value) toggleReview()
    else exitSelectMode()
    return
  }
  const tag = (e.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  leaveSearch()
}
onMounted(() => {
  window.addEventListener('scroll', cancelOnScroll, { passive: true })
  window.addEventListener('keydown', noteViewerOpen, true)
  window.addEventListener('keydown', onSelectKeydown)
})
onUnmounted(() => {
  returnToGrid.cancel()
  window.removeEventListener('scroll', cancelOnScroll)
  window.removeEventListener('keydown', noteViewerOpen, true)
  window.removeEventListener('keydown', onSelectKeydown)
  if (queryTimer != null) clearTimeout(queryTimer)
  if (facetsTimer != null) clearTimeout(facetsTimer)
  if (urlTimer != null) clearTimeout(urlTimer)
  queryCtrl?.abort()
  facetsCtrl?.abort()
})

function toggleCollapse(id: string) {
  const newSet = new Set(collapsedIds.value)
  if (newSet.has(id)) {
    newSet.delete(id)
  } else {
    newSet.add(id)
  }
  collapsedIds.value = newSet
}

// ---- 折叠和跳转 ----
// 点照片区里的标签折叠 / 展开：标签留在原处
function toggleInPlace(id: string) {
  const before = document.getElementById(id)?.getBoundingClientRect().top
  rows.settleWith(() => {
    const el = document.getElementById(id)
    if (before === undefined || !el) return
    rows.scrollBy(el.getBoundingClientRect().top - before)
    el.focus({ preventScroll: true })
  })
  toggleCollapse(id)
}

/** 标签紧接在顶部栏下面，不露出上一行照片的底边。下面的照片不够多时停在最底 */
function scrollToDate(date: string) {
  const top = rows.dateTop(date)
  if (top !== null) rows.scrollBy(top - line())
}
/** named：顶部栏写这一天，哪怕它的标签还看得见 */
function jumpToDate(date: string, named = true) {
  const mark = rows.dateMark(date)
  if (!mark) return
  scrollToDate(date)
  position.land(mark, named)
}
// 时间轴只管滚过去，日期和圆点按页面位置算
provideDateJump((date) => {
  scrollToDate(date)
  position.leave()
})

/** 从日期面板跳过去：所在的年、月或当天折叠着时先展开 */
function goToDay(date: string) {
  const month = monthOfDay(date)
  const ids = [`year-${monthOfDay(month)}`, `month-${month}`, `day-${date}`]
  if (!ids.some(isCollapsed)) return jumpToDate(date)
  rows.settleWith(() => jumpToDate(date))
  collapsedIds.value = new Set([...collapsedIds.value].filter((id) => !ids.includes(id)))
}

/** 在日期面板里折叠或展开一年，停在这一年开头 */
function foldYear(year: string) {
  const first = groupedPhotos.value.find((y) => y.year === year)?.months[0]?.days[0]
  if (first) rows.settleWith(() => jumpToDate(first.fullDate, false))
  toggleCollapse(`year-${year}`)
}

// 换条件后停在原来看的那一天，没有这一天就停在它前面最近的一天；原来在最上面的仍在最上面
let keepDay: string | null = null
watch([() => filterSignature(activeFilter.value), () => scenes.selected, () => scenes.excluded], () => {
  if (window.scrollY > 1 || position.landedLow()) keepDay ??= position.day.value
}, { flush: 'sync' })
watch([rows.layout, () => resultsReady.value], () => {
  const days = groupedPhotos.value.flatMap((y) => y.months.flatMap((m) => m.days.map((d) => d.fullDate)))
  if (!keepDay || !resultsReady.value || !days.length || !rows.layout.value.height) return
  const day = days.find((d) => d <= keepDay!) ?? days[days.length - 1]
  keepDay = null
  jumpToDate(day, false)
}, { flush: 'post' })

// 从「年度画册」页点某一天过来：照片排好后跳过去，只跳一次
const arriving = history.state?.day as string | undefined
if (arriving) onMounted(() => {
  history.replaceState({ ...history.state, day: null }, '')
  const stop = watch(rows.layout, (layout) => {
    if (!layout.height) return
    void nextTick(() => stop())
    goToDay(arriving)
  }, { immediate: true, flush: 'post' })
})

// ---- 顶部搜索框 ----
// 输入框和按画面找图共用 finder.draft：返回上一层时跟着恢复。文件名和文件夹是筛选条件，记下哪个是从这里输入的，改搜别的时只换掉它。
const boxName = ref('')
const searchedImage = computed(() => {
  const source = finder.layer.value?.source
  return source?.kind === 'image' ? source.file : null
})
// 搜索前停在哪里，「返回画廊」时用。换类型、换词时不变
let searchTop: number | null = null
/** 交给 finder 当作它开始时的位置 */
let startTop: number | null = null
watch(searching, (on) => { if (!on) searchTop = null })
const topBeforeSearch = () => searchTop ?? finder.origin()?.top ?? reviewing.value?.top ?? window.scrollY

/** 只在搜「文件名和文件夹」、图库里没有时写没有找到，其余交给放宽建议 */
const nameNotFound = computed(() => {
  if (!showZeroResult.value || searchKind.value !== 'name') return ''
  const advice = zeroAdvice.value
  return advice.kind === 'stale' && advice.staleValues.every(v => v.field === 'pathNames' && v.value === boxName.value) ? boxName.value : ''
})

function showInBox() {
  if (text.active.value) {
    searchKind.value = 'ocr'
    finder.draft.value = text.query.value
  } else if (all.active.value) {
    searchKind.value = 'all'
    finder.draft.value = all.query.value
  } else {
    if (boxName.value) searchKind.value = 'name'
    finder.draft.value = boxName.value
  }
}
watch(finder.active, (on) => { if (!on) showInBox() })
// 在条件行里去掉这个条件、浏览器前进后退、打开带它的链接：输入框跟着变
watch(() => activeFilter.value.pathNames, (names) => {
  const had = boxName.value
  boxName.value = had && names?.includes(had) ? had : names?.length === 1 ? names[0] : ''
  if (boxName.value !== had && !finder.active.value && !text.active.value && !all.active.value) showInBox()
}, { immediate: true })

async function dropBoxName() {
  const name = boxName.value
  if (!name) return
  onFilterChange({ ...activeFilter.value, pathNames: activeFilter.value.pathNames?.filter((n) => n !== name) })
  await nextTick() // 条件变化会取消正在进行的查找，等它处理完再开始新的
}

async function submitSearch(value: string) {
  if (!value) return backToGallery()
  const kind = searchKind.value
  const top = topBeforeSearch()
  if (kind === 'clip') {
    await dropBoxName()
    // 找相似和分析状态是另一层结果，新的查找从画廊重新开始
    const source = finder.layer.value?.source.kind
    if (source !== 'text') finder.reset()
    startFinder({ kind: 'text', text: value }, top)
    return
  }
  if (kind !== 'name') await dropBoxName()
  finder.reset()
  text.clear()
  all.clear()
  finder.draft.value = value
  if (kind === 'name') {
    const others = activeFilter.value.pathNames?.filter((n) => n !== boxName.value && n !== value) ?? []
    boxName.value = value
    onFilterChange({ ...activeFilter.value, pathNames: [...others, value] })
    keepDay = null
  } else if (kind === 'ocr') text.search(value)
  else all.search(value)
  searchTop = top
  window.scrollTo({ top: 0, behavior: 'instant' })
}

function startFinder(source: Parameters<typeof finder.start>[0], top: number) {
  text.clear()
  all.clear()
  finder.draft.value = source.kind === 'text' ? source.text : ''
  startTop = top
  finder.start(source)
  startTop = null
}

async function searchImage(file: File) {
  const top = topBeforeSearch()
  await dropBoxName()
  finder.reset()
  startFinder({ kind: 'image', file }, top)
}

/** 换类型：输入的字留着，结果开着时用新类型重新找一次 */
function changeKind(kind: SearchKind) {
  const word = finder.draft.value.trim()
  const old = searchedImage.value
  searchKind.value = kind
  if (!searching.value) return
  if (kind === 'image') void backToGallery(true)
  else if (word) void submitSearch(word)
  else if (old) void backToGallery()
}

/** 综合搜索下面的「以文搜图」 */
function searchPictures(word: string) {
  if (blockedReason('clip')) return openRecognition('clip')
  searchKind.value = 'clip'
  remember('clip', word)
  void submitSearch(word)
}

const canFindSimilar = computed(() => !readOnly.value && !linkError.value)
/** 只勾选一张时，底部操作条可以拿它找相似。已经在看它的相似结果时不再提供 */
const similarId = computed(() => {
  const [id] = picked.value
  const source = finder.layer.value?.source
  return canFindSimilar.value && picked.value.size === 1 && !(source?.kind === 'photo' && source.photoId === id) ? id : null
})
function findSimilar(photoId: string, from?: 'grid' | 'results') {
  finder.start({ kind: 'photo', photoId, from })
  finder.draft.value = ''
}

/** 离开搜索结果，回到搜索前的位置。keepWord：换成以图搜图时输入的字还留着 */
async function backToGallery(keepWord = false) {
  const word = keepWord ? finder.draft.value : ''
  if (!searching.value) {
    finder.draft.value = word
    return
  }
  const top = topBeforeSearch()
  const requery = !!boxName.value
  const kind = searchKind.value
  text.clear()
  all.clear()
  finder.reset()
  await dropBoxName()
  keepDay = null
  await nextTick()
  // 输入框的内容会随结果关闭而变，等它变完再放回去。要在请求之前放好，等待期间输入的字才不会被清掉
  searchKind.value = kind
  finder.draft.value = word
  if (requery && hasActiveFilter.value) {
    const filter = filterSignature(activeFilter.value)
    await queryMatches()
    // 等待期间又搜了别的、改了条件、打开了大图或在看已选的照片：不再滚回去
    if (searching.value || filterSignature(activeFilter.value) !== filter || viewerPhotoId.value || reviewing.value) return
    await nextTick()
  }
  window.scrollTo({ top, behavior: 'instant' })
}

// 收起或展开一段：标题留在原处
function foldPart(key: string) {
  const top = () => document.querySelector(`.part-row [aria-expanded][data-key="${key}"]`)?.getBoundingClientRect().top
  const before = top()
  rows.settleWith(() => {
    const now = top()
    if (before !== undefined && now !== undefined) rows.scrollBy(now - before)
  })
  all.fold(key)
}

function leaveSearch() {
  if (reviewing.value) toggleReview()
  else if (finder.active.value) void finder.back()
  else if (searching.value) void backToGallery()
}

// 成功读取会更新 store.version，由同一处刷新筛选和分面。
function refresh() {
  return refreshGallery(store, finder.active, all, text)
}

// 其他页面已加载过照片（或正在加载）时直接复用，避免重新拉取导致照片布局重排
onMounted(() => {
  if (store.items.length === 0 && !store.loading) void refresh()
  else {
    if (hasActiveFilter.value) scheduleQuery(0)
    if (hasActiveFilter.value) ensureFacets(0)
  }
})

useFirstPage(() => !store.loading)
</script>

<style scoped src="../components/gallery/galleryPills.css"></style>
<style scoped src="../components/gallery/galleryBackground.css"></style>
<style scoped>
/* 右边已经有时间轴，不再显示滚动条，照片区也不随它变宽变窄 */
:global(html:has(.gallery-page)) {
  scrollbar-width: none;
}

.gallery-page {
  position: relative;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  padding-left: var(--nav-w);
}

main {
  position: relative;
  z-index: 1;
  flex: 1;
  /* 右侧为时间轴留出空间 */
  padding: 0 var(--edge) 48px var(--inset);
}

.text-status {
  display: flex;
  align-items: center;
  gap: 10px;
}

.text-status {
  color: var(--g-text-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.kind {
  padding: 0 10px 0 4px;
  color: var(--g-text);
  font-size: 17px;
}

.kind .n {
  margin-left: 10px;
  color: var(--g-text-muted);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.by-picture {
  margin: 22px 0;
}

.by-picture.none {
  display: flex;
  justify-content: center;
  margin-top: -30px;
}

.tool-n {
  color: var(--gray-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1420px) {
  .tool-text,
  .tool-n {
    display: none;
  }
}

.sel-stars {
  --star-dim: 0.7;
  color: var(--g-text);
}

.sel-stars :deep(button:disabled) {
  opacity: 0.45;
}

@media (max-width: 640px) {
  .gallery-page :deep(.sel-bar) { gap: 6px; padding-inline: 8px; }
  .gallery-page :deep(.sel-bar .pill) { padding-inline: 8px; font-size: 14px; }
}

/* 照片大小：同搜索类型一样的分段按钮，选中的用强调色 */
.sizes {
  position: relative;
  display: inline-flex;
  margin-left: 6px;
  padding: 2px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--gray-text) 6%, transparent);
}

.sizes :deep(.seg-thumb) {
  position: absolute;
  left: 0;
  border-radius: 7px;
  background: var(--gold-soft);
  opacity: 0;
}

.sizes :deep(.seg-thumb.is-on) {
  opacity: 1;
}

.sizes :deep(.seg-thumb.is-anim) {
  transition: transform 0.2s ease, width 0.2s ease;
}

.sizes :deep(.seg-btn) {
  position: relative;
  height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--gray-muted);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}

.sizes :deep(.seg-btn:hover) {
  color: var(--gray-text);
}

.sizes :deep(.seg-btn.active) {
  color: var(--gold);
}

.sizes :deep(.seg-btn:focus-visible) {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

html[data-motion='low'] .sizes :deep(.seg-thumb.is-anim) {
  transition: none;
}

.refresh-icon.spinning {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.find-pages {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
  margin: 20px 0;
  font-variant-numeric: tabular-nums;
}

.error {
  max-width: 1400px;
  margin: 12px auto;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid color-mix(in oklab, #e5484d, transparent 55%);
  background: color-mix(in oklab, #e5484d, transparent 90%);
  color: #c2383d;
  font-size: 14px;
}

:global(.dark .gallery-page .error) {
  color: #ff9a9d;
}

/* 0 张结果与放宽建议 */
.zero {
  max-width: 1400px;
  margin: 48px auto;
  text-align: center;
  color: var(--g-text-muted);
  line-height: 2;
}

.zero-line {
  margin: 0;
  font-size: 15px;
}

.zero-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
  margin-top: 10px;
}

.zero-n {
  margin-left: 6px;
  font-size: 12px;
  color: var(--g-text-muted);
  font-variant-numeric: tabular-nums;
}

.pill-files { color: #8a6a14; }
html.dark .pill-files { color: #f0e68c; }

.pill.ghost {
  border-color: transparent;
  background: none;
  color: var(--g-text-muted);
}

.pill.ghost:hover:not(:disabled) {
  color: var(--g-text);
  border-color: transparent;
}
</style>
