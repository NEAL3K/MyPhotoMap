<template>
  <component :is="paged ? ToolPage : PlaceWindow" class="pe-root" :label="ui('地点')" tabindex="-1" @focusin="keys.remember"
    v-bind="paged ? {} : { show, frozen, onClose: tryClose, onClosed: releaseScrollLock }">
    <template #center>
      <component :is="paged ? PageTabs : SegmentedControl" :inert="writesBlocked || (paged && frozen)" :model-value="tab" :aria-label="ui('照片范围')" :options="TABS" @update:model-value="requestTab" />
    </template>

    <!-- 轨迹、补充的时区和勾选随窗口保留，切到其他页签时不销毁。 -->
    <GpxPane v-show="tab === 'gpx'" ref="gpx" :writes-blocked="writesBlocked" :active="tab === 'gpx'" :inert="confirmOpen || writesBlocked" @changed="onTrackChanged" />
    <div v-if="tab !== 'gpx'" class="pe-main" :class="`tab-${tab}`" :inert="confirmOpen || writesBlocked" @click="onMainClick">
      <!-- 左侧列表；窄屏时「全部」「未标地点」换成下拉选择 -->
      <aside class="pe-side">
        <template v-if="tab === 'all'">
          <div class="pe-search">
            <input v-model="search" type="text" :placeholder="ui('地名或城市')" spellcheck="false" :aria-label="ui('搜索照片组')" />
          </div>
          <div class="pe-checks">
            <label class="pe-only"><input :checked="onlyNamed" type="checkbox" @change="toggleNamed" />{{ ui('仅看手动修改过的照片') }}</label>
            <label v-if="incompleteCount" class="pe-only"><input v-model="onlyIncomplete" type="checkbox" />{{ isEnglish ? `Incomplete places only (${incompleteCount})` : `仅看未完成的地点（${incompleteCount}）` }}</label>
          </div>
          <select class="pe-select pe-narrow" :value="selectedKey" :aria-label="ui('照片组')" @change="onGroupChange">
            <option v-if="!groupListed" :value="selectedKey" disabled>{{ groupsHint || ui('选择照片组') }}</option>
            <optgroup v-for="sec in sectionsFiltered" :key="sec.key" :label="sec.title">
              <option v-for="g in sec.items" :key="rowKey(g)" :value="rowKey(g)">{{ optionText([groupName(g), changeLabel(g)].filter(Boolean).join(' · '), g.startWall, g.endWall, g.photoCount) }}</option>
            </optgroup>
          </select>
          <nav ref="listRef" class="pe-list pe-wide" :aria-label="ui('照片组')">
            <p v-if="groupsHint" class="pe-hint" :class="{ 'pe-err': groupsError }">{{ groupsHint }}</p>
            <div v-for="sec in sectionsFiltered" :key="sec.key" class="pe-gsec" :style="{ '--rows': sec.items.length }">
              <div class="pe-gsec-title">{{ sec.title }}</div>
              <PlaceRow v-for="g in sec.items" :key="rowKey(g)" :data-gid="rowKey(g)" :thumb="g.coverThumbnailUrl" :name="groupName(g)" :change="changeLabel(g)" :tip="originalTip(g)" :start="g.startWall" :end="g.endWall"
                :count="g.photoCount" :active="rowKey(g) === selectedKey" @click="requestGroup(g)" />
            </div>
          </nav>
        </template>

        <template v-else-if="tab === 'unplaced'">
          <div class="pe-checks">
            <label class="pe-only"><input type="checkbox" :checked="onlySuggested" @change="onOnlyChange" />{{ ui('仅看有推荐的照片') }}</label>
          </div>
          <select class="pe-select pe-narrow" :value="entry?.id ?? ''" :aria-label="ui('没有地点的照片')" @change="onEntryChange">
            <option v-if="!entry" value="" disabled>{{ unplacedHint }}</option>
            <optgroup v-for="sec in unplacedSections" :key="sec.key" :label="sec.title">
              <option v-for="r in sec.items" :key="r.id" :value="r.id">{{ optionText(r.name, r.start, r.end, r.count) }}</option>
            </optgroup>
          </select>
          <nav ref="listRef" class="pe-list pe-wide" :aria-label="ui('没有地点的照片')">
            <p v-if="unplacedHint" class="pe-hint" :class="{ 'pe-err': unplacedError }">{{ unplacedHint }}</p>
            <div v-for="sec in unplacedSections" :key="sec.key" class="pe-gsec" :style="{ '--rows': sec.items.length }">
              <div class="pe-gsec-title">{{ sec.title }}</div>
              <PlaceRow v-for="r in sec.items" :key="r.id" :data-gid="r.id" :thumb="r.photos[0].thumbnailUrl" :name="r.name" :start="r.start" :end="r.end"
                :count="r.count" :active="r.id === entry?.id" @click="requestEntry(r.id)" />
            </div>
          </nav>
        </template>

        <template v-else>
          <nav ref="listRef" class="pe-list pe-favorites" :aria-label="ui('常用地点')">
            <p v-if="favoritesError" class="pe-hint pe-err">{{ favoritesError }}</p>
            <div v-for="f in favoriteRows" :key="f.id" :data-gid="f.id" class="pe-fav" :class="{ active: f.id === favoriteId }">
              <PlaceRow :thumb="f.coverThumbnailUrl" :name="f.name" :active="f.id === favoriteId" :count="f.photoCount"
                :tip="f.originalNames.length ? isEnglish ? `${f.name}\nOriginal names: ${f.originalNames.join(', ')}` : `${f.name}\n原地名：${f.originalNames.join('、')}` : f.name" @click="requestFavorite(f.id)" />
              <button type="button" class="pe-icon pe-trash" :aria-label="isEnglish ? `Remove “${f.name}”` : `移除「${f.name}」`" v-tooltip="ui('移除')" :disabled="removing" @click="removeFavorite(f)">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5" />
                </svg>
              </button>
            </div>
            <ListAdd :adding="adding" :label="ui('添加常用地点')" thumb-class="pe-gthumb" data-gid="new"
              :class="{ 'pe-gitem active': adding }" @add="guard(startAdding)">
              <span class="pe-gname">{{ ui('新地点') }}</span>
            </ListAdd>
          </nav>
        </template>
      </aside>

      <PlaceFillPane v-if="tab === 'all' && nameEntry" ref="paneRef" :entry="nameEntry" :favorites="favorites" :groups="locatedGroups" :current-id="currentId" :resume="resume" name-only
        @moved="onMoved" @star="star" @open-favorite="openFavorite" @notice="notify" />
      <GroupNamePane v-else-if="tab === 'all' && selectedId !== null" ref="paneRef" :group-id="selectedId" :resume="resume" :hand-name="selectedHand" :row-name="rowName" :rev="groupRev" :current-id="currentId" :favorites="favorites"
        @moved="onMoved" @loaded="applyGroupToList" @saved="onNamed" @star="star" @open-favorite="openFavorite" @notice="notify" />
      <PlaceFillPane v-else-if="tab === 'unplaced' && entry" ref="paneRef" :entry="entry" :favorites="favorites" :groups="locatedGroups" :current-id="currentId" @saved="onFilled" @stale="refreshSegment"
        @star="star" @open-favorite="openFavorite" @notice="notify" />
      <FavoritePlacePane v-else-if="tab === 'favorites'" ref="paneRef" :favorite="favorite" :favorites="favorites" :adding="adding" :groups="locatedGroups" :select-name="selectName"
        @saved="onFavoriteSaved" @summary="value => liveSummary = value" />
    </div>

    <!-- 复用画廊的重试操作，放进当前对话框的 Tab 顺序，避免被遮罩挡住。 -->
    <div v-if="readNotice && !confirmOpen" class="pe-toast-host">
      <AlbumToast class="pe-toast" :notice="readNotice" variant="gallery" />
    </div>
    <div ref="mapHolder" hidden></div>
    <Teleport v-if="mapSeen && mapTarget" :to="mapTarget">
      <PlaceMap :view="mapSlot.view.value" :theme="paged ? undefined : 'night'" @pan="p => mapSlot.center.value = p" />
    </Teleport>

    <ConfirmDialog v-if="confirmOpen" :title="ui('有未保存的修改')" :message="ui('放弃后，这些修改将丢失。')"
      :cancel-label="ui('继续编辑')" :confirm-label="ui('放弃修改')" danger @cancel="keepEditing" @confirm="discard" />
  </component>
  <Teleport to="body">
    <!-- 放在外面：从查看器打开时保存即关闭，撤销仍要能点 -->
    <div ref="toastHost" class="pe-toast-host" :class="{ dark: !paged && show }" :inert="frozen">
      <AlbumToast v-if="!writesBlocked" class="pe-toast" :notice="notice" :variant="!show && currentId ? 'viewer' : 'gallery'" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { useFirstPage } from '../../composables/firstPage'
