<template>
  <section ref="mid" class="pe-mid" :class="{ glide, dragging }" :aria-label="ui('照片')">
    <!-- 地图铺满中间，照片盖在它的下半部。拖横条只移动照片这一层 -->
    <div class="pe-map-frame" :style="{ '--y': `${top}px` }"><slot /></div>
    <button type="button" class="pe-map-only" :aria-pressed="shut" :aria-label="mapOnlyLabel" v-tooltip.bottom="mapOnlyLabel" @click="toggleCurtain">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="shut ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'" /></svg>
    </button>
    <div class="pe-curtain" :style="{ top: `${top}px` }">
      <div class="pe-bar" role="separator" aria-orientation="horizontal" tabindex="0" :aria-label="ui('照片区高度')" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="shown"
        @pointerdown="onPointerDown" @keydown="onKey"><i></i></div>
      <div ref="countRow" class="pe-count-row" :inert="shut">
        <slot name="selection">
          <span>{{ isEnglish ? `${picked.size} selected` : `已选 ${picked.size} 张` }}</span>
          <button type="button" class="pe-link" :aria-label="allPicked ? ui('取消全选') : ui('全选')" @click="toggleAll">{{ allPicked ? ui('取消全选') : ui('全选') }}</button>
        </slot>
      </div>
      <div ref="grid" class="pe-grid" :inert="shut">
        <PhotoRows :rows="rows">
          <template #cell="{ cell }">
            <div class="pe-tile" :data-tile="cell.card.photo.id" :style="{ left: `${cell.left}px`, top: `${cell.top}px`, width: `${cell.width}px`, height: `${cell.height}px` }">
              <template v-for="item in [byId.get(cell.card.photo.id)!]" :key="item.id">
                <button type="button" class="pe-select-photo" :aria-label="trackView ? ui('查看第 {0} 张照片', order.get(item.id)! + 1) : item.disabled ? item.tip : selectLabel(order.get(item.id)!)"
                  :aria-description="trackView ? item.tip : item.note" :aria-disabled="(!trackView && item.disabled) || undefined" :aria-pressed="trackView || item.disabled ? undefined : picked.has(item.id)"
                  :class="{ located: trackView && located === item.id, picked: trackView && picked.has(item.id), skipped: trackView && item.disabled }"
                  :aria-current="trackView && located === item.id ? 'true' : undefined" v-tooltip.bottom="trackView ? undefined : item.tip"
                  @click="activateTile(item.id)" @dblclick="open(item.id)">
                  <img v-if="item.thumbnailUrl" :src="item.thumbnailUrl" alt="" decoding="async" draggable="false" />
                  <slot name="caption" :item="item"><span v-if="item.different" class="pe-thumb-name">{{ item.name || ui(UNNAMED_PLACE) }}</span></slot>
                  <span v-if="!trackView && picked.has(item.id)" class="pe-check" aria-hidden="true">✓</span>
                </button>
                <button v-if="trackView && !item.disabled" type="button" class="pe-tick" :aria-label="selectLabel(order.get(item.id)!)"
                  :aria-description="item.tip" :aria-pressed="picked.has(item.id)" @click.stop="toggle(item.id)" @dblclick.stop>
                  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
                </button>
                <button type="button" class="pe-zoom" :aria-label="ui('看大图')" v-tooltip="ui('看大图')" @click="open(item.id)">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6M7 10h6m-3-3v6"/></svg>
                </button>
              </template>
            </div>
          </template>
        </PhotoRows>
      </div>
    </div>
    <dialog ref="dialog" class="pe-lightbox" :aria-label="ui('看大图')" @close="finishViewing">
    <PhotoView v-if="viewing && photoId" :key="setKey" ref="viewRef" class="pe-view" tabindex="-1" role="group" :aria-label="isEnglish ? `Photo ${index + 1} of ${photos.length}` : `第 ${index + 1} 张，共 ${photos.length} 张`"
      :photos="views" :photo-index="index" :thumb-tip="(p) => byId.get(p.id)?.label ?? ''" @select="(id) => (wanted = id)" @notice="(text, error) => emit('notice', text, error)">
      <template #actions>
        <div v-if="current" class="pe-caption">
          <strong v-tooltip.bottom="current.name || ''">{{ current.name || ui(UNNAMED_PLACE) }}</strong>
          <span v-if="current.named">{{ isEnglish ? 'Custom name' : '手动命名' }}</span>
        </div>
      </template>
      <template #icons-after>
        <button type="button" class="icon-btn" :aria-label="ui('关闭大图')" v-tooltip.bottom="ui('关闭大图')" @click="dialog?.close()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </template>
      <template #strip-top>
        <div class="pe-count-row">
          <button v-if="!trackView && !current?.disabled" type="button" class="pe-link" :aria-pressed="picked.has(photoId)" :aria-label="ui('选择当前照片')" @click="toggle(photoId)">{{ picked.has(photoId) ? ui('取消选择') : ui('选择此照片') }}</button>
          <span>{{ isEnglish ? `${picked.size} selected` : `已选 ${picked.size} 张` }}</span>
        </div>
      </template>
      <template #thumb="{ photo, active }">
        <span class="pe-marks">
          <span v-if="byId.get(photo.id)?.different" class="pe-thumb-name" aria-hidden="true">{{ byId.get(photo.id)?.name || ui(UNNAMED_PLACE) }}</span>
          <button v-if="!byId.get(photo.id)?.disabled" type="button" class="pe-tick" :tabindex="active ? 0 : -1" :aria-pressed="picked.has(photo.id)" :aria-label="selectLabel(order.get(photo.id)!)" @click.stop="toggle(photo.id)" @dblclick.stop>
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
          </button>
        </span>
      </template>
    </PhotoView>
    </dialog>
  </section>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../../composables/uiText'
