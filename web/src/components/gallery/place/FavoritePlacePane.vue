<template>
  <section class="pe-mid is-map">
    <div ref="mapHost" class="pe-map"></div>
  </section>

  <section class="pe-right pe-favorite">
    <template v-if="draft">
      <input ref="nameRef" v-model="draft.name" class="text-input pe-input" type="text" maxlength="30" spellcheck="false" :aria-label="ui('名字')" @keydown.enter="!blocked && save()" />
      <div v-if="rows.length" class="pe-originals">
        <span>{{ ui('原地名') }}</span>
        <div class="pe-original-list">
          <div v-for="r in rows" :key="r.name" class="pe-original" :class="{ excluded: r.excluded, on: filter === r.name }">
            <button type="button" :disabled="r.excluded" :aria-pressed="filter === r.name" @click="filter = filter === r.name ? null : r.name">
              <span v-tooltip="r.name">{{ r.name || ui(UNNAMED_PLACE) }}</span><small>{{ isEnglish ? photoCountText(r.count) : `${r.count} 张` }}</small>
            </button>
            <button type="button" class="pe-icon" :aria-label="(r.excluded ? ui('加回') : ui('移出')) + (isEnglish ? ` “${r.name || ui(UNNAMED_PLACE)}”` : `「${r.name || ui(UNNAMED_PLACE)}」`)"
              v-tooltip="r.excluded ? ui('加回') : ui('移出')" @click="toggle(r.name)">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
                <path :d="r.excluded ? 'M3 8h10M8 3v10' : 'M4 4l8 8M4 12l8-8'" />
              </svg>
            </button>
          </div>
        </div>
      </div>
      <PlacePicker :key="favorite?.id ?? 'new'" :scope="favorite?.id ?? 'new'" coordinates :center="formatCenter(draft)" :sections="empty" :selected="null" @pick="move" />
      <!-- 没有地图时没有圆点可拖，改用滑杆 -->
      <label v-if="tokenLoaded && !token" class="pe-radius">
        <input v-model.number="draft.radius" type="range" :aria-label="ui('范围半径')" :min="FAVORITE_RADIUS.min" :max="FAVORITE_RADIUS.max" :step="FAVORITE_RADIUS.step" />
        <span>{{ draft.radius }} {{ isEnglish ? 'm' : '米' }}</span>
      </label>
      <div ref="gridRef" class="pe-inside">
        <img v-for="p in displayed.slice(0, limit)" :key="p.id" :src="p.thumbnailUrl ?? ''" alt="" loading="lazy" draggable="false" />
        <span v-if="displayed.length > limit" ref="moreRef" aria-hidden="true"></span>
      </div>
      <SaveButton :blocked="blocked" :saving="saving" :error="error" @save="save" />
    </template>
    <PlacePicker v-else-if="adding" ref="picker" scope="add" coordinates :sections="albumPlaces" :selected="null" @pick="start" />
  </section>
</template>

<script setup lang="ts">
import { ui, isEnglish, photoCountText } from '../../../composables/uiText'
import { placeFailure } from './placeText'
/** 常用地点：起名字、在地图上拖出范围。范围内的照片显示这个名字，原地名保留 */
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import type { PlaceGroupSummary } from '../../../stores/photos'
import { useMapboxToken } from '../../../composables/mapboxToken'
import { distanceMeters } from '../../../utils/photoPoint'
import {
  createFavorite, favoritePhotos, favoriteSummary, type FavoriteSummary, FAVORITE_RADIUS, matchAlbumPlaces, UNNAMED_PLACE, updateFavorite, type FavoritePhoto,
  type FavoriteChange, type FavoriteInput, type FavoritePlace, type LatLng, type PlaceChoice,
} from '../../../utils/placesApi'
import { formatCenter } from './coordinates'
import PlacePicker from './PlacePicker.vue'
import SaveButton from './SaveButton.vue'
import { usePlaceMap } from './placeMap'
import { usePlaceWrites } from './placeWrites'