import { ui, isEnglish, photoCountText } from '../../composables/uiText'
/** 「地点」：左边选一组照片，中间是地图和照片，右边选地名。平时是整页（paged），从大图里打开时是盖在照片上的窗口 */
import { watchPostEffect, ref, computed, shallowRef, watch, nextTick, onBeforeUnmount, onMounted } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { usePhotosStore } from '../../stores/photos'
import type { Photo, PlaceGroup, PlaceGroupSummary } from '../../stores/photos'
import { dialogKeys } from '../../composables/dialogKeys'
import '../settings/settings.css'
import PageTabs from '../page/PageTabs.vue'
import ToolPage from '../page/ToolPage.vue'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import { changeText, type PlaceSelection, findSegment, photoAfterSave, visibleSegments } from './placeScope'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import AlbumToast from '../album/AlbumToast.vue'
import { useNotice, type Notice, type NoticeAction } from '../../composables/useNotice'
import { usePlaceReceipts, usePlaceWrites } from './place/placeWrites'
import { hasOwnGps, isUnplaced, photoPoint } from '../../utils/photoPoint'
import {
  createFavorite, updateFavorite, deleteFavorite, FAVORITE_RADIUS, fetchFavorites, fetchSuggestions, fetchUnplaced, fetchSegmentLayout, placeLabel, restoreFill, restoreName, UNNAMED_PLACE,
  type FavoriteChange, type FavoritePlace, type FavoriteSummary, type LatLng, type UnplacedGroup,
} from '../../utils/placesApi'
import PlaceWindow from './PlaceWindow.vue'
import FavoritePlacePane from './place/FavoritePlacePane.vue'
import GpxPane from './gpx/GpxPane.vue'
import GroupNamePane from './place/GroupNamePane.vue'
import PlaceFillPane, { type FillEntry } from './place/PlaceFillPane.vue'
import PlaceMap from './place/PlaceMap.vue'
import ListAdd from '../ListAdd.vue'
import PlaceRow from './place/PlaceRow.vue'
import { providePlaceMap } from './place/placeMap'
import { monthTitle, timeSpan, placeFailure } from './place/placeText'
import { readAfterLookup, watchPlaceLookups } from './place/lookupRefresh'
import './place/placeDialog.css'

const props = defineProps<{
  show: boolean
  paged?: boolean
  writesBlocked?: boolean
  readNotice?: Notice | null
  // 从 PhotoViewer 打开时传入当前照片：默认选中它所在的组；整页时不传
  photo?: Photo | null
}>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

const store = usePhotosStore()