import { placeFailure, wallClock } from './placeText'
/** 「地点」的中间：地图和盖在下面的照片。看大图和照片查看器是同一个组件，缩略图上多一个勾选圆圈 */
import { nextTick, computed, ref, shallowRef, watch } from 'vue'
import { requestPhotos, usePhotosStore, type Photo } from '../../../stores/photos'
import { isAllSelected, toggleAllSelected } from '../../../utils/gallerySelection'
import { blocksWithin } from '../galleryRows'
import { fetchSegmentPage, UNNAMED_PLACE } from '../../../utils/placesApi'
import PhotoRows from '../PhotoRows.vue'
import PhotoView from '../PhotoView.vue'
import { useScrollRows } from '../useScrollRows'
import { useCurtain } from './curtain'

export interface PlacePhoto {
  id: string
  thumbnailUrl: string | null
  /** 悬停缩略图时的说明 */
  name: string | null
  label: string
  named?: boolean
  different?: boolean
  /** 读屏补充说明，内容与 caption 插槽里显示的一致 */
  note?: string
  tip?: string
  disabled?: boolean
}

const props = defineProps<{
  segmentVersion?: string
  photos: PlacePhoto[]
  /** 哪一组；换了就重新打开看图部分 */
  setKey: string | number
  /** 先看哪一张；不在这一组里就看第一张 */
  startId: string | null
  /** GPX 轨迹页签 */
  trackView?: boolean
}>()
const picked = defineModel<Set<string>>('picked', { required: true })
const emit = defineEmits<{ (e: 'stale', id: string): void; (e: 'notice', text: string, error: boolean): void; (e: 'locate', id: string): void }>()

const mid = ref<HTMLElement | null>(null)
const { top, shut, glide, dragging, shown, toggle: toggleCurtain, onPointerDown, onKey } = useCurtain(mid)
const mapOnlyLabel = computed(() => shut.value ? ui('显示照片') : ui('地图占满中间'))
const viewing = ref(false)
const dialog = ref<HTMLDialogElement>()
const grid = ref<HTMLElement | null>(null)
async function open(id: string) {
  wanted.value = id
  viewing.value = true
  await nextTick()
  dialog.value?.showModal()
  viewRef.value?.$el.focus()
}
watch(() => props.setKey, () => {
  dialog.value?.close()
  rows.toTop()
})
const countRow = ref<HTMLElement | null>(null)
const viewRef = ref<InstanceType<typeof PhotoView> | null>(null)
const pages = shallowRef(new Map<string, PlacePhoto>())
const byId = computed(() => new Map(props.photos.map((p) => [p.id, pages.value.get(p.id) ?? p])))
const order = computed(() => new Map(props.photos.map((p, i) => [p.id, i])))

// ---- 照片和画廊一样排成等高的行。比例在图库数据里，直接打开这一页时要等它读到 ----
const store = usePhotosStore()
watch(() => props.segmentVersion, version => {
  if (!version && !store.items.length && !store.loading) void store.fetchAll()
}, { immediate: true })
const stored = computed(() => new Map(store.items.map((p) => [p.id, p])))
const parts = computed(() => !props.segmentVersion && !store.items.length && store.loading ? []
  : [{ key: 'all', cards: props.photos.map((p) => ({ photo: props.segmentVersion ? p as unknown as Photo : stored.value.get(p.id) ?? ({ id: p.id } as Photo), seq: null })) }])
const rows = useScrollRows({ scroller: grid, parts, target: 155, head: 0 })

// 点过的那张。同一组重新读取（保存之后）时留在原来那张
const wanted = ref<string | null>(null)
// 勾选框和大图也会改变 wanted。地图定位框只跟随明确查看的照片。
const located = ref<string | null>(null)
const photoId = computed(() => [wanted.value, props.startId].find((id) => id && order.value.has(id)) ?? props.photos[0]?.id ?? null)
const index = computed(() => order.value.get(photoId.value ?? '') ?? 0)