const writeSignal = usePlaceWrites()
const props = defineProps<{
  favorite: FavoritePlace | null
  favorites: FavoritePlace[]
  /** 正在添加新的 */
  adding: boolean
  groups: PlaceGroupSummary[]
  /** 刚用星设的：选中名字，方便改成「家」之类 */
  selectName: boolean
}>()
const emit = defineEmits<{
  (e: 'saved', r: FavoriteChange): void
  (e: 'summary', value: FavoriteSummary | null): void
}>()

const { token, loaded: tokenLoaded } = useMapboxToken()
const draft = ref<Required<FavoriteInput> | null>(null)
const nameRef = ref<HTMLInputElement | null>(null)
const picker = ref<InstanceType<typeof PlacePicker> | null>(null)
const mapHost = ref<HTMLElement | null>(null)
const saving = ref(false)
const error = ref('')
const serial = ref(0)
const filter = ref<string | null>(null)
const empty = () => []
/** 还没选地点时地图停在哪 */
const home = shallowRef<LatLng | null>(null)

// 列表重新读取后内容没变就不动，正在改的不会丢
const same = () => JSON.stringify([props.adding, props.favorite && [props.favorite.id, props.favorite.name, props.favorite.lat, props.favorite.lng, props.favorite.radius, props.favorite.excludedNames]])
watch(same, () => {
  serial.value++
  filter.value = null
  error.value = ''
  if (draft.value) home.value = { lat: draft.value.lat, lng: draft.value.lng }
  initDraft()
  limit.value = PAGE
  if (props.adding) void nextTick(() => picker.value?.focus())
}, { flush: 'post' })
onMounted(initDraft)
function initDraft() {
  const f = props.favorite
  draft.value = f ? { name: f.name, lat: f.lat, lng: f.lng, radius: f.radius, excludedNames: [...f.excludedNames] } : null
  if (f && props.selectName) selectName()
}

function selectName() {
  void nextTick(() => { nameRef.value?.focus(); nameRef.value?.select() })
}
const albumPlaces = (q: string) => [matchAlbumPlaces(props.groups, q)]
function start(c: PlaceChoice) {
  if (c.lat == null || c.lng == null) return
  serial.value++
  draft.value = { name: (c.name ?? '').slice(0, 30), lat: c.lat, lng: c.lng, radius: FAVORITE_RADIUS.default, excludedNames: [] }
  selectName()
}

const dirty = computed(() => {
  const d = draft.value
  const f = props.favorite
  return !!d && (!f || d.name.trim() !== f.name || d.lat !== f.lat || d.lng !== f.lng || d.radius !== f.radius || JSON.stringify(d.excludedNames) !== JSON.stringify(f.excludedNames))
})
const blocked = computed(() => (!draft.value?.name.trim() ? ui('先填写名字') : !dirty.value ? ui('没有修改') : ''))

// ---- 照片：拖动范围时即时算出圈里有哪些，保存后的张数以服务端为准 ----
const located = shallowRef<FavoritePhoto[] | null>(null)
watch(() => [props.favorite?.id, props.favorites] as const, async ([id], _, cleanup) => {
  let stale = false
  cleanup(() => { stale = true })
  located.value = null
  try {
    const photos = await favoritePhotos(id)
    if (!stale) located.value = photos
  } catch {
    if (!stale) error.value = ui('读取照片失败')
  }
}, { immediate: true })