type Tab = 'all' | 'unplaced' | 'favorites' | 'gpx'
const TABS = computed<Array<{ value: Tab; label: string }>>(() => [
  { value: 'all', label: ui('全部') },
  { value: 'unplaced', label: ui('未标地点') },
  { value: 'favorites', label: ui('常用地点') },
  { value: 'gpx', label: ui('GPX 轨迹') },
])
const tab = ref<Tab>('all')
/** 从查看器打开时的那张照片 */
const currentId = ref<string | null>(null)
type Pane = { refreshGroup?: (g: PlaceGroup) => void; currentHand?: () => string | null | undefined; isDirty: () => boolean; isSaving: () => boolean; stage: { reveal?: (id: string) => Promise<void>; countRow: HTMLElement | null; handleKey: (e: KeyboardEvent) => boolean; toggleCurrent: () => void; focus: () => void; unzoom: () => boolean } | null }
const paneRef = ref<Pane | null>(null)
const gpx = ref<InstanceType<typeof GpxPane> | null>(null)
const activeStage = computed(() => tab.value === 'gpx' ? gpx.value?.stage : paneRef.value?.stage)
const writeSignal = usePlaceWrites()
const receipt = usePlaceReceipts()
const { notice, notify: showNotice, clear: clearNotice } = useNotice(undefined, 10_000, () => !!props.writesBlocked)
watch(receipt, clearNotice, { flush: 'sync' })
function notify(text: string, error = false, action?: NoticeAction) {
  const signal = receipt()
  if (signal?.aborted) return
  // 提示在窗口外，淡出期间也不能执行已失效的撤销。
  showNotice(text, error, action && { label: action.label, run: () => {
    if (!props.writesBlocked && !signal?.aborted) action.run()
  } })
}
const fail = (what: '撤销失败' | '移除失败' | '设置失败', e: unknown) => notify(placeFailure(what, e), true)
/** 关闭后丢弃迟到的响应 */
let openToken = 0

// ---- 打开 / 关闭 ----
const mapHolder = ref<HTMLElement | null>(null)
// 整页和窗口的外框不同，从里面往上找
const rootRef = computed(() => mapHolder.value?.closest<HTMLElement>('.pe-root') ?? null)
const toastHost = ref<HTMLElement | null>(null)
const frozen = computed(() => confirmOpen.value || !!gpx.value?.confirming || (!!gpx.value?.busy && !props.writesBlocked))

// 提示和遮罩平级，点击不会关窗。窗口下方空间不够和整页时，放在地图上方的正中间，不挡照片和按钮。
watchPostEffect((cleanup) => {
  const host = toastHost.value
  const root = rootRef.value
  if (!host) return
  if (!props.show || !root) {
    host.removeAttribute('style')
    return
  }
  if (!notice.value) return
  const main = root.querySelector<HTMLElement>(tab.value === 'gpx' ? '.gx-main' : '.pe-main:not(.gx-main)')!
  const toast = host.querySelector<HTMLElement>('.pe-toast:last-child')
  if (!toast) return
  const anchor = main.querySelector('.pe-mid')
  const position = () => {
    const box = root.getBoundingClientRect()
    const gap = window.innerHeight - box.bottom
    const { offsetHeight: height } = toast
    const rect = anchor?.getBoundingClientRect()
    let x = box.left + box.width / 2
    let y = box.bottom + gap / 2
    if (gap < height + 16) {
      y = box.top + box.height / 2
      if (rect) {
        x = rect.left + rect.width / 2
        y = rect.top + 14 + height / 2
      }
    }
    host.style.visibility = y - height / 2 < main.getBoundingClientRect().top ? 'hidden' : ''
    host.style.setProperty('--toast-slide', gap >= height + 16 ? gap + 'px' : '0px')
    host.style.setProperty('--toast-x', x + 'px')
    host.style.setProperty('--toast-bottom', window.innerHeight - y - height / 2 + 'px')
  }
  if (main.scrollTop && anchor && anchor.getBoundingClientRect().top < main.getBoundingClientRect().top) {
    anchor.scrollIntoView({ block: 'center' })
  }
  position()
  const observer = new ResizeObserver(position)
  observer.observe(root)
  observer.observe(toast)
  observer.observe(main)
  if (anchor) observer.observe(anchor)
  main.addEventListener('scroll', position)
  window.addEventListener('resize', position)
  cleanup(() => {
    observer.disconnect()
    main.removeEventListener('scroll', position)
    window.removeEventListener('resize', position)
  })
})
let unlockScroll: (() => void) | null = null
const keys = dialogKeys(() => rootRef.value, () => {
  if (props.writesBlocked || !activeStage.value?.unzoom()) tryClose()
})

function onShow(open: boolean) {
  if (open) {
    window.addEventListener('keydown', onWindowKeydown, true)
    if (!props.paged) {
      keys.open()
      unlockScroll ??= lockPageScroll('padding')
      void nextTick(() => rootRef.value?.focus({ preventScroll: true }))
    }
    start()
  } else if (unlockScroll) stopEditing()
}
watch(() => props.show, onShow)
onMounted(() => { if (props.show) onShow(true) })

// 暂停编辑前记住输入位置。重试成功后恢复，不能从上层确认框抢回焦点。
let draftFocus: HTMLElement | null = null
watch(() => props.writesBlocked, async (blocked) => {
  const root = rootRef.value
  if (!props.show || !root || confirmOpen.value) return
  const active = document.activeElement
  if (blocked) draftFocus = active instanceof HTMLElement && root.contains(active) ? active : null
  await nextTick()
  if (!props.show || root !== rootRef.value || confirmOpen.value || blocked !== props.writesBlocked) return
  const target = !blocked && draftFocus && root.contains(draftFocus) ? draftFocus : root
  target.focus({ preventScroll: true })
})

// 关闭时立即交还键盘和焦点，背景滚动条等遮罩完全消失后再恢复。
function stopEditing() {
  window.removeEventListener('keydown', onWindowKeydown, true)
  openToken++
  draftFocus = null
  confirmOpen.value = false
  keys.close()
}
function releaseScrollLock() {
  if (props.show) return // 淡出中重新打开，沿用原来的锁
  unlockScroll?.()
  unlockScroll = null
}
onBeforeUnmount(() => {
  if (props.show) stopEditing()
  unlockScroll?.()
  unlockScroll = null
})

// 从查看器打开时，查看器换了照片就关闭
watch(() => props.photo?.id, () => {
  if (props.show && currentId.value) emit('update:show', false)
})

