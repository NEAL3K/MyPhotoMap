<template>
  <div class="gallery-page" :class="`nav-${navStyle}`">
    <PageTopBar title="时光画廊" :map-theme="mapTheme" :lang="lang" :show-lang="false" variant="page" />

    <!-- 银河模式下沿光带的密集星点与暗尘带（仅夜间 + 银河可见） -->
    <div class="sky-band-stars" aria-hidden="true"></div>

    <!-- 滚下去后垫在顶部导航下面的深底（日间为浅底） -->
    <div class="top-veil" :class="{ on: scrolled }" aria-hidden="true"></div>

    <!-- 固定行出现时盖在导航和固定行背后的一份页面背景（星云、星点、暖光与页面本身对齐），照片在固定行下沿收住。
         显示与否、下沿位置由 useReadingPosition 直接写在元素上 -->
    <div ref="coverEl" class="top-cover" aria-hidden="true">
      <div class="sky-band-stars"></div>
    </div>

    <!-- 工具栏滚出屏幕后固定在右上角的三个图标 -->
    <GalleryQuickActions :show="toolbarAway" :filter-open="floating" :filter-count="activeDimCount"
      :select-mode="selectMode" :select-disabled="displayPhotos.length === 0" :sort-ascending="sortAscending" :trash-count="trash.count"
      @filter="toggleFloatingFilter" @select="toggleSelectMode" @sort="toggleSortOrder" />

    <!-- 当前月标题滚出去后固定在导航下面的一行 -->
    <GalleryPinnedHeader :position="position" :groups="groupedPhotos" :is-collapsed="isCollapsed"
      :select-mode="selectMode" :day-select-state="daySelectState" @toggle="togglePinned" @select-day="selectDay" />

    <!-- 就地展开的筛选条挂在这里（main 自成层叠上下文，里面的元素盖不过顶栏） -->
    <div ref="floatHost"></div>

    <main>
      <!-- 布局容器：窄屏下只是一层不影响布局的块；左侧空白足够宽时变成网格，侧栏放在照片列左边的空白里 -->
      <div class="gallery-layout" :class="{ wide: showSidebar }">
        <!-- 头部：工具栏、热力图、错误与空状态。窄屏下是不产生盒子的透传容器；宽屏下占网格中列，位置与原来完全一致 -->
        <div class="gallery-head">
          <!-- 工具栏：左侧摘要，右侧筛选、选择、排序与刷新 -->
          <div ref="toolbarRef" class="toolbar">
            <div class="summary">
              <template v-if="hasActiveFilter">
                筛出 <b class="summary-n">{{ displayPhotos.length }}</b> 张<span class="summary-of">共 {{ photos.length }} 张</span>
              </template>
              <template v-else>共 {{ photos.length }} 张</template>
            </div>
            <div class="actions">
              <!-- 筛选按钮：展开/收起筛选栏；收起时若有条件，显示条件个数 -->
              <button
                type="button"
                class="pill"
                :class="{ active: barOpen }"
                :aria-expanded="barOpen"
                :aria-label="filterBtnAria"
                @click="onFilterBtnClick"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
                  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <span>筛选</span>
                <span v-if="activeDimCount && !barOpen" class="filter-dot">{{ activeDimCount }}</span>
              </button>
              <!-- 选择模式：点击照片勾选，底部出现批量加入 / 移出相册的操作条 -->
              <button class="pill" :class="{ active: selectMode }" :disabled="displayPhotos.length === 0"
                v-tooltip="selectMode ? '' : '选择多张照片，批量加入或移出相册'" @click="toggleSelectMode">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
                  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="4" y="4" width="16" height="16" rx="3" />
                  <path v-if="selectMode" d="M8.5 12.3l2.5 2.5 4.5-5" />
                </svg>
                {{ selectMode ? '退出选择' : '选择' }}
              </button>
              <button class="pill" @click="toggleSortOrder">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
                  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path v-if="sortAscending" d="M12 19V5M5 12l7-7 7 7" />
                  <path v-else d="M12 5v14M19 12l-7 7-7-7" />
                </svg>
                {{ sortAscending ? '时间正序' : '时间倒序' }}
              </button>
              <button class="pill" @click="refresh" :disabled="loading">
                <svg class="refresh-icon" :class="{ spinning: loading }" viewBox="0 0 24 24" width="14" height="14"
                  fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                  aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                  <polyline points="21 3 21 9 15 9" />
                </svg>
                {{ loading ? '加载中…' : '刷新' }}
              </button>
              <RouterLink to="/gallery/trash" class="pill trash-pill" v-tooltip.bottom="'垃圾桶'" :aria-label="trash.count ? `垃圾桶，${trash.count} 张` : '垃圾桶'">
                <TrashIcon width="16" height="16" />
                <span v-if="trash.count" class="filter-dot" aria-hidden="true">{{ trash.count }}</span>
              </RouterLink>
            </div>
          </div>

          <!-- 筛选栏（复用一句话条件组件 + 搜索建议）。滚下去后从固定图标打开时，同一个实例浮到顶部，
               原位置按原高度占着，照片不移动 -->
          <div class="filter-slot" :style="floating && reservedHeight ? { height: `${reservedHeight}px`, marginBottom: '14px' } : undefined">
            <Teleport :to="floatHost ?? 'body'" :disabled="!floating">
              <div v-if="barOpen || floating" ref="filterWrapRef" :class="{ 'filter-float': floating }">
                <GalleryFilterBar
                  ref="filterBarRef"
                  :filter="activeFilter"
                  :facets="facets"
                  :facets-loading="facetsLoading"
                  :facets-error="facetsError"
                  @change="onFilterChange"
                  @clear="clearFilter"
                  @close="closeFilterBar"
                  @save-album="createOpen = true"
                  @request-facets="ensureFacets(0)"
                />
              </div>
            </Teleport>
          </div>

          <!-- 拍摄热力图 -->
          <PhotoHeatmap :groups="groupedPhotos" />

          <div v-if="error" class="error">{{ error }}</div>
          <div v-else-if="filterError" class="error">{{ filterError }}</div>

          <!-- 空状态：图库空 vs 筛选后 0 张（含放宽建议） -->
          <GalleryEmptyState v-if="!loading && !error && photos.length === 0" />
          <div v-else-if="showZeroResult" class="zero">
            <template v-if="zeroAdvice.kind === 'stale'">
              <p class="zero-line">没有符合条件的照片。</p>
              <p class="zero-line">{{ zeroAdvice.namesText }} 在图库里已经没有照片，可能已删除或移出图库。</p>
              <div class="zero-row">
                <button type="button" class="pill" @click="onDropStale">去掉{{ zeroAdvice.namesText }}</button>
                <button type="button" class="pill ghost" @click="clearFilter">清空条件</button>
              </div>
            </template>
            <template v-else-if="zeroAdvice.kind === 'one'">
              <p class="zero-line">没有符合条件的照片。去掉下面任意一项就有：</p>
              <div class="zero-row">
                <button
                  v-for="item in zeroAdvice.items"
                  :key="item.dim + (item.value ?? '')"
                  type="button"
                  class="pill"
                  @click="onDropDim(item.dim, item.value)"
                >
                  去掉「{{ item.label }}」<span class="zero-n">{{ item.count }} 张</span>
                </button>
              </div>
              <div class="zero-row">
                <button type="button" class="pill ghost" @click="clearFilter">清空条件</button>
              </div>
            </template>
            <template v-else-if="zeroAdvice.kind === 'two'">
              <p class="zero-line">没有符合条件的照片，去掉任何一项也还是 0 张。</p>
              <p class="zero-line">同时去掉两项才有：</p>
              <div class="zero-row">
                <button
                  v-for="item in zeroAdvice.items"
                  :key="item.labels.join('+')"
                  type="button"
                  class="pill"
                  @click="onDropDims(item.dims, item.values)"
                >
                  去掉「{{ item.labels[0] }}」和「{{ item.labels[1] }}」<span class="zero-n">{{ item.count }} 张</span>
                </button>
              </div>
              <div class="zero-row">
                <button type="button" class="pill ghost" @click="clearFilter">清空条件</button>
              </div>
            </template>
            <template v-else>
              <p class="zero-line">没有符合条件的照片，去掉其中两项也还是没有。</p>
              <div class="zero-row">
                <button type="button" class="pill ghost" @click="clearFilter">清空条件</button>
              </div>
            </template>
          </div>
        </div>

        <!-- 宽屏侧栏：当前浏览月份的概览；左侧空白放不下时不挂载，也就不会创建地图。
             与照片流同处网格的第二行，所以顶部与第一个年份标题对齐，向下滚动时吸附在顶栏下方 -->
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
            <template v-for="yearGroup in groupedPhotos" :key="yearGroup.year">
              <!-- 年份标题 -->
              <DateGroupHeader :id="`year-${yearGroup.year}`" :label="yearGroup.label" :count="yearGroup.photoCount"
                level="year" :collapsed="isCollapsed(`year-${yearGroup.year}`)"
                @toggle="toggleCollapse(`year-${yearGroup.year}`)" />

              <template v-if="!isCollapsed(`year-${yearGroup.year}`)">
                <template v-for="monthGroup in yearGroup.months" :key="monthGroup.fullMonth">
                  <!-- 月份标题 -->
                  <DateGroupHeader :id="`month-${monthGroup.fullMonth}`" :label="monthGroup.label"
                    :count="monthGroup.photoCount" level="month" :collapsed="isCollapsed(`month-${monthGroup.fullMonth}`)"
                    @toggle="toggleCollapse(`month-${monthGroup.fullMonth}`)" />

                  <template v-if="!isCollapsed(`month-${monthGroup.fullMonth}`)">
                    <template v-for="item in monthLayouts.get(monthGroup.fullMonth) ?? []" :key="itemKey(item)">
                      <!-- 单独成组的一天：日期标题 + 瀑布流 -->
                      <template v-if="item.kind === 'day'">
                        <DateGroupHeader :id="`day-${item.day.fullDate}`" :label="`${item.day.date}日`"
                          :photos="item.day.photos" :count="item.day.photos.length" level="day" :collapsed="isCollapsed(`day-${item.day.fullDate}`)"
                          :select-mode="selectMode" :select-state="daySelectState(item.day)"
                          @toggle="toggleCollapse(`day-${item.day.fullDate}`)" @select-day="selectDay(item.day)" />

                        <PhotoGroup :cards="item.day.cards" :collapsed="isCollapsed(`day-${item.day.fullDate}`)"
                          :select-mode="selectMode" :selected-keys="selectMode ? selected : EMPTY_KEYS"
                          @open="viewerPhotoId = $event.id" @select="onCardSelect" @menu="openCardMenu" />
                      </template>

                      <!-- 并排行：若干小日期共用一行，不可单独折叠（忽略这些日期的折叠状态） -->
                      <PhotoGroup v-else :packed-days="item.days" :collapsed="false"
                        :select-mode="selectMode" :selected-keys="selectMode ? selected : EMPTY_KEYS"
                        @open="viewerPhotoId = $event.id" @select="onCardSelect" @select-day="selectDay"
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
    <TimelineNav :groups="groupedPhotos" />

    <!-- 选择模式的批量操作条 -->
    <Transition name="sel-bar">
      <div v-if="selectMode" class="sel-bar" role="toolbar" aria-label="批量操作">
        <!-- 张数与全选按钮的文字叠放一份隐藏的最长写法占位，数字或文字变化时操作条不左右移动 -->
        <span class="sel-count sel-fixed">
          <span class="sel-ghost" aria-hidden="true">已选 {{ photos.length }} 张</span>
          <span>已选 {{ selectedPhotoIds.length }} 张</span>
        </span>
        <button class="pill" :disabled="!cardPhotoIds.size" @click="toggleSelectAll">
          <span class="sel-fixed">
            <span class="sel-ghost" aria-hidden="true">取消全选</span>
            <span>{{ allSelected ? '取消全选' : '全选' }}</span>
          </span>
        </button>
        <div class="sel-anchor">
          <button class="pill" :class="{ active: picker === 'add' }" :disabled="!selectedPhotoIds.length"
            @click="togglePicker('add')">加入相册…</button>
          <AlbumPicker v-if="picker === 'add'" mode="add" variant="gallery" placement="up" align="left"
            :photo-ids="selectedPhotoIds" @close="picker = null" @notice="notify" />
        </div>
        <div class="sel-anchor">
          <button class="pill" :class="{ active: picker === 'remove' }" :disabled="!selectedPhotoIds.length"
            @click="togglePicker('remove')">移出相册…</button>
          <AlbumPicker v-if="picker === 'remove'" mode="remove" variant="gallery" placement="up" align="left"
            :photo-ids="selectedPhotoIds" @close="picker = null" @notice="notify" />
        </div>
        <button class="pill" @click="exitSelectMode">取消</button>
      </div>
    </Transition>
    <AlbumToast :notice="notice" variant="gallery" />

    <!-- 卡片右键菜单，以及从菜单里打开的选相册浮层 -->
    <AlbumMenu v-if="cardMenu" :key="cardMenu.id" :items="cardMenu.items" :x="cardMenu.x" :y="cardMenu.y"
      label="照片菜单" @select="onCardMenuSelect" @close="cardMenu = null" />
    <PointAlbumPicker v-if="pointPicker" :key="pointPicker.id" :x="pointPicker.x" :y="pointPicker.y"
      :photo-ids="pointPicker.ids" @close="pointPicker = null" @notice="notify" />

    <!-- 页内照片查看器 -->
    <PhotoViewer v-model:photo-id="viewerPhotoId" :photos="orderedPhotos" group-sequences @exit="onViewerExit" />

    <!-- 存成相册对话框（复用新建相册弹窗，带入当前条件） -->
    <AlbumCreateDialog v-if="createOpen" :initial-filter="activeFilter" @close="createOpen = false" @done="onAlbumCreated" />

    <!-- 入场光圈转场 -->
    <ApertureIntro v-if="playIris" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, computed, ref, shallowRef, watch, nextTick } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { usePhotosStore, type Photo } from '../stores/photos'
