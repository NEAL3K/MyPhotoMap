<template>
  <PlacePhotos ref="stage" v-model:picked="picked" :photos="stagePhotos" :set-key="group?.id ?? 0" :start-id="currentId" @notice="(text, error) => emit('notice', text, error)">
    <div ref="mapHost" class="pe-map"></div>
    <button v-if="moved && !poi" type="button" class="pe-map-action pe-near" :aria-label="ui('查此处附近地点')" :disabled="querying" @click="lookup">{{ querying ? ui('查找中…') : ui('查此处附近地点') }}</button>
  </PlacePhotos>

  <section class="pe-right">
    <template v-if="group">
      <PlacePicker ref="picker" :scope="group.id" :sections="sections" :limits="{ hand: 5, candidate: 5 }" :selected="choice" :originals="originals" by-name :typed="{ meta: '' }" :favorites="favorites" @pick="previewChoice"
        @star="(c) => emit('star', c.name!, moved ?? group!)" @open-favorite="(id) => emit('open-favorite', id)">
        <template #after-groups>
          <template v-if="farOpen">
            <p v-if="!far.length" class="pe-hint" role="status">{{ ui('附近 3 公里内没有找到知名景点') }}</p>
            <button type="button" class="pe-link pe-fold" :aria-label="ui('收起远处景点')" @click="closeFar">{{ ui('收起') }}</button>
          </template>
        </template>
        <button v-if="!farOpen" ref="farButton" type="button" class="pe-link" :disabled="!!busy" @click="fetchFar">{{ busy === 'far' ? ui('查找中…') : ui('远处景点') }}</button>
      </PlacePicker>
      <SaveButton v-model:name-only="nameOnlyMode" :split="!!moved" :blocked="blocked" :saving="saving" :error="message" @save="save">
        <div ref="foot" class="pe-foot">
          <span v-if="action?.warning" class="pe-restore-warning">{{ action.warning }}</span>
          <button type="button" class="pe-link" :disabled="!!busy || querying" @click="moved ? lookup() : regeocode()">{{ busy === 'regeo' ? ui('获取中…') : ui('重新获取候选') }}</button>
          <button v-if="action" type="button" class="pe-link" :disabled="saving" v-tooltip="action.tip"
            :aria-label="action.label" :aria-description="action.description || undefined" @click="resetPicked">{{ action.label }}</button>
        </div>
      </SaveButton>
    </template>
    <p v-else-if="error" class="pe-hint pe-err" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
/** 「全部」：给一组有坐标的照片改地名 */
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { usePhotosStore, type PlaceCandidate, type PlaceGroup } from '../../../stores/photos'
import { ui, isEnglish, photoCountText } from '../../../composables/uiText'
import { distanceMeters } from '../../../utils/photoPoint'
import {
  offsetText, coveredNames, favoriteChoice, fetchHandNames, handChoice, matchFavorites, matchNames, nameChoice, nearbyFavorites, visibleFar,
  fillPlaces, nearbyAt, type FavoritePlace, type HandName, type LatLng, type PlaceChoice,
} from '../../../utils/placesApi'
import { placeDraft, defaultPicked, photoLabels, planGroupSave, resumeSelection, type PlaceSelection, type NamePlan } from '../placeScope'
import PlacePhotos, { type PlacePhoto } from './PlacePhotos.vue'
import PlacePicker from './PlacePicker.vue'
import SaveButton from './SaveButton.vue'
import { useMapPick } from './useMapPick'
import { usePlaceMap } from './placeMap'
import { groupRestore, restoreButton, restoreFailure, restoreResult } from './restoreText'
import { lastLookupError, placeFailure } from './placeText'
import { readAfterLookup } from './lookupRefresh'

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
  (e: 'moved', r: { previous: unknown[]; photoIds: string[]; groupId: number | null; restoreMessage?: string }): void
  (e: 'loaded', g: PlaceGroup): void
  (e: 'saved', r: { group: PlaceGroup; previous: unknown; selection: PlaceSelection; restoreMessage?: string }): void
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
const { preview, previewChoice, moved, nameOnlyMode, poi, results, querying, warning, move, onPoi, lookup } = useMapPick(c => { draft.value = c }, () => picker.value?.reset())
const name = computed(() => draft.value?.name ?? stage.value?.current?.name ?? null)
const picked = ref(new Set<string>())
const loading = ref(false)
const saving = ref(false)
const busy = ref<'' | 'far' | 'regeo'>('')
const farOpen = ref(false)
// 保留错误类型，切换界面语言时重新生成提示。
const failure = shallowRef<() => string>()
const error = computed(() => failure.value?.() ?? '')
// 换组读取时仍保留上一组画面；旧组或移动前的查询错误不属于当前地点。
const lastError = computed(() => loading.value || moved.value || busy.value === 'regeo'
  ? '' : lastLookupError(group.value, isEnglish.value))