function start() {
  const p = props.photo ?? null
  const token = ++openToken
  resume.value = null
  currentId.value = p?.id ?? null
  search.value = ''
  selectedHand.value = null
  onlyNamed.value = false
  onlyIncomplete.value = false
  groups.value = []
  groupsError.value = ''
  selectedId.value = null
  entry.value = null
  extraEntry.value = null
  unplaced.value = []
  unplacedError.value = ''
  keepId.value = p?.id ?? null
  favorites.value = []
  favoriteId.value = null
  adding.value = false
  selectName.value = false
  mapSlot.host.value = null
  mapSlot.view.value = null
  mapSeen.value = false

  void loadFavorites(token)
  // 从查看器打开、照片没有自带 GPS：到「未标地点」里填或改
  tab.value = p && !hasOwnGps(p) ? 'unplaced' : 'all'
  if (tab.value === 'unplaced') {
    void loadGroups(token)
    void openUnplaced(token, p)
    return
  }
  selectedId.value = p?.placeGroupId ?? null
  void loadGroups(token).then(() => {
    if (token === openToken && selectedId.value === null) selectNamedRow()
  })
}

function close() {
  const last = gpx.value?.lastSave
  if (last && !notice.value) {
    notify(ui('已给 {0} 张照片填上位置', last.updated.length), false, {
      label: ui('撤销'),
      run: () => void undo(() => restoreFill(last.previous, last.signal), onTrackChanged),
    })
  }
  emit('update:show', false)
}
const tryClose = () => guard(close, true)

// 保存或撤销会改变照片分组，下次进入「未标地点」时重读。
function onTrackChanged() {
  entry.value = null
  extraEntry.value = null
  unplaced.value = []
  void loadFavorites()
  void loadGroups(openToken)
}

// ---- 键盘 ----
const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])'

function onWindowKeydown(e: KeyboardEvent) {
  if (!props.show || confirmOpen.value || gpx.value?.confirming) return
  // 只读时仍由当前弹层处理 Esc 和 Tab，方向键、空格不再改变照片或勾选。
  if (props.writesBlocked && !props.paged) return keys.onKey(e)
  const t = e.target as HTMLElement
  const inside = !!rootRef.value?.contains(t)
  // 整页时左侧导航和盖在上面的设置照常用键盘，Tab 不在这里打转，只有大图例外
  if (props.paged && (!inside || (e.key === 'Tab' && !t.closest('dialog[open]')))) return
  // 按键不传给下面的查看器和画廊；焦点在里面的放行给控件自己（地图上的圆点要用方向键），由最外层的 @keydown.stop 拦下
  // 先让问号提示和单选菜单接管 Esc，再轮到中心输入框或地点窗口。
  if (e.key === 'Escape' && rootRef.value?.querySelector('.rm-btn[aria-expanded="true"], .help-tip-btn[aria-expanded="true"], .help-tip-bubble')) return
  if (e.key !== 'Escape' && e.key !== 'Tab' && t.closest?.('.pe-provider, .pe-save-mode')) return
  if (e.key === 'Escape' && t.closest?.('.pe-center')) return
  if (e.key === 'Escape' && props.paged) {
    if (!e.isComposing && !e.repeat && activeStage.value?.unzoom()) e.preventDefault()
    return
  }
  if (e.key === 'Escape') return keys.onKey(e)
  if (!inside) e.stopPropagation()
  if (e.key === 'Tab') return trapTab(e)
  const stage = activeStage.value
  if (!stage || e.isComposing || (tab.value === 'gpx' && !t.closest?.('dialog[open]'))) return
  if (t.closest?.('input, select, textarea, [role="radiogroup"], .pe-map')) return
  // 焦点在按钮上时空格仍是按下那个按钮
  if (tab.value !== 'gpx' && e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && !t.closest?.('button')) {
    if (!e.repeat) stage.toggleCurrent()
  } else if (!stage.handleKey(e)) return
  e.preventDefault()
}

function trapTab(e: KeyboardEvent) {
  // 撤销提示在外层，也要走得到
  const modal = rootRef.value?.querySelector('dialog[open]')
  const boxes = modal ? [modal] : [rootRef.value!, ...document.querySelectorAll('.pe-toast')]
  const list = boxes.flatMap((b) => [...b.querySelectorAll<HTMLElement>(FOCUSABLE)]).filter((el) => el.offsetParent)
  if (!list.length) return
  const active = document.activeElement
  const edge = e.shiftKey ? list[0] : list[list.length - 1]
  if (boxes.some((b) => b.contains(active)) && active !== edge && active !== rootRef.value && active !== modal) return
  e.preventDefault()
  list[e.shiftKey ? list.length - 1 : 0].focus()
}

// 用鼠标点过按钮后，焦点回到大图，方向键和空格接着管照片；键盘触发的点击不挪焦点
function onMainClick(e: MouseEvent) {
  if (!e.detail || !(e.target as HTMLElement).closest('button')) return
  void nextTick(() => {
    const el = document.activeElement
    if (!confirmOpen.value && (el === document.body || el?.closest('.pe-main button'))) paneRef.value?.stage?.focus()
  })
}

// ---- 未保存的修改 ----
const confirmOpen = ref(false)
let pendingAction: (() => void) | null = null
let onKeep: (() => void) | null = null

/** 有未保存的修改时先问一声。keep：留下来继续编辑时调用 */
function guard(action: () => void, closing = false, keep?: () => void) {
  onKeep?.()
  onKeep = null
  if (gpx.value?.confirming) return keep?.()
  if ((paneRef.value?.isSaving() || gpx.value?.busy) && !receipt()?.aborted) return keep?.()
  if (!paneRef.value?.isDirty() && !(closing && gpx.value?.dirty)) return action()
  onKeep = keep ?? null
  pendingAction = action
  confirmOpen.value = true
}
function discard() {
  const action = pendingAction
  onKeep = null
  keepEditing()
  action?.()
}
function keepEditing() {
  confirmOpen.value = false
  pendingAction = null
  onKeep?.()
  onKeep = null
  rootRef.value?.focus({ preventScroll: true })
}
// 从整页去别的页面，和关窗口一样先问
if (props.paged) onBeforeRouteLeave(() => new Promise<boolean>((resolve) => guard(() => resolve(true), true, () => resolve(false))))

