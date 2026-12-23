<template>
  <Teleport to="body">
    <Transition name="pe-fade">
      <div v-if="show" class="settings-dialog pe-overlay" @keydown.stop @pointerdown="onOverlayDown" @click.self="onOverlayClick">
        <div ref="containerRef" class="pe-container" role="dialog" aria-modal="true" aria-label="地点" tabindex="-1">
          <header class="pe-top" :inert="confirmOpen || batchOpen">
            <img v-if="snap?.thumbnailUrl" class="pe-top-thumb" :src="snap.thumbnailUrl" alt="" draggable="false" />
            <div class="pe-top-text">
              <h2 class="pe-top-title">地点</h2>
              <p class="pe-top-sub">{{ subtitle }}</p>
            </div>
            <button type="button" class="pe-close" aria-label="关闭" :disabled="placeSaving"
              @click="tryClose">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div class="pe-main" :inert="confirmOpen || batchOpen">
            <div class="pe-body">
              <!-- 左栏：地点组列表（窄屏折叠成顶部的下拉选择） -->
              <aside class="pe-side">
                <SegmentedControl :model-value="tab" class="pe-filter pe-tabs" aria-label="照片范围" :options="TABS" @change="(t) => requestTab(t)" />
                <select v-if="tab === 'all'" class="pe-select" :value="selectedId ?? ''" aria-label="地点组" :disabled="placeSaving"
                  @change="onSelectChange">
                  <option v-if="selectedId === null" value="" disabled>
                    {{ groupsLoading ? '读取中…' : '没有地点组' }}
                  </option>
                  <optgroup v-for="sec in sectionsAll" :key="sec.key" :label="sec.title">
                    <option v-for="g in sec.items" :key="g.id" :value="g.id">{{ groupName(g) }} · {{ g.photoCount }} 张
                    </option>
                  </optgroup>
                </select>

                <select v-else-if="tab === 'unplaced'" class="pe-select" :value="entry?.id ?? ''" aria-label="没有地点的照片" @change="onEntryChange">
                  <option v-if="!entry" value="" disabled>{{ unplacedLoading ? '读取中…' : '没有未标地点的照片' }}</option>
                  <option v-if="extraEntry" :value="extraEntry.id">当前照片</option>
                  <optgroup v-for="sec in unplacedDays" :key="sec.key" :label="sec.title">
                    <option v-for="g in sec.items" :key="g.id" :value="g.id">{{ clockRange(g.startTime, g.endTime) || '未知时间' }} · {{ g.photoCount }} 张</option>
                  </optgroup>
                </select>
                <select v-else class="pe-select" :value="favoriteId ?? ''" aria-label="常用地点" @change="onFavoriteChange">
                  <option v-if="favoriteId === null" value="" disabled>{{ adding ? '添加' : '没有常用地点' }}</option>
                  <option v-for="f in favorites" :key="f.id" :value="f.id">{{ f.name }} · {{ f.photoCount }} 张</option>
                </select>
                <button v-if="tab === 'unplaced' && batchGroups.length > 1" type="button" class="act-btn pe-side-btn" @click="guard(() => { batchOpen = true })">批量确认</button>
                <button v-if="tab === 'favorites'" type="button" class="act-btn pe-side-btn" @click="guard(startAdding)">添加</button>

                <nav v-if="tab === 'unplaced'" ref="unplacedRef" class="pe-list pe-side-wide" aria-label="没有地点的照片">
                  <p v-if="unplacedLoading && !unplaced.length" class="pe-side-hint">读取中…</p>
                  <p v-else-if="unplacedError" class="pe-side-hint pe-err">{{ unplacedError }}</p>
                  <p v-else-if="!unplaced.length && !extraEntry" class="pe-side-hint">没有未标地点的照片</p>
                  <button v-if="extraEntry" type="button" class="pe-gitem" :class="{ active: entry?.id === extraEntry.id }" @click="requestEntry(extraEntry)">
                    <span class="pe-gthumb"><img v-if="extraEntry.photos[0].thumbnailUrl" :src="extraEntry.photos[0].thumbnailUrl" alt="" draggable="false" /></span>
                    <span class="pe-gtext"><span class="pe-gname">{{ extraEntry.current?.name || UNNAMED_PLACE }}</span><span class="pe-gsub">当前照片</span></span>
                  </button>
                  <div v-for="sec in unplacedDays" :key="sec.key" class="pe-gsec">
                    <div class="pe-gsec-title">{{ sec.title }}</div>
                    <button v-for="g in sec.items" :key="g.id" type="button" class="pe-gitem" :class="{ active: g.id === entry?.id }" :data-gid="g.id"
                      :aria-current="g.id === entry?.id ? 'true' : undefined" @click="requestEntry(g)">
                      <span class="pe-gthumb"><img v-if="g.photos[0].thumbnailUrl" :src="g.photos[0].thumbnailUrl" alt="" loading="lazy" draggable="false" /></span>
                      <span class="pe-gtext">
                        <span class="pe-gname">{{ g.suggestions[0] ? g.suggestions[0].name || UNNAMED_PLACE : '未标地点' }}</span>
                        <span class="pe-gsub">
                          <span>{{ [clockRange(g.startTime, g.endTime), `${g.photoCount} 张`].filter(Boolean).join(' · ') }}</span>
                          <span v-if="g.suggestions.length" class="pe-gtag">推荐</span>
                        </span>
                      </span>
                    </button>
                  </div>
                </nav>

                <nav v-if="tab === 'favorites'" class="pe-list pe-side-wide" aria-label="常用地点">
                  <p v-if="favoritesError" class="pe-side-hint pe-err">{{ favoritesError }}</p>
                  <button v-for="f in favorites" :key="f.id" type="button" class="pe-gitem" :class="{ active: f.id === favoriteId }"
                    :aria-current="f.id === favoriteId ? 'true' : undefined" @click="requestFavorite(f.id)">
                    <span class="pe-gtext"><span class="pe-gname">{{ f.name }}</span><span class="pe-gsub">{{ f.photoCount }} 张</span></span>
                  </button>
                </nav>

                <div v-if="tab === 'all'" class="pe-side-wide">
                  <div class="pe-search-row">
                  <div class="pe-search">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="M20 20l-3.5-3.5" />
                    </svg>
                    <input v-model="search" type="text" placeholder="搜索地名或城市" spellcheck="false"
                      aria-label="搜索地点组" />
                  </div>
                  <select v-model="filter" class="pe-status" aria-label="筛选">
                    <option v-for="o in filterOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
                  </select>
                  </div>

                  <nav ref="listRef" class="pe-list" aria-label="地点组列表">
                    <p v-if="groupsLoading" class="pe-side-hint">读取中…</p>
                    <p v-else-if="groupsError" class="pe-side-hint pe-err">{{ groupsError }}</p>
                    <p v-else-if="!groups.length" class="pe-side-hint">还没有地点组</p>
                    <p v-else-if="!sectionsFiltered.length" class="pe-side-hint">没有符合条件的地点组</p>
                    <template v-else>
                      <div v-for="sec in sectionsFiltered" :key="sec.key" class="pe-gsec">
                        <div class="pe-gsec-title">{{ sec.title }}</div>
                        <button v-for="g in sec.items" :key="g.id" type="button" class="pe-gitem"
                          :class="{ active: g.id === selectedId }" :data-gid="g.id"
                          :aria-current="g.id === selectedId ? 'true' : undefined" @click="requestSelect(g.id)">
                          <span class="pe-gthumb">
                            <img v-if="g.coverThumbnailUrl" :src="g.coverThumbnailUrl" alt="" loading="lazy"
                              draggable="false" />
                          </span>
                          <span class="pe-gtext">
                            <span class="pe-gname" v-tooltip="originalTip(g)">{{ groupName(g) }}</span>
                            <span class="pe-gsub">
                              <span>{{ g.photoCount }} 张</span>
                              <span v-if="g.overrideName" class="pe-gtag">整组</span>
                              <span v-if="g.overrideCount" class="pe-gtag">含单张 {{ g.overrideCount }}</span>
                            </span>
                          </span>
                        </button>
                      </div>
                    </template>
                  </nav>
                </div>
              </aside>

              <PlaceFillPane v-if="tab === 'unplaced' && entry && footerHost" ref="paneRef" :entry="entry" :favorites="favorites" :groups="groups"
                :current-id="snap?.id ?? null" :footer="footerHost" @saved="onFilled" @star="onStar" @cancel="tryClose" />
              <FavoritePlacePane v-if="tab === 'favorites' && footerHost" ref="paneRef" :favorite="favorite" :adding="adding" :groups="groups"
                :select-name="selectName" :footer="footerHost" @saved="onFavoriteSaved" @removed="onFavoriteRemoved" @cancel="tryClose" />

              <!-- 中栏：地名 -->
              <section v-if="tab === 'all'" class="pe-col pe-names">
                <input ref="inputRef" v-model="placeText" class="text-input pe-input" type="text" maxlength="100"
                  placeholder="输入地名" aria-label="地名" spellcheck="false" :disabled="noGroup" @input="typing = true" />

                <div class="pe-cands">
                  <p v-if="placeLoading" class="pe-hint">读取中…</p>
                  <p v-else-if="noGroup" class="pe-hint">没有选中的地点组</p>
                  <template v-else-if="placeGroup">
                    <div v-for="r in nameRows.rows" :key="r.key" class="pe-cand-row">
                      <button type="button" class="pe-cand" :class="{ on: r.name === placeText }" :aria-pressed="r.name === placeText"
                        @click="pickName(r.name)">
                        <span class="pe-cand-name">
                          <svg v-if="r.favorite" class="pe-cand-star" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" role="img" aria-label="常用地点"><path :d="STAR" /></svg>{{ r.name }}<span v-if="r.auto" class="pe-auto-tag">自动</span></span>
                        <span class="pe-cand-meta">{{ r.meta }}</span>
                      </button>
                      <button v-if="!r.favorite" type="button" class="pe-star" :aria-label="`把「${r.name}」设为常用地点`" v-tooltip="'设为常用地点'" @click="starName(r.name)">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path :d="STAR" /></svg>
                      </button>
                    </div>
                    <button v-if="nameRows.more" type="button" class="pe-link pe-more" @click="namesExpanded = true">更多</button>
                    <p v-if="!nameRows.rows.length && !typing" class="pe-hint">暂无候选</p>
                    <p v-if="farFetched && !hasFar" class="pe-hint">附近 3 公里内没有找到知名景点</p>
                    <p v-if="farError" class="pe-hint pe-err">{{ farError }}</p>
                    <button v-if="!farFetched" type="button" class="pe-link pe-more" :disabled="farLoading" @click="fetchFar">
                      {{ farLoading ? '查找中…' : '查找远处的知名景点' }}
                    </button>
                  </template>
                </div>
              </section>

              <!-- 右栏：应用范围 -->
              <section v-if="tab === 'all'" class="pe-col pe-scope">
                <SegmentedControl v-model="placeScope" class="pe-seg" aria-label="修改范围" :options="scopeOptions" />

                <div class="pe-count-row">
                  <span>将修改 {{ targetCount ?? '…' }} 张</span>
                  <span v-if="placeScope === 'photos'" class="pe-pickbar">
                    <button type="button" class="pe-link" @click="pickAll(true)">全选</button>
                    <span aria-hidden="true">·</span>
                    <button type="button" class="pe-link" @click="pickAll(false)">全不选</button>
                  </span>
                </div>

                <div ref="gridWrapRef" class="pe-grid-wrap">
                  <p v-if="placeLoading" class="pe-hint">读取中…</p>
                  <div v-else class="pe-grid" :class="{ pickable: placeScope === 'photos' }">
                    <button v-for="ph in groupPhotos" :key="ph.id" type="button" class="pe-thumb"
                      :class="{ on: isTarget(ph), dim: !isTarget(ph), current: ph.id === snap?.id }"
                      :aria-pressed="placeScope === 'photos' ? isTarget(ph) : undefined"
                      :aria-disabled="placeScope !== 'photos' ? 'true' : undefined"
                      :aria-label="thumbName(ph)" :tabindex="placeScope === 'photos' ? 0 : -1"
                      v-tooltip.bottom="thumbName(ph)" @click="onThumbClick(ph)">
                      <img v-if="ph.thumbnailUrl" :src="ph.thumbnailUrl" alt="" draggable="false" />
                      <span v-if="isTarget(ph)" class="pe-thumb-check" aria-hidden="true">
                        <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor"
                          stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M3.5 8.5l3 3 6-6.5" />
                        </svg>
                      </span>
                      <span v-if="ph.placeOverride" class="pe-thumb-dot" v-tooltip.bottom="'已单独改过地名，选「整组」时不修改'"></span>
                      <span v-if="ph.id === snap?.id" class="pe-thumb-cur">当前</span>
                    </button>
                  </div>
                </div>
                <div ref="allMapHost" class="pe-map"></div>
              </section>
            </div>

            <div ref="footerHost" class="pe-foot-host"></div>
            <div ref="mapHolder" hidden></div>
            <Teleport v-if="mapSeen && mapTarget" :to="mapTarget"><PlaceMap :view="mapSlot.view.value" /></Teleport>

            <template v-if="tab === 'all'">
            <p v-if="placeError" class="pe-error" role="alert">{{ placeError }}</p>

            <footer class="pe-foot">
              <div class="pe-foot-left">
                <span class="pe-auto" v-tooltip.overflow="placeGroup?.autoName ? `自动：${placeGroup.autoName}` : ''">自动：{{ placeGroup?.autoName || '—' }}</span>
                <button type="button" class="pe-link" :disabled="regeoLoading || placeLoading || noGroup"
                  @click="regeocode">
                  {{ regeoLoading ? '获取中…' : '重新获取候选' }}
                </button>
                <span v-if="savedTip" class="pe-saved" role="status">
                  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3.5 8.5l3 3 6-6.5" />
                  </svg>
                  已保存
                </span>
              </div>
              <div class="pe-foot-right">
                <button type="button" class="act-btn quiet" :disabled="placeSaving || noPick || noGroup"
                  @click="savePlace(true)">恢复自动</button>
                <button type="button" class="act-btn quiet" :disabled="placeSaving" @click="tryClose">取消</button>
                <button v-tooltip="saveTip" type="button" class="act-btn primary"
                  :disabled="placeSaving || noGroup" :aria-disabled="saveTip ? 'true' : undefined"
                  :aria-description="saveTip || undefined" @click="savePlace(false)">保存</button>
              </div>
            </footer>
            </template>
          </div>

          <BatchConfirm v-if="batchOpen" :groups="batchGroups" @close="batchOpen = false" @saved="onBatchSaved" />

          <!-- 切换地点组时的未保存修改确认 -->
          <Transition name="pe-fade">
            <div v-if="confirmOpen" class="pe-confirm" @click.self="keepEditing">
              <div class="pe-confirm-panel" role="alertdialog" aria-modal="true" aria-label="有未保存的修改">
                <h3 class="pe-confirm-title">有未保存的修改</h3>
                <p class="pe-confirm-body">切换后将丢失这些修改。</p>
                <div class="pe-confirm-actions">
                  <button type="button" class="act-btn quiet" @click="discardAndSwitch">放弃修改</button>
                  <button ref="keepBtnRef" type="button" class="act-btn primary" @click="keepEditing">继续编辑</button>
                </div>
              </div>
            </div>
          </Transition>
        </div>
      </div>
    </Transition>
    <!-- 放在对话框外：从查看器打开时保存即关闭，撤销仍要能点 -->
    <AlbumToast class="pe-toast" :notice="notice" variant="gallery" />
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, shallowRef, watch, nextTick, onBeforeUnmount } from 'vue'
import { usePhotosStore } from '../../stores/photos'
import type { Photo, PlaceGroup, PlaceGroupPhoto, PlaceGroupSummary, PlaceCandidate } from '../../stores/photos'
import '../settings/settings.css'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import { defaultScopeState, saveBlockedReason, PLACE_SCOPE_OPTIONS as scopeOptions } from './placeScope'
import type { PlaceScope } from './placeScope'
import AlbumToast from '../album/AlbumToast.vue'
import { useNotice } from '../../composables/useNotice'
import { distanceMeters, hasOwnGps, isUnplaced, photoPoint } from '../../utils/photoPoint'
import {
  createFavorite, deleteFavorite, FAVORITE_RADIUS, fetchFavorites, fetchSuggestions, fetchUnplaced, matchFavorites, nearbyFavorites, restoreFill, UNNAMED_PLACE,
  type FavoriteChange, type FavoritePlace, type LatLng, type PlaceChoice, type UnplacedGroup,
} from '../../utils/placesApi'
import BatchConfirm from './place/BatchConfirm.vue'
import FavoritePlacePane from './place/FavoritePlacePane.vue'
import PlaceFillPane, { type FillEntry } from './place/PlaceFillPane.vue'
import PlaceMap from './place/PlaceMap.vue'
import { providePlaceMap, usePlaceMap } from './place/placeMap'
import { clockRange, dayTitle } from './place/placeText'
import { STAR } from './place/star'
import './place/placeDialog.css'