import { useTrashStore } from '../stores/trash'
import TrashIcon from '../components/trash/TrashIcon.vue'
import { useColorMode } from '../composables/colorMode'
import { groupPhotosByDate, type MonthGroup } from '../utils/groupPhotosByDate'
import PageTopBar from '../components/PageTopBar.vue'
import DateGroupHeader from '../components/gallery/DateGroupHeader.vue'
import GalleryFilterBar from '../components/gallery/GalleryFilterBar.vue'
import PhotoGroup from '../components/gallery/PhotoGroup.vue'
import {
  gridWidth, columnCount, packSmallDays, registerGroupEl, unregisterGroupEl,
  type MonthItem,
} from '../components/gallery/groupMetrics'
import PhotoHeatmap from '../components/gallery/PhotoHeatmap.vue'
import GalleryEmptyState from '../components/gallery/GalleryEmptyState.vue'
import TimelineNav from '../components/gallery/TimelineNav.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import MonthSidebar from '../components/gallery/MonthSidebar.vue'
import { useReadingPosition } from '../components/gallery/useReadingPosition'
import GalleryPinnedHeader from '../components/gallery/GalleryPinnedHeader.vue'
import ApertureIntro from '../components/gallery/ApertureIntro.vue'
import { hasIrisPlayed, markIrisPlayed } from '../composables/irisTransition'
import AlbumCreateDialog from '../components/album/AlbumCreateDialog.vue'
import AlbumPicker from '../components/album/AlbumPicker.vue'
import AlbumToast from '../components/album/AlbumToast.vue'
import AlbumMenu, { type AlbumMenuItem } from '../components/album/AlbumMenu.vue'
import PointAlbumPicker from '../components/gallery/PointAlbumPicker.vue'
import GalleryQuickActions from '../components/gallery/GalleryQuickActions.vue'
import { useToolbarAway } from '../components/gallery/useToolbarAway'
import { useNavStyle } from '../composables/navStyle'
import type { AlbumSummary } from '../utils/albumsApi'
import { useNotice } from '../composables/useNotice'
import { isAllSelected, reselect, toggleAllSelected } from '../utils/gallerySelection'
import type { DayGroup } from '../utils/groupPhotosByDate'
import { useViewerExit } from '../composables/viewerExit'
import { useMotion } from '../composables/motion'
import { predecodeThumbHashes } from '../utils/thumbhash'
import { DIM_ORDER, cleanFilter, filterSignature, hasDim, isFilterEmpty, removeCondition } from '../utils/filterSummary'
import { decodeFilterQuery, mergeFilterIntoQuery } from '../utils/galleryFilterUrl'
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
const photos = computed(() => store.items)
const loading = computed(() => store.loading)
const error = computed(() => store.error)
const { value: currentMode } = useColorMode()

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
const initialFilter = decodeFilterQuery(route.query)
const activeFilter = ref<PhotoFilter>(initialFilter)
const barOpen = ref(!isFilterEmpty(initialFilter))
const filterBarRef = ref<InstanceType<typeof GalleryFilterBar> | null>(null)
const createOpen = ref(false)