// ---- 照片的完整数据（预览地址、对焦点、有没有 RAW 等）：列表里没有，看到附近时才分段读；读到之前显示缩略图 ----
const BLOCK = 60
const AHEAD = 10
// 整组勾选只依赖编号，缩略图和拍摄时间按当前可见行补齐。
watch([() => props.segmentVersion, () => props.setKey], ([version, key], _, cleanup) => {
  pages.value = new Map()
  if (!version) return
  let active = true
  const loaded = new Set<number>()
  const stop = watch([rows.range, rows.layout, index, viewing], async () => {
    const offsets = new Set<number>()
    for (const row of blocksWithin(rows.layout.value.rows, rows.range.value)) {
      for (const cell of row.cells) offsets.add(Math.floor(order.value.get(cell.card.photo.id)! / BLOCK) * BLOCK)
    }
    if (viewing.value) for (const i of [index.value - AHEAD, index.value, index.value + AHEAD]) {
      if (i >= 0 && i < props.photos.length) offsets.add(Math.floor(i / BLOCK) * BLOCK)
    }
    for (const offset of offsets) {
      if (!active || loaded.has(offset)) continue
      loaded.add(offset)
      try {
        const page = await fetchSegmentPage(version, String(key), offset)
        if (!active) return
        const next = new Map(pages.value)
        for (const p of page) next.set(p.id, { ...props.photos[order.value.get(p.id)!], ...p, label: wallClock(p.dateTaken) })
        pages.value = next
      } catch (e) {
        if (active && (e as { status?: number }).status === 409) {
          const top = grid.value?.scrollTop ?? 0
          const visible = blocksWithin(rows.layout.value.rows, [top, top + (grid.value?.clientHeight ?? 0)])
          const anchor = viewing.value ? photoId.value : visible[0]?.cells[0]?.card.photo.id ?? props.photos[offset]?.id
          if (anchor) emit('stale', anchor)
          return
        }
        loaded.delete(offset)
        if (active) emit('notice', placeFailure('读取照片失败', e), true)
      }
    }
  }, { immediate: true })
  cleanup(() => { active = false; stop() })
}, { immediate: true })
const details = shallowRef(new Map<string, Photo>())
const asked = new Set<string>()
const views = computed(() => props.photos.map((p) => details.value.get(p.id) ?? ({ id: p.id, thumbnailUrl: byId.value.get(p.id)?.thumbnailUrl ?? undefined } as Photo)))
watch([() => props.photos, index, viewing], ([list, i, active]) => {
  if (!active) return
  const blocks = new Set([i - AHEAD, i, i + AHEAD].filter((k) => k >= 0 && k < list.length).map((k) => Math.floor(k / BLOCK)))
  for (const b of blocks) void load(list.slice(b * BLOCK, (b + 1) * BLOCK).map((p) => p.id).filter((id) => !asked.has(id)))
}, { immediate: true })
async function load(ids: string[]) {
  if (!ids.length) return
  ids.forEach((id) => asked.add(id))
  try {
    const next = new Map(details.value)
    const rows = await requestPhotos(ids)
    details.value.forEach((p, id) => next.set(id, p))
    rows.forEach((p) => next.set(p.id, p))
    details.value = next
  } catch (e: any) {
    ids.forEach((id) => asked.delete(id))
    emit('notice', placeFailure('读取照片失败', e), true)
  }
}

// ---- 勾选 ----
const allPicked = computed(() => isAllSelected(new Set(order.value.keys()), picked.value))
const toggleAll = () => { picked.value = toggleAllSelected(new Set(order.value.keys()), picked.value) }
const selectLabel = (i: number) => isEnglish.value ? `Select photo ${i + 1}` : `选择第 ${i + 1} 张`
function activateTile(id: string) {
  if (!props.trackView) return toggle(id, true)
  located.value = wanted.value = id
  emit('locate', id)
}
function finishViewing() {
  viewing.value = false
  if (props.trackView && photoId.value && located.value !== photoId.value) {
    activateTile(photoId.value)
    void reveal(photoId.value)
  }
}
function toggle(id: string, focusPhoto = false) {
  if (byId.value.get(id)?.disabled) return
  if (focusPhoto) wanted.value = id
  const next = new Set(picked.value)
  if (!next.delete(id)) next.add(id)
  picked.value = next
}

const current = computed(() => props.photos[index.value])

/** 只滚动照片区，让这张露出来 */
let awaited: { id: string; focus: boolean } | null = null
async function reveal(id: string, focus = false) {
  // 照片还没排出来：排好再滚
  awaited = await rows.reveal(id) ? null : { id, focus }
  if (!awaited && focus) grid.value?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(id)}"] .pe-select-photo`)?.focus({ preventScroll: true })
}
watch(rows.layout, () => { if (awaited) void reveal(awaited.id, awaited.focus) }, { flush: 'post' })

// 从地图定位照片，只移动焦点，不改勾选。
async function locate(id: string) {
  if (!order.value.has(id)) return
  located.value = wanted.value = id
  await reveal(id, !shut.value)
}

defineExpose({
  locate,
  reveal,
  wanted,
  countRow,
  current,
  view: (id: string | null) => { wanted.value = id },
  handleKey: (e: KeyboardEvent) => viewRef.value?.handleKey(e) ?? false,
  toggleCurrent: () => { if (photoId.value) toggle(photoId.value) },
  focus: () => (viewRef.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }),
  unzoom: () => {
    if (!dialog.value?.open) return false
    dialog.value.close()
    return true
  },
})
</script>
