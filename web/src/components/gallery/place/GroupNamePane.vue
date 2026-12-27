<template>
  <PlacePhotos ref="stage" v-model:picked="picked" :photos="stagePhotos" :set-key="group?.id ?? 0" :start-id="currentId" @notice="(text, error) => emit('notice', text, error)" />

  <section class="pe-right">
    <template v-if="group">
      <PlacePicker ref="picker" :scope="group.id" :sections="sections" :limits="{ hand: 5, candidate: 5 }" :selected="choice" :originals="originals" by-name :typed="{ meta: '' }" :favorites="favorites" @pick="(c) => (draft = c)"
        @star="(c) => emit('star', c.name!, group!)" @open-favorite="(id) => emit('open-favorite', id)">
        <template #after-groups>
          <template v-if="farOpen">
            <p v-if="!far.length" class="pe-hint" role="status">附近 3 公里内没有找到知名景点</p>
            <button type="button" class="pe-link pe-fold" aria-label="收起远处景点" @click="closeFar">收起</button>
          </template>
        </template>
        <button v-if="!farOpen" ref="farButton" type="button" class="pe-link" :disabled="!!busy" @click="fetchFar">{{ busy === 'far' ? '查找中…' : '远处景点' }}</button>
        <button type="button" class="pe-link" :disabled="!!busy" @click="regeocode">{{ busy === 'regeo' ? '获取中…' : '重新获取候选' }}</button>
        <button v-if="restore" type="button" class="pe-link" :disabled="saving" v-tooltip="group.autoName ? `自动：${group.autoName}` : ''" @click="apply(restore, null)">恢复自动地名</button>
      </PlacePicker>
    </template>
    <p v-else-if="error" class="pe-hint pe-err" role="alert">{{ error }}</p>
    <div v-show="group" ref="mapHost" class="pe-map"></div>
    <SaveButton v-if="group" :blocked="blocked" :saving="saving" :error="error" @save="save" />
  </section>
</template>

<script setup lang="ts">
/** 「全部」：给一组有坐标的照片改地名 */
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { usePhotosStore, type PlaceCandidate, type PlaceGroup } from '../../../stores/photos'
import { distanceMeters } from '../../../utils/photoPoint'
import {
  coveredNames, favoriteChoice, fetchHandNames, handChoice, matchFavorites, matchNames, nameChoice, nearbyFavorites, visibleFar,
  type FavoritePlace, type HandName, type LatLng, type PlaceChoice,
} from '../../../utils/placesApi'
import { defaultPicked, photoLabels, planRestore, planSave, resumeSelection, type PlaceSelection, type NamePlan } from '../placeScope'
import PlacePhotos, { type PlacePhoto } from './PlacePhotos.vue'
import PlacePicker from './PlacePicker.vue'
import SaveButton from './SaveButton.vue'
import { usePlaceMap } from './placeMap'

const props = defineProps<{
  groupId: number
  resume: PlaceSelection | null
  handName: string | null
  rowName: string | null
  /** 变化时重新读取这一组 */
  rev: number
  /** 从查看器打开时的那张照片 */
  currentId: string | null
  favorites: FavoritePlace[]
}>()
const emit = defineEmits<{
  (e: 'loaded', g: PlaceGroup): void
  (e: 'saved', r: { group: PlaceGroup; previous: unknown; selection: PlaceSelection; restored: boolean }): void
  (e: 'star', name: string, at: LatLng): void
  (e: 'open-favorite', id: number): void
  (e: 'notice', text: string, error: boolean): void
}>()

const store = usePhotosStore()
const stage = ref<InstanceType<typeof PlacePhotos> | null>(null)
const picker = ref<InstanceType<typeof PlacePicker> | null>(null)
const group = shallowRef<PlaceGroup | null>(null)
const hands = shallowRef<HandName[]>([])
// 翻页只更新高亮。只有主动点过的候选才能用于保存。
const draft = shallowRef<PlaceChoice | null>(null)
const name = computed(() => draft.value?.name ?? stage.value?.current?.name ?? null)
const picked = ref(new Set<string>())
const loading = ref(false)
const saving = ref(false)
const busy = ref<'' | 'far' | 'regeo'>('')
const farOpen = ref(false)
const error = ref('')
let initial = ''
// 换组后丢弃迟到的响应
let token = 0