const hasActiveFilter = computed(() => !isFilterEmpty(activeFilter.value))
const activeDimCount = computed(() => DIM_ORDER.filter((d) => hasDim(activeFilter.value, d)).length)
const filterBtnAria = computed(() =>
  activeDimCount.value && !barOpen.value
    ? `筛选，已设 ${activeDimCount.value} 项条件`
    : barOpen.value
      ? '收起筛选'
      : '筛选',
)

// 服务端匹配的照片 id（条件判断严格交给服务端 PhotoFilter）
const matchedIds = shallowRef<Set<string> | null>(null)
const filterError = ref('')
const filterLoading = ref(false)
let queryTimer: number | null = null
let queryCtrl: AbortController | null = null

const facets = shallowRef<AlbumFacetsResult | null>(null)
const facetsLoading = ref(false)
const facetsError = ref('')
let facetsTimer: number | null = null
let facetsCtrl: AbortController | null = null
let urlTimer: number | null = null

// 无条件时直接透传 store.items（零开销，与原画廊性能完全一致）
const displayPhotos = computed(() => {
  if (!hasActiveFilter.value) return photos.value
  const ids = matchedIds.value
  if (!ids) return []
  return photos.value.filter((p) => ids.has(p.id))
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
    displayPhotos.value.length === 0,
)

const zeroAdvice = computed(() => computeZeroAdvice(activeFilter.value, facets.value))

function scheduleQuery(delay = 120) {
  if (queryTimer != null) clearTimeout(queryTimer)
  if (!hasActiveFilter.value) {
    queryCtrl?.abort()
    queryCtrl = null
    matchedIds.value = null
    filterError.value = ''
    filterLoading.value = false
    return
  }
  filterError.value = ''
  filterLoading.value = true
  queryTimer = window.setTimeout(async () => {
    queryTimer = null
    queryCtrl?.abort()
    const mine = (queryCtrl = new AbortController())
    try {
      const r = await queryPhotoIds(cleanFilter(activeFilter.value), mine.signal)
      if (mine !== queryCtrl) return
      matchedIds.value = new Set(r.ids)
      filterLoading.value = false
    } catch (e: any) {
      if (mine !== queryCtrl || e?.name === 'AbortError') return
      filterError.value = e?.message || '筛选失败'
      filterLoading.value = false
    }
  }, delay)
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
      facetsError.value = e?.message || '读取可选条件失败'
      facetsLoading.value = false
    }
  }, delay)
}