/** 下拉框、勾选框：先还原显示，真的切换后再由数据驱动 */
function revert(e: Event, value: string | number | null) {
  const el = e.target as HTMLSelectElement
  const next = el.value
  el.value = String(value ?? '')
  return next
}

// ---- 切换标签页 ----
function requestTab(t: Tab) {
  if (t !== tab.value) guard(() => openTab(t))
}
function openTab(t: Tab) {
  resume.value = null
  tab.value = t
  adding.value = false
  selectName.value = false
  if (t === 'gpx') return
  if (t === 'unplaced') {
    if (!entry.value) void openUnplaced(openToken, null)
  } else if (t === 'favorites') favoriteId.value = favorites.value[0]?.id ?? null
  else void showGroup(selectedId.value) // 别的标签页可能改过地点
}

// ---- 「全部」：有坐标的照片组 ----
const groups = ref<PlaceGroupSummary[]>([])
const locatedGroups = computed(() => groups.value.filter(g => !g.nameOnly))
// 刷新其他行时不重建只写地名的条目，以免重置其草稿。
const selectedGroup = computed(() => groups.value.find(g => g.id === selectedId.value))
const nameEntry = computed<FillEntry | null>(() => {
  const g = selectedGroup.value
  if (!g?.nameOnly) return null
  return { id: `name:${g.firstPhotoId}`, photos: g.nameOnly, suggestions: [], current: {
    key: 'current', kind: 'current', name: g.name, lat: null, lng: null, city: null, country: null, groupId: null, meta: '',
  } }
})
const groupsLoading = ref(false)
const groupsError = ref('')
const selectedId = ref<number | null>(null)
const groupRev = ref(0)
const resume = shallowRef<PlaceSelection | null>(null)
const listRef = ref<HTMLElement | null>(null)
const search = ref('')
const onlyNamed = ref(false)
type GroupRow = PlaceGroupSummary & { moved?: boolean; hand?: string; favoriteNames?: string[] }
const selectedHand = ref<string | null>(null)
const keyOf = (id: number | null, hand?: string | null) => JSON.stringify([id, hand])
const rowKey = (g: GroupRow) => keyOf(g.id, g.hand)
const selectedKey = computed(() => keyOf(selectedId.value, selectedHand.value))
// 有没取到地名的组时才能筛
const onlyIncomplete = ref(false)
const incompleteCount = computed(() => groups.value.filter((g) => g.incomplete).length)
watch(incompleteCount, (n) => { if (!n) onlyIncomplete.value = false })

async function loadGroups(token: number) {
  groupsLoading.value = true
  groupsError.value = ''
  try {
    const list = await readAfterLookup(store, () => store.fetchPlaceGroups(), () => token === openToken)
    if (token !== openToken) return
    groups.value = list
    revealRow(selectedKey.value)
  } catch (e: any) {
    if (token === openToken) groupsError.value = placeFailure('读取失败', e)
  } finally {
    if (token === openToken) groupsLoading.value = false
  }
}

/** 重新读取列表并显示这一组；它已经不在了就显示第一组 */
async function showGroup(id: number | null, preferred = selectedHand.value, selection: PlaceSelection | null = null) {
  const token = openToken
  await loadGroups(token)
  if (token !== openToken || tab.value !== 'all') return
  if (selection && id == null) id = groups.value.find(g => g.nameOnly?.some(p => p.id === selection.photoIds[0]))?.id ?? null
  selectedId.value = groups.value.find((g) => g.id === id)?.id ?? sectionsAll.value[0]?.items[0]?.id ?? null
  if (onlyNamed.value) selectNamedRow(preferred)
  resume.value = selectedId.value === id ? selection : null
  groupRev.value++
  revealRow(selectedKey.value)
}

function revealRow(id: number | string | null) {
  void nextTick(() => listRef.value?.querySelector<HTMLElement>(`[data-gid="${CSS.escape(String(id))}"]`)?.scrollIntoView({ block: 'nearest' }))
}

function selectGroup(g?: GroupRow) {
  resume.value = null
  selectedId.value = g?.id ?? null
  selectedHand.value = g?.hand ?? null
}

function selectNamedRow(preferred = selectedHand.value) {
  const rows = sectionsFiltered.value.flatMap(s => s.items)
  const same = rows.filter(g => g.id === selectedId.value)
  selectGroup(same.find(g => g.hand === preferred) ?? same[0] ?? rows[0])
}

function toggleNamed(e: Event) {
  const box = e.target as HTMLInputElement
  box.checked = onlyNamed.value
  guard(() => {
    onlyNamed.value = !onlyNamed.value
    selectNamedRow(paneRef.value?.currentHand?.())
    revealRow(selectedKey.value)
  })
}

function requestGroup(g: GroupRow) {
  if (rowKey(g) !== selectedKey.value) guard(() => selectGroup(g))
}
function onGroupChange(e: Event) {
  const key = revert(e, selectedKey.value)
  const g = sectionsFiltered.value.flatMap(s => s.items).find(r => rowKey(r) === key)
  if (g) requestGroup(g)
}

// ---- 列表的名称、分段、筛选 ----
// 列表里的名称。组名本身由服务端给出（g.name）
function changeLabel(g: GroupRow) {
  const moved = g.hand !== undefined ? g.moved : g.namedRows?.some(r => r.moved)
  const named = g.hand !== undefined ? !!g.hand : g.namedRows?.some(r => r.name)
  return changeText(!!moved, !!named, isEnglish.value)
}
function groupName(g: GroupRow) {
  if (g.hand && g.favoriteNames?.length) return placeLabel(g.favoriteNames.join('、'), [g.hand])
  return g.name || ui(UNNAMED_PLACE)
}
/** 窄屏下拉框里的一项 */
function optionText(name: string, start: string | null, end: string | null, count: number) {
  const t = timeSpan(start, end)
  const item = [name, t.start + t.end].filter(Boolean).join(' ')
  return isEnglish.value ? `${item} (${photoCountText(count)})` : `${item}（${count}）`
}
// 显示常用地点名字的组，悬停能看到原地名
const originalTip = (g: GroupRow) => g.hand ? groupName(g) : (g.favoriteName && g.baseName && g.baseName !== g.favoriteName ? isEnglish.value ? `Original name: ${g.baseName}` : `原地名：${g.baseName}` : '')

