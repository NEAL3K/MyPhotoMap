<template>
  <PlacePhotos class="pe-fill" ref="stage" v-model:picked="picked" :photos="stagePhotos" :set-key="entry.id" :start-id="currentId" @notice="(text, error) => emit('notice', text, error)">
    <div ref="mapHost" class="pe-map"></div>
    <button v-if="moved && !poi" type="button" class="pe-map-action pe-near" :aria-label="ui('查此处附近地点')" :disabled="querying" @click="lookup">{{ querying ? ui('查找中…') : ui('查此处附近地点') }}</button>
  </PlacePhotos>

  <section class="pe-right">
    <PlacePicker ref="picker" :scope="entry.id" :sections="sections" :limits="{ favorite: 3, hand: 5 }" :selected="choice" :originals="originals" :typed="{ meta: moved ? '' : ui('不上地图') }" :favorites="favorites"
      @pick="pick" @star="(c) => emit('star', c.name!, { lat: c.lat!, lng: c.lng! })" @open-favorite="(id) => emit('open-favorite', id)">
      <button v-if="action && !nameOnly" type="button" class="pe-link" :disabled="saving || !picked.size"
        :aria-label="action.label" :aria-description="action.description || undefined" @click="save(null)">{{ action.label }}
        <span v-if="action.warning" class="pe-restore-warning">{{ action.warning }}</span>
      </button>
    </PlacePicker>
    <button v-if="point" type="button" class="pe-link" :aria-label="ui('重新获取候选')" :disabled="querying" @click="refresh">{{ ui('重新获取候选') }}</button>
    <button v-if="nameOnly && action" type="button" class="pe-link" :disabled="saving || !picked.size" v-tooltip="action.tip"
      :aria-label="action.label" :aria-description="action.description || undefined" @click="save(null)">{{ action.label }}
      <span v-if="action.warning" class="pe-restore-warning">{{ action.warning }}</span>
    </button>
    <SaveButton v-model:name-only="nameOnlyMode" :split="!!nameOnly && !!moved" :blocked="blocked" :saving="saving" :error="error || warning" @save="save(choice)" />
  </section>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../../composables/uiText'
/** 「未标地点」：给没有 GPS 的照片选地点，在地图上拖图钉调整位置 */
import { computed, ref, shallowRef, watch } from 'vue'
import type { PlaceGroupSummary } from '../../../stores/photos'
import {
  coveredNames, favoriteChoice, fetchHandNames, fillPlaces, handChoice, matchAlbumPlaces, matchFavorites, matchNames, suggestionChoice,
  type FavoritePlace, type HandName, type LatLng, type PlaceChoice, type PlaceSuggestion, type UnplacedPhoto,
} from '../../../utils/placesApi'
import { placeDraft, defaultPicked, resumeSelection, type PlaceSelection } from '../placeScope'
import PlacePhotos, { type PlacePhoto } from './PlacePhotos.vue'
import PlacePicker from './PlacePicker.vue'
import SaveButton from './SaveButton.vue'
import { useMapPick } from './useMapPick'
import { usePlaceMap } from './placeMap'
import { fillRestore, restoreButton, restoreFailure, restoreResult } from './restoreText'
import { placeFailure, wallClock } from './placeText'

export interface FillEntry {
  id: string
  photos: UnplacedPhoto[]
  suggestions: PlaceSuggestion[]
  /** 已经填过的地点（从查看器打开时） */
  current: PlaceChoice | null
  originalName?: string | null
}

const props = defineProps<{
  nameOnly?: boolean
  resume?: PlaceSelection | null
  entry: FillEntry
  favorites: FavoritePlace[]
  groups: PlaceGroupSummary[]
  /** 从查看器打开时的那张照片 */
  currentId: string | null
}>()
const emit = defineEmits<{
  (e: 'moved', r: { previous: unknown[]; photoIds: string[]; groupId: number | null; restoreMessage?: string }): void
  (e: 'saved', r: { previous: unknown[]; photoIds: string[]; restoreMessage?: string }): void
  (e: 'star', name: string, at: LatLng): void
  (e: 'open-favorite', id: number): void
  (e: 'notice', text: string, error: boolean): void
}>()

const stage = ref<InstanceType<typeof PlacePhotos> | null>(null)
const picker = ref<InstanceType<typeof PlacePicker> | null>(null)
const mapFocus = ref(0)
const choice = shallowRef<PlaceChoice | null>(null)
const point = shallowRef<LatLng | null>(null)
const { moved, nameOnlyMode, poi, results, querying, warning, move, onPoi, lookup } = useMapPick(pick, () => picker.value?.reset())
function refresh() {
  if (!moved.value) move(point.value)
  void lookup()
}
const picked = ref(new Set<string>())
const hands = shallowRef<HandName[]>([])
const saving = ref(false)
// 保留错误类型，切换界面语言时重新生成提示。
const failure = shallowRef<() => string>()
const error = computed(() => failure.value?.() ?? '')
let initial = ''