const props = defineProps<{
  show: boolean
  // 从 PhotoViewer 打开时传入当前照片：默认选中它所在的组；从菜单打开时不传
  photo?: Photo | null
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
}>()

const store = usePhotosStore()

// 打开时记下照片的关键信息（仅从查看器打开时有）：关闭过渡期间 photo 可能已变化或为空
const snap = ref<{
  id: string
  // 没有坐标的照片没有地点组
  groupId: number | null
  thumbnailUrl?: string
  city?: string | null
  locationName?: string | null
  placeOverride?: string | null
} | null>(null)

// ---- 左栏：地点组列表 ----
const groups = ref<PlaceGroupSummary[]>([])
const groupsLoading = ref(false)
const groupsError = ref('')
const selectedId = ref<number | null>(null)
const search = ref('')
type Filter = 'all' | 'edited' | 'pending'
const filter = ref<Filter>('all')
// “未完成”只在存在未完成组时出现，并带数量
const incompleteCount = computed(() => groups.value.filter((g) => g.incomplete).length)
const filterOptions = computed<Array<{ value: Filter; label: string }>>(() => {
  const opts: Array<{ value: Filter; label: string }> = [
    { value: 'all', label: '不限' },
    { value: 'edited', label: '手动命名' },
  ]
  if (incompleteCount.value > 0) opts.push({ value: 'pending', label: `未完成 ${incompleteCount.value}` })
  return opts
})
// 未完成组清零后（如重新获取候选成功），选中的“未完成”筛选回到“全部”
watch(incompleteCount, (n) => {
  if (n === 0 && filter.value === 'pending') filter.value = 'all'
})
const listRef = ref<HTMLElement | null>(null)
const gridWrapRef = ref<HTMLElement | null>(null)

