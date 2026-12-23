<template>
  <!-- 添加：先选一个地点 -->
  <section v-if="!draft" class="pe-col pe-names">
    <PlacePicker v-if="adding" ref="pickerRef" :suggestions="[]" :favorites="[]" :groups="groups" :selected="null" @pick="start" />
    <p v-else class="pe-hint">还没有常用地点</p>
  </section>
  <section v-else class="pe-col pe-names">
    <label class="fp-field">
      <span>名字</span>
      <input ref="nameRef" v-model="draft.name" class="text-input" type="text" maxlength="30" spellcheck="false" />
    </label>
    <div class="fp-field">
      <span>半径</span>
      <span class="fp-radius">{{ draft.radius }} 米</span>
    </div>
    <!-- 没有地图时没有圆点可拖，改用滑杆 -->
    <input v-if="tokenLoaded && !token" v-model.number="draft.radius" type="range" aria-label="范围半径" :min="FAVORITE_RADIUS.min"
      :max="FAVORITE_RADIUS.max" :step="FAVORITE_RADIUS.step" />
    <div class="fp-field">
      <span>范围内</span>
      <span>{{ inside }} 张</span>
    </div>
    <div v-if="favorite?.originalNames.length" class="fp-field">
      <span>原地名</span>
      <span class="fp-originals">{{ favorite.originalNames.join('、') }}</span>
    </div>
  </section>

  <section class="pe-col pe-scope">
    <div ref="mapHost" class="pe-map is-tall">
      <p v-if="!draft" class="pe-map-empty">选择地点后在地图上调整范围</p>
    </div>
  </section>

  <Teleport :to="footer">
    <p v-if="error" class="pe-error" role="alert">{{ error }}</p>
    <footer class="pe-foot">
      <div class="pe-foot-left">
        <button v-if="favorite" type="button" class="act-btn quiet" :disabled="saving" @click="remove">移除</button>
      </div>
      <div class="pe-foot-right">
        <button type="button" class="act-btn quiet" :disabled="saving" @click="emit('cancel')">取消</button>
        <button v-if="draft" type="button" class="act-btn primary" :disabled="saving || !dirty || !draft.name.trim()" @click="save">保存</button>
      </div>
    </footer>
  </Teleport>
</template>

<script setup lang="ts">
/** 常用地点：起名字、在地图上拖出范围。范围内的照片显示这个名字，原地名保留 */
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type { PlaceGroupSummary } from '../../../stores/photos'
import { useMapboxToken } from '../../../composables/mapboxToken'
import { distanceMeters } from '../../../utils/photoPoint'
import {
  createFavorite, deleteFavorite, FAVORITE_RADIUS, updateFavorite,
  type FavoriteChange, type FavoriteInput, type FavoritePlace, type LatLng, type PlaceChoice,
} from '../../../utils/placesApi'
import { usePlaceMap } from './placeMap'
import PlacePicker from './PlacePicker.vue'

const props = defineProps<{
  favorite: FavoritePlace | null
  /** 正在添加新的 */
  adding: boolean
  groups: PlaceGroupSummary[]
  /** 刚用星设的：选中名字，方便改成「家」之类 */
  selectName: boolean
  footer: HTMLElement
}>()
const emit = defineEmits<{ (e: 'saved', r: FavoriteChange): void; (e: 'removed', old: FavoritePlace, r: FavoriteChange): void; (e: 'cancel'): void }>()

const { token, loaded: tokenLoaded } = useMapboxToken()
const draft = ref<FavoriteInput | null>(null)
const nameRef = ref<HTMLInputElement | null>(null)
const mapHost = ref<HTMLElement | null>(null)
const saving = ref(false)
const error = ref('')
let serial = 0

watch(() => [props.favorite, props.adding] as const, ([f]) => {
  serial++
  error.value = ''
  draft.value = f ? { name: f.name, lat: f.lat, lng: f.lng, radius: f.radius } : null
  if (f && props.selectName) selectName()
}, { immediate: true })

function selectName() {
  nextTick(() => { nameRef.value?.focus(); nameRef.value?.select() })
}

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

// 照片的位置：拖动范围时即时数出圈里有几张，保存后的张数以服务端为准
const points = shallowRef<LatLng[]>([])
void (async () => {
  try {
    const res = await fetch('/api/photos/locations')
    if (res.ok) points.value = (await res.json()).map((p: { latitude: number; longitude: number }) => ({ lat: p.latitude, lng: p.longitude }))
  } catch { /* 读不到时地图上不画照片 */ }
})()
const nearby = computed(() => {
  const d = draft.value
  return d ? points.value.filter((p) => distanceMeters(p, d) <= FAVORITE_RADIUS.max * 3) : []
})
const inside = computed(() => nearby.value.filter((p) => distanceMeters(p, draft.value!) <= draft.value!.radius).length)

usePlaceMap(mapHost, () => draft.value && {
  key: `fav:${props.favorite?.id ?? 'new'}:${serial}`,
  point: { lat: draft.value.lat, lng: draft.value.lng },
  radius: draft.value.radius,
  draggable: true,
  dots: nearby.value,
  onMove: (p) => { if (draft.value) Object.assign(draft.value, p) },
  onRadius: (r) => { if (draft.value) draft.value.radius = r },
})

async function run(action: () => Promise<void>, what: string) {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    await action()
  } catch (e: any) {
    error.value = `${what}失败：${e?.message || String(e)}`
  } finally {
    saving.value = false
  }
}

const save = () => run(async () => {
  const d = { ...draft.value!, name: draft.value!.name.trim() }
  const r = props.favorite ? await updateFavorite(props.favorite.id, d) : await createFavorite(d)
  draft.value = null
  emit('saved', r)
}, '保存')

const remove = () => run(async () => {
  const old = props.favorite!
  const r = await deleteFavorite(old.id)
  draft.value = null
  emit('removed', old, r)
}, '移除')

defineExpose({ isDirty: () => dirty.value, isSaving: () => saving.value })
</script>

<style scoped>
.fp-field {
  display: grid;
  grid-template-columns: 56px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  min-height: 32px;
  color: var(--ui-text);
  font-size: var(--sd-fs-body);
}

.fp-field > :first-child {
  color: var(--ui-text-muted);
}

.fp-radius {
  font-variant-numeric: tabular-nums;
}

.fp-originals {
  overflow-wrap: anywhere;
}
</style>