function syncUrl(immediate = false) {
  if (urlTimer != null) clearTimeout(urlTimer)
  const run = () => {
    urlTimer = null
    const targetSig = filterSignature(activeFilter.value)
    const curSig = filterSignature(decodeFilterQuery(route.query))
    if (targetSig === curSig) return
    const nextQuery = mergeFilterIntoQuery(route.query, activeFilter.value)
    void router.push({ path: route.path, query: nextQuery })
  }
  if (immediate) run()
  else urlTimer = window.setTimeout(run, 150)
}

function onFilterChange(next: PhotoFilter) {
  const cleaned = cleanFilter(next)
  activeFilter.value = cleaned
  if (!isFilterEmpty(cleaned)) barOpen.value = true
  scheduleQuery(120)
  ensureFacets(150)
  syncUrl(false)
}

function clearFilter() {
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

// ---- 滚下去以后：工具栏缩成固定图标，筛选条就地展开 ----
const { navStyle } = useNavStyle()
const toolbarRef = ref<HTMLElement | null>(null)
const { toolbarAway, scrolled } = useToolbarAway(toolbarRef)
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
    if (!hasActiveFilter.value && !reservedHeight.value) barOpen.value = false
    floating.value = false
  })
}

// 工具栏回到屏幕里：浮着的筛选条归位
watch(toolbarAway, (away) => {
  if (away || !floating.value) return
  if (!hasActiveFilter.value && !reservedHeight.value) barOpen.value = false
  floating.value = false
})