// ---- 当前选中组的编辑状态 ----
const placeGroup = ref<PlaceGroup | null>(null)
const placeLoading = ref(false)
const placeError = ref('')
const placeText = ref('')
const placeScope = ref<PlaceScope>('photos')
// “选择照片”范围下勾选的照片 id
const pickedIds = ref<string[]>([])
const farLoading = ref(false)
const farError = ref('')
const placeSaving = ref(false)
const regeoLoading = ref(false)
const savedTip = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)
// 打开该组时的默认值：用来判断是否有未保存的修改
const baseline = ref<{ text: string; scope: PlaceScope; picked: string[] }>({ text: '', scope: 'photos', picked: [] })
// 关闭 / 切换组后丢弃迟到的响应：openToken 管整个对话框，placeToken 管当前选中的组
let openToken = 0
let placeToken = 0
let savedTimer: ReturnType<typeof setTimeout> | undefined

const noGroup = computed(() => selectedId.value === null)

// 把最新数据同步到左栏对应项
watch(placeGroup, (g) => {
  if (!g) return
  applyGroupToList(g)
})

// ---- 打开 / 关闭（含背景滚动锁定） ----
const containerRef = ref<HTMLElement>()
let unlockScroll: (() => void) | null = null
let lastFocus: HTMLElement | null = null
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'])