const allPhotos = computed(() => group.value?.photos ?? [])
const photos = computed(() => props.handName === null ? allPhotos.value : allPhotos.value.filter(p => p.handName === props.handName))
const originals = computed(() => coveredNames(allPhotos.value))
const stagePhotos = computed<PlacePhoto[]>(() => {
  const labels = photoLabels(allPhotos.value, props.rowName)
  return photos.value.map(p => ({
    id: p.id, thumbnailUrl: p.thumbnailUrl, name: p.locationName, ...labels(p), label: p.locationName ?? '',
  }))
})
const state = () => JSON.stringify([draft.value?.name, [...picked.value].sort()])

const readHands = (id: number) => fetchHandNames(id).catch(() => [])

function show(g: PlaceGroup, selection: PlaceSelection | null) {
  if (group.value?.id !== g.id) farOpen.value = false
  picker.value?.reset()
  group.value = g
  draft.value = null
  const resumed = selection && resumeSelection(photos.value, selection)
  picked.value = resumed?.picked ?? defaultPicked(photos.value, props.currentId)
  stage.value?.view(resumed?.viewed ?? props.currentId)
  initial = state()
  emit('loaded', g)
}

watch(() => [props.groupId, props.rev, props.handName] as const, async ([id, rev], old) => {
  // 保存已经返回完整的新组，切到改名后的手写行无需再次请求。
  if (props.resume && group.value?.id === id && old?.[1] === rev) {
    show(group.value, props.resume)
    return
  }
  const mine = ++token
  loading.value = true
  saving.value = false
  busy.value = ''
  error.value = ''
  // 读到之前先留着上一组，画面不闪
  try {
    const [g, list] = await Promise.all([store.fetchPlaceGroup(id), readHands(id)])
    if (mine !== token) return
    hands.value = list
    show(g, props.resume)
    loading.value = false
  } catch (e: any) {
    if (mine !== token) return
    group.value = null
    picked.value = new Set()
    loading.value = false
    error.value = `读取失败：${e?.message || String(e)}`
  }
}, { immediate: true })

// ---- 地名列表：附近的常用地点、手写过的名字、地图服务查到的候选 ----
const formatDistance = (d: number) => (d < 1000 ? `${Math.round(d)} 米` : `${(d / 1000).toFixed(1)} 公里`)
const isFar = (c: PlaceCandidate) => c.source.endsWith('-far')
function candidateMeta(c: PlaceCandidate) {
  const parts: string[] = []
  if (c.label) parts.push(c.label)
  if (c.source === 'osm-far' && c.sitelinks) parts.push(`${c.sitelinks} 种语言`)
  if (c.distance) parts.push(formatDistance(c.distance))
  return parts.join(' · ')
}
// 所在地和附近的在前，然后是区域名；一样近时按人气排名（Google 候选有 rank）。
function candidate(c: PlaceCandidate, g: PlaceGroup, kind: 'candidate' | 'far'): PlaceChoice {
  return { ...nameChoice(c.name), key: `${kind}:${c.name}`, kind, lat: g.lat, lng: g.lng, meta: candidateMeta(c), auto: c.name === g.autoName }
}
const nearby = computed(() => {
  const g = group.value
  if (!g) return []
  const near = g.candidates.filter(c => !isFar(c) && c.source !== 'area')
    .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0) || (a.rank ?? Infinity) - (b.rank ?? Infinity))
  return [...near, ...g.candidates.filter(c => c.source === 'area')].map(c => candidate(c, g, 'candidate'))
})
const far = computed(() => {
  const g = group.value
  return g ? g.candidates.filter(isFar).map(c => candidate(c, g, 'far')) : []
})
const choice = computed<PlaceChoice | null>(() => (name.value && group.value ? {
  ...nameChoice(name.value), kind: draft.value?.kind ?? 'current', lat: group.value.lat, lng: group.value.lng, auto: name.value === group.value.autoName,
} : null))
function sections(q: string): PlaceChoice[][] {
  const g = group.value
  if (!g) return []
  const favorites = nearbyFavorites(props.favorites, g).map(f => ({ ...f, originalNames: originals.value.get(f.name) ?? [] }))
  const distant = visibleFar(far.value, q, farOpen.value, name.value)
  // 保存过的景点也会出现在手写名单里。展开或搜索到它时只在远处景点里列一次。
  const distantNames = new Set(distant.map(c => c.name))
  return [
    matchFavorites(favorites, q).map(favoriteChoice),
    matchNames(hands.value, q).filter(h => !distantNames.has(h.name))
      .map(h => ({ ...handChoice(h), auto: h.name === g.autoName })),
    matchNames(nearby.value, q),
    distant,
  ]
}