let initial = ''
// 换组后丢弃迟到的响应
let token = 0
onBeforeUnmount(() => { token++ })

const allPhotos = computed(() => group.value?.photos ?? [])
const photos = computed(() => props.handName === null ? allPhotos.value : allPhotos.value.filter(p => props.handName === '' ? !p.handName && p.manualLat != null : p.handName === props.handName))
const originals = computed(() => coveredNames(allPhotos.value))
const stagePhotos = computed<PlacePhoto[]>(() => {
  const labels = photoLabels(allPhotos.value, props.rowName)
  return photos.value.map(p => ({
    id: p.id, thumbnailUrl: p.thumbnailUrl, name: p.locationName, ...labels(p), label: p.locationName ?? '',
  }))
})
const state = () => {
  const name = draft.value?.name
  const changed = name && photos.value.some(p => p.locationName !== name)
  return placeDraft(changed ? name : null, moved.value, picker.value?.query)
}

const readHands = (id: number) => fetchHandNames(id).catch(() => [])

function show(g: PlaceGroup, selection: PlaceSelection | null) {
  if (group.value?.id !== g.id) farOpen.value = false
  picker.value?.reset()
  group.value = g
  move(null)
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
  failure.value = undefined
  // 读到之前先留着上一组，画面不闪
  try {
    const [g, list] = await readAfterLookup(store,
      () => Promise.all([store.fetchPlaceGroup(id), readHands(id)]), () => mine === token)
    if (mine !== token) return
    hands.value = list
    show(g, props.resume)
    loading.value = false
  } catch {
    if (mine !== token) return
    group.value = null
    picked.value = new Set()
    loading.value = false
    failure.value = () => ui('读取失败')
  }
}, { immediate: true })

// ---- 地名列表：附近的常用地点、手写过的名字、地图服务查到的候选 ----
const formatDistance = (d: number) => (d < 1000 ? `${Math.round(d)} ${isEnglish.value ? 'm' : '米'}` : `${(d / 1000).toFixed(1)} ${isEnglish.value ? 'km' : '公里'}`)
const isFar = (c: PlaceCandidate) => c.source.endsWith('-far')
function candidateMeta(c: PlaceCandidate) {
  const parts: string[] = []
  if (c.label) parts.push(c.label)
  if (c.source === 'osm-far' && c.sitelinks) parts.push(isEnglish.value ? `${c.sitelinks} ${c.sitelinks === 1 ? 'language' : 'languages'}` : `${c.sitelinks} 种语言`)
  if (c.distance) parts.push(formatDistance(c.distance))
  return parts.join(' · ')
}
// 所在地和附近的在前，然后是区域名；一样近时按人气排名（Google 候选有 rank）。
function candidate(c: PlaceCandidate, g: PlaceGroup, kind: 'candidate' | 'far'): PlaceChoice {
  return { ...nameChoice(c.name), key: `${kind}:${c.name}`, kind, lat: c.lat ?? null, lng: c.lng ?? null, meta: candidateMeta(c), auto: c.name === g.autoName }
}
const nearby = computed(() => {
  const g = group.value
  if (!g) return []
  const near = g.candidates.filter(c => !isFar(c) && c.source !== 'area')
    .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0) || (a.rank ?? Infinity) - (b.rank ?? Infinity))
  return [...near, ...g.candidates.filter(c => c.source === 'area')].map(c => candidate(c, g, 'candidate'))
})
const farDraft = shallowRef<PlaceChoice[] | null>(null)
watch(moved, () => {
  farOpen.value = false
  farDraft.value = null
})
const far = computed(() => {
  if (moved.value) return farDraft.value ?? []
  const g = group.value
  return g ? g.candidates.filter(isFar).map(c => candidate(c, g, 'far')) : []
})
const references = computed(() => (group.value?.references ?? []).map(r => {
  const time = offsetText(r.offsetMs)
  return {
    ...nameChoice(r.name), ...r, kind: 'reference' as const, key: `reference:${r.groupId}`,
    time, meta: `${time} · ${isEnglish.value ? photoCountText(r.photoCount) : `${r.photoCount} 张`}`,
  }
}))
const choice = computed<PlaceChoice | null>(() => draft.value ?? (name.value && group.value ? {
  ...nameChoice(name.value), kind: 'current', lat: group.value.lat, lng: group.value.lng, auto: name.value === group.value.autoName,
} : null))
function sections(q: string): PlaceChoice[][] {
  const g = group.value
  if (!g) return []
  const favorites = nearbyFavorites(props.favorites, moved.value ?? g).map(f => ({ ...f, originalNames: originals.value.get(f.name) ?? [] }))
  const distant = visibleFar(far.value, q, farOpen.value, name.value)
  // 保存过的景点也会出现在手写名单里。展开或搜索到它时只在远处景点里列一次。
  const distantNames = new Set(distant.map(c => c.name))
  return [
    poi.value ? [poi.value] : [],
    matchFavorites(favorites, q).map(favoriteChoice),
    matchNames(hands.value, q).filter(h => !distantNames.has(h.name))
      .map(h => ({ ...handChoice(h), auto: h.name === g.autoName })),
    matchNames(references.value, q),
    matchNames(moved.value ? results.value : nearby.value, q),
    distant,
  ]
}

