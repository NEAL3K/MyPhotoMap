<template>
  <div class="gallery-page gallery-theme" :style="{ '--pin-block': pinBlock }">
    <SideNav />

    <TopBar>
      <template #search>
        <SearchBox v-model="finder.draft.value" :disabled="readOnly || !!linkError || !photos.length" :locked="!!finder.progress.value"
          :filter-open="floating || (barOpen && !toolbarAway)" :filter-count="activeDimCount" :filter-disabled="scopeError"
          @submit="submitSearch" @clear="clearSearch" @image="searchImage" @filter="toggleFilter" @escape="leaveSearch" />
      </template>
      <!-- 选择模式：点击照片勾选，底部出现批量加入 / 移出相册的操作条 -->
      <button type="button" :aria-pressed="selectMode" :disabled="displayPhotos.length === 0"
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
      <button type="button" :aria-label="loading ? ui('加载中…') : ui('刷新')" :disabled="loading" @click="refresh">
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
    </TopBar>

    <GalleryPinnedHeader ref="dateRow" :position="position" :groups="groupedPhotos" :lead="lead" :is-collapsed="isCollapsed"
      :select-mode="selectMode" :day-select-state="daySelectState" :finding="finding" @toggle="togglePinned" @select-day="selectDay"
      @pick-year="pickYear" @open-book="bookYear = $event">
      <template v-if="finding && !linkError">
        {{ finder.missing.value ? ui('分析状态') : finder.capped.value
          ? ui('相关性最高的 {0} 张', finder.ranked.value.length) : ui('按相关性排序') }}
      </template>
      <template v-else-if="!linkError && !scopeError">
        <template v-if="isEnglish">
          <b v-if="narrowed" class="summary-n">{{ displayPhotos.length }} of </b>{{ photoCountText(photos.length) }}
        </template>
        <template v-else-if="narrowed">
          筛出 <b class="summary-n">{{ displayPhotos.length }}</b> 张 · 共 {{ photos.length }} 张
        </template>
        <template v-else>共 {{ photos.length }} 张</template>
      </template>
    </GalleryPinnedHeader>

    <!-- 就地展开的筛选条挂在这里（main 自成层叠上下文，里面的元素盖不过照片） -->
    <div ref="floatHost"></div>

    <main :style="selectionHeight ? { paddingBottom: `${selectionHeight + 40}px` } : undefined">
      <!-- 布局容器：窄屏下只是一层不影响布局的块；左侧空白足够宽时变成网格，侧栏放在照片列左边的空白里 -->
      <div class="gallery-layout" :class="{ wide: showSidebar }">
        <!-- 头部：查找状态、筛选栏、错误与空状态。窄屏下是不产生盒子的透传容器；宽屏下占网格中列 -->
        <div class="gallery-head">
          <!-- 不查找时什么都不显示，仍要挂着：它接收「按这段描述找图」 -->
          <FindPhotos :finder="finder" :photos="photos" :filtered="hasActiveFilter" :has-photos-in-scope="!!scopePhotos.length"
            :disabled="readOnly || !!linkError" :host="dateRow?.statusHost ?? null" :back-label="from ? backLabel : undefined" @leave="goBack" />

          <div v-if="!finding && (from || text.active.value)" class="search-status">
            <button v-if="from" type="button" class="pill" @click="goBack">
              <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M7 2 1 8l6 6M1 8h14" />
              </svg>
              {{ backLabel }}
            </button>
            <GalleryTextStatus v-if="text.active.value" :text="text" />
          </div>

          <!-- 筛选栏（复用一句话条件组件 + 搜索建议）。滚下去后再打开时，同一个实例浮到日期行下面，
               原位置按原高度占着，照片不移动 -->
          <div v-if="!scopeError" ref="filterSlot" class="filter-slot" :style="floating && reservedHeight ? { height: `${reservedHeight}px`, marginBottom: '14px' } : undefined">
            <Teleport :to="floatHost ?? 'body'" :disabled="!floating">
              <div v-if="barOpen || floating" ref="filterWrapRef" :class="{ 'filter-float': floating }">
                <GalleryFilterBar
                  ref="filterBarRef"
                  :scene-active="!!scenes.selected"
                  :filter="activeFilter"
                  :facets="facets"
                  :facets-loading="facetsLoading"
                  :facets-error="facetsError" :save-disabled="readOnly" :hide-save="finding"
                  @change="onFilterChange"
                  @clear="clearFilter"
                  @close="closeFilterBar"
                  @save-album="createOpen = true"
                  @request-facets="ensureFacets(0)"
                >
                  <template #scenes><SceneFilter v-if="!finder.missing.value" :s="scenes" :total="sceneScope.length" /></template>
                </GalleryFilterBar>
              </div>
            </Teleport>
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
          <div v-else-if="textEmpty" class="zero">
            <p class="zero-line">{{ textEmpty }}</p>
          </div>
          <div v-else-if="scenes.selected && !displayPhotos.length && sceneScope.length && !scenes.loading" class="zero">
            <p class="zero-line">{{ ui('没有匹配的照片') }}</p>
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
        </div>

        <!-- 宽屏侧栏：当前浏览月份的概览；左侧空白放不下时不挂载，也就不会创建地图。
             与照片流同处网格的第二行，顶部与第一张照片对齐，向下滚动时吸附在日期行下方 -->
        <div v-if="showSidebar" class="sidebar-slot">
          <MonthSidebar :month="browsingMonthGroup" :position="position" :layouts="monthLayouts"
            :pending="awaitingFirstMatch" />
        </div>

        <!-- 按日期分组展示 -->
        <div class="gallery-content">
          <!-- 宽度探针：在任何分组渲染之前测出内容宽度（与分组的 padding-left 一致），
               这样首次渲染就能按列数做小日期并排，不必先按未并排渲染一遍再重排 -->
          <div ref="probeRef" class="grid-probe" aria-hidden="true"></div>

          <template v-if="gridReady">
            <PhotoGroup v-if="finding && displayPhotos.length" :cards="rankedCards" :collapsed="false"
              :select-mode="selectMode" :selected-keys="selectMode ? selected : EMPTY_KEYS"
              @open="openViewer($event.id)" @select="onCardSelect" @menu="openCardMenu" />
            <div v-if="finder.more.value" class="find-pages">
              <button class="pill" @click="finder.showMore">{{ ui('查看更多') }}</button>
            </div>
            <div v-else-if="finder.missing.value && missingPage && missingPage.pages > 1" class="find-pages">
              <button class="pill" :disabled="missingPage.page <= 1 || finder.busy.value || !!finder.progress.value"
                @click="finder.inspect(finder.missing.value, missingPage.page - 1)">{{ ui('上一页') }}</button>
              <span>{{ missingPage.page }} / {{ missingPage.pages }}</span>
              <button class="pill" :disabled="missingPage.page >= missingPage.pages || finder.busy.value || !!finder.progress.value"
                @click="finder.inspect(finder.missing.value, missingPage.page + 1)">{{ ui('下一页') }}</button>
            </div>
            <template v-for="yearGroup in groupedPhotos" :key="yearGroup.year">
              <!-- 年份标题。最前面的年、月、日标题由日期行代替，原处只留跳转用的位置 -->
              <div v-if="lead?.month && yearGroup.year === lead.year" :id="`year-${yearGroup.year}`" class="lead-anchor"></div>
              <DateGroupHeader v-else :id="`year-${yearGroup.year}`" :label="isEnglish ? yearGroup.year === '未知日期' ? ui('未知日期') : yearGroup.year : yearGroup.label" :count="yearGroup.photoCount"
                level="year" :collapsed="isCollapsed(`year-${yearGroup.year}`)"
                @toggle="toggleCollapse(`year-${yearGroup.year}`)" />

              <template v-if="!isCollapsed(`year-${yearGroup.year}`)">
                <template v-for="monthGroup in yearGroup.months" :key="monthGroup.fullMonth">
                  <!-- 月份标题 -->
                  <div v-if="monthGroup.fullMonth === lead?.month" :id="`month-${monthGroup.fullMonth}`" class="lead-anchor"></div>
                  <DateGroupHeader v-else :id="`month-${monthGroup.fullMonth}`" :label="isEnglish ? yearGroup.year === '未知日期' ? ui('未知') : monthName(monthGroup.month) : monthGroup.label"
                    :count="monthGroup.photoCount" level="month" :collapsed="isCollapsed(`month-${monthGroup.fullMonth}`)"
                    @toggle="toggleCollapse(`month-${monthGroup.fullMonth}`)" />

                  <template v-if="!isCollapsed(`month-${monthGroup.fullMonth}`)">
                    <template v-for="item in monthLayouts.get(monthGroup.fullMonth) ?? []" :key="itemKey(item)">
                      <!-- 单独成组的一天：日期标题 + 瀑布流 -->
                      <template v-if="item.kind === 'day'">
                        <div v-if="item.day.fullDate === lead?.day" :id="`day-${item.day.fullDate}`" class="lead-anchor"></div>
                        <DateGroupHeader v-else :id="`day-${item.day.fullDate}`" :label="dayNumber(item.day.date)"
                          :photos="item.day.photos" :count="item.day.photos.length" level="day" :collapsed="isCollapsed(`day-${item.day.fullDate}`)"
                          :select-mode="selectMode" :select-state="daySelectState(item.day)"
                          @toggle="toggleCollapse(`day-${item.day.fullDate}`)" @select-day="selectDay(item.day)" />

                        <PhotoGroup :cards="item.day.cards" :collapsed="isCollapsed(`day-${item.day.fullDate}`)"
                          :select-mode="selectMode" :selected-keys="selectMode ? selected : EMPTY_KEYS"
                          @open="openViewer($event.id)" @select="onCardSelect" @menu="openCardMenu" />
                      </template>

                      <!-- 并排行：若干小日期共用一行，不可单独折叠（忽略这些日期的折叠状态） -->
                      <PhotoGroup v-else :packed-days="item.days" :collapsed="false"
                        :select-mode="selectMode" :selected-keys="selectMode ? selected : EMPTY_KEYS"
                        @open="openViewer($event.id)" @select="onCardSelect" @select-day="selectDay"
                        @menu="openCardMenu" />
                    </template>
                  </template>
                </template>
              </template>
            </template>
          </template>
        </div>
      </div>
    </main>

    <!-- 右侧时间轴定位条 -->
    <TimelineNav v-if="!finding" :groups="groupedPhotos" :position="position" />

    <!-- 选择模式的批量操作条 -->
    <SelectionBar :select-mode="selectMode" :total="displayPhotos.length" :count="selectedPhotoIds.length" :disabled="readOnly"
      :all-selected="allSelected" @all="toggleSelectAll" @exit="exitSelectMode">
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
            :photo-ids="selectedPhotoIds" @close="picker = null" @notice="notify" />
        </div>
        <button v-if="scenes.current" class="pill" :aria-label="scenes.action" :disabled="scenes.blocked || !selectedPhotoIds.length"
          @click="scenes.askChange(selectedPhotoIds)">{{ scenes.action }}</button>
        <button class="pill" :disabled="readOnly || !selectedPhotoIds.length || moving" @click="moveSelection">
          {{ restoring ? ui('恢复') : ui('放进垃圾桶') }}
        </button>
    </SelectionBar>
    <ConfirmDialog v-if="pendingIds" :title="ui('把 {0} 张照片放进垃圾桶？', pendingIds.length)" :confirm-label="ui('放进垃圾桶')"
      danger skip-id="trash.put" @confirm="movePhotos(pendingIds, false, $event)" @cancel="pendingIds = null" />
    <AlbumToast v-if="!picksWindow && !viewer?.placeDialogOpen" :notice="readNotice ?? notice" :variant="viewerPhotoId ? 'viewer' : 'gallery'" :style="!viewerPhotoId && selectionHeight ? { bottom: selectionHeight + 36 + 'px' } : undefined" />

    <!-- 卡片右键菜单，以及从菜单里打开的选相册浮层 -->
    <AlbumMenu v-if="cardMenu" :key="cardMenu.id" :items="cardMenu.items" :x="cardMenu.x" :y="cardMenu.y"
      :label="ui('照片菜单')" @select="onCardMenuSelect" @close="cardMenu = null" />
    <PointAlbumPicker v-if="pointPicker" :key="pointPicker.id" :x="pointPicker.x" :y="pointPicker.y"
      :photo-ids="pointPicker.ids" @close="pointPicker = null" @notice="notify" />

    <!-- 页内照片查看器 -->
    <PhotoViewer ref="viewer" v-model:photo-id="viewerPhotoId" :photos="viewerPhotos" :group-sequences="!finding"
      :find-similar="!readOnly && !finder.progress.value && !linkError" @similar="findSimilar"
      :text-query="text.active.value && !finding ? text.query.value : ''"
      :scene-label="viewerPhotoId && scenes.ids.has(viewerPhotoId) ? scenes.label : undefined"
      :scene-busy="!!scenes.asking" @scene="scenes.askChange([$event])"
      :gallery-scope="galleryScope" :read-only="readOnly" :read-notice="readNotice" @gallery-scope="setGalleryScope" @exit="rememberExit" />
    <Teleport to="body">
      <PickDialog v-if="pickOpen" :photos="pickPhotos" @close="pickOpen = false" @done="onPicksAdded" />
    </Teleport>

    <!-- 年度画册：盖在画廊上，按整年统计，不受筛选影响 -->
    <YearBook v-if="bookYear" :year="bookYear" @close="bookYear = null" />

    <!-- 存成相册对话框（复用新建相册弹窗，带入当前条件） -->
    <SceneDialog :scenes="scenes" />
    <AlbumCreateDialog v-if="createOpen" :blocked="readOnly" :gallery="store" :initial-filter="activeFilter" @close="createOpen = false" @done="onAlbumCreated" />

    <!-- 入场光圈转场 -->
    <ApertureIntro v-if="playIris" />
  </div>
