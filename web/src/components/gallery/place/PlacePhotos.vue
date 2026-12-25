<template>
  <section class="pe-mid" aria-label="照片">
    <PhotoView v-if="photoId" :key="setKey" ref="viewRef" class="pe-view" tabindex="-1" role="group" :aria-label="`第 ${index + 1} 张，共 ${photos.length} 张`"
      :photos="views" :photo-id="photoId" :thumb-tip="(p) => byId.get(p.id)?.label ?? ''" @select="(id) => (wanted = id)" @notice="(text, error) => emit('notice', text, error)">
      <template #actions>
        <div v-if="current" class="pe-caption">
          <strong v-tooltip.bottom="current.name || ''">{{ current.name || UNNAMED_PLACE }}</strong>
          <span v-if="current.named">手动命名</span>
        </div>
      </template>
      <template #strip-top>
        <div ref="countRow" class="pe-count-row">
          <span>已选 {{ picked.size }} 张</span>
          <button v-if="photos.length > 1" type="button" class="pe-link" @click="toggleAll">{{ allPicked ? '取消全选' : '全选' }}</button>
        </div>
      </template>
      <template #thumb="{ photo, active }">
        <span class="pe-marks">
          <span v-if="byId.get(photo.id)?.different" class="pe-thumb-name" aria-hidden="true">{{ byId.get(photo.id)?.name || UNNAMED_PLACE }}</span>
          <button type="button" class="pe-tick" :tabindex="active ? 0 : -1" :aria-pressed="picked.has(photo.id)" :aria-label="`选择第 ${order.get(photo.id)! + 1} 张`" @click="toggle(photo.id)">
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
          </button>
        </span>
      </template>
    </PhotoView>
  </section>
</template>

<script setup lang="ts">
/** 「地点」中间的看图部分：和照片查看器是同一个组件，缩略图上多一个勾选圆圈 */
import { computed, ref, shallowRef, watch } from 'vue'
import { requestPhotos, type Photo } from '../../../stores/photos'
import { isAllSelected, toggleAllSelected } from '../../../utils/gallerySelection'
import { UNNAMED_PLACE } from '../../../utils/placesApi'
import PhotoView from '../PhotoView.vue'

export interface PlacePhoto {
  id: string
  thumbnailUrl: string | null
  /** 悬停缩略图时的说明 */
  name: string | null
  label: string
  named?: boolean
  different?: boolean
}

const props = defineProps<{
  photos: PlacePhoto[]
  /** 哪一组；换了就重新打开看图部分 */
  setKey: string | number
  /** 先看哪一张；不在这一组里就看第一张 */
  startId: string | null
}>()
const picked = defineModel<Set<string>>('picked', { required: true })
const emit = defineEmits<{ (e: 'notice', text: string, error: boolean): void }>()

const countRow = ref<HTMLElement | null>(null)
const viewRef = ref<InstanceType<typeof PhotoView> | null>(null)
const byId = computed(() => new Map(props.photos.map((p) => [p.id, p])))
const order = computed(() => new Map(props.photos.map((p, i) => [p.id, i])))

// 点过的那张。同一组重新读取（保存之后）时留在原来那张
const wanted = ref<string | null>(null)
const photoId = computed(() => [wanted.value, props.startId].find((id) => id && order.value.has(id)) ?? props.photos[0]?.id ?? null)
const index = computed(() => order.value.get(photoId.value ?? '') ?? 0)

// ---- 照片的完整数据（预览地址、对焦点、有没有 RAW 等）：列表里没有，看到附近时才分段读；读到之前显示缩略图 ----
const BLOCK = 60
const AHEAD = 10
const details = shallowRef(new Map<string, Photo>())
const asked = new Set<string>()
const views = computed(() => props.photos.map((p) => details.value.get(p.id) ?? ({ id: p.id, thumbnailUrl: p.thumbnailUrl ?? undefined } as Photo)))
watch([() => props.photos, index], ([list, i]) => {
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
    emit('notice', `读取照片失败：${e?.message || String(e)}`, true)
  }
}

// ---- 勾选 ----
const allPicked = computed(() => isAllSelected(new Set(order.value.keys()), picked.value))
const toggleAll = () => { picked.value = toggleAllSelected(new Set(order.value.keys()), picked.value) }
function toggle(id: string) {
  const next = new Set(picked.value)
  if (!next.delete(id)) next.add(id)
  picked.value = next
}

const current = computed(() => props.photos[index.value])

defineExpose({
  countRow,
  current,
  view: (id: string | null) => { wanted.value = id },
  handleKey: (e: KeyboardEvent) => viewRef.value?.handleKey(e) ?? false,
  toggleCurrent: () => { if (photoId.value) toggle(photoId.value) },
  focus: () => (viewRef.value?.$el as HTMLElement | undefined)?.focus({ preventScroll: true }),
  /** 放大着就还原，返回 true */
  unzoom: () => {
    if (!viewRef.value?.isZoomed) return false
    viewRef.value.resetZoom()
    return true
  },
})
</script>