const mapHost = ref<HTMLElement | null>(null)
usePlaceMap(mapHost, () => {
  const g = group.value
  if (!g) return null
  const own = photos.value.find((p) => p.id === props.currentId)
  const point = own ? { lat: own.geoLat, lng: own.geoLng } : { lat: g.lat, lng: g.lng }
  // 组里的照片都画成点；和图钉重合的不画
  const dots = photos.value.map((p) => ({ lat: p.geoLat, lng: p.geoLng })).filter((p) => distanceMeters(p, point) > 1)
  return { key: `group:${g.id}`, point, draggable: false, dots }
})

// ---- 保存 ----
const plan = computed(() => planSave(allPhotos.value, picked.value, draft.value?.name ?? null))
const blocked = computed(() => ('blocked' in plan.value ? plan.value.blocked : ''))
const restore = computed(() => planRestore(allPhotos.value, picked.value, group.value?.overrideName ?? null))
const save = () => { if (!('blocked' in plan.value)) void apply(plan.value, draft.value?.name ?? null) }

async function apply(p: Exclude<NamePlan, { blocked: string }>, to: string | null) {
  if (saving.value || loading.value || !photos.value.length) return
  const mine = token
  const photoIds = p.ids
  // 接口要一张照片来定位组
  const anchor = photos.value[0].id
  saving.value = true
  error.value = ''
  try {
    const { group: g, previous } = await store.setPlace(anchor, 'selection', to, photoIds)
    const selection = { photoIds, viewed: stage.value?.current?.id ?? null }
    if (mine === token) {
      show(g, selection)
      // 写过的名字变了
      void readHands(g.id).then((list) => { if (mine === token) hands.value = list })
    }
    emit('saved', { group: g, previous, selection, restored: !to })
  } catch (e: any) {
    if (mine === token) error.value = `保存失败：${e?.message || String(e)}`
  } finally {
    if (mine === token) saving.value = false
  }
}

// ---- 向地图服务要更多候选：只换候选，不动正在改的名字和勾选 ----
async function request(what: 'far' | 'regeo', action: () => Promise<PlaceGroup>, label: string) {
  if (busy.value || loading.value) return
  const mine = token
  busy.value = what
  error.value = ''
  try {
    const g = await action()
    if (mine !== token) return
    group.value = g
    if (what === 'far') openFar()
    emit('loaded', g)
  } catch (e: any) {
    if (mine === token) error.value = `${label}失败：${e?.message || String(e)}`
  } finally {
    if (mine === token) busy.value = ''
  }
}
const farButton = ref<HTMLButtonElement | null>(null)
async function closeFar() {
  farOpen.value = false
  await nextTick()
  farButton.value?.focus({ preventScroll: true })
  farButton.value?.scrollIntoView({ block: 'nearest' })
}
function openFar() {
  farOpen.value = true
  void nextTick(() => picker.value?.revealFar())
}
function fetchFar() {
  if (loading.value || busy.value) return
  if (group.value?.farFetchedAt) return openFar()
  void request('far', () => store.fetchFarCandidates(props.groupId), '查找')
}
const regeocode = () => request('regeo', () => store.regeocodePlaceGroup(props.groupId), '获取')

const currentHand = () => photos.value.find(p => p.id === stage.value?.current?.id)?.handName
defineExpose({ currentHand, isDirty: () => !!group.value && state() !== initial, isSaving: () => saving.value, stage })
</script>
