<template>
  <section class="pe-col pe-names">
    <PlacePicker ref="pickerRef" :suggestions="entry.suggestions" :favorites="favorites" :groups="groups" :selected="choice"
      name-only starrable @pick="pick" @star="(c) => emit('star', c)" />
  </section>

  <section class="pe-col pe-scope">
    <div class="pe-count-row">
      <span>已选 {{ picked.size }} 张</span>
      <button v-if="entry.photos.length > 1" type="button" class="pe-link" @click="toggleAll">{{ allPicked ? '取消全选' : '全选' }}</button>
    </div>
    <div class="pe-grid-wrap">
      <div class="pe-grid pickable">
        <button v-for="(ph, i) in entry.photos" :key="ph.id" type="button" class="pe-thumb"
          :class="{ on: picked.has(ph.id), dim: !picked.has(ph.id), current: ph.id === currentId }"
          :aria-pressed="picked.has(ph.id)" :aria-label="`第 ${i + 1} 张 ${wallClock(ph.dateTaken)}`"
          v-tooltip.bottom="wallClock(ph.dateTaken)" @click="toggle(ph.id)">
          <img v-if="ph.thumbnailUrl" :src="ph.thumbnailUrl" alt="" loading="lazy" draggable="false" />
          <span v-if="picked.has(ph.id)" class="pe-thumb-check" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2"
              stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
          </span>
          <span v-if="ph.id === currentId" class="pe-thumb-cur">当前</span>
        </button>
      </div>
    </div>
    <div ref="mapHost" class="pe-map">
      <p v-if="!point" class="pe-map-empty">{{ choice ? '没有坐标，不显示在地图上' : '选择地点后可在地图上调整位置' }}</p>
    </div>
  </section>

  <Teleport :to="footer">
    <p v-if="error" class="pe-error" role="alert">{{ error }}</p>
    <footer class="pe-foot">
      <div class="pe-foot-left">
        <button v-if="entry.current" type="button" class="pe-link" :disabled="saving" @click="save(null)">清除地点</button>
      </div>
      <div class="pe-foot-right">
        <button type="button" class="act-btn quiet" :disabled="saving" @click="emit('cancel')">取消</button>
        <button v-tooltip="blocked" type="button" class="act-btn primary" :disabled="saving"
          :aria-disabled="blocked ? 'true' : undefined" :aria-description="blocked || undefined"
          @click="choice && !blocked && save(choice)">保存</button>
      </div>
    </footer>
  </Teleport>
</template>

<script setup lang="ts">
/** 给没有 GPS 的照片填地点：左边选地点，右边选照片、在地图上拖图钉调整位置 */
import { computed, ref, shallowRef, watch } from 'vue'
import type { PlaceGroupSummary } from '../../../stores/photos'
import { fillPlaces, suggestionChoice, type FavoritePlace, type LatLng, type PlaceChoice, type PlaceSuggestion, type UnplacedPhoto } from '../../../utils/placesApi'
import { wallClock } from './placeText'
import { isAllSelected, toggleAllSelected } from '../../../utils/gallerySelection'
import { usePlaceMap } from './placeMap'
import PlacePicker from './PlacePicker.vue'

export interface FillEntry {
  id: string
  photos: UnplacedPhoto[]
  suggestions: PlaceSuggestion[]
  /** 已经填过的地点（从查看器打开时） */
  current: PlaceChoice | null
}

const props = defineProps<{
  entry: FillEntry
  favorites: FavoritePlace[]
  groups: PlaceGroupSummary[]
  /** 从查看器打开时的那张照片：默认只选它；从菜单打开时默认全选 */
  currentId: string | null
  footer: HTMLElement
}>()
const emit = defineEmits<{
  (e: 'saved', previous: unknown[], cleared: boolean): void
  (e: 'star', c: PlaceChoice): void
  (e: 'cancel'): void
}>()

const pickerRef = ref<InstanceType<typeof PlacePicker> | null>(null)
const choice = shallowRef<PlaceChoice | null>(null)
const point = shallowRef<LatLng | null>(null)
const picked = ref(new Set<string>())
const saving = ref(false)
const error = ref('')
let initial = ''

const defaultPicked = () => {
  const ids = props.entry.photos.map((p) => p.id)
  return new Set(props.currentId && ids.includes(props.currentId) ? [props.currentId] : ids)
}
const state = () => JSON.stringify([choice.value?.key ?? null, point.value, [...picked.value].sort()])

// 换了一段照片：默认选中最近的推荐（保存才算确认）
watch(() => props.entry, () => {
  pickerRef.value?.reset()
  error.value = ''
  saving.value = false
  const first = props.entry.current ?? (props.entry.suggestions[0] ? suggestionChoice(props.entry.suggestions[0]) : null)
  pick(first)
  picked.value = defaultPicked()
  initial = state()
}, { immediate: true })

function pick(c: PlaceChoice | null) {
  choice.value = c
  point.value = c?.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null
}

function toggle(id: string) {
  const next = new Set(picked.value)
  if (!next.delete(id)) next.add(id)
  picked.value = next
}
const photoIds = computed(() => new Set(props.entry.photos.map((p) => p.id)))
const allPicked = computed(() => isAllSelected(photoIds.value, picked.value))
const toggleAll = () => { picked.value = toggleAllSelected(photoIds.value, picked.value) }

const mapHost = ref<HTMLElement | null>(null)
usePlaceMap(mapHost, () => point.value && choice.value
  ? { key: `${props.entry.id}|${choice.value.key}`, point: point.value, draggable: true, onMove: (p) => { point.value = p } }
  : null)

const blocked = computed(() => (!choice.value ? '先选择地点' : !picked.value.size ? '先勾选照片' : ''))

async function save(c: PlaceChoice | null) {
  if (saving.value) return
  const entry = props.entry
  saving.value = true
  error.value = ''
  try {
    const place = c && { name: c.name, lat: point.value?.lat ?? null, lng: point.value?.lng ?? null, city: c.city, country: c.country, groupId: c.groupId }
    const r = await fillPlaces([{ photoIds: c ? [...picked.value] : entry.photos.map((p) => p.id), place }])
    initial = state()
    emit('saved', r.previous, !c)
  } catch (e: any) {
    if (entry === props.entry) error.value = `保存失败：${e?.message || String(e)}`
  } finally {
    saving.value = false
  }
}

defineExpose({ isDirty: () => state() !== initial, isSaving: () => saving.value })
</script>