function move(c: PlaceChoice) {
  if (!draft.value || c.lat == null || c.lng == null) return
  Object.assign(draft.value, { lat: c.lat, lng: c.lng })
  serial.value++
}
function toggle(name: string) {
  const d = draft.value!
  const next = new Set(d.excludedNames)
  if (!next.delete(name)) next.add(name)
  d.excludedNames = [...next].sort()
}
const excluded = computed(() => new Set(draft.value?.excludedNames))
const nearby = computed(() => {
  const d = draft.value
  if (!d || !located.value) return []
  const center = { lat: d.lat, lng: d.lng }
  const others = new Map(props.favorites.map(f => [f.id, f]))
  const id = props.favorite?.id ?? Infinity
  return located.value.flatMap(p => {
    if (Math.abs(p.lat - center.lat) > FAVORITE_RADIUS.max * 3 / 110000) return []
    const distance = distanceMeters(p, center)
    if (distance > FAVORITE_RADIUS.max * 3) return []
    const other = p.otherId == null ? null : others.get(p.otherId)
    const previous = other ? distanceMeters(p, other) : Infinity
    const wins = !other || distance < previous || (distance === previous && id < other.id)
    return [{ ...p, inside: distance <= d.radius && wins }]
  })
})
const rows = computed(() => {
  const counts = new Map<string, number>()
  for (const p of nearby.value) if (p.inside) counts.set(p.original, (counts.get(p.original) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count, excluded: excluded.value.has(name) }))
    .sort((a, b) => Number(a.excluded) - Number(b.excluded) || b.count - a.count || a.name.localeCompare(b.name))
})
watch(rows, list => {
  if (!list.some(r => !r.excluded && filter.value === r.name)) filter.value = null
})
const points = computed(() => nearby.value.map(p => ({
  ...p,
  excluded: p.inside && excluded.value.has(p.original),
  dim: filter.value !== null && (!p.inside || p.original !== filter.value),
})))
const inside = computed(() => points.value.filter(p => p.inside && !p.excluded))
const displayed = computed(() => inside.value.filter(p => !p.dim))
// 按整个范围算封面，右栏临时只看某个原地名不改变归属。
watch(() => props.favorite && located.value && draft.value
  ? favoriteSummary(props.favorites, located.value, props.favorite.id, new Set(inside.value.map(p => p.id)))
  : null, value => emit('summary', value), { immediate: true })

// 照片多时先显示一部分，滚到底再接着显示
const PAGE = 40
const limit = ref(PAGE)
const gridRef = ref<HTMLElement | null>(null)
watch(filter, () => {
  limit.value = PAGE
  if (gridRef.value) gridRef.value.scrollTop = 0
})
// 手机宽度下滚动的是整页，观察最后一格，两种布局都能继续加载。
const moreRef = ref<HTMLElement | null>(null)
watch([moreRef, limit], ([el], _, cleanup) => {
  if (!el) return
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) limit.value += PAGE
  }, { rootMargin: '400px' })
  observer.observe(el)
  cleanup(() => observer.disconnect())
}, { flush: 'post' })

usePlaceMap(mapHost, () => {
  const d = draft.value
  if (!d) {
    const at = home.value ?? props.groups[0]
    return at ? { key: 'fav:none', point: { lat: at.lat, lng: at.lng }, pin: false, draggable: false, bare: true } : null
  }
  return {
    key: `fav:${props.favorite?.id ?? 'new'}:${serial.value}`,
    point: { lat: d.lat, lng: d.lng },
    radius: d.radius,
    draggable: true,
    bare: true,
    dots: points.value,
    original: props.favorite && (props.favorite.lat !== d.lat || props.favorite.lng !== d.lng) ? props.favorite : undefined,
    onMove: (p) => { if (draft.value) Object.assign(draft.value, p) },
    onRadius: (r) => { if (draft.value) draft.value.radius = r },
  }
})

async function save() {
  if (saving.value) return
  const signal = writeSignal()
  saving.value = true
  error.value = ''
  try {
    const d = { ...draft.value!, name: draft.value!.name.trim() }
    const result = props.favorite ? await updateFavorite(props.favorite.id, d, signal) : await createFavorite(d, signal)
    if (!signal?.aborted) emit('saved', result)
  } catch (e: any) {
    if (!signal?.aborted) error.value = placeFailure('保存失败', e)
  } finally {
    saving.value = false
  }
}

defineExpose({ isDirty: () => dirty.value || !!(props.adding && picker.value?.hasQuery()), isSaving: () => saving.value, stage: null })
</script>