function onFilterBtnClick() {
  if (barOpen.value && !hasActiveFilter.value) {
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
  notify(`已创建相册「${album.name}」`)
}

// 浏览器前进 / 后退时同步网址里的条件
watch(
  () => route.query,
  (q) => {
    if (route.path !== '/gallery') return
    const decoded = decodeFilterQuery(q)
    if (filterSignature(decoded) === filterSignature(activeFilter.value)) return
    activeFilter.value = decoded
    if (!isFilterEmpty(decoded)) barOpen.value = true
    scheduleQuery(0)
    if (barOpen.value) ensureFacets(0)
  },
)

// 顶栏所需的主题与语言：主题跟随全局日夜模式，语言在画廊无意义（隐藏按钮）
const mapTheme = computed<'day' | 'night'>(() => (currentMode.value === 'dark' ? 'night' : 'day'))
const lang = ref<'zh' | 'en'>('zh')

// 排序方向状态（false = 倒序，true = 正序）
const sortAscending = ref(false)

function toggleSortOrder() {
  sortAscending.value = !sortAscending.value
}

// 将当前展示的照片（无筛选时为全量）按日期分组
const groupedPhotos = computed(() => groupPhotosByDate(displayPhotos.value, sortAscending.value))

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
onUnmounted(() => {
  if (probeRef.value) unregisterGroupEl(probeRef.value)
})

// 查看器按画廊当前的显示顺序前后切换：一组连拍 / 包围曝光展开成它的全部成员，紧跟在封面卡片的位置上，
// 成员的先后与画廊的正序 / 倒序一致。这样在组内先逐张切换，走到组的两端再切到相邻的卡片
const orderedPhotos = computed(() =>
  groupedPhotos.value.flatMap((y) =>
    y.months.flatMap((m) =>
      m.days.flatMap((d) =>
        d.cards.flatMap((c) =>
          c.seq ? (sortAscending.value ? c.seq.members : [...c.seq.members].reverse()) : [c.photo]
        )
      )
    )
  )
)
const viewerPhotoId = ref<string | null>(null)

// 照片数据变了（成片标记、地名、成片文件夹等，本窗口或别处改的）：按最新结果刷新筛选和可选项计数。
// 看图期间不刷，免得当前这张从列表里消失，关掉查看器时再刷
let seenVersion = store.version
watch([viewerPhotoId, () => store.version], async ([id]) => {
  if (id !== null || seenVersion === store.version) return
  seenVersion = store.version
  if (facets.value) ensureFacets(0)
  if (!hasActiveFilter.value) return
  queryCtrl?.abort()
  const mine = (queryCtrl = new AbortController())
  try {
    const r = await queryPhotoIds(cleanFilter(activeFilter.value), mine.signal)
    if (mine !== queryCtrl) return
    const picked = selectedPhotoIds.value
    matchedIds.value = new Set(r.ids)
    filterError.value = ''
    filterLoading.value = false
    // 不再符合条件的照片从选中里去掉
    if (selected.value.size) selected.value = reselect(cardPhotoIds.value, picked)
  } catch (e: any) {
    if (mine === queryCtrl && e?.name !== 'AbortError') filterError.value = e?.message || '筛选失败'
  }
})

// ---- 退出看图：按设置把最后看的那张（连拍组则是它所在的卡片）滚到视口中央，或停在原处 ----
const { galleryExitBehavior } = useViewerExit()
const { isLow } = useMotion()

// 照片 id → 它所在的卡片（以封面 id 为键）与年 / 月 / 日锚点
const photoPlace = computed(() => {
  const map = new Map<string, { card: string; anchors: string[] }>()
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

async function onViewerExit(lastId: string) {
  if (galleryExitBehavior.value !== 'follow') return
  const place = photoPlace.value.get(lastId)
  if (!place) return
  await nextTick() // 等查看器开始淡出（页面滚动此时仍锁着，视口被冻结时程序里的 scrollTo 照常生效）
  let card = findCard(place.card)
  if (!card) {
    // 卡片所在的分组离视口太远还没挂载：先跳到那一天（查看器正在淡出，盖住这一跳），等分组挂载
    const anchor = place.anchors.map((id) => document.getElementById(id)).find((el): el is HTMLElement => !!el)
    if (!anchor) return
    const top = window.scrollY + anchor.getBoundingClientRect().top - window.innerHeight / 3
    window.scrollTo({ top: Math.max(0, top), behavior: 'instant' as ScrollBehavior })
    for (let i = 0; i < 12 && !card; i++) {
      await nextFrame()
      card = findCard(place.card)
    }
    // 那一天被折叠了：停在日期标题处
    if (!card) return
  }
  centerOn(card)
}

// ---- 选择模式：批量加入 / 移出相册 ----
// 选择以「卡片」为单位，键是卡片封面照片的 id：一组连拍 / 包围曝光是一张卡片，选中它就选中全部成员
const selectMode = ref(false)
const selected = ref<ReadonlySet<string>>(new Set())
const EMPTY_KEYS: ReadonlySet<string> = new Set()
const picker = ref<'add' | 'remove' | null>(null)
const { notice, notify } = useNotice()
// Shift+点击的起点：上一次点击的卡片
let anchorKey: string | null = null

// 卡片键 → 它代表的全部照片 id
const cardPhotoIds = computed(() => {
  const map = new Map<string, string[]>()
  for (const y of groupedPhotos.value)
    for (const m of y.months)
      for (const d of m.days)
        for (const c of d.cards) map.set(c.photo.id, c.seq ? c.seq.members.map((p) => p.id) : [c.photo.id])
  return map
})

// 当前显示出来的卡片键，按显示顺序：折叠的年 / 月 / 日不算（并排行里的日期不能折叠，始终显示）。Shift+点击按它取范围
const visibleCardKeys = computed(() => {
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
  const next = new Set(selected.value)
  const order = visibleCardKeys.value
  const from = shift && anchorKey ? order.indexOf(anchorKey) : -1
  const to = order.indexOf(key)
  if (from >= 0 && to >= 0) {
    // Shift+点击：把起点与这张之间（含两端）全部选上
    const [a, b] = from <= to ? [from, to] : [to, from]
    for (let i = a; i <= b; i++) next.add(order[i])
  } else if (next.has(key)) {
    next.delete(key)
  } else {
    next.add(key)
  }
  selected.value = next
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
  const items: AlbumMenuItem[] = isSelected && selected.value.size > 1
    ? [
        { key: 'add-selected', label: '加入相册…' },
        { key: 'clear-selected', label: '取消选择' },
      ]
    : [
        { key: 'open', label: '打开' },
        { key: 'select', label: isSelected ? '取消选择' : '选择' },
        { key: 'add', label: '加入相册…' },
        { key: 'portfolio', label: photo.isFinal ? '取消成片' : '标为成片' },
      ]
  picker.value = null
  pointPicker.value = null
  cardMenu.value = { id: ++popupSeq, x, y, photo, items }
}

function onCardMenuSelect(key: string) {
  const menu = cardMenu.value
  if (!menu) return
  cardMenu.value = null
  const { photo, x, y } = menu
  if (key === 'open') viewerPhotoId.value = photo.id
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
    notify(on ? '已取消成片' : '已标为成片')
  } catch {
    notify(on ? '取消成片失败' : '标为成片失败', true)
  }
}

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
  if (e.key !== 'Escape' || viewerWasOpen || createOpen.value) return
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
  if (barOpen.value) {
    filterBarRef.value?.handleGlobalEsc()
  }
}
onMounted(() => {
  window.addEventListener('keydown', noteViewerOpen, true)
  window.addEventListener('keydown', onSelectKeydown)
})
onUnmounted(() => {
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

// ---- 固定行 ----
// 在固定行里折叠 / 展开：停在原标题处。月标题停在固定行的位置（由固定行代表它），日标题停在固定行下面
async function togglePinned(level: 'month' | 'day', key: string, byKeyboard: boolean) {
  const id = `${level}-${key}`
  const root = document.documentElement
  root.style.overflowAnchor = 'none' // 落点由下面决定，不让浏览器的滚动锚定插手
  toggleCollapse(id)
  await nextTick()
  const header = document.getElementById(id)
  if (header) {
    const target = level === 'month' ? position.pinTop() : position.pinBottom()
    window.scrollBy({ top: header.getBoundingClientRect().top - target, behavior: 'instant' as ScrollBehavior })
    // 折叠这一天后固定行换成前一天，键盘焦点跟到原标题上，才能原地再展开
    if (byKeyboard && level === 'day') header.focus({ preventScroll: true })
  }
  await nextFrame()
  root.style.overflowAnchor = ''
}

// ---- 宽屏月份侧栏 ----
// 侧栏只放在照片列左边的空白里，照片列的位置与宽度完全不变。
// 空白宽度 G = (视口宽 − main 左右留白 − 照片列宽) / 2；侧栏贴着照片列，中间隔一个间距，
// 所以可用宽度是 G − 间距。可用宽度不足最小宽度时不挂载（也就不会创建地图）。
// 这几个常量要与下方 CSS 里的 1400px / 24px 保持一致
const COLUMN_MAX = 1400
const MAIN_PAD_X = 24 + 72
const SIDEBAR_GAP = 24
const SIDEBAR_MIN = 240
const SIDEBAR_THRESHOLD = MAIN_PAD_X + COLUMN_MAX + 2 * (SIDEBAR_GAP + SIDEBAR_MIN)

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
  isWide.value && (displayPhotos.value.length > 0 || (awaitingFirstMatch.value && !!shown)))

// 当前读到的位置（固定行的月 / 日、侧栏的当前月份与日期）：由滚动位置判定；数据、折叠、并排布局变化后重新判定
const position = useReadingPosition(groupedPhotos, [collapsedIds, monthLayouts, gridReady])
const browsingMonthKey = position.browsingMonth
const coverEl = position.cover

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

async function refresh() {
  await store.fetchAll()
  if (hasActiveFilter.value) scheduleQuery(0)
  if (barOpen.value || floating.value || hasActiveFilter.value) ensureFacets(0)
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

<style scoped>
/* 画廊主题变量（日间默认，夜间在下方覆盖），子组件通过继承使用 */
.gallery-page {
  /* 全局 body 是系统字体；整页默认楷体，子元素未写字体时继承这里，显式写了字体的（如数据字体）不受影响 */
  font-family: var(--font-kaiti);
  --g-bg: #faf7f0;
  --g-bg-image: radial-gradient(ellipse at 15% 0%, rgba(168, 129, 42, 0.08), transparent 55%),
    radial-gradient(ellipse at 90% 100%, rgba(168, 129, 42, 0.06), transparent 50%);
  --g-surface: rgba(120, 95, 40, 0.07);
  --g-panel: rgba(255, 252, 245, 0.78);
  --g-panel-solid: #fffdf8;
  /* 浮层（选择模式操作条、选相册弹层、操作提示）：半透明毛玻璃 */
  --g-float-bg: rgba(255, 253, 248, 0.9);
  --g-float-border: rgba(120, 95, 40, 0.16);
  --g-float-hover: rgba(120, 95, 40, 0.07);
  --g-bar-bg: rgba(250, 247, 240, 0.78);
  --g-bar-bg-solid: rgba(250, 247, 240, 0.97);
  --g-text: #3a3225;
  --g-text-muted: #8a7d66;
  --g-accent: #a8812a;
  --g-month: #4f6680;
  --g-border: rgba(120, 95, 40, 0.16);
  --g-shadow: 0 2px 10px rgba(90, 70, 30, 0.14);
  --g-shadow-hover: 0 12px 28px rgba(90, 70, 30, 0.28);
  --g-dot-glow: none;
  --g-stars-opacity: 0;
  --g-nebula-opacity: 0;

  /* 供复用的 FilterSentence 与新建相册对话框使用 */
  --p-bg: var(--g-panel-solid);
  --p-text: var(--g-text);
  --p-muted: var(--g-text-muted);
  --p-line: var(--g-border);

  position: relative;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  background-color: var(--g-bg);
  background-image: var(--g-bg-image);
  color: var(--g-text);
  transition: background-color 0.4s ease, color 0.4s ease;

  /* 固定行的位置与高度；标题跳转落点（--pin-scroll-margin）跟着它，让目标停在固定行下面 */
  --pin-top: 80px;
  --pin-h: 44px;
  --pin-right-space: 0px;
  --pin-scroll-margin: calc(var(--pin-top) + var(--pin-h) + 4px);
}

:global(.dark .gallery-page) {
  /* 深空：近黑深蓝底；星云/暗角在固定层 ::after 上（背景图在超长页面上会被拉伸而不可见） */
  --g-bg: #05070f;
  --g-bg-image: none;
  --g-surface: rgba(150, 170, 255, 0.05);
  --g-panel: rgba(10, 15, 34, 0.74);
  --g-panel-solid: #0c1226;
  /* 浮层夜间用中性的深灰毛玻璃（与查看器里的弹层一致），不用深蓝 */
  --g-float-bg: rgba(22, 22, 28, 0.88);
  --g-float-border: rgba(255, 255, 255, 0.12);
  --g-float-hover: rgba(255, 255, 255, 0.07);
  --g-bar-bg: rgba(5, 7, 15, 0.62);
  --g-bar-bg-solid: rgba(5, 7, 15, 0.97);
  --g-text: #e6e9f5;
  --g-text-muted: #8d97b8;
  --g-accent: #f0e68c;
  --g-month: #b4c3ea;
  --g-border: rgba(150, 170, 255, 0.12);
  --g-shadow: 0 2px 12px rgba(0, 0, 0, 0.6);
  --g-shadow-hover: 0 12px 30px rgba(0, 0, 0, 0.8);
  --g-dot-glow: 0 0 8px rgba(240, 230, 140, 0.8);
  --g-stars-opacity: 1;
  --g-nebula-opacity: 1;
}

/* 夜间星云与暗角：固定在视口，位于星点和内容之下，不拦截指针 */
.gallery-page::after,
.top-cover::after {
  content: '';
  position: fixed;
  inset: 0;
  right: var(--scroll-lock-w, 0px); /* 查看器锁定滚动期间让出滚动条的宽度，见 useScrollLock */
  z-index: 0;
  pointer-events: none;
  opacity: var(--g-nebula-opacity);
  transition: opacity 0.4s ease;
  background:
    radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0, 0, 0, 0.45) 100%),
    radial-gradient(ellipse at 15% 10%, rgba(48, 62, 140, 0.22), transparent 60%),
    radial-gradient(ellipse at 85% 90%, rgba(90, 50, 130, 0.14), transparent 55%),
    radial-gradient(ellipse at 50% 50%, rgba(240, 230, 140, 0.03), transparent 60%);
}

/* ===== 夜空背景「银河」（html[data-night-sky='milkyway']）：仅夜间可见，替换星云 ===== */
/* 可调参数：角度、带宽、亮度都在这里（变量继承给 ::after 与 .sky-band-stars） */
:global(html[data-night-sky='milkyway'] .gallery-page) {
  --mw-angle: 158deg;      /* 光带法线方向角：光带从左下(0,85%)斜向右上(100%,15%) */
  --mw-spread: 18%;        /* 光带半宽（沿法线方向，占渐变线长度） */
  --mw-core: 0.08;         /* 光带中心亮度（alpha） */
  --mw-core2: 0.04;        /* 更窄内核额外亮度（alpha） */
  --mw-inner: 5%;          /* 内核半宽 */
}

:global(html[data-night-sky='milkyway'] .gallery-page::after),
:global(html[data-night-sky='milkyway'] .gallery-page .top-cover::after) {
  background:
    /* 抗色带噪点（约 4%，160px 平铺） */
    url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='100%' height='100%' filter='url(%23n)' opacity='.04'/></svg>") 0 0 / 160px 160px,
    /* 暗角 */
    radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0, 0, 0, 0.45) 100%),
    /* 沿光带的椭圆光斑（≤ .06），银心处略带暖色 */
    radial-gradient(ellipse 26% 11% at 20% 71%, rgba(170, 185, 235, 0.04), transparent),
    radial-gradient(ellipse 22% 9% at 40% 57%, rgba(190, 200, 245, 0.05), transparent),
    radial-gradient(ellipse 20% 10% at 56% 46%, rgba(255, 224, 170, 0.06), transparent),
    radial-gradient(ellipse 24% 9% at 76% 31%, rgba(175, 190, 240, 0.045), transparent),
    radial-gradient(ellipse 16% 7% at 92% 21%, rgba(170, 180, 230, 0.03), transparent),
    /* 更窄更亮的内核 */
    linear-gradient(var(--mw-angle), transparent calc(50% - var(--mw-inner)), rgba(190, 200, 240, var(--mw-core2)) 50%, transparent calc(50% + var(--mw-inner))),
    /* 光带主体 */
    linear-gradient(var(--mw-angle),
      transparent calc(50% - var(--mw-spread)),
      rgba(170, 180, 230, calc(var(--mw-core) * 0.45)) calc(50% - var(--mw-spread) * 0.5),
      rgba(170, 180, 230, var(--mw-core)) 50%,
      rgba(170, 180, 230, calc(var(--mw-core) * 0.45)) calc(50% + var(--mw-spread) * 0.5),
      transparent calc(50% + var(--mw-spread)));
}