const mapHost = ref<HTMLElement | null>(null)
usePlaceMap(mapHost, () => {
  const g = group.value
  if (!g) return null
  const chosen = photos.value.filter(p => picked.value.has(p.id))
  const own = chosen.length === 1 ? chosen[0] : null
  const base = own ? { lat: own.geoLat, lng: own.geoLng } : { lat: g.lat, lng: g.lng }
  const point = moved.value ?? base
  const gps = chosen.filter(p => p.latitude != null && p.longitude != null)
  const original = gps.length ? {
    lat: gps.reduce((sum, p) => sum + p.latitude!, 0) / gps.length,
    lng: gps.reduce((sum, p) => sum + p.longitude!, 0) / gps.length,
  } : base
  const dots = photos.value.map(p => ({ lat: p.geoLat, lng: p.geoLng })).filter(p => distanceMeters(p, point) > 1)
  if (!moved.value && chosen.some(p => p.manualLat != null) && distanceMeters(point, original) > 1) dots.push(original)
  const active = preview.value
  const markers = references.value.map(r => ({
    lat: r.lat, lng: r.lng, name: r.name, label: `${r.name} · ${r.time}`, active: r.key === active?.key,
  }))
  if (active?.name && active.kind !== 'reference' && active.lat != null && active.lng != null) {
    markers.push({ lat: active.lat, lng: active.lng, name: active.name, label: active.name, active: true })
  }
  return { markers, key: `group:${g.id}`, point, draggable: true, dots, onPoi, onMove: move, onReset: () => move(null),
    original: distanceMeters(point, original) > 1 && moved.value ? original : undefined }
})

// ---- 保存 ----
const plan = computed(() => planGroupSave(allPhotos.value, picked.value, draft.value?.name ?? null, moved.value, nameOnlyMode.value))
const blocked = computed(() => 'blocked' in plan.value ? plan.value.blocked : '')
const restore = computed(() => groupRestore(allPhotos.value, picked.value, group.value?.overrideName ?? null))
const action = computed(() => restore.value && restoreButton(restore.value.before, state() !== initial, isEnglish.value))
const message = computed(() => error.value || warning.value || lastError.value)
const foot = ref<HTMLElement | null>(null)

// 窄屏整页滚动。重试时提示先收起再出现，已滚到底时让操作行留在吸底的保存按钮上方。
watch([message, () => action.value?.warning, () => action.value?.label], async () => {
  const main = foot.value?.closest<HTMLElement>('.pe-main')
  if (!main?.scrollTop || main.scrollHeight - main.clientHeight - main.scrollTop > 1) return
  await nextTick()
  main.scrollTop = main.scrollHeight
})

function resetPicked() {
  const plan = restore.value
  if (!plan) return
  if (plan.before.positions) void savePoint(null)
  else void apply(plan, null)
}
function save() {
  if ('point' in plan.value) void savePoint(plan.value.point)
  else if (!('blocked' in plan.value)) void apply(plan.value, draft.value?.name ?? null)
}
async function savePoint(point: LatLng | null) {
  if (!picked.value.size || saving.value || loading.value) return
  const before = !point && restore.value?.before
  const photoIds = [...picked.value]
  const c = draft.value
  const place = point && { ...point, name: c?.name ?? null, city: c?.city ?? null, country: c?.country ?? null, groupId: null }
  saving.value = true
  failure.value = undefined
  try {
    const { previous, updated } = await fillPlaces([{ photoIds, place }])
    initial = state()
    const restoreMessage = before ? restoreResult(before, updated, isEnglish.value) : undefined
    emit('moved', { previous, photoIds, groupId: updated.find(p => p.id === photoIds[0])?.placeGroupId ?? null, restoreMessage })
  } catch (e: any) {
    failure.value = before ? () => restoreFailure(before, isEnglish.value, e) : () => placeFailure('保存失败', e)
  } finally {
    saving.value = false
  }
}

