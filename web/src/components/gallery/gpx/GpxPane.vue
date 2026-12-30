<template>
  <div class="pe-main gx-main">
    <input ref="fileRef" type="file" accept=".gpx,application/gpx+xml" hidden @change="onFile" />
    <div v-if="!track" class="gx-empty">
      <svg width="80" height="56" viewBox="0 0 80 56" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
        <circle cx="12" cy="43" r="6" /><path d="M18 43H43C61 43 60 26 46 26H34C21 26 21 10 36 10H59" />
        <circle cx="65" cy="10" r="6" stroke="var(--pe-gold)" />
      </svg>
      <button type="button" class="act-btn primary" :aria-label="ui('选择 GPX 文件')" @click="fileRef?.click()">{{ ui('选择 GPX 文件') }}</button>
      <span v-if="reading" role="status">{{ fileName }} · {{ ui('读取中…') }}</span>
      <span v-if="error" class="pe-err" role="alert">{{ error }}</span>
    </div>

    <template v-else>
      <PlacePhotos ref="stage" :picked="picked" class="pe-fill" :inert="!!plan || busy" :photos="tiles" set-key="gpx" :start-id="null" track-view @update:picked="select" @locate="focusPhoto" @notice="text => message = text">
        <template #default="{ expanded, expandLabel, toggleExpand }">
          <div class="pe-map">
            <TrackMap v-if="active" ref="trackMap" :track="track" :spots="spots" :picked="picked" :limit-ms="limitMs"
              :expanded="expanded" :expand-label="expandLabel" @toggle-expand="toggleExpand"
              :current-id="viewed?.id" :record="record" :estimate="estimate" @locate="locate" />
          </div>
        </template>
        <template #selection>
          <div class="gx-summary">
            <span class="gx-scope" v-tooltip.overflow="timeRange">{{ scope }}<span v-if="timeRange"> · {{ timeRange }}</span></span>
          </div>
          <button class="pe-link" type="button" :aria-label="ui('全选可填')"
            :disabled="!ready.length" @click="select(new Set(readyIds))">{{ ui('全选可填') }}</button>
          <button class="pe-link" type="button" :aria-label="ui('清空')" :disabled="!picked.size && !removed" @click="select(new Set())">{{ ui('清空') }}</button>
        </template>
        <template #caption="{ item }">
          <span class="pe-thumb-name gx-cap" :class="{ ok: !item.disabled || savedIds.has(item.id) }">
            <b v-if="item.label">{{ item.label }}</b><span v-if="item.note">{{ item.note }}</span>
          </span>
        </template>
      </PlacePhotos>

      <section class="pe-right gx-right" :inert="!!plan">
        <div class="gx-scroll">
          <div v-if="timeline" ref="timelineEl" class="gx-block">
            <h3>{{ estimate ? ui('根据前后 GPS 记录估算位置') : ui('查看位置') }}</h3>
            <div class="gx-timeline" :class="{ linked: estimate }">
              <component :is="row.available ? 'button' : 'div'" v-for="row in timeline.rows" :key="row.kind"
                class="gx-record" :class="{ shot: row.kind === 'photo' && estimate }" :type="row.available ? 'button' : undefined"
                :aria-label="row.available ? row.time + ' · ' + row.label : undefined"
                :aria-pressed="row.available ? record === row.index : undefined"
                @click="showRow(row)">
                <img v-if="row.kind === 'photo' && timeline.photo.thumbnailUrl" :src="timeline.photo.thumbnailUrl" alt="" />
                <i v-else aria-hidden="true"></i>
                <b>{{ row.time }}</b>
                <span>{{ row.label }}</span>
              </component>
            </div>
          </div>
          <div v-if="zoneChoice" class="gx-block">
            <h3>{{ zoneChoice.label }}</h3>
            <RowMenu :key="zoneChoice.key" class="gx-select" :choice-label="zoneChoice.label" :placeholder="ui('选择时区')"
              :initial-focus-id="zoneStart" :disabled="busy" :items="zoneChoice.items" />
          </div>
          <div class="gx-block">
            <h3 class="gx-setting">{{ ui('全部照片的最大记录间隔') }}<HelpTip click-only :text="timingHelp" /></h3>
            <SegmentedControl v-model="limit" :options="LIMITS" :aria-label="ui('全部照片的最大记录间隔')" :disabled="busy" />
          </div>
          <div class="gx-block gx-file">
            <div class="gx-row">
              <span class="gx-ellipsis" v-tooltip.overflow="fileName">{{ fileName }}</span>
              <button type="button" class="pe-link" :aria-label="ui('更换')" :disabled="busy" @click="fileRef?.click()">{{ ui('更换') }}</button>
            </div>
            <span class="gx-sub">{{ trackRange }}</span>
          </div>
        </div>
        <div ref="footer" class="gx-footer">
          <div class="gx-result" aria-live="polite">
            <div v-if="lastSave" class="gx-row gx-saved">
              <span>{{ ui('已给 {0} 张照片填上位置', lastSave.updated.length) }}</span>
              <button type="button" class="pe-link" :aria-label="ui('撤销')" :disabled="busy" @click="undo">{{ ui('撤销') }}</button>
            </div>
            <span v-if="removed" class="gx-removed">{{ ui('已取消勾选 {0} 张，请重新核对', removed) }}</span>
            <strong>{{ ui('可填 {0} 张 · 已选 {1} 张', ready.length, chosen.length) }}</strong>
          </div>
          <SaveButton :blocked="blocked" :saving="busy" :error="error" @save="confirm" />
        </div>
      </section>
    </template>

    <ConfirmDialog v-if="plan" class="gx-confirm" :title="ui('给 {0} 张照片填上位置？', plan.rows.length)" :confirm-label="ui('填上位置')" :busy-label="ui('保存中…')" :busy="busy" @cancel="plan = null" @confirm="save">
      <p v-for="(line, i) in plan.zones" :key="i">{{ line }}</p>
      <p>{{ ui('拍摄时间和原图不变。') }}</p>
      <div class="gx-review" tabindex="0" role="group" :aria-label="ui('已选')">
        <figure v-for="row in plan.rows" :key="row.expected.id">
          <img v-if="row.thumbnail" :src="row.thumbnail" loading="lazy" decoding="async" alt="" />
          <figcaption>{{ row.name }}</figcaption>
        </figure>
      </div>
    </ConfirmDialog>
  </div>