interface GroupSection {
  key: string
  title: string
  items: GroupRow[]
}

function timeOf(g: PlaceGroupSummary) {
  const t = g.startTime ? Date.parse(g.startTime) : NaN
  return Number.isNaN(t) ? null : t
}

// 按拍摄时间从新到旧排序，同一个月归一段；无时间的组排最后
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
    // 按拍摄地当地日期（后端给出），不按本机时区
    const key = g.startDay?.slice(0, 7) ?? 'none'
    let sec = map.get(key)
    if (!sec) map.set(key, (sec = { key, title: monthTitle(g.startDay), items: [] }))
    sec.items.push(g)
  }
  return [...map.values()]
}

const sectionsAll = computed(() => buildSections(groups.value))

const sectionsFiltered = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q && !onlyNamed.value && !onlyIncomplete.value) return sectionsAll.value
  const keep = (g: GroupRow) => {
    if (onlyIncomplete.value && !g.incomplete) return false
    if (q && ![groupName(g), onlyNamed.value ? null : g.baseName, g.city].some((v) => v?.toLowerCase().includes(q))) return false
    return true
  }
  return sectionsAll.value
    .map((s) => ({ ...s, items: s.items.flatMap<GroupRow>(g => onlyNamed.value
      ? (g.namedRows ?? []).map(row => ({ ...g, ...row, name: row.name || g.name, hand: row.name }))
      : [g]).filter(keep) }))
    .filter((s) => s.items.length)
})

watchPlaceLookups(store, id => props.show ? groups.value.find(g => g.id === id) : undefined, g => {
  applyGroupToList(g)
  if (tab.value === 'all' && selectedId.value === g.id) paneRef.value?.refreshGroup?.(g)
})