</template>

<script setup lang="ts">
import { ui, uiLabel, isEnglish, dayNumber, monthName, photoCountText, filterLabel, trashLabel } from '../composables/uiText'
import { onMounted, onBeforeUnmount, onUnmounted, computed, defineAsyncComponent, ref, shallowRef, watch, nextTick } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { usePhotosStore, type Photo } from '../stores/photos'
import { useTrashStore } from '../stores/trash'
import SelectionBar from '../components/gallery/SelectionBar.vue'
import GalleryTextStatus from '../components/ocr/GalleryTextStatus.vue'
import { useGalleryText } from '../components/ocr/useGalleryText'
import ConfirmDialog from '../components/album/ConfirmDialog.vue'
import { isSkipped, rememberConfirm, repeatedClick, type ConfirmChoice } from '../composables/confirmSkip'
import TrashIcon from '../components/trash/TrashIcon.vue'
import { groupPhotosByDate, type MonthGroup } from '../utils/groupPhotosByDate'
import { transientReadError } from '../utils/photoSync'
import { galleryReturn, galleryViewerOrder, resultPhotoId, type GalleryScope } from '../utils/galleryViewer'
import SideNav from '../components/nav/SideNav.vue'
import TopBar from '../components/nav/TopBar.vue'
import SearchBox from '../components/nav/SearchBox.vue'
import { searchKind, takeSearch } from '../components/nav/searchBox'
// 全局样式。两个页面都用 <style src> 引它时，插件会误给其中一份加上组件作用域，压过画廊的灰底
import '../components/gallery/galleryTheme.css'
import DateGroupHeader from '../components/gallery/DateGroupHeader.vue'
import GalleryFilterBar from '../components/gallery/GalleryFilterBar.vue'
import SceneDialog from '../components/scenes/SceneDialog.vue'
import SceneFilter from '../components/scenes/SceneFilter.vue'
import { useScenes } from '../components/scenes/useScenes'
import FindPhotos from '../components/gallery/find/FindPhotos.vue'
import { useFindPhotos } from '../components/gallery/find/useFindPhotos'
import PhotoGroup from '../components/gallery/PhotoGroup.vue'
import {
  gridWidth, columnCount, packSmallDays, registerGroupEl, unregisterGroupEl,
  type MonthItem,
} from '../components/gallery/groupMetrics'
import GalleryEmptyState from '../components/gallery/GalleryEmptyState.vue'
import TimelineNav from '../components/gallery/TimelineNav.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import { picksWindow } from '../composables/settingsControl'
import PickDialog from '../components/gallery/PickDialog.vue'
import MonthSidebar from '../components/gallery/MonthSidebar.vue'
import { useReadingPosition } from '../components/gallery/useReadingPosition'
import { useDateJump } from '../components/gallery/useDateJump'
import GalleryPinnedHeader from '../components/gallery/GalleryPinnedHeader.vue'
import ApertureIntro from '../components/gallery/ApertureIntro.vue'
import { hasIrisPlayed, markIrisPlayed } from '../composables/irisTransition'
import AlbumCreateDialog from '../components/album/AlbumCreateDialog.vue'
import AlbumPicker from '../components/album/AlbumPicker.vue'
import AlbumToast from '../components/album/AlbumToast.vue'
import AlbumMenu, { type AlbumMenuItem } from '../components/album/AlbumMenu.vue'
import PointAlbumPicker from '../components/gallery/PointAlbumPicker.vue'
import { useToolbarAway } from '../components/gallery/useToolbarAway'
import type { AlbumSummary } from '../utils/albumsApi'
import { showResult, useNotice } from '../composables/useNotice'
import { selectCard, isAllSelected, reselect, toggleAllSelected } from '../utils/gallerySelection'
import type { DayGroup } from '../utils/groupPhotosByDate'
import { useViewerExit } from '../composables/viewerExit'
import { useMotion } from '../composables/motion'
import { predecodeThumbHashes } from '../utils/thumbhash'
import { DIM_ORDER, cleanFilter, filterSignature, hasDim, isFilterEmpty, removeCondition } from '../utils/filterSummary'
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
const barOpen = ref(!isFilterEmpty(activeFilter.value))
const filterBarRef = ref<InstanceType<typeof GalleryFilterBar> | null>(null)
const createOpen = ref(false)