</template>

<script setup lang="ts">
/**
 * 按 GPX 轨迹给选中的照片填位置：选文件 → 按拍摄时间估算位置 → 核对 → 确认后保存。
 * 轨迹只在本机读取和计算，不上传轨迹；保存时只提交这些照片各自的坐标
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { ui } from '../../../composables/uiText'
import { usePhotosStore, type Photo } from '../../../stores/photos'
import { trackNeighbors, GpxError, type GpxErrorCode, type GpxTrack } from '../../../utils/gpx'
import { readGpx } from '../../../utils/gpxFile'
import { zoneKey, fillExpectation, hasReliableTime, keepReady, trackPhotos, matchPhoto, photoInstant, reviewPhotos, visibleGpxSaves, zoneOf, type GpxSave, type PhotoMatch, type SkipReason } from '../../../utils/gpxPhotos'
import { instantWallTime, localWallTime, parseOffsetMinutes, photoDayKey } from '../../../utils/localDay'
import { isUnplaced, photoPoint } from '../../../utils/photoPoint'
import { fillPlaces, restoreFill, type FillExpect, type FillItem } from '../../../utils/placesApi'
import SegmentedControl from '../../settings/SegmentedControl.vue'
import HelpTip from '../../settings/HelpTip.vue'
import RowMenu from '../../library/RowMenu.vue'
import ConfirmDialog from '../../album/ConfirmDialog.vue'
import PlacePhotos, { type PlacePhoto } from '../place/PlacePhotos.vue'
import SaveButton from '../place/SaveButton.vue'
import { usePlaceReceipts, usePlaceWrites } from '../place/placeWrites'
import { placeFailure } from '../place/placeText'
import TrackMap, { type Spot } from './TrackMap.vue'

const props = defineProps<{ active: boolean; writesBlocked?: boolean }>()
const writeSignal = usePlaceWrites()
const receipt = usePlaceReceipts()
const emit = defineEmits<{ (e: 'changed'): void }>()
const trackMap = ref<InstanceType<typeof TrackMap> | null>(null)
const MAX_SAVE = 5000 // 一次请求的大小有上限，撤销也要能一次放回
const store = usePhotosStore()
const stage = ref<InstanceType<typeof PlacePhotos> | null>(null)
const fileRef = ref<HTMLInputElement | null>(null)
const footer = ref<HTMLElement | null>(null)

const picked = ref(new Set<string>())
const photos = computed(() => track.value ? trackPhotos(store.items, track.value) : [])

// ---- 轨迹文件：换文件时停掉上一次读取，迟到的结果不会覆盖新文件 ----
const track = shallowRef<GpxTrack | null>(null)
const fileName = ref('')
const reading = ref(false)
const fileError = ref<GpxErrorCode | null>(null)
const FILE_ERRORS = {
  type: '读取失败：请选择 .gpx 文件', size: '读取失败：文件超过 24 MB', encoding: '读取失败：文件不是 UTF-8 编码',
  format: '读取失败：不是完整的 GPX 文件', points: '读取失败：轨迹点超过 16 万个', track: '读取失败：文件里没有轨迹',
  time: '读取失败：轨迹点没有有效的时间和坐标', zone: '读取失败：轨迹时间没有标明时区', timeout: '读取失败：文件过于复杂', read: '读取失败：无法打开文件',
} as const satisfies Record<GpxErrorCode, string>
let cancelRead = () => {}
let readToken = 0

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // 再选同一个文件也要重新读
  if (!file || busy.value || plan.value) return
  cancelRead()
  const token = ++readToken
  track.value = null
  select(new Set())
  zones.clear()
  record.value = null
  limit.value = 2
  message.value = ''
  fileError.value = null
  fileName.value = file.name
  reading.value = true
  const { done, cancel } = readGpx(file)
  cancelRead = cancel
  try {
    const result = await done
    if (token !== readToken) return
    track.value = result
    // 从足迹等尚未读取全部照片的页面打开时，按需初始化图库。
    if (!store.items.length && !store.loading) void store.fetchAll()
  } catch (err) {
    if (token !== readToken) return
    fileError.value = err instanceof GpxError ? err.code : 'read'
    fileName.value = ''
  } finally {
    if (token === readToken) reading.value = false
  }
}

// 只补本次匹配缺失的时区。没有机身序列号时，不能凭同型号就共用设置。
const ZONES = [-12, -11, -10, -9.5, -9, -8, -7, -6, -5, -4.5, -4, -3.5, -3, -2.5, -2, -1, 0, 1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 8.5, 8.75, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.75, 13, 13.75, 14]
  .map((h) => `${h < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(h)))}:${pad((Math.abs(h) % 1) * 60)}`)
const zones = reactive(new Map<string, string>())
const fallbackZone = (p: Photo) => zones.get(zoneKey(p))
const zoneChoice = computed(() => {
  const p = viewed.value
  if (!p || !hasReliableTime(p) || zoneOf(p) || !isUnplaced(p)) return null
  const key = zoneKey(p)
  return {
    key,
    label: p.bodySerial ? ui('这台相机缺少时区的照片') : ui('这张照片的时区'),
    items: ZONES.map(z => ({ id: z, label: 'UTC' + z, checked: z === zones.get(key), action: () => { zones.set(key, z) } })),
  }
})

// ---- 匹配 ----
const limit = ref(2)
const timingHelp = computed(() => [
  ui('按拍摄时刻在前后两个 GPS 记录点之间估算位置。两次记录相隔超过 {0} 分钟时跳过。', limit.value),
])
const LIMITS = computed(() => [2, 5, 10].map((n) => ({ value: n, label: ui('{0} 分钟', n) })))
const REASONS = {
  placed: '已有地点', time: '没有可靠的拍摄时间', zone: '缺少时区', outside: '超出轨迹时间', break: '轨迹中断', gap: '前后记录点相隔过久',
  conflict: '同一时间有多处位置', meridian: '轨迹跨 180° 经线', speed: '轨迹速度异常',
} as const satisfies Record<SkipReason, string>
const limitMs = computed(() => limit.value * 60_000)
const results = computed(() => new Map(photos.value.map((p) => [p.id, matchPhoto(p, track.value, fallbackZone(p), limitMs.value)])))
const review = computed(() => reviewPhotos(photos.value, results.value))
const ready = computed(() => review.value.ready)
const readyIds = computed(() => new Set(ready.value.map(({ p }) => p.id)))
const removed = ref(0)
function select(ids: Set<string>) {
  removed.value = 0
  picked.value = ids
}
watch(readyIds, ids => {
  const next = keepReady(picked.value, ids)
  if (next.size === picked.value.size) return
  if (!busy.value) removed.value += picked.value.size - next.size
  picked.value = next
})
const chosen = computed(() => ready.value.filter(({ p }) => picked.value.has(p.id)))

const savedIds = computed(() => new Set(visibleSaves.value.flatMap(s => s.updated.map(p => p.id))))
const spots = computed<Spot[]>(() => photos.value.flatMap((p): Spot[] => {
  const m = results.value.get(p.id)
  const at = m?.ok ? m : photoPoint(p)
  if (!at) return []
  return [{
    id: p.id, lat: at.lat, lng: at.lng, thumbnail: p.thumbnailUrl, label: photoLabel(p),
    kind: m?.ok ? 'match' : savedIds.value.has(p.id) ? 'saved' : 'placed',
  }]
}))

// ---- 显示 ----
function pad(n: number) { return String(n).padStart(2, '0') }
const manyDays = computed(() => new Set(photos.value.filter(hasReliableTime).map(photoDayKey)).size > 1)
const clockText = (d: Date, day: boolean) => `${day ? `${d.getUTCMonth() + 1}/${d.getUTCDate()} ` : ''}${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
function stamp(wall?: string | null) {
  const d = localWallTime(wall)
  return d ? clockText(d, manyDays.value) : ''
}
function resultText(p: Photo, m: PhotoMatch | null | undefined) {
  if (m?.ok === false && m.why === 'placed' && savedIds.value.has(p.id)) return ui('已填')
  if (m?.ok === false && m.why === 'gap' && track.value) {
    const tr = track.value
    const { before, after } = trackNeighbors(tr, photoInstant(p, fallbackZone(p))!)
    if (before !== null && after !== null) return ui('记录间隔 {0} 秒，超出限制', Math.ceil((tr.t[after] - tr.t[before]) / 1000))
  }
  if (!m) return ''
  if (m.ok === false) return ui(REASONS[m.why])
  return m.before || m.after ? ui('前 {0} 秒 · 后 {1} 秒', Math.round(m.before / 1000), Math.round(m.after / 1000)) : ui('记录点')
}
function photoLabel(p: Photo) {
  return [p.title || p.id, hasReliableTime(p) && stamp(p.dateTaken), resultText(p, results.value.get(p.id))].filter(Boolean).join(' · ')
}
const scope = computed(() => {
  if (store.loading) return ui('读取中…')
  if (store.error) return ui('读取照片失败')
  if (!photos.value.length) return ui('没有符合条件的照片')
  return ui('图库 {0} 张', photos.value.length)
})
const timeRange = computed(() => {
  const times = photos.value.filter(hasReliableTime).map(p => p.dateTaken!).sort()
  if (!times.length) return ''
  const range = [stamp(times[0]), stamp(times[times.length - 1])].join(' – ')
  return ui('拍摄时间 {0}（{1} 张）', range, times.length)
})
const tiles = computed<PlacePhoto[]>(() => review.value.ordered.map((p) => {
  const match = results.value.get(p.id)
  const note = match?.ok ? (match.before || match.after ? '' : ui('记录点')) : resultText(p, match)
  return { id: p.id, thumbnailUrl: p.thumbnailUrl ?? null, label: hasReliableTime(p) ? stamp(p.dateTaken) : '', name: note || stamp(p.dateTaken), note,
    disabled: !readyIds.value.has(p.id), tip: photoLabel(p) }
}))

// 只用于显示轨迹时间和滚动菜单，不把展示用的时区套给其他照片。
const shownZone = computed(() => {
  const current = viewed.value
  const zone = current && zoneOf(current, fallbackZone(current))
  if (zone) return zone
  const p = photos.value.find(x => hasReliableTime(x) && zoneOf(x, fallbackZone(x)))
  return (p && zoneOf(p, fallbackZone(p))) || '+00:00'
})
const zoneStart = computed(() => {
  const offset = parseOffsetMinutes(shownZone.value)!
  const distance = (zone: string) => Math.abs(parseOffsetMinutes(zone)! - offset)
  return ZONES.reduce((best, zone) => distance(zone) < distance(best) ? zone : best)
})
const trackWall = (ms: number) => instantWallTime(new Date(ms).toISOString(), shownZone.value)!
const trackDay = (d: Date) => `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`
const trackRange = computed(() => {
  const x = track.value
  if (!x) return ''
  const first = trackWall(x.t[x.order[0]]), last = trackWall(x.t[x.order[x.order.length - 1]])
  const end = trackDay(first) === trackDay(last) ? '' : trackDay(last) + ' '
  return `${trackDay(first)}  ${clockText(first, false)} – ${end}${clockText(last, false)} UTC${shownZone.value}`
})

// 三行只读同一张照片的匹配结果。查看记录点不改变照片的位置或勾选。
type TimelineRow = { kind: 'before' | 'photo' | 'after'; index: number | null; time: string; label: string; available: boolean }
const viewed = computed(() => {
  const id = stage.value?.wanted
  return id ? photos.value.find(p => p.id === id) : undefined
})
const timelineEl = ref<HTMLElement | null>(null)
const record = ref<number | null>(null)
const showDay = computed(() => {
  const t = track.value
  return manyDays.value || !!t && trackDay(trackWall(t.t[t.order[0]])) !== trackDay(trackWall(t.t[t.order[t.order.length - 1]]))
})
const displayTime = (ms: number) => clockText(trackWall(ms), showDay.value)
const recordTime = (i: number) => displayTime(track.value!.t[i])

const timeline = computed(() => {
  const photo = viewed.value, tr = track.value
  if (!photo || !tr) return null
  const match = results.value.get(photo.id)
  const at = match?.ok ? match.at : photoInstant(photo, fallbackZone(photo))
  const pair = at === null ? null : trackNeighbors(tr, at)
  const side = (kind: 'before' | 'after'): TimelineRow => {
    const index = pair?.[kind] ?? null
    const earlier = kind === 'before'
    if (at === null || index === null) {
      const label = at === null ? ui('无法核对时间') : ui(earlier ? '没有更早的记录' : '没有更晚的记录')
      return { kind, index, label, time: '—', available: false }
    }
    const seconds = Math.abs(tr.t[index] - at) / 1000
    const label = ui(earlier ? '拍照前 {0} 秒' : '拍照后 {0} 秒', seconds < 1 ? '<1' : Math.round(seconds))
    return { kind, index, label, time: recordTime(index), available: true }
  }
  const original = hasReliableTime(photo) ? stamp(photo.dateTaken) : ''
  const middle: TimelineRow = {
    kind: 'photo', index: null, available: !!match?.ok || !!photoPoint(photo),
    time: at === null ? original || '—' : displayTime(at),
    label: match?.ok ? ui(pair?.exact ? '记录点' : '估算的拍摄位置') : resultText(photo, match),
  }
  return { photo, at, match, pair, rows: [side('before'), middle, side('after')] }
})

const estimate = computed<[number, number] | null>(() => {
  const t = timeline.value, pair = t?.pair
  return t?.match?.ok && pair && !pair.exact && pair.before !== null && pair.after !== null ? [pair.before, pair.after] : null
})

// 自动展示第一张可估算的照片，保持地图全程视野，勾选仍由用户决定。
watch([stage, tiles, () => store.loading], ([el, list, loading]) => {
  if (!el || loading || !list.length || viewed.value) return
  const first = ready.value.find(({ m }) => m.before || m.after)
  void el.locate(first?.p.id ?? list[0].id)
}, { flush: 'post' })

function showRow(row: TimelineRow) {
  if (!row.available) return
  record.value = row.index
  inspect()
}
function inspect() {
  void nextTick(() => {
    trackMap.value?.inspect()
    if (window.matchMedia('(max-width: 760px)').matches) timelineEl.value?.scrollIntoView({ block: 'end' })
  })
}
watch([() => viewed.value?.id, () => timeline.value?.at, () => timeline.value?.match?.ok, limit], () => { record.value = null })

function focusPhoto() {
  record.value = null
  inspect()
}
function locate(id: string) {
  record.value = null
  void stage.value?.locate(id)
}

// ---- 保存与撤销 ----
type PlanRow = { item: FillItem; expected: FillExpect; name: string; thumbnail?: string }
type Plan = { signal: AbortSignal; rows: PlanRow[]; zones: string[] }
const plan = shallowRef<Plan | null>(null)
// 确认框在地点窗口内，移除后把焦点还给保存按钮，避免下一次 Tab 跳回页首。
watch(plan, value => {
  if (!value) footer.value?.querySelector<HTMLElement>('.pe-save')?.focus({ preventScroll: true })
}, { flush: 'post' })
const busy = ref(false)
const message = ref('')
const error = computed(() => fileError.value ? ui(FILE_ERRORS[fileError.value]) : message.value)
const saves = shallowRef<GpxSave[]>([])
const visibleSaves = computed(() => visibleGpxSaves(store, saves.value))
const lastSave = computed(() => visibleSaves.value[visibleSaves.value.length - 1])
const blocked = computed(() => !store.databaseId || store.writesInvalid || store.refreshing ? ui('读取中…')
  : !ready.value.length ? ui('没有可填的照片')
  : !chosen.value.length ? ui('请先选择可填的照片') : chosen.value.length > MAX_SAVE ? ui('一次最多填 {0} 张', MAX_SAVE) : '')

const signature = (list: typeof chosen.value) => JSON.stringify(list.map(({ p, m }) => [fillExpectation(p), m.at, m.lat, m.lng]))
// 查看器重读期间先收起确认框。换库或查看器切换照片后，旧的回执和撤销不能沿用。
watch(() => props.writesBlocked || store.writesInvalid || store.refreshing, blocked => {
  if (!blocked) return
  stage.value?.unzoom()
  plan.value = null
})
let receiptVersion = 0
watch([receipt, () => store.databaseId], () => {
  receiptVersion++
  plan.value = null
  saves.value = []
}, { flush: 'sync' })
// 移走无关照片也会使候选快照失效，已保存的回执则等同库重读后再显示。
watch([() => store.databaseId, () => store.libraryRevision], () => {
  plan.value = null
  select(new Set())
  zones.clear()
  message.value = ''
}, { flush: 'sync' })
let planned = ''
/** 按此刻的预览定下要保存的内容，保存的就是确认框里这一份 */
function confirm() {
  if (busy.value || blocked.value) return
  const signal = store.bindPlaceWrite(writeSignal())
  if (signal.aborted) return
  message.value = ''
  planned = signature(chosen.value)
  const selectedZones = new Map<string, string>()
  for (const { p } of chosen.value) {
    const key = zoneKey(p), zone = zones.get(key)
    if (zone && !zoneOf(p)) {
      const name = p.bodySerial ? [p.cameraName, p.bodySerial.slice(-4)].filter(Boolean).join(' · ') : p.title || stamp(p.dateTaken)
      selectedZones.set(key, name + ' · UTC' + zone)
    }
  }
  plan.value = {
    signal,
    rows: chosen.value.map(({ p, m }) => ({
      item: { photoIds: [p.id], place: { name: null, lat: m.lat, lng: m.lng, city: null, country: null, groupId: null } },
      expected: fillExpectation(p),
      name: p.storageKey?.split('/').pop() || p.title || p.id,
      thumbnail: p.miniThumbnailUrl || p.thumbnailUrl,
    })),
    zones: [...selectedZones.values()],
  }
}
// 确认框开着时别处改了这些照片（填了地点、重新扫描、清库）：收起确认框，按新的预览重新核对
watch(chosen, (list) => {
  if (!plan.value || busy.value || signature(list) === planned) return
  plan.value = null
  message.value = ui('照片有变化，请重新核对')
})