// 把服务端返回的最新组数据同步到左栏对应项（封面和第一张照片不变）
function applyGroupToList(g: PlaceGroup) {
  const i = groups.value.findIndex((x) => x.id === g.id)
  if (i < 0) return
  const old = groups.value[i]
  groups.value[i] = {
    ...old,
    namedRows: g.namedRows,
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

const rowName = computed(() => {
  const group = selectedGroup.value
  const row = group?.namedRows?.find(r => r.name === selectedHand.value)
  return row ? row.favoriteNames?.[0] ?? row.name : group?.name ?? null
})
const groupListed = computed(() => sectionsFiltered.value.some((s) => s.items.some((g) => rowKey(g) === selectedKey.value)))
const groupsHint = computed(() => {
  if (groupsError.value) return groupsError.value
  if (sectionsFiltered.value.length) return ''
  if (groupsLoading.value) return ui('读取中…')
  return groups.value.length ? ui('没有符合条件的照片') : ui('没有带地点的照片')
})

function onMoved(r: { previous: unknown[]; photoIds: string[]; groupId: number | null; restoreMessage?: string }) {
  const previousHand = selectedHand.value
  const selection = { photoIds: r.photoIds, viewed: r.photoIds[0] }
  notify(r.restoreMessage ?? ui('已保存'), false, {
    label: ui('撤销'),
    run: () => {
      let id: number | null = null
      void undo(async (signal) => {
        const result = await restoreFill(r.previous, signal)
        id = result.updated.find(p => p.id === selection.viewed)?.placeGroupId ?? null
      }, () => {
        tab.value = 'all'
        onlyNamed.value = previousHand !== null
        void showGroup(id, previousHand, selection)
      })
    },
  })
  if (currentId.value && r.photoIds.includes(currentId.value)) return close()
  onlyNamed.value = false
  selectedHand.value = null
  void showGroup(r.groupId, null, selection)
}

function onNamed(r: { group: PlaceGroup; previous: unknown; selection: PlaceSelection; restoreMessage?: string }) {
  const previousHand = selectedHand.value
  if (onlyNamed.value) {
    // 跟到改名后的行。恢复自动地名后没有手写行，回到整组，仍只勾原来的照片。
    const hand = r.group.photos?.find(p => p.id === r.selection.photoIds[0])?.handName
    if (hand) selectedHand.value = hand
    else {
      onlyNamed.value = false
      selectedHand.value = null
    }
    revealRow(selectedKey.value)
  }
  resume.value = r.selection
  notify(r.restoreMessage ?? ui('已保存'), false, {
    label: ui('撤销'),
    run: () => void undo(signal => restoreName(r.previous, signal), () => {
      tab.value = 'all'
      onlyNamed.value = previousHand !== null
      void showGroup(r.group.id, previousHand, r.selection)
    }),
  })
  if (currentId.value && r.selection.photoIds.includes(currentId.value)) close()
}

/** 撤销，再回到刚才那一组 */
async function undo(restore: (signal?: AbortSignal) => Promise<unknown>, back: () => void) {
  const signal = writeSignal()
  if (signal?.aborted) return
  clearNotice()
  try {
    await restore(signal)
    if (signal?.aborted) return
    notify(ui('已撤销'))
    if (props.show) guard(back)
  } catch (e) {
    if (!signal?.aborted) fail('撤销失败', e)
  }
}

// ---- 未标地点 ----
const unplaced = shallowRef<UnplacedGroup[]>([])
const unplacedLoading = ref(false)
const unplacedError = ref('')
const entry = shallowRef<FillEntry | null>(null)
// 从查看器打开、已经填过地点的照片不在「未标地点」里，单独列一条
const extraEntry = shallowRef<FillEntry | null>(null)
const ONLY_KEY = 'places-only-suggested'
const readOnly = () => { try { return localStorage.getItem(ONLY_KEY) !== '0' } catch { return true } }
const onlySuggested = ref(readOnly())
/** 这张照片所在的那一段不受「仅看有推荐的照片」影响：从查看器打开的、刚撤销的 */
const keepId = ref<string | null>(null)
const visible = computed(() => visibleSegments(unplaced.value, onlySuggested.value, keepId.value))
const unplacedHint = computed(() => {
  if (unplacedError.value) return unplacedError.value
  if (visible.value.length || extraEntry.value) return ''
  if (unplacedLoading.value) return ui('读取中…')
  return unplaced.value.length ? ui('没有符合条件的照片') : ui('没有未标地点的照片')
})
type EntryRow = { id: string; name: string; start: string | null; end: string | null; count: number; photos: UnplacedGroup['photos'] }
const unplacedSections = computed(() => {
  const out: { key: string; title: string; items: EntryRow[] }[] = []
  const x = extraEntry.value
  if (x) {
    const at = x.photos[0].dateTaken
    out.push({ key: 'extra', title: monthTitle(at && at.slice(0, 10)), items: [{ id: x.id, name: x.current?.name || ui(UNNAMED_PLACE), start: at, end: null, count: x.photos.length, photos: x.photos }] })
  }
  for (const g of visible.value) {
    const key = g.day?.slice(0, 7) ?? 'none'
    if (out[out.length - 1]?.key !== key) out.push({ key, title: monthTitle(g.day), items: [] })
    const top = g.suggestions[0]
    out[out.length - 1].items.push({ id: g.id, name: top ? top.name || ui(UNNAMED_PLACE) : ui('未标地点'), start: g.startTime, end: g.endTime, count: g.photoCount, photos: g.photos })
  }
  return out
})

function onOnlyChange(e: Event) {
  const el = e.target as HTMLInputElement
  const next = el.checked
  el.checked = onlySuggested.value
  const apply = () => {
    onlySuggested.value = next
    try { localStorage.setItem(ONLY_KEY, next ? '1' : '0') } catch { /* 存不了就只在这次有效 */ }
    if (entry.value && entry.value !== extraEntry.value && !findSegment(visible.value, entry.value.photos[0]?.id)) selectEntry(visible.value[0] ?? null)
    else if (!entry.value) selectEntry(visible.value[0] ?? null)
  }
  // 正在看的这一段还在列表里，就不用问
  const stays = !next || entry.value === extraEntry.value || !!findSegment(visibleSegments(unplaced.value, next, keepId.value), entry.value?.photos[0]?.id)
  if (stays) apply()
  else guard(apply)
}

let segmentVersion = ''
let segmentRequest = 0
function applySegments({ groups, version }: Awaited<ReturnType<typeof fetchUnplaced>>) {
  segmentVersion = version
  unplacedError.value = ''
  const at = (g: UnplacedGroup) => g.startTime ?? g.day ?? ''
  unplaced.value = [...groups].sort((a, b) => at(b).localeCompare(at(a)))
}
async function loadUnplaced(token: number, target: string | null = null): Promise<boolean> {
  unplacedLoading.value = true
  unplacedError.value = ''
  try {
    const result = await fetchUnplaced(keepId.value, target)
    if (token !== openToken) return false
    applySegments(result)
    return true
  } catch (e: any) {
    if (token === openToken) unplacedError.value = placeFailure('读取失败', e)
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
      originalName: photo.placeOriginalName,
      hasManualName: !!(photo.manualName || photo.placeOverride),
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
  selectEntry(findSegment(visible.value, photo?.id) ?? visible.value[0] ?? null)
}

// 同一批可见行可能同时发现版本过期。只刷新一次，切换或关闭后丢弃旧响应。
let recovering = false
async function refreshSegment(id: string, fromPage = true) {
  if (recovering || tab.value !== 'unplaced') return
  recovering = true
  const token = openToken
  const seq = ++segmentRequest
  const previous = entry.value
  try {
    const fallback = fromPage ? previous?.photos.find(p => p.id !== id)?.id : null
    const result = await fetchUnplaced(fallback ?? keepId.value, id)
    if (seq !== segmentRequest || token !== openToken || tab.value !== 'unplaced') return
    const target = findSegment(result.groups, id) ?? findSegment(result.groups, fallback)
    keepId.value = target?.id ?? null
    applySegments(result)
    notify(ui('未标地点列表已更新'))
    const next = target ?? visible.value[0] ?? null
    if (!next && previous && paneRef.value?.isDirty()) {
      entry.value = { ...previous, photos: [], refreshed: true, version: result.version }
      return
    }
    await selectEntry(next, true, fromPage && !!previous)
    if (fromPage && token === openToken && entry.value?.photos.some(p => p.id === id)) {
      await nextTick()
      await paneRef.value?.stage?.reveal?.(id)
    }
  } catch (e) {
    if (seq === segmentRequest && token === openToken) unplacedError.value = placeFailure('读取失败', e)
  } finally {
    recovering = false
  }
}

async function selectEntry(g: UnplacedGroup | null, retry = false, refreshed = false) {
  const seq = ++segmentRequest
  const version = segmentVersion
  const token = openToken
  if (!g) { entry.value = null; return }
  try {
    const { layout, suggestions } = await fetchSegmentLayout(version, g.id)
    if (seq !== segmentRequest || token !== openToken || version !== segmentVersion) return
    const photos = layout.map(p => ({ ...p, thumbnailUrl: null, dateTaken: null }))
    entry.value = { id: g.id, photos, suggestions, current: null, version, refreshed }
    revealRow(g.id)
  } catch (e) {
    if (seq !== segmentRequest || token !== openToken) return
    if ((e as { status?: number }).status === 409) {
      if (!retry) await refreshSegment(g.id, false)
      else notify(ui('未标地点列表已更新'))
    } else unplacedError.value = placeFailure('读取失败', e)
  }
}
function requestEntry(id: string) {
  if (id === entry.value?.id) { segmentRequest++; return }
  const g = unplaced.value.find((x) => x.id === id)
  if (extraEntry.value?.id === id) guard(() => { segmentRequest++; entry.value = extraEntry.value })
  else if (g) guard(() => { void selectEntry(g) })
}
const onEntryChange = (e: Event) => requestEntry(revert(e, entry.value?.id ?? null))

/** 重新读取，再显示这张照片所在的那一段；找不到就显示第一段 */
async function showUnplaced(photoId: string | null) {
  const token = openToken
  void loadGroups(token)
  if (await loadUnplaced(token, photoId)) selectEntry(findSegment(visible.value, photoId) ?? visible.value[0] ?? null)
}

function onFilled(r: { previous: unknown[]; photoIds: string[]; restoreMessage?: string }) {
  notify(r.restoreMessage ?? ui('已保存'), false, {
    label: ui('撤销'),
    run: () => void undo(signal => restoreFill(r.previous, signal), () => {
      tab.value = 'unplaced'
      keepId.value = r.photoIds[0]
      void showUnplaced(r.photoIds[0])
    }),
  })
  if (currentId.value && r.photoIds.includes(currentId.value)) return close()
  if (entry.value) void showUnplaced(photoAfterSave(visible.value, entry.value, new Set(r.photoIds)))
}

// ---- 常用地点 ----
const favorites = shallowRef<FavoritePlace[]>([])
const favoritesError = ref('')
const favoriteId = ref<number | null>(null)
const favorite = computed(() => (adding.value ? null : favorites.value.find((f) => f.id === favoriteId.value) ?? null))
const adding = ref(false)
const selectName = ref(false)
const removing = ref(false)
const liveSummary = shallowRef<FavoriteSummary | null>(null)
const favoriteRows = computed(() => favorites.value.map(f => ({ ...f, ...liveSummary.value?.get(f.id) })))

async function loadFavorites(token = openToken) {
  favoritesError.value = ''
  try {
    const list = await fetchFavorites()
    if (token !== openToken) return
    favorites.value = list
    if (tab.value === 'favorites' && !adding.value && favoriteId.value == null) favoriteId.value = list[0]?.id ?? null
  } catch (e: any) {
    if (token === openToken) favoritesError.value = placeFailure('读取失败', e)
  }
}
function startAdding() {
  adding.value = true
  favoriteId.value = null
  revealRow('new')
}
function showFavorite(id: number | null) {
  adding.value = false
  selectName.value = false
  favoriteId.value = id
  if (id != null) revealRow(id)
}
/** 点地名旁的实心星 */
function openFavorite(id: number) {
  guard(() => {
    tab.value = 'favorites'
    showFavorite(id)
  })
}
function requestFavorite(id: number) {
  if (id !== favoriteId.value) guard(() => showFavorite(id))
}

async function onFavoriteSaved(r: FavoriteChange) {
  const signal = receipt()
  const old = favorite.value
  const id = r.favorite!.id
  await loadFavorites()
  if (signal?.aborted) return
  showFavorite(id)
  notify(ui('已保存'), false, {
    label: ui('撤销'),
    run: () => void undo(async (signal) => {
      if (old) await updateFavorite(id, old, signal)
      else await deleteFavorite(id, signal)
      await loadFavorites()
    }, () => {
      tab.value = 'favorites'
      showFavorite(old?.id ?? favorites.value[0]?.id ?? null)
    }),
  })
}
async function removeFavorite(f: FavoritePlace) {
  if (removing.value || paneRef.value?.isSaving()) return
  const signal = writeSignal()
  removing.value = true
  try {
    const r = await deleteFavorite(f.id, signal)
    if (signal?.aborted) return
    const i = favorites.value.findIndex((x) => x.id === f.id)
    await loadFavorites()
    if (signal?.aborted) return
    // 移除的不是正在看的那个：不打断正在改的
    if (favoriteId.value === f.id) showFavorite((favorites.value[i] ?? favorites.value[i - 1])?.id ?? null)
    const albums = r.albumsAffected.map((n) => isEnglish.value ? `“${n}”` : `「${n}」`).join(isEnglish.value ? ', ' : '')
    const removed = isEnglish.value
      ? `Removed “${f.name}”${albums ? `. The location filter no longer matches photos in ${albums}.` : ''}`
      : albums ? `已移除「${f.name}」，相册${albums}的地点条件不再匹配照片` : `已移除「${f.name}」`
    notify(removed, false, {
      label: ui('撤销'),
      run: () => void undo(signal => createFavorite(f, signal).then(() => loadFavorites()), () => {
        tab.value = 'favorites'
        showFavorite(f.id)
      }),
    })
  } catch (e) {
    if (!signal?.aborted) fail('移除失败', e)
  } finally {
    removing.value = false
    // 按下的那个按钮没了
    void nextTick(() => { if (props.show && document.activeElement === document.body) rootRef.value?.focus({ preventScroll: true }) })
  }
}

// 点地名旁的星：以那个位置为圆心设好，再到「常用地点」里改名、调范围
function star(name: string, at: LatLng) {
  const signal = writeSignal()
  guard(async () => {
    if (props.writesBlocked || signal?.aborted) return
    try {
      const { favorite: made } = await createFavorite({ name: name.slice(0, 30), lat: at.lat, lng: at.lng, radius: FAVORITE_RADIUS.default }, signal)
      if (signal?.aborted) return
      await loadFavorites()
      if (signal?.aborted) return
      tab.value = 'favorites'
      showFavorite(made!.id)
      selectName.value = true
      notify(ui('已设为常用地点'))
    } catch (e) {
      if (!signal?.aborted) fail('设置失败', e)
    }
  })
}

// ---- 地图：三个标签页共用一个 ----
const mapSlot = providePlaceMap()
const mapTarget = computed(() => mapSlot.host.value ?? mapHolder.value)
const mapSeen = ref(false)
watch(() => mapSlot.view.value, (v) => { if (v) mapSeen.value = true })

useFirstPage(() => !!props.paged && !groupsLoading.value)
</script>