const hasActiveFilter = computed(() => !isFilterEmpty(activeFilter.value))
const activeDimCount = computed(() => DIM_ORDER.filter((d) => hasDim(activeFilter.value, d)).length + Number(!!scenes.selected))
const filterBtnAria = computed(() =>
  activeDimCount.value && !barOpen.value
    ? filterLabel(activeDimCount.value)
    : barOpen.value
      ? ui('收起筛选')
      : ui('筛选'),
)

// 服务端匹配的照片 id（条件判断严格交给服务端 PhotoFilter）
const matchedIds = shallowRef<Set<string> | null>(null)
const filterError = ref('')
const filterLoading = ref(false)
const readOnly = computed(() => store.writesInvalid || store.refreshing || filterLoading.value ||
  !!filterError.value || (hasActiveFilter.value && matchedIds.value === null))
const readNotice = computed(() => {
  if (!(error.value || filterError.value) || (!displayPhotos.value.length && !viewerPhotoId.value)) return null
  const text = store.loadFailed ? ui('未能更新照片，暂时只能浏览') : ui('未能更新筛选结果，暂时只能浏览')
  return { id: -1, text, error: true, action: { label: ui('重试'), run: retryRead } }
})
function retryRead() {
  if (store.refreshing || filterLoading.value) return
  if (store.loadFailed) void refresh()
  else if (filterError.value) void queryMatches(true)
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
const finder = useFindPhotos({
  database: () => store.databaseId,
  filter: () => cleanFilter(activeFilter.value),
  photos: () => scopePhotos.value,
  filteredResults: () => scenes.photos,
  viewing: () => !!viewerPhotoId.value,
  version: () => store.version,
  save: () => ({
    scene: scenes.capture(),
    filter: activeFilter.value, bar: barOpen.value, top: window.scrollY, viewer: viewerPhotoId.value,
    origin: origin.value, visited: [...visited], card: openedCard,
    selecting: selectMode.value, selected: selected.value, anchor: anchorKey,
  }),
  leave() {
    returnToGrid.cancel()
    restoredViewer = null
    viewerPhotoId.value = null
    if (filtered.value) barOpen.value = true
    exitSelectMode()
  },
  async restore(frame) {
    const revision = frame.scene.libraryRevision
    if (revision !== store.libraryRevision) return
    returnToGrid.cancel()
    exitSelectMode()
    if (filterSignature(activeFilter.value) !== filterSignature(frame.filter)) {
      onFilterChange(frame.filter)
      if (hasActiveFilter.value && !await queryMatches()) return
    }
    if (revision !== store.libraryRevision) return
    // 相似结果不含参考图。等上一层的分类重新读完，再核对选中项和大图。
    if (!await scenes.restore(frame.scene) || revision !== store.libraryRevision) return
    barOpen.value = frame.bar
    selectMode.value = frame.selecting
    selected.value = new Set([...frame.selected].filter(id => cardPhotoIds.value.has(id)))
    anchorKey = frame.anchor
    openedCard = frame.card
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
const finding = finder.active
const text = useGalleryText()
const missingPage = finder.page
const sceneScope = computed(() => finding.value ? finder.ranked.value
  : text.active.value ? scopePhotos.value.filter(p => text.ids.value.has(p.id)) : scopePhotos.value)
const rankedCards = computed(() => displayPhotos.value.map(photo => ({ photo, seq: null })))

const { notice, notify, clear: clearNotice } = useNotice()
const scenes = useScenes(sceneScope, readOnly, notify)
const displayPhotos = computed(() => finding.value ? finder.visible.value : scenes.photos)
// 未分析照片没有场景标签。原选择已随搜索层保存，返回时再恢复。
watch(finder.missing, group => { if (group) scenes.clear() })
const filtered = computed(() => hasActiveFilter.value || !!scenes.selected)
// 显示的不是整个画廊：有筛选条件，或正在看照片文字的结果
const narrowed = computed(() => filtered.value || !!text.found.value)
const textEmpty = computed(() => {
  const found = text.found.value
  if (finding.value || !text.active.value || !found || sceneScope.value.length || hasActiveFilter.value && !scopePhotos.value.length) return ''
  const { searchable, total, outside } = found.coverage
  return searchable < total - outside ? ui('已识别的文字中没有匹配项，部分照片尚未识别') : ui('没有匹配的照片文字')
})
watch(() => scenes.selected, id => { if (id) barOpen.value = true })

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
async function queryMatches(reselectPicked = false) {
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
    const picked = reselectPicked && selected.value.size && matchedIds.value ? selectedPhotoIds.value : null
    matchedIds.value = new Set(r.ids)
    matchedVersion = version
    filterError.value = ''
    if (picked) selected.value = reselect(cardPhotoIds.value, picked)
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
    filterBarRef.value?.closePopovers()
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

function onFilterChange(next: PhotoFilter, open = true) {
  const cleaned = cleanFilter(next)
  activeFilter.value = cleaned
  if (open && !isFilterEmpty(cleaned)) barOpen.value = true
  scheduleQuery(120)
  ensureFacets(150)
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

// 「收起」：浮着的时候连同原位置的筛选条一起收起，照片保持不动
function closeFilterBar() {
  if (!floating.value) {
    barOpen.value = false
    return
  }
  void keepViewport(() => {
    floating.value = false
    barOpen.value = false
  })
}

// ---- 滚下去以后：筛选条在日期行下面就地展开 ----
const filterSlot = ref<HTMLElement | null>(null)
const { toolbarAway } = useToolbarAway(filterSlot, () => position.pinBottom())
const floatHost = ref<HTMLElement | null>(null)
const filterWrapRef = ref<HTMLElement | null>(null)
const floating = ref(false)
// 浮起前筛选条在原位置占的高度；原来没展开则为 0
const reservedHeight = ref(0)

// 在不让照片移动的前提下改动它们上方的内容
async function keepViewport(change: () => void) {
  const anchor = probeRef.value
  if (!anchor) return change()
  const root = document.documentElement
  const before = anchor.getBoundingClientRect().top
  root.style.overflowAnchor = 'none' // 浏览器自带的滚动锚定会和下面的补偿叠加
  change()
  await nextTick()
  const delta = anchor.getBoundingClientRect().top - before
  if (delta) window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior })
  root.style.overflowAnchor = ''
}

function toggleFilter() {
  if (floating.value || toolbarAway.value) toggleFloatingFilter()
  else onFilterBtnClick()
}

function toggleFloatingFilter() {
  filterBarRef.value?.closePopovers()
  if (floating.value) {
    closeFloatingFilter()
    return
  }
  reservedHeight.value = barOpen.value ? (filterWrapRef.value?.querySelector<HTMLElement>('.gf-bar')?.offsetHeight ?? 0) : 0
  floating.value = true
  ensureFacets(0)
  void nextTick(() => filterBarRef.value?.focusSearch())
}

// 再点一次图标或按 Esc：有条件时筛选条回到原位置，原来没展开又没设条件则一起收起
function closeFloatingFilter() {
  filterBarRef.value?.closePopovers()
  void keepViewport(() => {
    if (!filtered.value && !reservedHeight.value) barOpen.value = false
    floating.value = false
  })
}

// 筛选栏的位置回到屏幕里：浮着的筛选条归位
watch(toolbarAway, (away) => {
  if (away || !floating.value) return
  if (!filtered.value && !reservedHeight.value) barOpen.value = false
  floating.value = false
})

function onFilterBtnClick() {
  if (barOpen.value && !filtered.value) {
    filterBarRef.value?.closePopovers()
    barOpen.value = false
    return
  }
  barOpen.value = true
  ensureFacets(0)
  void nextTick(() => filterBarRef.value?.focusSearch())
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
      createOpen.value = barOpen.value = floating.value = false
      activeFilter.value = {}
      scheduleQuery(0)
      return
    }
    if (filterSignature(decoded) === filterSignature(activeFilter.value)) return
    if (urlTimer != null) clearTimeout(urlTimer)
    filterBarRef.value?.closePopovers()
    activeFilter.value = decoded
    if (!isFilterEmpty(decoded)) barOpen.value = true
    scheduleQuery(0)
    if (barOpen.value) ensureFacets(0)
  },
)

// 排序方向状态（false = 倒序，true = 正序）
const sortAscending = ref(false)

function toggleSortOrder() {
  sortAscending.value = !sortAscending.value
}

// 将当前展示的照片（无筛选时为全量）按日期分组
const groupedPhotos = computed(() => finding.value ? [] : groupPhotosByDate(displayPhotos.value, sortAscending.value))

// 小日期并排：每个月按当前列数把连续的小日期装进共用的行；列数为 0（宽度未测量）时不并排。
// 依赖列数而不是宽度，所以宽度变化但列数不变时不会重算
const monthLayouts = computed(() => {
  const n = columnCount.value
  const map = new Map<string, MonthItem[]>()
  for (const y of groupedPhotos.value) {
    for (const m of y.months) map.set(m.fullMonth, packSmallDays(m.days, n))
  }
  return map
})

function itemKey(item: MonthItem): string {
  return item.kind === 'day' ? `day-${item.day.fullDate}` : `row-${item.days[0].fullDate}`
}

// 宽度探针：宽度已测过（再次进入画廊）则直接渲染分组；否则等 onMounted 里测出宽度后再渲染
const probeRef = ref<HTMLElement | null>(null)
const gridReady = ref(gridWidth.value > 0)
onMounted(() => {
  if (probeRef.value) registerGroupEl(probeRef.value)
  gridReady.value = true
})
onBeforeUnmount(() => {
  if (probeRef.value) unregisterGroupEl(probeRef.value)
})

// 只有查看器切换范围。网格、选择、批量操作始终用 groupedPhotos。
const viewer = ref<InstanceType<typeof PhotoViewer> | null>(null)
const galleryScope = computed<GalleryScope | undefined>(() =>
  !finding.value && narrowed.value ? (origin.value ? 'all' : 'results') : undefined)
const gridOrder = computed(() => finding.value ? finder.results.value : galleryViewerOrder(groupedPhotos.value, sortAscending.value))
// 只有第一次切到整个画廊才需要额外分组，反复切换时复用，照片或排序变动后自动失效。
const wholeOrder = computed(() => galleryViewerOrder(groupPhotosByDate(photos.value, sortAscending.value), sortAscending.value))
const viewerPhotos = computed(() => galleryScope.value === 'all' ? wholeOrder.value : gridOrder.value)

// 在大图纠正当前照片后接着看相邻结果。最后一张退出，取消排除最后一张则回到该类别。
watch(viewerPhotos, (next, previous) => {
  const id = viewerPhotoId.value
  if (!scenes.selected || !id || origin.value || next.some(p => p.id === id)) return
  const index = previous.findIndex(p => p.id === id)
  if (index >= 0) viewerPhotoId.value = next[Math.min(index, next.length - 1)]?.id ?? null
})

const YearBook = defineAsyncComponent(() => import('../components/yearbook/YearBook.vue'))
const bookYear = ref<string | null>(null)

let openedCard: string | null = null
let restoredViewer: { id: string; top: number } | null = null
function openViewer(id: string) {
  // 同条件重查期间卡片仍可打开，换条件或换库则同步撤下旧匹配。
  if (!cardPhotoIds.value.has(id)) return
  returnToGrid.cancel()
  openedCard = id
  restoredViewer = null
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
  createOpen.value = false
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
    const ok = await queryMatches(true)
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
    if (hasActiveFilter.value && (wasFailed || (filterLoading.value && version !== previousVersion))) void queryMatches(true)
    return
  }
  if (seenVersion !== store.version) {
    seenVersion = store.version
    if (facets.value || barOpen.value || floating.value || hasActiveFilter.value) ensureFacets(0)
  }
  const needsQuery = hasActiveFilter.value && (matchedVersion !== store.version || filterLoading.value || !!filterError.value)
  void returnToGrid.settle(needsQuery ? queryMatches(true) : Promise.resolve(true), onViewerExit)
})