async function save() {
  const now = plan.value
  if (!now || busy.value || signature(chosen.value) !== planned) return
  const { signal } = now
  const version = receiptVersion
  const { databaseId, libraryRevision } = store
  if (!databaseId || signal.aborted || writeSignal()?.aborted || blocked.value) return
  busy.value = true
  try {
    const r = await fillPlaces(now.rows.map(row => row.item), signal, now.rows.map(row => row.expected))
    if (signal.aborted || version !== receiptVersion) return
    // 跨快照的响应不会直接更新 store，重读核实提交后的手动位置。
    if (store.libraryRevision !== libraryRevision) void store.fetchAll()
    saves.value = [...saves.value, { databaseId, updated: r.updated, previous: r.previous, signal, trackId: readToken }]
    select(new Set())
    emit('changed')
  } catch (e) {
    if (signal?.aborted) return
    message.value = placeFailure('保存失败', e)
    store.reload() // 多半是照片已在别处改过，读回来重新预览
  } finally {
    busy.value = false
    plan.value = null
  }
}

async function undo() {
  const last = lastSave.value
  if (!last || busy.value) return
  const { signal } = last
  const revision = store.libraryRevision
  if (signal.aborted || writeSignal()?.aborted) return
  busy.value = true
  message.value = ''
  try {
    await restoreFill(last.previous, signal)
    if (signal.aborted || !saves.value.includes(last)) return
    saves.value = saves.value.filter(s => s !== last)
    if (store.libraryRevision !== revision) void store.fetchAll()
    else if (last.trackId === readToken) select(keepReady(new Set([...picked.value, ...last.updated.map(p => p.id)]), readyIds.value))
    emit('changed')
  } catch (e) {
    if (signal?.aborted) return
    message.value = placeFailure('撤销失败', e)
    store.reload()
  } finally {
    busy.value = false
  }
}

