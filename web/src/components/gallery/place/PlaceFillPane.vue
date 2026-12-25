<template>
  <PlacePhotos ref="stage" v-model:picked="picked" :photos="stagePhotos" :set-key="entry.id" :start-id="currentId" @notice="(text, error) => emit('notice', text, error)" />

  <section class="pe-right">
    <PlacePicker ref="picker" :scope="entry.id" :sections="sections" :more="favorites.length > FIRST_FAVORITES || hands.length > FIRST_HANDS" :selected="choice" :originals="originals" :typed="{ meta: '不上地图' }" :favorites="favorites"
      @pick="pick" @star="(c) => emit('star', c.name!, { lat: c.lat!, lng: c.lng! })" @open-favorite="(id) => emit('open-favorite', id)">
      <button v-if="entry.current" type="button" class="pe-link" :disabled="saving" @click="save(null)">清除地点</button>
    </PlacePicker>
    <div v-show="point" ref="mapHost" class="pe-map"></div>
    <SaveButton :blocked="blocked" :saving="saving" :error="error" @save="save(choice)" />
  </section>
</template>

<script setup lang="ts">
/** 「未标地点」：给没有 GPS 的照片选地点，在地图上拖图钉调整位置 */
import { computed, ref, shallowRef, watch } from 'vue'
import type { PlaceGroupSummary } from '../../../stores/photos'
import {
  coveredNames, favoriteChoice, fetchHandNames, fillPlaces, handChoice, matchAlbumPlaces, matchFavorites, matchNames, suggestionChoice,
  type FavoritePlace, type HandName, type LatLng, type PlaceChoice, type PlaceSuggestion, type UnplacedPhoto,
} from '../../../utils/placesApi'
import { defaultPicked } from '../placeScope'
import PlacePhotos, { type PlacePhoto } from './PlacePhotos.vue'
import PlacePicker from './PlacePicker.vue'
import SaveButton from './SaveButton.vue'
import { usePlaceMap } from './placeMap'
import { wallClock } from './placeText'

export interface FillEntry {
  id: string
  photos: UnplacedPhoto[]
  suggestions: PlaceSuggestion[]
  /** 已经填过的地点（从查看器打开时） */
  current: PlaceChoice | null
  originalName?: string | null
}

const props = defineProps<{
  entry: FillEntry
  favorites: FavoritePlace[]
  groups: PlaceGroupSummary[]
  /** 从查看器打开时的那张照片 */
  currentId: string | null
}>()
const emit = defineEmits<{
  (e: 'saved', r: { previous: unknown[]; photoIds: string[]; cleared: boolean }): void
  (e: 'star', name: string, at: LatLng): void
  (e: 'open-favorite', id: number): void
  (e: 'notice', text: string, error: boolean): void
}>()

const stage = ref<InstanceType<typeof PlacePhotos> | null>(null)
const picker = ref<InstanceType<typeof PlacePicker> | null>(null)
const choice = shallowRef<PlaceChoice | null>(null)
const point = shallowRef<LatLng | null>(null)
const picked = ref(new Set<string>())
const hands = shallowRef<HandName[]>([])
const saving = ref(false)
const error = ref('')
let initial = ''

const originals = computed(() => coveredNames([{ locationName: props.entry.current?.name ?? null, placeOriginalName: props.entry.originalName }]))
const stagePhotos = computed<PlacePhoto[]>(() => props.entry.photos.map((p) => ({ id: p.id, thumbnailUrl: p.thumbnailUrl, name: props.entry.current ? props.entry.current.name : '未标地点', label: wallClock(p.dateTaken) })))
const state = () => JSON.stringify([choice.value?.key ?? null, point.value, [...picked.value].sort()])

// 换了一段照片：默认选中最近的推荐（保存才算确认）
watch(() => props.entry, async (entry) => {
  picker.value?.reset()
  error.value = ''
  hands.value = []
  pick(entry.current ?? (entry.suggestions[0] ? suggestionChoice(entry.suggestions[0]) : null))
  picked.value = defaultPicked(entry.photos, props.currentId)
  initial = state()
  // 没有坐标的照片，周围指推荐地点（或已填的地点）的周围
  const at = entry.current?.lat != null ? [{ lat: entry.current.lat, lng: entry.current.lng! }] : entry.suggestions
  if (!at.length) return
  const list = await fetchHandNames(at.map(({ lat, lng }) => ({ lat, lng }))).catch(() => [])
  if (entry === props.entry) hands.value = list
}, { immediate: true })

function pick(c: PlaceChoice | null) {
  choice.value = c
  point.value = c?.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null
}

const FIRST_FAVORITES = 3
const FIRST_HANDS = 5
function sections(q: string, expanded: boolean): PlaceChoice[][] {
  if (q) return [matchNames(props.entry.suggestions, q).map(suggestionChoice), matchFavorites(props.favorites, q).map(favoriteChoice), matchNames(hands.value, q).map(handChoice), matchAlbumPlaces(props.groups, q)]
  return [
    props.entry.suggestions.map(suggestionChoice),
    (expanded ? props.favorites : props.favorites.slice(0, FIRST_FAVORITES)).map(favoriteChoice),
    (expanded ? hands.value : hands.value.slice(0, FIRST_HANDS)).map(handChoice),
  ]
}

const mapHost = ref<HTMLElement | null>(null)
usePlaceMap(mapHost, () => point.value && choice.value
  ? { key: `${props.entry.id}|${choice.value.key}`, point: point.value, draggable: true, onMove: (p) => { point.value = p } }
  : null)

const blocked = computed(() => (!choice.value ? '先选择地点' : !picked.value.size ? '先勾选照片' : ''))

async function save(c: PlaceChoice | null) {
  if (saving.value) return
  const entry = props.entry
  const photoIds = c ? [...picked.value] : entry.photos.map((p) => p.id)
  saving.value = true
  error.value = ''
  try {
    const place = c && { name: c.name, lat: point.value?.lat ?? null, lng: point.value?.lng ?? null, city: c.city, country: c.country, groupId: c.groupId }
    const r = await fillPlaces([{ photoIds, place }])
    initial = state()
    emit('saved', { previous: r.previous, photoIds, cleared: !c })
  } catch (e: any) {
    if (entry === props.entry) error.value = `保存失败：${e?.message || String(e)}`
  } finally {
    saving.value = false
  }
}

defineExpose({ isDirty: () => state() !== initial, isSaving: () => saving.value, stage })
</script>
