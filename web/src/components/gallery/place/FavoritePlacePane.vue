<template>
  <section class="pe-mid is-map">
    <div ref="mapHost" class="pe-map is-full"></div>
  </section>

  <section class="pe-right">
    <template v-if="draft">
      <input ref="nameRef" v-model="draft.name" class="text-input pe-input" type="text" maxlength="30" spellcheck="false" aria-label="名字" @keydown.enter="!blocked && save()" />
      <!-- 没有地图时没有圆点可拖，改用滑杆 -->
      <label v-if="tokenLoaded && !token" class="pe-radius">
        <input v-model.number="draft.radius" type="range" aria-label="范围半径" :min="FAVORITE_RADIUS.min" :max="FAVORITE_RADIUS.max" :step="FAVORITE_RADIUS.step" />
        <span>{{ draft.radius }} 米</span>
      </label>
      <div ref="gridRef" class="pe-inside" @scroll.passive="onScroll">
        <img v-for="p in inside.slice(0, limit)" :key="p.id" :src="p.thumbnailUrl ?? ''" alt="" loading="lazy" draggable="false" />
      </div>
      <SaveButton :blocked="blocked" :saving="saving" :error="error" @save="save" />
    </template>
    <PlacePicker v-else-if="adding" ref="picker" :sections="albumPlaces" :selected="null" @pick="start" />
  </section>
</template>

<script setup lang="ts">
/** 常用地点：起名字、在地图上拖出范围。范围内的照片显示这个名字，原地名保留 */
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import type { PlaceGroupSummary } from '../../../stores/photos'
import { useMapboxToken } from '../../../composables/mapboxToken'
import { distanceMeters } from '../../../utils/photoPoint'
import {
  createFavorite, FAVORITE_RADIUS, matchAlbumPlaces, updateFavorite,
  type FavoriteChange, type FavoriteInput, type FavoritePlace, type LatLng, type PlaceChoice,
} from '../../../utils/placesApi'
import PlacePicker from './PlacePicker.vue'
import SaveButton from './SaveButton.vue'
import { usePlaceMap } from './placeMap'

const props = defineProps<{
  favorite: FavoritePlace | null
  /** 正在添加新的 */
  adding: boolean
  groups: PlaceGroupSummary[]
  /** 刚用星设的：选中名字，方便改成「家」之类 */
  selectName: boolean
}>()
const emit = defineEmits<{
  (e: 'saved', r: FavoriteChange): void
  /** 圈里现在有几张；拖动时随时变化 */
  (e: 'count', n: number | null): void
}>()

const { token, loaded: tokenLoaded } = useMapboxToken()
const draft = ref<FavoriteInput | null>(null)
const nameRef = ref<HTMLInputElement | null>(null)
const picker = ref<InstanceType<typeof PlacePicker> | null>(null)
const mapHost = ref<HTMLElement | null>(null)
const saving = ref(false)
const error = ref('')
let serial = 0
/** 还没选地点时地图停在哪 */
const home = shallowRef<LatLng | null>(null)

// 列表重新读取后内容没变就不动，正在改的不会丢
const same = () => JSON.stringify([props.adding, props.favorite && [props.favorite.id, props.favorite.name, props.favorite.lat, props.favorite.lng, props.favorite.radius]])
watch(same, () => {
  const f = props.favorite
  serial++
  error.value = ''
  if (draft.value) home.value = { lat: draft.value.lat, lng: draft.value.lng }
  draft.value = f ? { name: f.name, lat: f.lat, lng: f.lng, radius: f.radius } : null
  limit.value = PAGE
  if (f && props.selectName) selectName()
  if (props.adding) void nextTick(() => picker.value?.focus())
}, { flush: 'post' })
onMounted(() => {
  const f = props.favorite
  if (!f) return
  draft.value = { name: f.name, lat: f.lat, lng: f.lng, radius: f.radius }
  if (props.selectName) selectName()
})

function selectName() {
  void nextTick(() => { nameRef.value?.focus(); nameRef.value?.select() })
}
const albumPlaces = (q: string) => [matchAlbumPlaces(props.groups, q)]
function start(c: PlaceChoice) {
  if (c.lat == null || c.lng == null) return
  serial++
  draft.value = { name: (c.name ?? '').slice(0, 30), lat: c.lat, lng: c.lng, radius: FAVORITE_RADIUS.default }
  selectName()
}

const dirty = computed(() => {
  const d = draft.value
  const f = props.favorite
  return !!d && (!f || d.name.trim() !== f.name || d.lat !== f.lat || d.lng !== f.lng || d.radius !== f.radius)
})
const blocked = computed(() => (!draft.value?.name.trim() ? '先填写名字' : !dirty.value ? '没有修改' : ''))

// ---- 照片：拖动范围时即时算出圈里有哪些，保存后的张数以服务端为准 ----
type Located = LatLng & { id: string; thumbnailUrl: string | null; dateTaken: string | null }
const located = shallowRef<Located[] | null>(null)
void (async () => {
  try {
    const res = await fetch('/api/photos/locations')
    if (!res.ok) return
    const rows = (await res.json()) as (Omit<Located, 'lat' | 'lng'> & { latitude: number; longitude: number })[]
    located.value = rows.map((p) => ({ id: p.id, thumbnailUrl: p.thumbnailUrl, dateTaken: p.dateTaken, lat: p.latitude, lng: p.longitude }))
      .sort((a, b) => (b.dateTaken ?? '').localeCompare(a.dateTaken ?? ''))
  } catch { /* 读不到时不画照片 */ }
})()
const nearby = computed(() => {
  const lat = draft.value?.lat
  const lng = draft.value?.lng
  return lat == null || lng == null || !located.value ? [] : located.value.filter((p) => distanceMeters(p, { lat, lng }) <= FAVORITE_RADIUS.max * 3)
})
const inside = computed(() => nearby.value.filter((p) => distanceMeters(p, draft.value!) <= draft.value!.radius))
watch(() => (draft.value && props.favorite && located.value ? inside.value.length : null), (n) => emit('count', n))

// 照片多时先显示一部分，滚到底再接着显示
const PAGE = 40
const limit = ref(PAGE)
const gridRef = ref<HTMLElement | null>(null)
function onScroll() {
  const el = gridRef.value
  if (el && limit.value < inside.value.length && el.scrollTop + el.clientHeight > el.scrollHeight - 400) limit.value += PAGE
}

usePlaceMap(mapHost, () => {
  const d = draft.value
  if (!d) {
    const at = home.value ?? props.groups[0]
    return at ? { key: 'fav:none', point: { lat: at.lat, lng: at.lng }, pin: false, draggable: false } : null
  }
  return {
    key: `fav:${props.favorite?.id ?? 'new'}:${serial}`,
    point: { lat: d.lat, lng: d.lng },
    radius: d.radius,
    draggable: true,
    dots: nearby.value,
    onMove: (p) => { if (draft.value) Object.assign(draft.value, p) },
    onRadius: (r) => { if (draft.value) draft.value.radius = r },
  }
})

async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    const d = { ...draft.value!, name: draft.value!.name.trim() }
    emit('saved', props.favorite ? await updateFavorite(props.favorite.id, d) : await createFavorite(d))
  } catch (e: any) {
    error.value = `保存失败：${e?.message || String(e)}`
  } finally {
    saving.value = false
  }
}

defineExpose({ isDirty: () => dirty.value, isSaving: () => saving.value, stage: null })
</script>