/* 沿光带更密的星点 + 暗尘带：蒙版限定在光带内，位于内容之下、星点层之上 */
.sky-band-stars {
  display: none;
}

:global(html[data-night-sky='milkyway'] .gallery-page .sky-band-stars) {
  display: block;
  position: fixed;
  inset: 0;
  right: var(--scroll-lock-w, 0px);
  z-index: 1;
  pointer-events: none;
  opacity: var(--g-stars-opacity);
  background-image:
    radial-gradient(1px 1px at 14% 22%, rgba(255, 255, 255, 0.55), transparent),
    radial-gradient(1px 1px at 63% 41%, rgba(210, 220, 255, 0.5), transparent),
    radial-gradient(1.2px 1.2px at 37% 77%, rgba(255, 255, 255, 0.45), transparent),
    radial-gradient(1px 1px at 81% 63%, rgba(255, 235, 200, 0.45), transparent),
    radial-gradient(1px 1px at 49% 9%, rgba(255, 255, 255, 0.4), transparent),
    radial-gradient(1px 1px at 92% 90%, rgba(200, 215, 255, 0.45), transparent),
    radial-gradient(1px 1px at 25% 52%, rgba(255, 255, 255, 0.35), transparent),
    /* 暗尘带：偏离中心线的两条细长条 */
    linear-gradient(var(--mw-angle), transparent 45%, rgba(0, 0, 0, 0.22) 46%, transparent 47.4%),
    linear-gradient(var(--mw-angle), transparent 53.5%, rgba(0, 0, 0, 0.18) 54.5%, transparent 55.6%);
  background-size: 131px 131px, 131px 131px, 131px 131px, 131px 131px, 131px 131px, 131px 131px, 131px 131px, 100% 100%, 100% 100%;
  -webkit-mask-image:
    linear-gradient(var(--mw-angle), transparent calc(50% - var(--mw-spread) * 1.1), #000 calc(50% - var(--mw-spread) * 0.3), #000 calc(50% + var(--mw-spread) * 0.3), transparent calc(50% + var(--mw-spread) * 1.1)),
    radial-gradient(ellipse at 50% 50%, #000 35%, transparent 80%);
  -webkit-mask-composite: source-in;
  mask-image:
    linear-gradient(var(--mw-angle), transparent calc(50% - var(--mw-spread) * 1.1), #000 calc(50% - var(--mw-spread) * 0.3), #000 calc(50% + var(--mw-spread) * 0.3), transparent calc(50% + var(--mw-spread) * 1.1)),
    radial-gradient(ellipse at 50% 50%, #000 35%, transparent 80%);
  mask-composite: intersect;
}

/* 纯 CSS 星点（仅夜间可见），固定在视口中 */
.gallery-page::before,
.top-cover::before {
  content: '';
  position: fixed;
  inset: 0;
  right: var(--scroll-lock-w, 0px);
  z-index: 1;
  pointer-events: none;
  opacity: var(--g-stars-opacity);
  transition: opacity 0.4s ease;
  background-image:
    radial-gradient(1px 1px at 12% 18%, rgba(255, 255, 255, 0.8), transparent),
    radial-gradient(1px 1px at 27% 64%, rgba(255, 255, 255, 0.6), transparent),
    radial-gradient(1.5px 1.5px at 41% 32%, rgba(255, 255, 255, 0.85), transparent),
    radial-gradient(1px 1px at 58% 78%, rgba(255, 255, 255, 0.55), transparent),
    radial-gradient(1px 1px at 66% 14%, rgba(255, 255, 255, 0.7), transparent),
    radial-gradient(1.5px 1.5px at 79% 52%, rgba(240, 230, 140, 0.8), transparent),
    radial-gradient(1px 1px at 91% 83%, rgba(255, 255, 255, 0.6), transparent),
    radial-gradient(1px 1px at 5% 88%, rgba(255, 255, 255, 0.5), transparent),
    radial-gradient(1px 1px at 35% 92%, rgba(255, 255, 255, 0.55), transparent),
    radial-gradient(1px 1px at 96% 30%, rgba(255, 255, 255, 0.65), transparent);
  background-size: 360px 360px;
}

/* 低动效：隐藏星点层以减少合成开销 */
:global(html[data-motion='low'] .gallery-page::before),
:global(html[data-motion='low'] .gallery-page .top-cover::before) {
  display: none;
}

main {
  position: relative;
  z-index: 1;
  flex: 1;
  /* 顶部为固定顶栏留出空间；右侧为时间轴留出空间 */
  padding: 92px 72px 48px 24px;
}

/* 布局容器：窄屏是普通块，头部透传，工具栏 / 热力图 / 照片流的 max-width + margin: auto 与此前完全一致 */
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

/* 网格项内的外边距不会与下一行折叠：普通布局里头部末尾（热力图）的下边距与年份标题的上边距折叠成较大的那个，
   这里去掉头部末尾的下边距，只留年份标题自己的上边距，使照片流的竖直位置与普通布局一致 */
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
  /* 吸附在固定行下方；吸附范围是第二行（整条照片流），滚动全程都在 */
  position: sticky;
  --sidebar-top: calc(var(--pin-top) + var(--pin-h) + 12px);
  top: var(--sidebar-top);
  /* 与年份标题自带的上外边距一致（该外边距在网格项内不会折叠到外面），
     让侧栏顶边对齐第一个年份标题而不是照片流的容器顶边 */
  margin-top: 24px;
}

.toolbar {
  max-width: 1400px;
  margin: 0 auto 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--g-border);
  transition: border-color 0.4s;
}

.summary {
  font-family: var(--font-kaiti);
  font-size: 18px;
  color: var(--g-text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: color 0.4s;
}

.summary-n {
  color: var(--g-text);
  font-weight: 500;
}

.summary-of {
  font-size: 13px;
  margin-left: 8px;
  color: var(--g-text-muted);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

/* 滚下去后顶部导航下面的底色：让导航压在亮照片上也看得清。在照片之上、顶栏（20）之下 */
.top-veil {
  position: fixed;
  top: 0;
  left: 0;
  right: var(--scroll-lock-w, 0px);
  height: 112px;
  z-index: 19;
  pointer-events: none;
  background: linear-gradient(
    var(--g-bg) 30%,
    color-mix(in srgb, var(--g-bg) 92%, transparent) 62%,
    transparent
  );
  opacity: 0;
  transition: opacity 0.2s ease;
}

.top-veil.on {
  opacity: 1;
}

/* 页面背景的复制层：底色、暖光与页面同一套变量，星云和星点与页面层共用下面的规则。排在 .top-veil 之后、盖住它 */
.top-cover {
  position: fixed;
  inset: 0;
  right: var(--scroll-lock-w, 0px);
  z-index: 19;
  visibility: hidden;
  background-color: var(--g-bg);
  background-image: var(--g-bg-image);
  background-repeat: no-repeat;
  transition: background-color 0.4s ease;
}

/* 固定图标与就地筛选条的位置：标尺 / 经典导航在宽屏时右上角是空的，图标放进顶栏那一行；
   胶片条占满整行、窄窗口放不下时，图标放到顶栏下面（右侧让开时间轴） */
.gallery-page {
  --qa-top: 20px;
  --qa-right: 16px;
  /* 就地筛选条在固定行下面 */
  --float-top: 128px;
}

.gallery-page.nav-film {
  --qa-top: 84px;
  --qa-right: 72px;
  --pin-right-space: 132px;
}

@media (max-width: 1100px) {
  .gallery-page.nav-ruler {
    --qa-top: 84px;
    --qa-right: 72px;
    --pin-right-space: 132px;
  }
}

@media (max-width: 720px) {
  .gallery-page.nav-classic {
    --qa-top: 84px;
    --qa-right: 72px;
    --pin-right-space: 132px;
  }
}

/* 很窄时固定行和三个图标并排放不下：固定行移到图标下面 */
@media (max-width: 640px) {
  .gallery-page.nav-film,
  .gallery-page.nav-ruler,
  .gallery-page.nav-classic {
    --pin-top: 124px;
    --pin-right-space: 0px;
    --float-top: 172px;
  }
}

/* 就地展开的筛选条：左右与页面内容对齐，盖在照片上，垫不透明底 */
.filter-float {
  position: fixed;
  top: var(--float-top);
  left: 24px;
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

.filter-dot {
  display: inline-block;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--sg-accent);
  color: var(--g-bg);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--g-border);
  background: var(--g-surface);
  color: var(--g-text);
  /* button 默认不继承字体，需显式指定楷体 */
  font-family: var(--font-kaiti);
  font-size: 15px;
  cursor: pointer;
  transition: background-color 0.2s, border-color 0.2s, color 0.2s, transform 0.15s;
}

.pill:hover:not(:disabled),
.pill.active {
  border-color: var(--g-accent);
  color: var(--g-accent);
}

.pill:active:not(:disabled) {
  transform: scale(0.96);
}

.pill:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 选择模式底部的批量操作条：固定在视口底部居中，高于照片流与时间轴，低于查看器 */
.sel-bar {
  position: fixed;
  /* 居中于“去掉滚动条的视口”：查看器锁定滚动期间滚动条消失，向左补回一半宽度（见 useScrollLock） */
  left: calc(50% - var(--scroll-lock-w, 0px) / 2);
  bottom: 24px;
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 10px;
  /* left: 50% 定位下，收缩宽度默认只能用到视口右半边：按内容取宽，放不下时才换行 */
  width: max-content;
  flex-wrap: wrap;
  justify-content: center;
  max-width: calc(100vw - 32px);
  padding: 8px 14px;
  border: 1px solid var(--g-float-border);
  /* 单行时是胶囊形，窄窗口换行后不会变成椭圆 */
  border-radius: 28px;
  background: var(--g-float-bg);
  backdrop-filter: blur(16px) saturate(1.2);
  box-shadow: var(--g-shadow-hover);
  transform: translateX(-50%);
}

/* 操作条里的按钮跟随浮层配色，不用页面上带蓝调的底色 */
.sel-bar .pill {
  border-color: var(--g-float-border);
  background: var(--g-float-hover);
  white-space: nowrap;
}

.sel-fixed {
  display: inline-grid;
  justify-items: center;
}

.sel-fixed > * {
  grid-area: 1 / 1;
}

.sel-ghost {
  visibility: hidden;
}

.sel-count {
  padding-right: 4px;
  font-family: var(--font-kaiti);
  font-size: 16px;
  color: var(--g-text);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 选择器相对触发按钮定位，所以按钮与选择器共用一个相对定位的容器 */
.sel-anchor {
  position: relative;
}

.sel-bar-enter-active,
.sel-bar-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.sel-bar-enter-from,
.sel-bar-leave-to {
  opacity: 0;
  transform: translate(-50%, 12px);
}

.refresh-icon.spinning {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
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

@media (max-width: 640px) {
  .toolbar {
    flex-wrap: wrap;
  }
}
</style>