defineExpose({ stage, busy, lastSave, confirming: computed(() => !!plan.value), dirty: computed(() => !!chosen.value.length) })
onBeforeUnmount(() => {
  receiptVersion++
  readToken++
  cancelRead()
})
</script>

<style scoped>
.gx-empty { grid-column: 1 / -1; display: grid; place-content: center; justify-items: center; gap: 20px; text-align: center; overflow-wrap: anywhere; padding: 24px; height: 100%; }
.gx-empty svg { color: #007e79; }
html.dark .gx-empty svg { color: #6fcfc7; }
.gx-main { grid-template-columns: minmax(0, 1fr) clamp(280px, 25%, 364px); }
.gx-summary { display: flex; align-items: center; min-width: 0; margin-right: auto; }
.gx-scope { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.gx-main :deep(.pe-map-frame) { min-height: 0; }
.gx-main :deep(.pe-count-row .pe-link) { flex: none; }
.gx-main :deep(.pe-link:disabled) { opacity: .55; cursor: default; }
.gx-main :deep(.pe-select-photo:not(.picked) img) { opacity: .9; }
.gx-main :deep(.pe-select-photo.skipped img) { opacity: .62; }
.gx-main :deep(.pe-select-photo.picked) { box-shadow: 0 0 0 2px var(--pe-gold); }
@media (pointer: coarse) {
  .gx-main :deep(.pe-tile .pe-tick) { width: 40px; height: 40px; }
}
.gx-main :deep(.pe-select-photo.located::after) {
  content: ''; position: absolute; inset: 0; pointer-events: none; border-radius: inherit;
  border: 3px solid #007aff; box-shadow: inset 0 0 0 2px white, inset 0 0 0 3px #0007;
}
.gx-main :deep(button:focus-visible) { outline: 2px solid var(--ui-text-highlighted); outline-offset: -2px; }
.gx-right { padding: 12px 6px 12px 12px; }
.gx-scroll { flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; scrollbar-width: thin; display: flex; flex-direction: column; gap: 18px; padding-right: 2px; }
.gx-block { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; min-width: 0; }
.gx-timeline { display: grid; gap: 4px; position: relative; }
.gx-timeline.linked::before { content: ''; position: absolute; inset: 30px auto 30px 35px; width: 2px; background: var(--ui-border-accented); pointer-events: none; }
.gx-record {
  position: relative; display: grid; align-items: center; text-align: left; gap: 2px 10px; grid-template-columns: 54px minmax(0, 1fr);
  background: transparent; color: inherit; font: inherit; border: 1px solid transparent; padding: 8px; border-radius: 9px;
  font-variant-numeric: tabular-nums; line-height: 1.4;
}
.gx-record span { color: var(--ui-text-muted); font-size: var(--sd-fs-cap); }
button.gx-record { cursor: pointer; }
button.gx-record:hover { background: var(--pe-hover); }
.gx-record[aria-pressed=true] { background: var(--pe-on); }
.gx-record img, .gx-record i { grid-row: 1 / 3; justify-self: center; width: 54px; height: 54px; border-radius: 6px; object-fit: cover; }
.gx-record i { width: 11px; height: 11px; background: #00857b; border: 2px solid var(--pe-panel); border-radius: 50%; }
div.gx-record i { background: var(--ui-text-muted); }
.gx-record.shot { background: color-mix(in srgb, #ff9f0a 9%, var(--pe-panel)); }
.gx-record.shot[aria-pressed=true] { background: color-mix(in srgb, #ff9f0a 18%, var(--pe-panel)); }
.gx-record.shot span { color: var(--ui-text-highlighted); font-weight: 600; }
.gx-setting { display: flex; align-items: center; gap: 4px; }
.gx-block > :deep(.seg) { width: 100%; }
.gx-block > :deep(.seg .seg-btn) { flex: 1; padding-inline: 4px; white-space: nowrap; }
.gx-main h3 { margin: 0; font-size: var(--sd-fs-body); font-weight: 600; color: var(--ui-text-muted); }
.gx-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.gx-ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gx-file { gap: 1px; }
.gx-sub { min-height: 1.5em; font-size: var(--sd-fs-cap); color: var(--ui-text-muted); font-variant-numeric: tabular-nums; }
.gx-saved { margin-bottom: 6px; color: var(--ui-text-highlighted); }
.gx-select :deep(.rm-btn) { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: 36px; padding: 0 10px; border-color: var(--ui-border-accented); background: var(--ui-bg); color: var(--ui-text-highlighted); font: inherit; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gx-select :deep(.rm-pop[popover]) { max-height: min(320px, 50dvh - 36px); }
.gx-result { display: grid; gap: 4px; flex: none; padding-right: 8px; font-variant-numeric: tabular-nums; color: var(--ui-text-muted); }
.gx-result strong { font-size: var(--sd-fs-section); font-weight: 600; color: var(--ui-text-highlighted); }
.gx-removed { color: var(--pe-gold); }
.gx-cap { display: grid; grid-template-columns: minmax(0, 1fr); border-radius: 0 0 6px 6px; inset-inline: 0; bottom: 0; padding: 3px 6px 4px; text-align: left; line-height: 1.35; font-variant-numeric: tabular-nums; }
.gx-cap b { font-weight: 500; }
.gx-cap span { overflow: hidden; white-space: normal; color: #ffd9b0; }
.gx-cap.ok span { color: #b5f2df; }
.gx-footer { display: grid; gap: 10px; }
.gx-confirm :deep(.ds-body) { max-height: min(56dvh, 540px); scrollbar-gutter: stable; }
.gx-review { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(94px, 100%), 1fr)); gap: 12px 8px; }
.gx-review:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: 2px; }
.gx-review figure { margin: 0; min-width: 0; }
.gx-review img { display: block; width: 100%; height: 94px; object-fit: contain; background: var(--ui-bg-accented); border-radius: 6px; }
.gx-review figcaption { text-align: center; font-size: var(--sd-fs-cap); line-height: 1.35; margin-top: 4px; }
@container (max-width: 570px) {
  .gx-scope span { display: none; }
}
@container (max-width: 460px) {
  .gx-main :deep(.pe-grid) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@container (max-width: 340px) {
  .gx-main :deep(.pe-grid) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 760px) {
  .gx-main { scroll-padding-bottom: 84px; }
  .gx-main :deep(.pe-mid) { height: auto; }
  .gx-main :deep(.pe-map-frame) { flex: none; height: 240px; }
  .gx-main :deep(.pe-map-frame.expanded) { height: min(440px, 62dvh); }
  .gx-main :deep(.pe-grid) {
    flex: none; grid-auto-flow: column; grid-template-columns: none; grid-auto-columns: 128px;
    overflow: auto hidden; scrollbar-gutter: auto; scrollbar-width: thin;
  }
  .gx-scroll { overflow: visible; gap: 16px; padding: 12px; }
  .gx-record { min-height: 42px; padding-block: 4px; grid-template-columns: 40px auto 1fr; gap: 6px; }
  .gx-record img, .gx-record i { grid-row: 1; }
  .gx-record img { width: 32px; height: 32px; }
  .gx-record span { text-align: right; }
  .gx-timeline.linked::before { left: 28px; }
  .gx-file .gx-row { margin-top: 0; }
  .gx-right, .gx-result { display: contents; }
  .gx-footer { position: sticky; z-index: 3; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px; padding: 8px 12px; background: var(--pe-panel); box-shadow: 0 -2px 6px #0001; }
  .gx-footer :deep(.pe-save-row) { position: static; width: 90px; }
  .gx-footer :deep(.pe-err), .gx-saved, .gx-removed { width: 100%; }
  .gx-result strong { font-size: var(--sd-fs-name); }
}
@media (max-width: 760px) and (max-height: 690px) {
  .gx-main :deep(.pe-map-frame:not(.expanded)) { height: 178px; }
  .gx-main :deep(.pe-grid) { grid-auto-columns: 110px; }
  .gx-main :deep(.pe-count-row) { height: 36px; }
  .gx-scroll { padding-top: 6px; }
}
</style>