const originals = computed(() => coveredNames([{ locationName: props.entry.current?.name ?? null, placeOriginalName: props.entry.originalName }]))
const stagePhotos = computed<PlacePhoto[]>(() => props.entry.photos.map((p) => ({ id: p.id, thumbnailUrl: p.thumbnailUrl, name: props.entry.current ? props.entry.current.name : ui('未标地点'), label: wallClock(p.dateTaken) })))
const state = () => placeDraft(choice.value?.name, point.value, picker.value?.query)

// 换了一段照片：默认选中最近的推荐（保存才算确认）
watch(() => props.entry, async (entry) => {
  picker.value?.reset()
  failure.value = undefined
  hands.value = []
  move(null)
  pick(entry.current ?? (entry.suggestions[0] ? suggestionChoice(entry.suggestions[0]) : null))
  picked.value = props.resume ? resumeSelection(entry.photos, props.resume).picked : defaultPicked(entry.photos, props.currentId)
  initial = state()
  // 没有坐标的照片，周围指推荐地点（或已填的地点）的周围
  const at = entry.current?.lat != null ? [{ lat: entry.current.lat, lng: entry.current.lng! }] : entry.suggestions
  if (!at.length) return
  const list = await fetchHandNames(at.map(({ lat, lng }) => ({ lat, lng }))).catch(() => [])
  if (entry === props.entry) hands.value = list
}, { immediate: true })

function pick(c: PlaceChoice | null) {
  choice.value = c
  if (c && !['map', 'candidate', 'name'].includes(c.kind)) move(null)
  if (moved.value) { point.value = moved.value; return }
  mapFocus.value++
  point.value = c?.lat != null && c.lng != null ? { lat: c.lat, lng: c.lng } : null
}

function sections(q: string): PlaceChoice[][] {
  if (q) return [matchNames(props.entry.suggestions, q).map(suggestionChoice), matchFavorites(props.favorites, q).map(favoriteChoice), matchNames(hands.value, q).map(handChoice), matchAlbumPlaces(props.groups, q)]
  return [
    poi.value ? [poi.value] : [],
    results.value,
    props.entry.suggestions.map(suggestionChoice),
    props.favorites.map(favoriteChoice),
    hands.value.map(handChoice),
  ]
}

const mapHost = ref<HTMLElement | null>(null)
usePlaceMap(mapHost, () => {
  const fallback = props.groups[0] ?? props.favorites[0] ?? { lat: 0, lng: 0 }
  return {
    key: `${props.entry.id}|${mapFocus.value}`,
    point: point.value ?? fallback, pin: !!point.value, draggable: true,
    onPoi, onMove: (p) => {
      move(p)
      point.value = p
      if (!choice.value) choice.value = { ...p, kind: 'current', key: 'point', name: null, meta: '', groupId: null, city: null, country: null }
    },
  }
})

const saveAt = computed(() => nameOnlyMode.value ? null : point.value)
const blocked = computed(() => (!choice.value || (!saveAt.value && !choice.value.name) ? ui('先选择地点') : !picked.value.size ? ui('先勾选照片') : ''))

const restore = computed(() => props.entry.current && fillRestore([...picked.value], props.entry.current))
const action = computed(() => restore.value && restoreButton(restore.value, state() !== initial, isEnglish.value))

async function save(c: PlaceChoice | null) {
  if (saving.value) return
  const before = !c && restore.value
  const entry = props.entry
  const photoIds = [...picked.value]
  if (!photoIds.length) return
  saving.value = true
  failure.value = undefined
  try {
    const place = c && { name: c.name, lat: saveAt.value?.lat ?? null, lng: saveAt.value?.lng ?? null, city: c.city, country: c.country, groupId: moved.value ? null : c.groupId }
    const r = await fillPlaces([{ photoIds, place }])
    initial = state()
    const restoreMessage = before ? restoreResult(before, r.updated, isEnglish.value) : undefined
    if (props.nameOnly) emit('moved', { previous: r.previous, photoIds, groupId: r.updated[0]?.placeGroupId ?? null, restoreMessage })
    else emit('saved', { previous: r.previous, photoIds, restoreMessage })
  } catch (e: any) {
    if (entry === props.entry) failure.value = before ? () => restoreFailure(before, isEnglish.value, e) : () => placeFailure('保存失败', e)
  } finally {
    saving.value = false
  }
}

defineExpose({ isDirty: () => state() !== initial, isSaving: () => saving.value, stage })
</script>