// ---- 退出看图：按设置把最后看的那张（连拍组则是它所在的卡片）滚到视口中央，或停在原处 ----
const { galleryExitBehavior } = useViewerExit()
const { isLow } = useMotion()

// 照片 id → 它所在的卡片（以封面 id 为键）与年 / 月 / 日锚点
const photoPlace = computed(() => {
  const map = new Map<string, { card: string; anchors: string[] }>()
  if (finding.value) for (const p of displayPhotos.value) map.set(p.id, { card: p.id, anchors: [] })
  for (const y of groupedPhotos.value)
    for (const m of y.months)
      for (const d of m.days)
        for (const c of d.cards) {
          const anchors = [`day-${d.fullDate}`, `month-${m.fullMonth}`, `year-${y.year}`]
          for (const p of c.seq ? c.seq.members : [c.photo]) map.set(p.id, { card: c.photo.id, anchors })
        }
  return map
})

const findCard = (id: string) =>
  document.querySelector<HTMLElement>(`.gallery-content .card[data-pid="${CSS.escape(id)}"]`)
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))

function centerOn(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  const vh = window.innerHeight
  // 已经完整落在视口中间一段就不动
  if (r.top >= Math.max(vh * 0.12, position.pinBottom()) && r.bottom <= vh * 0.88) return
  const top = window.scrollY + r.top + r.height / 2 - vh / 2
  window.scrollTo({ top: Math.max(0, top), behavior: isLow.value ? ('instant' as ScrollBehavior) : 'smooth' })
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
  let card = findCard(place.card)
  if (!card) {
    // 卡片所在的分组离视口太远还没挂载：先跳到那一天（查看器正在淡出，盖住这一跳），等分组挂载
    const anchor = place.anchors.map((id) => document.getElementById(id)).find((el): el is HTMLElement => !!el)
    if (!anchor) return
    const top = window.scrollY + anchor.getBoundingClientRect().top - window.innerHeight / 3
    window.scrollTo({ top: Math.max(0, top), behavior: 'instant' as ScrollBehavior })
    for (let i = 0; i < 12 && !card; i++) {
      await nextFrame()
      if (cancelled() || photoPlace.value.get(lastId) !== place) return
      card = findCard(place.card)
    }
    // 那一天被折叠了：停在日期标题处
    if (!card) return
  }
  centerOn(card)
  card.focus({ preventScroll: true })
}