function guardScrollKeys(e: KeyboardEvent) {
  if (!SCROLL_KEYS.has(e.key) || e.defaultPrevented) return
  const t = e.target
  if (t instanceof HTMLElement) {
    if (containerRef.value?.contains(t) || t.closest('[role="dialog"]')) return
    if (t.isContentEditable || t.closest('input, textarea, select, button, a[href]')) return
  }
  e.preventDefault()
}

function lockScroll() {
  if (unlockScroll) return
  unlockScroll = lockPageScroll()
  document.addEventListener('keydown', guardScrollKeys, true)
  lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  nextTick(() => containerRef.value?.focus({ preventScroll: true }))
}

function unlockScrollNow() {
  if (!unlockScroll) return
  unlockScroll()
  unlockScroll = null
  document.removeEventListener('keydown', guardScrollKeys, true)
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true })
  lastFocus = null
}

watch(() => props.show, (open, prev) => {
  if (open) {
    lockScroll()
    window.addEventListener('keydown', onWindowKeydown, true)
    void openEditor()
  } else {
    unlockScrollNow()
    window.removeEventListener('keydown', onWindowKeydown, true)
    if (prev) resetPending()
  }
}, { immediate: true })

// 从查看器打开时，切换到其他照片自动关闭；从菜单打开时不适用
watch(() => props.photo?.id, () => {
  if (props.show && snap.value) emit('update:show', false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  unlockScrollNow()
  clearTimeout(savedTimer)
})

function resetPending() {
  openToken++
  placeToken++
  placeLoading.value = false
  regeoLoading.value = false
  farLoading.value = false
  placeSaving.value = false
  groupsLoading.value = false
  confirmOpen.value = false
  pendingAction = null
  resetPanes()
  clearTimeout(savedTimer)
  savedTip.value = false
}

async function openEditor() {
  const p = props.photo
  const token = ++openToken
  snap.value = p
    ? {
        id: p.id,
        groupId: p.placeGroupId ?? null,
        thumbnailUrl: p.thumbnailUrl,
        city: p.city,
        locationName: p.locationName,
        placeOverride: p.placeOverride,
      }
    : null
  search.value = ''
  filter.value = 'all'
  groups.value = []
  groupsError.value = ''
  selectedId.value = null
  placeGroup.value = null
  placeError.value = ''
  farError.value = ''
  confirmOpen.value = false
  pendingAction = null
  savedTip.value = false

  resetPanes()
  void loadFavorites(token)
  // 从查看器打开、照片没有自带 GPS：到「未标地点」里填或改
  if (p && !hasOwnGps(p)) {
    tab.value = 'unplaced'
    void loadGroups(token)
    void openUnplaced(token, p)
    return
  }

  if (snap.value?.groupId != null) {
    // 查看器：先选中照片所在的组，列表并行读取
    applySelect(snap.value.groupId)
    nextTick(() => {
      inputRef.value?.focus()
      inputRef.value?.select()
    })
    void loadGroups(token)
  } else {
    // 菜单：等列表读完，选中第一组
    placeLoading.value = true
    await loadGroups(token)
    if (token !== openToken) return
    placeLoading.value = false
    const first = sectionsAll.value[0]?.items[0]
    if (first) {
      applySelect(first.id)
      nextTick(() => {
        inputRef.value?.focus()
        inputRef.value?.select()
      })
    }
  }
}

async function loadGroups(token: number) {
  groupsLoading.value = true
  groupsError.value = ''
  try {
    const list = await store.fetchPlaceGroups()
    if (token !== openToken) return
    groups.value = list
    scrollSelectedIntoView()
  } catch (e: any) {
    if (token === openToken) groupsError.value = e?.message || String(e)
  } finally {
    if (token === openToken) groupsLoading.value = false
  }
}

// 保存中不允许关闭，避免结果无处显示
function tryClose() {
  if (placeSaving.value || paneRef.value?.isSaving()) return
  emit('update:show', false)
}

// 只有按下和松开都落在遮罩上才关闭，避免在输入框里拖选文字、松开在框外时误关
let downOnOverlay = false
function onOverlayDown(e: PointerEvent) {
  downOnOverlay = e.target === e.currentTarget
}
function onOverlayClick() {
  if (downOnOverlay) escape()
  downOnOverlay = false
}

// 一次只收起最上面的一层
function escape() {
  if (confirmOpen.value) keepEditing()
  else if (batchOpen.value) batchOpen.value = false
  else tryClose()
}

// 对话框打开期间，按键不传给查看器：
// Esc 只关对话框（确认层打开时只收起确认层），Enter 只在输入框里保存。浏览器的默认行为（输入、按钮的空格 / 回车触发）不受影响
function onWindowKeydown(e: KeyboardEvent) {
  if (!props.show) return
  // 焦点在对话框里的按键放行给里面的控件（地图上的滑块等要用方向键），由最外层的 @keydown.stop 拦下
  if (!(e.target instanceof Node && containerRef.value?.contains(e.target)) || e.key === 'Escape') e.stopPropagation()
  if (e.key === 'Escape') {
    e.preventDefault()
    escape()
  } else if (e.key === 'Enter' && !e.isComposing && e.target === inputRef.value) {
    e.preventDefault()
    void savePlace(false)
  }
}

// ---- 列表的名称、分段、筛选 ----
// 列表里的名称。组名本身由服务端给出（g.name）
function groupName(g: Pick<PlaceGroupSummary, 'name'>) {
  return g.name || UNNAMED_PLACE
}
// 显示常用地点名字的组，悬停能看到原地名
const originalTip = (g: PlaceGroupSummary) => (g.favoriteName && g.baseName && g.baseName !== g.favoriteName ? `原地名：${g.baseName}` : '')

interface GroupSection {
  key: string
  title: string
  items: PlaceGroupSummary[]
}

function timeOf(g: PlaceGroupSummary) {
  const t = g.startTime ? Date.parse(g.startTime) : NaN
  return Number.isNaN(t) ? null : t
}

// 按拍摄时间从新到旧排序，同一“年月 · 城市”归一段；无时间的组排最后
function buildSections(list: PlaceGroupSummary[]): GroupSection[] {
  const sorted = [...list].sort((a, b) => {
    const ta = timeOf(a)
    const tb = timeOf(b)
    if (ta === null && tb === null) return b.id - a.id
    if (ta === null) return 1
    if (tb === null) return -1
    return tb - ta || b.id - a.id
  })
  const map = new Map<string, GroupSection>()
  for (const g of sorted) {
    // 年月按拍摄地当地日期（后端给出），不按本机时区
    const month = g.startDay?.slice(0, 7)
    const timeLabel = month ? `${Number(month.slice(0, 4))} 年 ${Number(month.slice(5))} 月` : '未知时间'
    const key = `${month ?? 'none'}|${g.city || ''}`
    let sec = map.get(key)
    if (!sec) {
      // 有时间没城市时只写年月；没时间有城市写“未知时间 · 城市”；两者都没有只写“未知时间”
      sec = { key, title: g.city ? `${timeLabel} · ${g.city}` : timeLabel, items: [] }
      map.set(key, sec)
    }
    sec.items.push(g)
  }
  return [...map.values()]
}

const sectionsAll = computed(() => buildSections(groups.value))

const sectionsFiltered = computed(() => {
  const q = search.value.trim().toLowerCase()
  const f = filter.value
  if (!q && f === 'all') return sectionsAll.value
  const keep = (g: PlaceGroupSummary) => {
    if (f === 'edited' && !(g.overrideName || g.overrideCount > 0)) return false
    if (f === 'pending' && !g.incomplete) return false
    if (q && ![g.name, g.baseName, g.city].some((v) => v?.toLowerCase().includes(q))) return false
    return true
  }
  return sectionsAll.value
    .map((s) => ({ ...s, items: s.items.filter(keep) }))
    .filter((s) => s.items.length)
})

// 把服务端返回的最新组数据同步到左栏对应项（封面和第一张照片不变）
function applyGroupToList(g: PlaceGroup) {
  const i = groups.value.findIndex((x) => x.id === g.id)
  if (i < 0) return
  const old = groups.value[i]
  groups.value[i] = {
    ...old,
    overrideName: g.overrideName,
    autoName: g.autoName,
    name: g.name,
    baseName: g.baseName,
    favoriteName: g.favoriteName,
    city: g.city,
    country: g.country,
    district: g.district,
    startTime: g.startTime,
    startDay: g.startDay,
    endTime: g.endTime,
    photoCount: g.photoCount,
    overrideCount: g.photos ? g.photos.filter((p) => p.placeOverride).length : old.overrideCount,
    incomplete: g.incomplete,
  }
}

function scrollSelectedIntoView() {
  nextTick(() => {
    const id = selectedId.value
    if (id === null) return
    listRef.value?.querySelector<HTMLElement>(`[data-gid="${id}"]`)?.scrollIntoView({ block: 'nearest' })
  })
}

// ---- 选中一个组 ----
// 选中组并读取详情；输入框、范围、勾选都重置为该组的默认值（也是“未保存修改”的比较基准）
function applySelect(id: number) {
  const token = ++placeToken
  selectedId.value = id
  placeGroup.value = null
  typing.value = false
  namesExpanded.value = false
  placeError.value = ''
  farError.value = ''
  farLoading.value = false
  regeoLoading.value = false
  clearTimeout(savedTimer)
  savedTip.value = false

  const s = snap.value
  if (s && s.groupId === id) {
    // 照片所在的组：照片的当前地名
    placeText.value = s.locationName || ''
  } else {
    const sum = groups.value.find((g) => g.id === id)
    placeText.value = sum?.name || ''
  }
  resetScope(id)
  baseline.value = { text: placeText.value, scope: placeScope.value, picked: [...pickedIds.value] }

  placeLoading.value = true
  scrollSelectedIntoView()
  void (async () => {
    try {
      const g = await store.fetchPlaceGroup(id)
      if (token === placeToken) placeGroup.value = g
    } catch (e: any) {
      if (token === placeToken) placeError.value = e?.message || String(e)
    } finally {
      if (token === placeToken) {
        placeLoading.value = false
        nextTick(scrollCurrentThumbIntoView)
      }
    }
  })()
}

// 应用范围和勾选回到默认值（换组、保存后都走这里）
function resetScope(groupId: number) {
  const d = defaultScopeState(snap.value, groupId)
  placeScope.value = d.scope
  pickedIds.value = d.picked
}

// 当前照片排在后面时，把照片列表滚到能看见它的位置；只滚列表本身，不带动对话框
function scrollCurrentThumbIntoView() {
  const wrap = gridWrapRef.value
  const thumb = wrap?.querySelector<HTMLElement>('.pe-thumb.current')
  if (!wrap || !thumb) return
  const top = thumb.offsetTop - wrap.offsetTop
  if (top >= wrap.scrollTop && top + thumb.offsetHeight <= wrap.scrollTop + wrap.clientHeight) return
  wrap.scrollTop = top - (wrap.clientHeight - thumb.offsetHeight) / 2
}

// ---- 切换组时的未保存修改 ----
const confirmOpen = ref(false)
let pendingAction: (() => void) | null = null
const keepBtnRef = ref<HTMLButtonElement | null>(null)

// 输入框文字、范围、（选择照片范围下的）勾选与打开该组时的默认值不同
const isDirty = computed(() => {
  if (selectedId.value === null) return false
  const b = baseline.value
  if (placeText.value !== b.text || placeScope.value !== b.scope) return true
  if (placeScope.value === 'photos') {
    if (pickedIds.value.length !== b.picked.length) return true
    const set = new Set(b.picked)
    return pickedIds.value.some((id) => !set.has(id))
  }
  return false
})

// 有未保存的修改时先问一声
function guard(action: () => void) {
  if (placeSaving.value || paneRef.value?.isSaving()) return
  if (tab.value === 'all' ? isDirty.value : paneRef.value?.isDirty()) {
    pendingAction = action
    confirmOpen.value = true
    nextTick(() => keepBtnRef.value?.focus())
    return
  }
  action()
}

function requestSelect(id: number) {
  if (id !== selectedId.value) guard(() => applySelect(id))
}

// 窄屏的下拉选择：确认前先把控件还原成当前组，实际切换后再由 selectedId 驱动
function onSelectChange(e: Event) {
  const el = e.target as HTMLSelectElement
  const id = Number(el.value)
  el.value = selectedId.value === null ? '' : String(selectedId.value)
  if (Number.isFinite(id)) requestSelect(id)
}

function discardAndSwitch() {
  const action = pendingAction
  confirmOpen.value = false
  pendingAction = null
  action?.()
}

function keepEditing() {
  confirmOpen.value = false
  pendingAction = null
}

// ---- 保存 ----
// 选择照片范围下没勾任何照片时不能保存
const blockedReason = computed(() => saveBlockedReason(placeScope.value, pickedIds.value, placeGroup.value?.favoriteName))
const noPick = computed(() => !!blockedReason.value)
// 「保存」只因没勾照片而不可用时不用 disabled：按钮要能悬浮、能用 Tab 聚焦，才看得到、读得到原因
// （点击和回车由 savePlace 里的 noPick 挡下）
const saveTip = computed(() => (!placeSaving.value && !noGroup.value ? blockedReason.value : ''))

async function savePlace(restoreAuto: boolean) {
  const gid = selectedId.value
  if (gid === null || placeSaving.value || noPick.value) return
  // 接口要一张照片来定位组：照片所在的组用当前照片，其他组用组内第一张
  const s = snap.value
  const photoId = s && s.groupId === gid
    ? s.id
    : placeGroup.value?.photos?.[0]?.id ?? groups.value.find((g) => g.id === gid)?.firstPhotoId
  if (!photoId) return
  const name = restoreAuto ? null : placeText.value.trim() || null
  const token = placeToken
  placeSaving.value = true
  placeError.value = ''
  try {
    const g = await store.setPlace(photoId, placeScope.value, name,
      placeScope.value === 'photos' ? [...pickedIds.value] : undefined)
    if (token !== placeToken) return
    placeGroup.value = g
    placeSaving.value = false
    if (snap.value) {
      emit('update:show', false)
    } else {
      // 菜单：留在当前组，输入框和范围回到该组的默认值，并给出短暂的“已保存”提示
      placeText.value = g.name || ''
      resetScope(gid)
      baseline.value = { text: placeText.value, scope: placeScope.value, picked: [...pickedIds.value] }
      savedTip.value = true
      clearTimeout(savedTimer)
      savedTimer = setTimeout(() => { savedTip.value = false }, 2200)
    }
  } catch (e: any) {
    if (token === placeToken) {
      placeError.value = e?.message || String(e)
      placeSaving.value = false
    }
  }
}

// ---- 范围与照片网格 ----
const groupPhotos = computed(() => placeGroup.value?.photos ?? [])
const pickedSet = computed(() => new Set(pickedIds.value))

// 当前范围下这张照片是否会被修改：
// 整组是没有单张地名的全部照片；选择照片是勾选的
function isTarget(ph: PlaceGroupPhoto) {
  if (placeScope.value === 'group') return !ph.placeOverride
  return pickedSet.value.has(ph.id)
}

// 缩略图的地名提示由 v-tooltip 负责：悬停或键盘聚焦时显示完整地名
function thumbName(ph: PlaceGroupPhoto) {
  return (ph.locationName || '—') + (ph.placeOverride ? '（单张）' : '')
}

const targetCount = computed<number | null>(() => {
  if (placeScope.value === 'photos') return pickedIds.value.length
  return placeGroup.value ? groupPhotos.value.filter((p) => !p.placeOverride).length : null
})

function onThumbClick(ph: PlaceGroupPhoto) {
  if (placeScope.value !== 'photos') return
  pickedIds.value = pickedSet.value.has(ph.id)
    ? pickedIds.value.filter((id) => id !== ph.id)
    : [...pickedIds.value, ph.id]
}

function pickAll(all: boolean) {
  pickedIds.value = all ? groupPhotos.value.map((x) => x.id) : []
}

// ---- 远处景点与重新获取 ----
const farFetched = computed(() => !!placeGroup.value?.farFetchedAt)

// 按需查找远处知名景点；关闭 / 切换组后丢弃迟到的响应
async function fetchFar() {
  const id = selectedId.value
  if (!id || farLoading.value) return
  const token = placeToken
  farLoading.value = true
  farError.value = ''
  try {
    const g = await store.fetchFarCandidates(id)
    if (token === placeToken) placeGroup.value = g
  } catch (e: any) {
    if (token === placeToken) farError.value = `查找失败：${e?.message || String(e)}`
  } finally {
    if (token === placeToken) farLoading.value = false
  }
}

async function regeocode() {
  const id = selectedId.value
  if (!id || regeoLoading.value) return
  const token = placeToken
  regeoLoading.value = true
  placeError.value = ''
  try {
    const g = await store.regeocodePlaceGroup(id)
    if (token === placeToken) placeGroup.value = g
  } catch (e: any) {
    if (token === placeToken) placeError.value = `获取失败：${e?.message || String(e)}`
  } finally {
    if (token === placeToken) regeoLoading.value = false
  }
}

// ---- 候选 ----
function formatDistance(d: number) {
  return d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`
}

function candidateMeta(c: PlaceCandidate) {
  const parts: string[] = []
  if (c.label) parts.push(c.label)
  if (c.source === 'osm-far' && c.sitelinks) parts.push(`${c.sitelinks} 种语言`)
  if (c.distance) parts.push(formatDistance(c.distance))
  return parts.join(' · ')
}

// 候选分四类：所在地（包含或 50 m 内）、附近、远处知名、区域
const sortedCandidates = computed(() => {
  const list = placeGroup.value?.candidates ?? []
  const here: PlaceCandidate[] = []
  const near: PlaceCandidate[] = []
  const far: PlaceCandidate[] = []
  const area: PlaceCandidate[] = []
  for (const c of list) {
    if (c.source.endsWith('-far')) far.push(c)
    else if (c.source === 'area') area.push(c)
    else if ((c.distance ?? 0) <= 50) here.push(c)
    else near.push(c)
  }
  // 近的在前；一样近时按人气排名（Google 候选有 rank）
  const byDistance = (a: PlaceCandidate, b: PlaceCandidate) => (a.distance ?? 0) - (b.distance ?? 0) || (a.rank ?? Infinity) - (b.rank ?? Infinity)
  here.sort(byDistance)
  near.sort(byDistance)
  return [...here, ...near, ...area, ...far]
})
const hasFar = computed(() => sortedCandidates.value.some((c) => c.source.endsWith('-far')))

// 自动挑选结果对应的候选（打“自动”标记）
const autoCandidate = computed(() => {
  const g = placeGroup.value
  if (!g?.autoName) return null
  return g.candidates.find((c) => c.name === g.autoName && !c.source.endsWith('-far')) ?? null
})

// 地名列表：附近的常用地点在最上面，候选先列最近的 5 个，其余收在「更多」里；
// 输入文字时在全部候选里找。当前选中的始终列出来
const FIRST_NAMES = 5
const typing = ref(false)
const namesExpanded = ref(false)
type NameRow = { key: string; name: string; meta: string; favorite: boolean; auto: boolean }
const nameRows = computed<{ rows: NameRow[]; more: boolean }>(() => {
  const g = placeGroup.value
  if (!g) return { rows: [], more: false }
  const q = typing.value ? placeText.value.trim().toLowerCase() : ''
  const near = nearbyFavorites(favorites.value, g)
  const favs: NameRow[] = (q ? matchFavorites(near, q) : near).map((f) => ({ key: `f${f.id}`, name: f.name, meta: '', favorite: true, auto: false }))
  const taken = new Set(favs.map((f) => f.name))
  const all: NameRow[] = sortedCandidates.value
    .map((c, i) => ({ key: `c${i}`, name: c.name, meta: candidateMeta(c), favorite: false, auto: c === autoCandidate.value }))
    .filter((c) => !taken.has(c.name) && (!q || c.name.toLowerCase().includes(q)))
  const open = !!q || namesExpanded.value
  const shown = open ? all : all.filter((c, i) => i < FIRST_NAMES || c.name === placeText.value)
  const rows = [...favs, ...shown]
  const current = placeText.value.trim()
  if (!q && current && !rows.some((r) => r.name === current)) rows.splice(favs.length, 0, { key: 'current', name: current, meta: '', favorite: false, auto: false })
  return { rows, more: shown.length < all.length }
})
function pickName(name: string) {
  typing.value = false
  placeText.value = name
}

// ---- 标签页：全部（有坐标的地点组）/ 未标地点 / 常用地点 ----
type Tab = 'all' | 'unplaced' | 'favorites'
const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'unplaced', label: '未标地点' },
  { value: 'favorites', label: '常用地点' },
]
const tab = ref<Tab>('all')
const paneRef = ref<{ isDirty: () => boolean; isSaving: () => boolean } | null>(null)
const footerHost = ref<HTMLElement | null>(null)
const { notice, notify, clear: clearNotice } = useNotice()
const fail = (what: string, e: any) => notify(`${what}失败：${e?.message || String(e)}`, true)

function requestTab(t: Tab) {
  if (t !== tab.value) guard(() => openTab(t))
}
function openTab(t: Tab) {
  tab.value = t
  adding.value = false
  selectName.value = false
  if (t === 'unplaced' && !entry.value) void openUnplaced(openToken, null)
  else if (t === 'favorites') favoriteId.value = favorites.value[0]?.id ?? null
  else if (t === 'all') {
    // 别的标签页可能改过地点：重新读取；原来选中的组没了就选第一组
    const token = openToken
    void loadGroups(token).then(() => {
      if (token !== openToken || tab.value !== 'all') return
      const keep = groups.value.find((g) => g.id === selectedId.value)?.id ?? sectionsAll.value[0]?.items[0]?.id
      if (keep != null) applySelect(keep)
      else selectedId.value = null
    })
  }
}
function resetPanes() {
  tab.value = 'all'
  entry.value = null
  extraEntry.value = null
  unplaced.value = []
  unplacedError.value = ''
  favorites.value = []
  favoritesError.value = ''
  favoriteId.value = null
  adding.value = false
  batchOpen.value = false
  mapSlot.host.value = null
  mapSlot.view.value = null
  mapSeen.value = false
}

// ---- 未标地点 ----
const unplaced = shallowRef<UnplacedGroup[]>([])
const unplacedLoading = ref(false)
const unplacedError = ref('')
const unplacedRef = ref<HTMLElement | null>(null)
const entry = shallowRef<FillEntry | null>(null)
// 从查看器打开、已经填过地点的照片不在「未标地点」里，单独列一条
const extraEntry = shallowRef<FillEntry | null>(null)
const batchOpen = ref(false)
const batchGroups = computed(() => unplaced.value.filter((g) => g.suggestions.length))
const asEntry = (g: UnplacedGroup): FillEntry => ({ id: g.id, photos: g.photos, suggestions: g.suggestions, current: null })

const unplacedDays = computed(() => {
  const out: { key: string; title: string; items: UnplacedGroup[] }[] = []
  for (const g of unplaced.value) {
    const key = g.day ?? 'none'
    if (out[out.length - 1]?.key !== key) out.push({ key, title: dayTitle(g.day), items: [] })
    out[out.length - 1].items.push(g)
  }
  return out
})

async function loadUnplaced(token: number): Promise<boolean> {
  unplacedLoading.value = true
  unplacedError.value = ''
  try {
    const list = await fetchUnplaced()
    if (token !== openToken) return false
    unplaced.value = list
    return true
  } catch (e: any) {
    if (token === openToken) unplacedError.value = `读取失败：${e?.message || String(e)}`
    return false
  } finally {
    if (token === openToken) unplacedLoading.value = false
  }
}

async function openUnplaced(token: number, photo: Photo | null) {
  if (photo && !isUnplaced(photo)) {
    const at = photoPoint(photo)
    const suggestions = await fetchSuggestions(photo.id).catch(() => [])
    if (token !== openToken) return
    extraEntry.value = {
      id: `photo:${photo.id}`,
      photos: [{ id: photo.id, thumbnailUrl: photo.thumbnailUrl ?? null, dateTaken: photo.dateTaken ?? null }],
      suggestions,
      current: {
        key: 'current', kind: 'current', name: photo.locationName ?? null, lat: at?.lat ?? null, lng: at?.lng ?? null,
        city: photo.city ?? null, country: photo.country ?? null, groupId: photo.placeGroupId ?? null, meta: '',
      },
    }
    entry.value = extraEntry.value
  }
  if (!(await loadUnplaced(token)) || entry.value) return
  const own = photo && unplaced.value.find((g) => g.photos.some((p) => p.id === photo.id))
  selectEntry(own ?? unplaced.value[0] ?? null)
}

function selectEntry(g: UnplacedGroup | null) {
  entry.value = g && asEntry(g)
  if (g) nextTick(() => unplacedRef.value?.querySelector<HTMLElement>(`[data-gid="${g.id}"]`)?.scrollIntoView({ block: 'nearest' }))
}
function requestEntry(g: UnplacedGroup | FillEntry) {
  if (g.id === entry.value?.id) return
  guard(() => { entry.value = 'current' in g ? g : asEntry(g) })
}
function onEntryChange(e: Event) {
  const el = e.target as HTMLSelectElement
  const id = el.value
  el.value = entry.value?.id ?? ''
  const g = extraEntry.value?.id === id ? extraEntry.value : unplaced.value.find((x) => x.id === id)
  if (g) requestEntry(g)
}

// 填地点、撤销之后：重新读取，留在原来的位置；这一段还有没填的照片时继续显示它
async function refreshUnplaced() {
  const token = openToken
  const old = entry.value
  const index = old ? unplaced.value.findIndex((g) => g.id === old.id) : -1
  void loadGroups(token)
  if (!(await loadUnplaced(token)) || !old || entry.value !== old) return
  const ids = new Set(old.photos.map((p) => p.id))
  selectEntry(unplaced.value.find((g) => g.photos.some((p) => ids.has(p.id))) ?? unplaced.value[Math.min(Math.max(index, 0), unplaced.value.length - 1)] ?? null)
}

const undoFill = (previous: unknown[]) => ({
  label: '撤销',
  run: async () => {
    clearNotice()
    try {
      await restoreFill(previous)
      notify('已撤销')
      if (props.show && tab.value === 'unplaced') await refreshUnplaced()
    } catch (e) {
      fail('撤销', e)
    }
  },
})

function onFilled(previous: unknown[], cleared: boolean) {
  notify(cleared ? '已清除' : '已保存', false, undoFill(previous))
  if (snap.value) emit('update:show', false)
  else void refreshUnplaced()
}
function onBatchSaved(previous: unknown[]) {
  batchOpen.value = false
  notify('已保存', false, undoFill(previous))
  void refreshUnplaced()
}

// ---- 常用地点 ----
const favorites = shallowRef<FavoritePlace[]>([])
const favoritesError = ref('')
const favoriteId = ref<number | null>(null)
const favorite = computed(() => (adding.value ? null : favorites.value.find((f) => f.id === favoriteId.value) ?? null))
const adding = ref(false)
const selectName = ref(false)

async function loadFavorites(token = openToken) {
  favoritesError.value = ''
  try {
    const list = await fetchFavorites()
    if (token === openToken) favorites.value = list
  } catch (e: any) {
    if (token === openToken) favoritesError.value = `读取失败：${e?.message || String(e)}`
  }
}
function startAdding() {
  adding.value = true
  favoriteId.value = null
}
function requestFavorite(id: number) {
  if (id === favoriteId.value) return
  guard(() => {
    adding.value = false
    selectName.value = false
    favoriteId.value = id
  })
}
function onFavoriteChange(e: Event) {
  const el = e.target as HTMLSelectElement
  const id = Number(el.value)
  el.value = favoriteId.value === null ? '' : String(favoriteId.value)
  requestFavorite(id)
}

async function onFavoriteSaved(r: FavoriteChange) {
  selectName.value = false
  await loadFavorites()
  adding.value = false
  favoriteId.value = r.favorite?.id ?? null
  notify('已保存')
}
async function onFavoriteRemoved(old: FavoritePlace, r: FavoriteChange) {
  await loadFavorites()
  favoriteId.value = favorites.value[0]?.id ?? null
  const albums = r.albumsAffected.map((n) => `「${n}」`).join('')
  notify(albums ? `已移除，相册${albums}的地点条件不再匹配照片` : '已移除', false, {
    label: '撤销',
    run: async () => {
      clearNotice()
      try {
        await createFavorite(old)
        await loadFavorites()
        if (!adding.value) favoriteId.value = old.id
        notify('已撤销')
      } catch (e) {
        fail('撤销', e)
      }
    },
  })
}

// 点地名旁的星：以照片所在的位置为圆心设好，再到「常用地点」里改名、调范围
function starName(name: string) {
  const g = placeGroup.value
  if (g) star(name, g)
}
function onStar(c: PlaceChoice) {
  if (c.name && c.lat != null && c.lng != null) star(c.name, { lat: c.lat, lng: c.lng })
}
function star(name: string, at: LatLng) {
  guard(async () => {
    try {
      const r = await createFavorite({ name: name.slice(0, 30), lat: at.lat, lng: at.lng, radius: FAVORITE_RADIUS.default })
      await loadFavorites()
      tab.value = 'favorites'
      adding.value = false
      selectName.value = true
      favoriteId.value = r.favorite!.id
      notify('已设为常用地点', false, {
        label: '撤销',
        run: async () => {
          clearNotice()
          try {
            await deleteFavorite(r.favorite!.id)
            await loadFavorites()
            if (favoriteId.value === r.favorite!.id) favoriteId.value = favorites.value[0]?.id ?? null
            notify('已撤销')
          } catch (e) {
            fail('撤销', e)
          }
        },
      })
    } catch (e) {
      fail('设置', e)
    }
  })
}

// ---- 地图：三个标签页共用一个 ----
const mapSlot = providePlaceMap()
const mapHolder = ref<HTMLElement | null>(null)
const mapTarget = computed(() => mapSlot.host.value ?? mapHolder.value)
const mapSeen = ref(false)
watch(() => mapSlot.view.value, (v) => { if (v) mapSeen.value = true })
const allMapHost = ref<HTMLElement | null>(null)
usePlaceMap(allMapHost, () => {
  const g = placeGroup.value
  if (!g) return null
  const own = groupPhotos.value.find((p) => p.id === snap.value?.id)
  const point = own ? { lat: own.geoLat, lng: own.geoLng } : { lat: g.lat, lng: g.lng }
  // 组里的照片都画成点；和图钉重合的不画
  const dots = groupPhotos.value.map((p) => ({ lat: p.geoLat, lng: p.geoLng })).filter((p) => distanceMeters(p, point) > 1)
  return { key: `group:${g.id}`, point, draggable: false, dots }
}, mapSlot)

// ---- 标题栏副标题：城市 · 这一组共 N 张（针对选中的组）----
const subtitle = computed(() => {
  if (tab.value === 'unplaced') {
    const g = unplaced.value.find((x) => x.id === entry.value?.id)
    return g ? `${dayTitle(g.day)} · ${g.photoCount} 张` : ''
  }
  if (tab.value === 'favorites') return ''
  if (selectedId.value === null) return groupsLoading.value ? '读取中…' : ''
  const sum = groups.value.find((g) => g.id === selectedId.value)
  const s = snap.value
  const parts: string[] = []
  const city = placeGroup.value?.city || sum?.city || (s && s.groupId === selectedId.value ? s.city : null)
  if (city) parts.push(city)
  const count = placeGroup.value?.photoCount ?? sum?.photoCount
  if (count !== undefined) parts.push(`这一组共 ${count} 张`)
  return parts.join(' · ') || (placeLoading.value ? '读取中…' : '')
})
</script>