async function apply(p: Exclude<NamePlan, { blocked: string }>, to: string | null) {
  if (saving.value || loading.value || !photos.value.length) return
  const mine = token
  const before = !to && restore.value?.before
  const photoIds = p.ids
  // 接口要一张照片来定位组
  const anchor = photos.value[0].id
  saving.value = true
  failure.value = undefined
  try {
    const lookup = store.placeLookup
    const { group: g, previous } = await store.setPlace(anchor, 'selection', to, photoIds)
    const selection = { photoIds, viewed: stage.value?.current?.id ?? null }
    if (mine === token) {
      show(g, selection)
      // 保存结果可能早于查询结果，不能把旧候选和失败状态留在页面上。
      if (lookup !== store.placeLookup) store.placeLookup = { id: g.id }
      // 写过的名字变了
      void readHands(g.id).then((list) => { if (mine === token) hands.value = list })
    }
    const restoreMessage = before ? restoreResult(before, g.photos ?? [], isEnglish.value) : undefined
    emit('saved', { group: g, previous, selection, restoreMessage })
  } catch (e: any) {
    if (mine === token) failure.value = before ? () => restoreFailure(before, isEnglish.value, e) : () => placeFailure('保存失败', e)
  } finally {
    if (mine === token) saving.value = false
  }
}

// 只更新服务端的组，不调用 show，不动图钉、候选草稿、输入和勾选。
function refreshGroup(g: PlaceGroup) {
  if (!loading.value && group.value?.id === g.id && props.groupId === g.id) group.value = g
}

// ---- 向地图服务要更多候选：只换候选，不动正在改的名字和勾选 ----
async function request(what: 'far' | 'regeo') {
  const original = group.value
  if (!original || busy.value || loading.value || props.groupId !== original.id) return
  const mine = token
  const lookup = store.placeLookup
  const version = store.version
  busy.value = what
  failure.value = undefined
  try {
    if (what === 'regeo') {
      await store.regeocodePlaceGroup(original.id, g => {
        // 上下文未变时直接使用查询结果（包括部分成功）。否则通知仍打开的窗口读当前库。
        if (mine !== token || group.value !== original || saving.value || lookup !== store.placeLookup ||
            store.version !== version || !g.photos?.some(p => p.id === original.photos?.[0]?.id)) return false
        group.value = g
        emit('loaded', g)
        return true
      })
      return
    }
    const g = await store.fetchFarCandidates(original.id)
    if (mine !== token) return
    group.value = g
    if (!moved.value) openFar()
    emit('loaded', g)
    if (lookup !== store.placeLookup) store.placeLookup = { id: g.id }
  } catch (e: any) {
    if (mine === token) failure.value = what === 'regeo' ? () => ui('获取失败') : () => placeFailure('查找失败', e)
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
async function fetchFar() {
  if (loading.value || busy.value) return
  if (moved.value) {
    if (farDraft.value) return openFar()
    const point = moved.value
    busy.value = 'far'
    failure.value = undefined
    try {
      const { candidates } = await nearbyAt(point, true)
      if (moved.value !== point) return
      farDraft.value = candidates.map(c => ({ ...nameChoice(c.name), lat: c.lat ?? null, lng: c.lng ?? null, kind: 'far', meta: c.label ?? '' }))
      openFar()
    } catch (e) {
      if (moved.value === point) failure.value = () => e instanceof Error ? e.message : ui('查找失败')
    } finally {
      if (busy.value === 'far') busy.value = ''
    }
    return
  }
  if (group.value?.farFetchedAt) return openFar()
  void request('far')
}
const regeocode = () => request('regeo')

function currentHand() {
  const p = photos.value.find(p => p.id === stage.value?.current?.id)
  return p?.handName ?? (p?.manualLat != null ? '' : null)
}
defineExpose({ refreshGroup, currentHand, isDirty: () => !!group.value && state() !== initial, isSaving: () => saving.value, stage })
</script>