// ---- 选择模式：批量加入 / 移出相册 ----
// 选择以「卡片」为单位，键是卡片封面照片的 id：一组连拍 / 包围曝光是一张卡片，选中它就选中全部成员
const selectMode = ref(false)
const selected = ref<ReadonlySet<string>>(new Set())
const EMPTY_KEYS: ReadonlySet<string> = new Set()
const picker = ref<'add' | 'remove' | null>(null)
const pendingIds = ref<string[] | null>(null)
const moving = ref(false)
const restoring = computed(() => selectedPhotoIds.value.length > 0 && selectedPhotoIds.value.every((id) => trash.has(id)))
function moveSelection() {
  if (readOnly.value || moving.value || pendingIds.value || !selectedPhotoIds.value.length) return
  if (!restoring.value && isSkipped('trash.put') && repeatedClick('trash.put')) return
  picker.value = null
  const ids = selectedPhotoIds.value.filter((id) => trash.has(id) === restoring.value)
  if (restoring.value || isSkipped('trash.put')) void movePhotos(ids, restoring.value)
  else pendingIds.value = ids
}

async function movePhotos(ids: string[], restore: boolean, remember?: ConfirmChoice) {
  pendingIds.value = null
  if (readOnly.value) return
  moving.value = true
  try {
    const undo = restore ? await trash.putBack(ids) : null
    if (!restore) {
      await trash.add({ ids })
      void rememberConfirm(remember)
    }
    exitSelectMode()
    notify(ui(restore ? '已恢复 {0} 张' : '已放进垃圾桶 {0} 张', ids.length), false, {
      label: ui('撤销'),
      run: async () => {
        clearNotice()
        if (readOnly.value) return
        try {
          if (undo) await trash.add(undo)
          else await trash.putBack(ids)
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
// ---- 加入选片夹 ----
const pickOpen = ref(false)
const pickPhotos = computed(() => {
  const ids = new Set(selectedPhotoIds.value)
  return gridOrder.value.filter((p) => ids.has(p.id))
})
watch(readOnly, blocked => { if (blocked) pickOpen.value = false })
function openPicks() {
  if (readOnly.value) return
  picker.value = null
  pickOpen.value = true
}
function onPicksAdded() {
  pickOpen.value = false
  notify(ui('已加入选片夹'), false, { label: ui('查看'), run: () => {
    pickButton.value?.focus({ preventScroll: true })
    clearNotice()
    picksWindow.value = 'photos'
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
let anchorKey: string | null = null

// 卡片键 → 它代表的全部照片 id
const cardPhotoIds = computed(() => {
  const map = new Map<string, string[]>()
  if (finding.value) for (const p of displayPhotos.value) map.set(p.id, [p.id])
  for (const y of groupedPhotos.value)
    for (const m of y.months)
      for (const d of m.days)
        for (const c of d.cards) map.set(c.photo.id, c.seq ? c.seq.members.map((p) => p.id) : [c.photo.id])
  return map
})

// 当前显示出来的卡片键，按显示顺序：折叠的年 / 月 / 日不算（并排行里的日期不能折叠，始终显示）。Shift+点击按它取范围
const visibleCardKeys = computed(() => {
  if (finding.value) return displayPhotos.value.map(p => p.id)
  const keys: string[] = []
  const take = (d: DayGroup) => { for (const c of d.cards) keys.push(c.photo.id) }
  for (const y of groupedPhotos.value) {
    if (isCollapsed(`year-${y.year}`)) continue
    for (const m of y.months) {
      if (isCollapsed(`month-${m.fullMonth}`)) continue
      for (const item of monthLayouts.value.get(m.fullMonth) ?? []) {
        if (item.kind === 'row') item.days.forEach(take)
        else if (!isCollapsed(`day-${item.day.fullDate}`)) take(item.day)
      }
    }
  }
  return keys
})

// 已选照片 id（一组连拍按全部成员计），张数 = 真实照片数
const selectedPhotoIds = computed(() => {
  const ids: string[] = []
  for (const k of selected.value) for (const id of cardPhotoIds.value.get(k) ?? []) ids.push(id)
  return ids
})

// 全选的范围是当前筛选结果里的全部卡片，折叠起来的也算
const allSelected = computed(() => isAllSelected(cardPhotoIds.value, selected.value))

function toggleSelectAll() {
  selected.value = toggleAllSelected(cardPhotoIds.value, selected.value)
  anchorKey = null
  picker.value = null
}

function exitSelectMode() {
  selectMode.value = false
  selected.value = new Set()
  anchorKey = null
  picker.value = null
}

function toggleSelectMode() {
  if (selectMode.value) exitSelectMode()
  else selectMode.value = true
}

function togglePicker(kind: 'add' | 'remove') {
  picker.value = picker.value === kind ? null : kind
}

function onCardSelect(photo: Photo, shift: boolean) {
  selectMode.value = true // 右键菜单的「选择」在选择模式外调用：进入选择模式并选中这张
  const key = photo.id
  selected.value = selectCard(selected.value, visibleCardKeys.value, key, anchorKey, shift)
  anchorKey = key
}

// 某一天卡片的选择情况；全选当天 / 取消当天
function daySelectState(day: DayGroup): 'none' | 'some' | 'all' {
  const n = day.cards.filter((c) => selected.value.has(c.photo.id)).length
  return n === 0 ? 'none' : n === day.cards.length ? 'all' : 'some'
}

function selectDay(day: DayGroup) {
  const next = new Set(selected.value)
  if (daySelectState(day) === 'all') for (const c of day.cards) next.delete(c.photo.id)
  else for (const c of day.cards) next.add(c.photo.id)
  selected.value = next
  anchorKey = null
}

// ---- 卡片右键菜单 ----
type CardMenu = { id: number; x: number; y: number; photo: Photo; items: AlbumMenuItem[] }
const cardMenu = shallowRef<CardMenu | null>(null)
const pointPicker = shallowRef<{ id: number; x: number; y: number; ids: string[] } | null>(null)
let popupSeq = 0

function openCardMenu(photo: Photo, e: MouseEvent) {
  // 键盘菜单键有时不带坐标：放在卡片左上角
  let { clientX: x, clientY: y } = e
  if (!x && !y) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    x = r.left + 12
    y = r.top + 12
  }
  const isSelected = selected.value.has(photo.id)
  // 在已选的多张上右键：针对全部已选
  const items: AlbumMenuItem[] = readOnly.value ? [{ key: 'open', label: ui('打开') }] : isSelected && selected.value.size > 1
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
  cardMenu.value = { id: ++popupSeq, x, y, photo, items }
}

function onCardMenuSelect(key: string) {
  const menu = cardMenu.value
  if (!menu || (readOnly.value && key !== 'open')) return
  cardMenu.value = null
  const { photo, x, y } = menu
  if (key === 'open') openViewer(photo.id)
  else if (key === 'select') onCardSelect(photo, false)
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

watch(readOnly, (blocked) => {
  if (!blocked) return
  picker.value = null
  pendingIds.value = null
  pointPicker.value = null
  cardMenu.value = null
  clearNotice()
})

// 照片刷新后，已选的卡片可能不存在了（被移走、分组变化）：只留下仍然存在的
watch(cardPhotoIds, (map) => {
  // 右键菜单和「加入相册」浮层对着的照片没了：收起
  if (cardMenu.value && !map.has(cardMenu.value.photo.id)) cardMenu.value = null
  if (pointPicker.value) {
    const inLibrary = new Set(store.items.map((p) => p.id))
    const ids = pointPicker.value.ids.filter((id) => inLibrary.has(id))
    if (!ids.length) pointPicker.value = null
    else if (ids.length !== pointPicker.value.ids.length) pointPicker.value = { ...pointPicker.value, ids }
  }
  if (hasActiveFilter.value && !matchedIds.value) return
  if (!selected.value.size) return
  const kept = [...selected.value].filter((k) => map.has(k))
  if (kept.length === selected.value.size) return
  selected.value = new Set(kept)
  if (!kept.length) picker.value = null
})

// Esc：优先退出选择模式；其次处理筛选栏（关浮层或在没条件时收起）；查看器 / 对话框 / 输入框不抢
// 查看器先于这里处理同一次 Esc 并把 viewerPhotoId 清空，所以要在捕获阶段先记下它当时是否开着
let viewerWasOpen = false
function noteViewerOpen(e: KeyboardEvent) {
  if (e.key === 'Escape') viewerWasOpen = !!viewerPhotoId.value
}
function onSelectKeydown(e: KeyboardEvent) {
  if (picksWindow.value || scenes.asking) return
  if (e.key !== 'Escape' || e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229 || viewerWasOpen || createOpen.value || bookYear.value) return
  // 就地展开的筛选条盖在页面上，先收它（里面的浮层由它自己先收）；右键菜单和选相册浮层更早在捕获阶段拦下
  if (floating.value) {
    if (!filterBarRef.value?.handleGlobalEsc()) closeFloatingFilter()
    return
  }
  if (selectMode.value) {
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    exitSelectMode()
    return
  }
  const tag = (e.target as HTMLElement | null)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  if (barOpen.value && filterBarRef.value?.handleGlobalEsc()) return
  if (finding.value && !finder.confirm.value) void finder.back()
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

// 折叠状态管理
const collapsedIds = ref(new Set<string>())

function isCollapsed(id: string): boolean {
  return collapsedIds.value.has(id)
}

function toggleCollapse(id: string) {
  const newSet = new Set(collapsedIds.value)
  if (newSet.has(id)) {
    newSet.delete(id)
  } else {
    newSet.add(id)
  }
  collapsedIds.value = newSet
}

// ---- 日期行 ----
const dateRow = ref<InstanceType<typeof GalleryPinnedHeader> | null>(null)

// 最前面的年、月、日：没滚动时日期行就显示它们，照片紧接在日期行下面。整年折叠时只有年份，标题照常显示
const lead = computed(() => {
  const year = groupedPhotos.value[0]
  if (!year) return null
  const month = isCollapsed(`year-${year.year}`) ? undefined : year.months[0]
  const first = month && !isCollapsed(`month-${month.fullMonth}`) ? monthLayouts.value.get(month.fullMonth)?.[0] : undefined
  return { year: year.year, month: month?.fullMonth ?? null, day: first?.kind === 'day' ? first.day.fullDate : null }
})

// 在日期行里折叠 / 展开：停在原标题处。年、月标题停在日期行的位置（由日期行代表它），日标题停在日期行下面
async function togglePinned(level: 'year' | 'month' | 'day', key: string, byKeyboard: boolean) {
  const id = `${level}-${key}`
  const root = document.documentElement
  root.style.overflowAnchor = 'none' // 落点由下面决定，不让浏览器的滚动锚定插手
  toggleCollapse(id)
  await nextTick()
  const header = document.getElementById(id)
  if (header) {
    const anchor = header.classList.contains('lead-anchor')
    const target = level === 'day' || anchor ? position.pinBottom() : position.pinTop()
    const delta = header.getBoundingClientRect().top - target
    // 最前面的那一组本来就在日期行下面，还没滚过就不动
    const leading = anchor || id === `year-${lead.value?.year}`
    if (!leading || delta < 0) window.scrollBy({ top: delta, behavior: 'instant' as ScrollBehavior })
    // 折叠这一天后日期行换成前一天，键盘焦点跟到原标题上，才能原地再展开
    if (byKeyboard && level === 'day') header.focus({ preventScroll: true })
  }
  await nextFrame()
  root.style.overflowAnchor = ''
}

const jumpToDate = useDateJump()
async function pickYear(year: string) {
  if (isCollapsed(`year-${year}`)) {
    toggleCollapse(`year-${year}`)
    await nextTick()
  }
  const day = groupedPhotos.value.find((y) => y.year === year)?.months[0]?.days[0]
  if (day) jumpToDate(day.fullDate)
}

// ---- 宽屏月份侧栏 ----
// 侧栏只放在照片列左边的空白里，照片列的位置与宽度完全不变。
// 空白宽度 G = (视口宽 − 左侧导航 − main 左右留白 − 照片列宽) / 2；侧栏贴着照片列，中间隔一个间距，
// 所以可用宽度是 G − 间距。可用宽度不足最小宽度时不挂载（也就不会创建地图）。
// 这几个常量要与下方 CSS 里的 1400px / 24px 和宽窗口的 --nav-w 保持一致
const COLUMN_MAX = 1400
const NAV_W = 84
const MAIN_PAD_X = 24 + 72
const SIDEBAR_GAP = 24
const SIDEBAR_MIN = 240
const SIDEBAR_THRESHOLD = NAV_W + MAIN_PAD_X + COLUMN_MAX + 2 * (SIDEBAR_GAP + SIDEBAR_MIN)

// 用不含滚动条的视口宽度判断（与 main 实际可用宽度一致）
const isWide = ref(document.documentElement.clientWidth >= SIDEBAR_THRESHOLD)
function syncWide() {
  isWide.value = document.documentElement.clientWidth >= SIDEBAR_THRESHOLD
}
window.addEventListener('resize', syncWide, { passive: true })
// 窗口缩放事件之外再观察根元素尺寸，保证宽度变化一定被察觉
let wideObserver: ResizeObserver | null = null
if (typeof ResizeObserver !== 'undefined') {
  wideObserver = new ResizeObserver(syncWide)
  wideObserver.observe(document.documentElement)
}
onUnmounted(() => {
  window.removeEventListener('resize', syncWide)
  wideObserver?.disconnect()
})

// 等第一次筛选结果时保持原样：本来显示着就留着，地图不用重建
const showSidebar = computed<boolean>((shown) =>
  !finding.value && isWide.value && (displayPhotos.value.length > 0 || (awaitingFirstMatch.value && !!shown)))

// 当前读到的位置（日期行的月 / 日、侧栏的当前月份与日期）：由滚动位置判定；数据、折叠、并排布局变化后重新判定
const position = useReadingPosition(groupedPhotos, [collapsedIds, monthLayouts, gridReady])
const browsingMonthKey = position.browsingMonth
const pinBlock = computed(() => `${position.height.value}px`)

// fullMonth → 月分组；只随分组数据重建
const monthIndex = computed(() => {
  const map = new Map<string, MonthGroup>()
  for (const y of groupedPhotos.value) for (const m of y.months) map.set(m.fullMonth, m)
  return map
})
const browsingMonthGroup = computed<MonthGroup | null>(() =>
  (browsingMonthKey.value ? monthIndex.value.get(browsingMonthKey.value) : undefined)
  ?? groupedPhotos.value[0]?.months[0] ?? null
)

// ---- 顶部搜索框 ----
// 输入框和按画面找图共用 finder.draft：返回上一层时跟着恢复。文件名是筛选条件，记下哪个是从这里输入的，改搜别的时只换掉它。
const incoming = takeSearch(router)
/** 从相册、足迹、垃圾桶搜过来时的来处 */
const from = ref(incoming?.from ?? '')
const backLabel = computed(() => from.value.startsWith('/albums') ? ui('返回相册')
  : from.value.startsWith('/gallery/trash') ? ui('返回垃圾桶') : ui('返回足迹'))
const boxName = ref('')

function showInBox() {
  if (text.active.value) {
    searchKind.value = 'ocr'
    finder.draft.value = text.query.value
  } else {
    if (boxName.value) searchKind.value = 'name'
    finder.draft.value = boxName.value
  }
}
watch(finding, (on) => { if (!on) showInBox() })
// 在筛选栏里去掉这个文件名、浏览器前进后退、打开带文件名的链接：输入框跟着变
watch(() => activeFilter.value.fileNames, (names) => {
  const had = boxName.value
  boxName.value = had && names?.includes(had) ? had : names?.length === 1 ? names[0] : ''
  if (boxName.value !== had && !finding.value && !text.active.value) showInBox()
}, { immediate: true })
if (incoming) {
  barOpen.value = false
  if (incoming.search.kind !== 'image' && incoming.search.kind !== 'filter') {
    searchKind.value = incoming.search.kind
    finder.draft.value = incoming.search.text
  }
}

async function dropBoxName() {
  const name = boxName.value
  if (!name) return
  onFilterChange({ ...activeFilter.value, fileNames: activeFilter.value.fileNames?.filter((n) => n !== name) }, false)
  await nextTick() // 条件变化会取消正在进行的查找，等它处理完再开始新的
}

async function submitSearch(value: string) {
  if (!value) return clearSearch()
  const kind = searchKind.value
  if (kind === 'name') {
    text.clear()
    finder.reset()
    exitSelectMode()
    const others = activeFilter.value.fileNames?.filter((n) => n !== boxName.value && n !== value) ?? []
    boxName.value = value
    finder.draft.value = value
    onFilterChange({ ...activeFilter.value, fileNames: [...others, value] }, false)
    window.scrollTo({ top: 0, behavior: 'instant' })
    return
  }
  await dropBoxName()
  if (kind === 'clip') {
    // 找相似和分析状态是另一层结果，新的查找从画廊重新开始
    const source = finder.layer.value?.source.kind
    if (source === 'photo' || source === 'missing') finder.reset()
    text.clear()
    finder.draft.value = value
    finder.start({ kind: 'text', text: value })
    return
  }
  finder.reset()
  exitSelectMode()
  finder.draft.value = value
  text.search(value)
  window.scrollTo({ top: 0, behavior: 'instant' })
}

async function searchImage(file: File) {
  await dropBoxName()
  finder.reset()
  text.clear()
  finder.start({ kind: 'image', file })
}

function findSimilar(photoId: string) {
  finder.start({ kind: 'photo', photoId })
  finder.draft.value = ''
}

async function clearSearch() {
  from.value = ''
  const searching = finding.value || text.active.value || !!boxName.value
  text.clear()
  finder.reset()
  await dropBoxName()
  if (searching) window.scrollTo({ top: 0, behavior: 'instant' })
}

function leaveSearch() {
  if (finding.value) void finder.back()
  else if (text.active.value) void clearSearch()
}

function goBack() {
  if (history.state?.back === from.value) router.back()
  else void router.push(from.value)
}

// 从别的页面带来的搜索：图库读好以后执行一次
onMounted(() => {
  const search = incoming?.search
  if (!search || search.kind === 'name') return
  if (search.kind === 'filter') return toggleFilter()
  const stop = watch(() => !!store.databaseId && !loading.value && !readOnly.value && !!photos.value.length, (ready) => {
    if (!ready) return
    void nextTick(() => stop())
    if (search.kind === 'image') void searchImage(search.file)
    else void submitSearch(search.text)
  }, { immediate: true })
})

// 成功读取会更新 store.version，由同一处刷新筛选和分面。
function refresh() {
  return store.fetchAll()
}

// 其他页面已加载过照片（或正在加载）时直接复用，避免重新拉取导致照片布局重排
onMounted(() => {
  if (store.items.length === 0 && !store.loading) void refresh()
  else {
    if (hasActiveFilter.value) scheduleQuery(0)
    if (barOpen.value || hasActiveFilter.value) ensureFacets(0)
  }
})
</script>

<style scoped src="../components/gallery/galleryPills.css"></style>
<style scoped src="../components/gallery/galleryBackground.css"></style>
<style scoped>
/* 空结果和照片流共用视口宽度。看大图时仍由滚动锁的内联 overflow 接管。 */
:global(html:has(.gallery-page)) {
  overflow-y: scroll;
}

.gallery-page {
  position: relative;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  padding-left: var(--nav-w);
  --main-left: 24px; /* 内容与导航的距离，日期行和就地筛选条跟着它对齐 */

  /* 日期行在顶部栏下面，--pin-block 是它连同展开的热力图的实际高度。
     标题跳转落点（--pin-scroll-margin）跟着它，让目标停在日期行下面 */
  --pin-h: 36px;
  --pin-bottom: calc(var(--bar-h) + var(--pin-block, var(--pin-h)));
  --pin-scroll-margin: calc(var(--pin-bottom) + 4px);
}

main {
  position: relative;
  z-index: 1;
  flex: 1;
  /* 右侧为时间轴留出空间 */
  padding: var(--pin-bottom) 72px 48px var(--main-left);
}

/* 布局容器：窄屏是普通块，头部透传，筛选栏 / 照片流的 max-width + margin: auto 与此前完全一致 */
.gallery-head {
  display: contents;
}

.gallery-layout.wide {
  /* 宽屏：三列网格 1fr | 1400px | 1fr，与原来的 max-width + margin: auto 居中结果完全一致；
     左列（空白）放侧栏，右列留空（时间轴在 main 的右侧留白里，不受影响） */
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1400px) minmax(0, 1fr);
  align-items: start;
}

.gallery-layout.wide .gallery-head {
  display: block;
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
}

/* 网格项内的外边距不会与下一行折叠：这里去掉头部末尾的下边距，使照片流的竖直位置与普通布局一致 */
.gallery-layout.wide .gallery-head > :last-child {
  margin-bottom: 0;
}

.gallery-layout.wide .gallery-content {
  grid-column: 2;
  grid-row: 2;
  min-width: 0;
  /* 去掉通用规则的 margin: 0 auto：grid 项有 auto 外边距时不再拉伸，宽度会缩成内容宽度（只有一天时约 235px，照片被压成一列）。
     居中与 1400px 上限已由上面的中列 minmax(0, 1400px) 负责 */
  margin: 0;
}

.sidebar-slot {
  grid-column: 1;
  grid-row: 2;
  justify-self: end;
  /* 紧贴照片列，留 24px 间距；最宽 300px（侧栏与地图的宽度上限，改这里即可）。左列宽度由挂载条件保证至少能容下最小宽度 */
  width: min(300px, calc(100% - 24px));
  margin-right: 24px;
  /* 吸附在日期行下方；吸附范围是第二行（整条照片流），滚动全程都在 */
  position: sticky;
  --sidebar-top: calc(var(--pin-bottom) + 12px);
  top: var(--sidebar-top);
  margin-top: 2px;
}

.search-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  max-width: 1400px;
  margin: 0 auto;
  padding: 6px 0 10px;
  color: var(--g-text-muted);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

/* 最前面的标题由日期行代替，这里只是跳转的落点 */
.lead-anchor {
  height: 0;
  scroll-margin-top: var(--pin-scroll-margin);
}

.summary-n {
  color: var(--g-text);
  font-weight: 500;
}

.tool-n {
  color: var(--gray-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 1240px) {
  .tool-text,
  .tool-n {
    display: none;
  }
}

@media (max-width: 640px) {
  .gallery-page :deep(.sel-bar) { gap: 6px; padding-inline: 8px; }
  .gallery-page :deep(.sel-bar .pill) { padding-inline: 8px; font-size: 14px; }

  .gallery-page {
    --main-left: 8px;
  }
}

@media (max-width: 800px) {
  .gallery-page {
    --pin-h: 34px;
  }
}

/* 就地展开的筛选条：左右与页面内容对齐，盖在照片上，垫不透明底 */
.filter-float {
  position: fixed;
  top: var(--pin-scroll-margin); /* 日期行下面 */
  left: calc(var(--nav-w) + var(--main-left));
  right: calc(72px + var(--scroll-lock-w, 0px));
  max-width: 1400px;
  margin: 0 auto;
  z-index: 25;
  border-radius: 14px;
  background: var(--g-panel-solid);
  box-shadow: var(--g-shadow-hover);
}

.filter-float :deep(.gf-bar) {
  margin: 0;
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

.gallery-content {
  max-width: 1400px;
  margin: 0 auto;
}

/* 仅用于测量内容宽度：padding-left 与 PhotoGroup 一致（measure 会减去它），不占高度 */
.grid-probe {
  height: 0;
  padding-left: 32px;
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
