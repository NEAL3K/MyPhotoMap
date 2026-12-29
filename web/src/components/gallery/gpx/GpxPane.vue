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
      <aside class="pe-side" :inert="!!plan || busy">
        <div class="gx-file">
          <h3 class="pe-wide">{{ ui('轨迹') }}</h3>
          <div class="gx-row">
            <span class="gx-ellipsis" v-tooltip.overflow="fileName">{{ fileName }}</span>
            <button type="button" class="pe-link" :aria-label="ui('更换')" @click="fileRef?.click()">{{ ui('更换') }}</button>
          </div>
          <span class="gx-sub">{{ trackRange }}</span>
        </div>
        <select v-if="camera" class="pe-select pe-narrow" :value="camera.key" :aria-label="ui('相机')" @change="chooseCamera(($event.target as HTMLSelectElement).value)">
          <option v-for="cam in cameras" :key="cam.key" :value="cam.key" :disabled="!cam.enabled">{{ cam.name }} · {{ photoCountText(cam.count) }}{{ cam.needsZone ? ' · ' + ui('缺少时区') : '' }}</option>
        </select>
        <nav class="pe-wide gx-list" :aria-label="ui('相机')">
          <h3 v-if="cameras.length">{{ ui('相机') }}</h3>
          <button v-for="cam in cameras" :key="cam.key" type="button" class="gx-camera" :aria-label="cam.name" :aria-pressed="camera?.key === cam.key"
            :disabled="!cam.enabled" @click="chooseCamera(cam.key)">
            <span class="gx-ellipsis" v-tooltip.overflow="cam.name"><CameraMark v-if="camera?.key === cam.key && cameras.length > 1" />{{ cam.name }}</span>
            <span class="gx-num">{{ photoCountText(cam.count) }}</span>
            <small v-if="cam.needsZone">{{ ui('缺少时区') }}</small>
          </button>
        </nav>
      </aside>

      <PlacePhotos ref="stage" :picked="picked" class="pe-fill" :inert="!!plan || busy" :photos="tiles" set-key="gpx" :start-id="null" track-view @update:picked="select" @locate="focusPhoto" @notice="text => message = text">
        <div class="pe-map">
          <TrackMap v-if="active" ref="trackMap" v-model:anchor="anchor" :track="track" :spots="spots" :picked="picked" :camera-ids="cameraIds" :limit-ms="limitMs" :anchor-label="anchorLabel" :can-align="canAlign"
            :record="record" :estimate="estimate" @locate="locate" />
        </div>
        <template #selection>
          <div class="gx-summary">
            <span class="gx-scope" v-tooltip.overflow="timeRange">{{ scope }}<span v-if="timeRange"> · {{ timeRange }}</span></span>
            <HelpTip click-only :text="timingHelp" />
          </div>
          <button class="pe-link" type="button" :aria-label="ui('全选可填')" :aria-description="ui('选中所有相机的可填照片')" v-tooltip="ui('选中所有相机的可填照片')"
            :disabled="!ready.length" @click="select(new Set(readyIds))">{{ ui('全选可填') }}</button>
          <button class="pe-link" type="button" :aria-label="ui('清空')" :disabled="!picked.size && !removed" @click="select(new Set())">{{ ui('清空') }}</button>
        </template>
        <template #caption="{ item }">
          <span class="pe-thumb-name gx-cap" :class="{ ok: !item.disabled || savedIds.has(item.id) }">
            <b><CameraMark v-if="cameraIds.has(item.id)" />{{ item.label }}</b><span>{{ item.note }}</span>
          </span>
        </template>
      </PlacePhotos>

      <section class="pe-right gx-right" :inert="!!plan">
        <div class="gx-scroll">
          <div v-if="timeline" ref="timelineEl" class="gx-block">
            <h3 class="gx-row"><span>{{ ui('查看位置') }}</span><span v-if="timeline.at !== null" class="gx-sub">UTC{{ shownZone }}</span></h3>
            <div class="gx-timeline">
              <component :is="row.available ? 'button' : 'div'" v-for="row in timeline.rows" :key="row.kind"
                class="gx-record" :type="row.available ? 'button' : undefined"
                :aria-label="row.available ? row.time + ' · ' + row.label : undefined"
                :aria-pressed="row.available ? anchor === null && record === row.index : undefined"
                @click="showRow(row)">
                <img v-if="row.kind === 'photo' && timeline.photo.thumbnailUrl" :src="timeline.photo.thumbnailUrl" alt="" />
                <i v-else aria-hidden="true"></i>
                <b>{{ row.time }}</b>
                <span>{{ row.label }}</span>
              </component>
            </div>
            <span v-if="timeline.original" class="gx-sub">{{ ui('原拍摄时间 {0}', timeline.original) }}</span>
          </div>
          <button v-if="canAdjust" type="button" class="act-btn gx-adjust" :aria-label="adjustLabel" :aria-expanded="adjusting" @click="toggleClock">{{ adjustLabel }}</button>
          <div v-if="camera && canAdjust && adjusting" :key="camera.key" ref="controls" class="gx-block" role="group" :aria-label="camera.name">
            <h3>{{ ui('校时仅用于本次匹配') }}</h3>
            <strong class="gx-ellipsis" v-tooltip.overflow="camera.name">{{ camera.name }}</strong>
            <div class="gx-field">
              <span>{{ ui('时区') }}</span>
              <span class="gx-zones">
                <span v-if="camera.zones">{{ camera.zones }}</span>
                <RowMenu v-if="camera.missing" class="gx-select" :choice-label="`${camera.name} ${ui('时区')}`" :placeholder="ui('选择时区')" :initial-focus-id="zoneStart" :disabled="busy"
                  :items="ZONES.map((z) => ({ id: z, label: `UTC${z}`, checked: z === camera.clock.zone, action: () => (camera.clock.zone = z) }))" />
              </span>
            </div>
            <div class="gx-field">
              <span>{{ ui('时钟') }}</span>
              <span class="gx-clock">
                <SegmentedControl :model-value="camera.clock.fast ? 'fast' : 'slow'" :options="SIDES" :aria-label="`${camera.name} ${ui('时钟')}`" :disabled="busy" @change="(v) => (camera.clock.fast = v === 'fast')" />
                <span class="gx-parts">
                  <label v-for="(u, i) in UNITS" :key="u.size">
                    <input type="number" min="0" :max="u.max" step="1" :value="part(camera.clock, i)" :disabled="busy"
                      :aria-label="`${camera.name} ${ui('时钟')} ${ui(u.label)}`" @input="setPart(camera.clock, i, $event)" @change="setPart(camera.clock, i, $event)" />{{ ui(u.label) }}
                  </label>
                </span>
              </span>
            </div>
          </div>

          <div v-if="canAlign" ref="alignment" class="gx-block gx-sync" :class="{ pending: anchor !== null }">
            <h3 class="gx-row"><span>{{ ui('用轨迹校时') }}</span><span class="gx-num">{{ anchorLabel || ui('在轨迹上点选') }}</span></h3>
            <button v-if="record !== null && anchor === null && estimate" type="button" class="act-btn"
              :aria-label="ui('用 {0} 核对快慢', recordTime(record))" @click="anchor = record">{{ ui('用 {0} 核对快慢', recordTime(record)) }}</button>
            <template v-if="anchor !== null && timeline">
              <div class="gx-align">
                <img v-if="timeline.photo.thumbnailUrl" :src="timeline.photo.thumbnailUrl" alt="" />
                <span>{{ stamp(timeline.photo.dateTaken) }}</span>
              </div>
              <span class="gx-hint" aria-live="polite">{{ proposedLabel }}</span>
              <button v-if="proposal" type="button" class="act-btn" :aria-label="ui('应用到整台相机')" :disabled="busy" @click="align">{{ ui('应用到整台相机') }}</button>
            </template>
          </div>

          <div class="gx-block">
            <h3>{{ ui('前后记录点最多相隔') }}</h3>
            <SegmentedControl v-model="limit" :options="LIMITS" :aria-label="ui('前后记录点最多相隔')" :disabled="busy" />
          </div>
        </div>
        <div ref="footer" class="gx-footer">
          <div class="gx-result" aria-live="polite">
            <div v-if="lastSave" class="gx-row gx-saved">
              <span>{{ ui('已给 {0} 张照片填上位置', lastSave.ids.length) }}</span>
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
      <p v-for="(line, i) in plan.clocks" :key="i">{{ line }}</p>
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
 * 按 GPX 轨迹给选中的照片填位置：选文件 → 按相机核对时区和时钟 → 预览 → 确认后保存。
 * 轨迹只在本机读取和计算，不上传轨迹；保存时只提交这些照片各自的坐标
 */
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { isEnglish, photoCountText, ui } from '../../../composables/uiText'
import { usePhotosStore, type Photo } from '../../../stores/photos'
import { trackNeighbors, GpxError, type GpxErrorCode, type GpxTrack } from '../../../utils/gpx'
import { readGpx } from '../../../utils/gpxFile'
import { alignClock, cameraKey, hasReliableTime, keepReady, trackPhotos, matchPhoto, photoInstant, reviewPhotos, zoneOf, type CameraClock, type PhotoMatch, type SkipReason } from '../../../utils/gpxPhotos'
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
import CameraMark from './CameraMark.vue'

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
  anchor.value = null
  select(new Set())
  clocks.clear()
  cameraId.value = ''
  adjusting.value = false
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

// ---- 按相机校时：只用于这次匹配 ----
const ZONES = [-12, -11, -10, -9.5, -9, -8, -7, -6, -5, -4, -3.5, -3, -2, -1, 0, 1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 8.75, 9, 9.5, 10, 10.5, 11, 12, 12.75, 13, 13.75, 14]
  .map((h) => `${h < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(h)))}:${pad((Math.abs(h) % 1) * 60)}`)
const SIDES = computed(() => [{ value: 'fast', label: ui('快') }, { value: 'slow', label: ui('慢') }])
const UNITS = [{ size: 3600, max: 23, label: '时' }, { size: 60, max: 59, label: '分' }, { size: 1, max: 59, label: '秒' }] as const
const clocks = reactive(new Map<string, CameraClock>())
const clockOf = (p: Photo) => clocks.get(cameraKey(p))
watch(photos, (list) => {
  for (const p of list) if (!clocks.has(cameraKey(p))) clocks.set(cameraKey(p), { zone: '', fast: true, seconds: 0 })
}, { immediate: true })

const cameras = computed(() => {
  const groups = new Map<string, Photo[]>()
  for (const p of photos.value) {
    const key = cameraKey(p)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
  }
  const nameOf = (list: Photo[]) => list[0].cameraName || ui('未记录相机')
  const names = new Map<string, number>()
  for (const list of groups.values()) names.set(nameOf(list), (names.get(nameOf(list)) ?? 0) + 1)
  return [...groups].map(([key, list]) => {
    const usable = list.filter(p => hasReliableTime(p) && isUnplaced(p))
    const missing = usable.some(p => !zoneOf(p))
    const clock = clocks.get(key)!
    const own = [...new Set(usable.filter((p) => zoneOf(p)).map((p) => `UTC${p.tzOffset}${p.tzInferred ? ui('（推断）') : ''}`))]
    const name = nameOf(list), serial = list[0].bodySerial
    // 两台同型号的机身用序列号末四位区分；认不出相机的一张一项，用拍摄时间区分
    const tail = serial ? serial.slice(-4) : list[0].cameraName ? '' : stamp(list[0].dateTaken)
    return {
      key, count: list.length, clock, enabled: !!usable.length, missing, needsZone: missing && !clock.zone,
      name: tail && names.get(name)! > 1 ? `${name} · ${tail}` : name,
      zones: own.join(isEnglish.value ? ', ' : '、'),
    }
  })
})
const cameraId = ref('')
const camera = computed(() => cameras.value.find(c => c.key === cameraId.value && c.enabled))
const cameraIds = computed(() => new Set(cameras.value.length > 1 ? photos.value.filter(p => cameraKey(p) === cameraId.value).map(p => p.id) : []))
function chooseCamera(key: string) {
  cameraId.value = key
  const first = review.value.ordered.find(p => cameraKey(p) === key)
  if (first) {
    stage.value?.viewPhoto(first.id)
    stage.value?.reveal(first.id)
  }
}
watch(cameras, list => {
  if (!camera.value) cameraId.value = (list.find(c => c.needsZone) ?? list.find(c => c.enabled))?.key ?? ''
})

const part = (c: CameraClock, i: number) => Math.floor(c.seconds / UNITS[i].size) % (UNITS[i].max + 1)
function setPart(c: CameraClock, i: number, e: Event) {
  const input = e.target as HTMLInputElement
  if (e.type === 'input' && !input.value) return
  const n = Math.min(UNITS[i].max, Math.max(0, Math.floor(Number(input.value)) || 0))
  c.seconds += (n - part(c, i)) * UNITS[i].size
  input.value = String(n)
}

// ---- 匹配 ----
const limit = ref(2)
const timingHelp = computed(() => [
  ui('例如「前 20 秒 · 后 40 秒」表示 GPS 在拍照前 20 秒和拍照后 40 秒各记录了一次位置。这两个间隔与相机快慢无关。'),
  ui('按拍摄时刻在两次记录之间推算位置。两次记录相隔超过 {0} 分钟时，无法可靠推算，跳过这张照片。', limit.value),
])
const LIMITS = computed(() => [2, 5, 10].map((n) => ({ value: n, label: ui('{0} 分钟', n) })))
const REASONS = {
  placed: '已有地点', time: '没有可靠的拍摄时间', zone: '缺少时区', outside: '超出轨迹时间', break: '轨迹中断', gap: '前后记录点相隔过久',
  conflict: '同一时间有多处位置', meridian: '轨迹跨 180° 经线', speed: '轨迹速度异常',
} as const satisfies Record<SkipReason, string>
const limitMs = computed(() => limit.value * 60_000)
const results = computed(() => new Map(photos.value.map((p) => [p.id, matchPhoto(p, track.value, clockOf(p), limitMs.value)])))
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

const savedIds = computed(() => new Set(saves.value.flatMap((s) => s.ids)))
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
    const { before, after } = trackNeighbors(tr, photoInstant(p, clockOf(p))!)
    if (before !== null && after !== null) return ui('记录间隔 {0} 秒，超出限制', Math.ceil((tr.t[after] - tr.t[before]) / 1000))
  }
  if (!m) return ''
  if (m.ok === false) return ui(REASONS[m.why])
  return m.before || m.after ? ui('前 {0} 秒 · 后 {1} 秒', Math.round(m.before / 1000), Math.round(m.after / 1000)) : ui('记录点')
}
function photoLabel(p: Photo) {
  return [p.title || p.id, p.cameraName, hasReliableTime(p) && stamp(p.dateTaken), resultText(p, results.value.get(p.id))].filter(Boolean).join(' · ')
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
  const note = resultText(p, results.value.get(p.id))
  return { id: p.id, thumbnailUrl: p.thumbnailUrl ?? null, label: hasReliableTime(p) ? stamp(p.dateTaken) : '', name: note || stamp(p.dateTaken), note,
    disabled: !readyIds.value.has(p.id), tip: photoLabel(p) }
}))

// 轨迹的时间按照片的时区显示，方便和相机上的钟点对照
const shownZone = computed(() => {
  const current = viewed.value
  const zone = current && zoneOf(current, clockOf(current))
  if (zone) return zone
  const p = photos.value.find(x => cameraKey(x) === cameraId.value && hasReliableTime(x) && zoneOf(x, clockOf(x)))
    ?? photos.value.find(x => hasReliableTime(x) && zoneOf(x, clockOf(x)))
  return (p && zoneOf(p, clockOf(p))) || '+00:00'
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

// 三行只读同一张照片的匹配结果。查看记录与待确认的校时点分开保存。
type TimelineRow = { kind: 'before' | 'photo' | 'after'; index: number | null; time: string; label: string; available: boolean }
const viewed = computed(() => {
  const id = stage.value?.wanted
  return id ? photos.value.find(p => p.id === id) : undefined
})
const timelineEl = ref<HTMLElement | null>(null)
const record = ref<number | null>(null)
const anchor = ref<number | null>(null)
const adjusting = ref(false)
const controls = ref<HTMLElement | null>(null)
const alignment = ref<HTMLElement | null>(null)
const adjustLabel = computed(() => ui(adjusting.value ? '收起校时' : '调整整台相机时间'))
const showDay = computed(() => {
  const t = track.value
  return manyDays.value || !!t && trackDay(trackWall(t.t[t.order[0]])) !== trackDay(trackWall(t.t[t.order[t.order.length - 1]]))
})
const displayTime = (ms: number) => clockText(trackWall(ms), showDay.value)
const recordTime = (i: number) => displayTime(track.value!.t[i])

const timeline = computed(() => {
  const photo = viewed.value, tr = track.value
  if (!photo || !tr) return null
  const clock = clockOf(photo)
  const match = results.value.get(photo.id)
  const at = match?.ok ? match.at : photoInstant(photo, clock)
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
    label: match?.ok ? ui(pair?.exact ? '记录点' : '按时间估算') : resultText(photo, match),
  }
  return { photo, at, match, pair, original: clock?.seconds && at !== null ? original : '', rows: [side('before'), middle, side('after')] }
})

const estimate = computed<[number, number] | null>(() => {
  const t = timeline.value, pair = t?.pair
  return t?.match?.ok && pair && !pair.exact && pair.before !== null && pair.after !== null ? [pair.before, pair.after] : null
})
// 窄屏的时间轴在照片栏下方。把三行留在固定操作栏上方，同时露出地图中心。
function revealTimeline() {
  const el = timelineEl.value
  if (!el) return
  el.scrollIntoView({ block: window.matchMedia('(max-width: 760px)').matches ? 'end' : 'nearest' })
}
watch([timelineEl, () => viewed.value?.id], revealTimeline, { flush: 'post' })
function showRow(row: TimelineRow) {
  if (!row.available || !timeline.value) return
  anchor.value = null
  record.value = row.index
  if (row.index === null) trackMap.value?.focusPhoto(timeline.value.photo.id, true)
  else trackMap.value?.showRecord(row.index)
  revealTimeline()
}
function resetReview() {
  record.value = null
  anchor.value = null
}
watch([() => viewed.value?.id, () => timeline.value?.at, () => timeline.value?.match?.ok, limit], resetReview)

function followPhoto(id: string) {
  resetReview()
  const photo = photos.value.find(p => p.id === id)
  if (!photo) return
  const key = cameraKey(photo)
  if (cameras.value.some(c => c.key === key && c.enabled)) cameraId.value = key
}
function focusPhoto(id: string) {
  followPhoto(id)
  trackMap.value?.focusPhoto(id)
}
function locate(id: string) {
  followPhoto(id)
  void stage.value?.locate(id)
}

// 进入校时后仍需主动选原始记录、核对差值，并明确应用才能改整台相机的匹配时间。
function toggleClock() {
  adjusting.value = !adjusting.value
  resetReview()
}
watch(controls, el => el?.scrollIntoView({ block: 'nearest' }), { flush: 'post' })
// 只含已有地点的相机不可校时，查看它的照片时不展示上一台相机的设置。
const canAdjust = computed(() => !!camera.value && (!viewed.value || camera.value.key === cameraKey(viewed.value)))
const canAlign = computed(() => adjusting.value && canAdjust.value && !!timeline.value?.match?.ok)
watch(anchor, value => {
  if (value !== null) {
    record.value = null
    alignment.value?.scrollIntoView({ block: 'nearest' })
  }
}, { flush: 'post' })
const anchorLabel = computed(() => (track.value && anchor.value !== null ? recordTime(anchor.value) : ''))
const proposal = computed(() => {
  const p = viewed.value
  if (!canAlign.value || !p || !track.value || anchor.value === null || !camera.value) return null
  return alignClock(p, camera.value.clock, track.value.t[anchor.value])
})
const proposedLabel = computed(() => {
  const c = proposal.value
  if (!c) return ui('相差超过 24 小时，无法对准')
  if (!c.seconds) return ui('时间一致')
  return ui(c.fast ? '相机快 {0}' : '相机慢 {0}', clockParts(c))
})
function clockParts(c: CameraClock) {
  return UNITS.map((u, i) => [part(c, i), ui(u.label)] as const).filter(([n]) => n).map(([n, u]) => `${n} ${u}`).join(' ')
}
function align() {
  if (!camera.value || !proposal.value) return
  Object.assign(camera.value.clock, proposal.value)
  resetReview()
}

// ---- 保存与撤销 ----
type PlanRow = { item: FillItem; expected: FillExpect; name: string; thumbnail?: string }
type Plan = { rows: PlanRow[]; clocks: string[] }
const plan = shallowRef<Plan | null>(null)
// 确认框在地点窗口内，移除后把焦点还给保存按钮，避免下一次 Tab 跳回页首。
watch(plan, value => {
  if (!value) footer.value?.querySelector<HTMLElement>('.pe-save')?.focus({ preventScroll: true })
}, { flush: 'post' })
const busy = ref(false)
const message = ref('')
const error = computed(() => fileError.value ? ui(FILE_ERRORS[fileError.value]) : message.value)
const saves = shallowRef<{ ids: string[]; previous: unknown[]; trackId: number }[]>([])
const lastSave = computed(() => saves.value[saves.value.length - 1])
const blocked = computed(() => !ready.value.length ? ui('没有可填的照片')
  : !chosen.value.length ? ui('请先选择可填的照片') : chosen.value.length > MAX_SAVE ? ui('一次最多填 {0} 张', MAX_SAVE) : '')

const signature = (list: { p: Photo; m: { lat: number; lng: number } }[]) => JSON.stringify(list.map(({ p, m }) => [p.id, m.lat, m.lng, p.dateTaken, p.tzOffset]))
// 查看器重读期间先收起确认框。换库或查看器切换照片后，旧的回执和撤销不能沿用。
watch(() => props.writesBlocked, blocked => {
  if (!blocked) return
  stage.value?.unzoom()
  plan.value = null
})
watch(receipt, () => {
  plan.value = null
  saves.value = []
}, { flush: 'sync' })
let planned = ''
/** 按此刻的预览定下要保存的内容，保存的就是确认框里这一份 */
function confirm() {
  if (busy.value || blocked.value) return
  message.value = ''
  planned = signature(chosen.value)
  const selectedCameras = new Set(chosen.value.map(({ p }) => cameraKey(p)))
  const selectedZones = new Set(chosen.value.filter(({ p }) => !zoneOf(p)).map(({ p }) => cameraKey(p)))
  plan.value = {
    rows: chosen.value.map(({ p, m }) => ({
      item: { photoIds: [p.id], place: { name: null, lat: m.lat, lng: m.lng, city: null, country: null, groupId: null } },
      expected: { id: p.id, dateTaken: p.dateTaken!, tzOffset: p.tzOffset || null },
      name: p.storageKey?.split('/').pop() || p.title || p.id,
      thumbnail: p.miniThumbnailUrl || p.thumbnailUrl,
    })),
    clocks: cameras.value.filter(c => selectedCameras.has(c.key)).flatMap((c) => {
      const bits = [selectedZones.has(c.key) && c.clock.zone ? `UTC${c.clock.zone}` : '', c.clock.seconds
        ? ui(c.clock.fast ? '快' : '慢') + ' ' + clockParts(c.clock) : ''].filter(Boolean)
      return bits.length ? [`${c.name}${isEnglish.value ? ': ' : '：'}${bits.join(isEnglish.value ? ', ' : '，')}`] : []
    }),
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
  const signal = writeSignal()
  if (signal?.aborted) return
  busy.value = true
  try {
    const r = await fillPlaces(now.rows.map(row => row.item), signal, now.rows.map(row => row.expected))
    if (signal?.aborted) return
    const ids = now.rows.map(row => row.expected.id)
    saves.value = [...saves.value, { ids, previous: r.previous, trackId: readToken }]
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
  const signal = writeSignal()
  if (signal?.aborted) return
  busy.value = true
  message.value = ''
  try {
    await restoreFill(last.previous, signal)
    if (signal?.aborted) return
    saves.value = saves.value.slice(0, -1)
    if (last.trackId === readToken) select(keepReady(new Set([...picked.value, ...last.ids]), readyIds.value))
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
  readToken++
  cancelRead()
})
</script>

<style scoped>
.gx-empty { grid-column: 1 / -1; display: grid; place-content: center; justify-items: center; gap: 20px; text-align: center; overflow-wrap: anywhere; padding: 24px; height: 100%; }
.gx-empty svg { color: #007e79; }
html.dark .gx-empty svg { color: #6fcfc7; }
.gx-file, .gx-list { padding: 6px; }
.gx-file { margin-bottom: 10px; }
.gx-file .gx-row { margin-top: 6px; }
.gx-file .gx-sub { display: block; }
.gx-list { overflow-y: auto; scrollbar-gutter: stable; scrollbar-width: thin; }
.gx-list h3 { margin-bottom: 8px; }
.gx-camera { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; align-items: center; text-align: left; width: 100%; padding: 9px; border: none; border-radius: 9px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.gx-camera:disabled { cursor: default; color: var(--ui-text-muted); }
.gx-camera:hover:enabled { background: var(--pe-hover); }
.gx-camera[aria-pressed=true] { background: var(--pe-on); }
.gx-camera small { grid-column: 1 / -1; color: var(--pe-gold); font-size: var(--sd-fs-cap); }
.gx-summary { display: flex; align-items: center; min-width: 0; margin-right: auto; }
.gx-summary :deep(.help-tip-btn) { flex: none; }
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
.gx-camera svg, .gx-cap svg { display: inline-block; vertical-align: -.18em; margin-right: 4px; }
.gx-main :deep(button:focus-visible) { outline: 2px solid var(--ui-text-highlighted); outline-offset: -2px; }
.gx-right { padding: 12px 6px 12px 12px; }
.gx-scroll { flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; scrollbar-width: thin; display: flex; flex-direction: column; gap: 18px; padding-right: 2px; }
.gx-block { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; min-width: 0; }
.gx-timeline { display: grid; gap: 4px; position: relative; }
.gx-timeline::before { content: ''; position: absolute; inset: 30px auto 30px 28px; width: 2px; background: var(--ui-border-accented); pointer-events: none; }
.gx-record {
  position: relative; display: grid; align-items: center; text-align: left; gap: 2px 10px; grid-template-columns: 40px minmax(0, 1fr);
  background: transparent; color: inherit; font: inherit; border: 1px solid transparent; padding: 8px; border-radius: 9px;
  font-variant-numeric: tabular-nums; line-height: 1.4;
}
.gx-record span { color: var(--ui-text-muted); font-size: var(--sd-fs-cap); }
button.gx-record { cursor: pointer; }
button.gx-record:hover { background: var(--pe-hover); }
.gx-record[aria-pressed=true] { background: var(--pe-on); border-color: #488ee7; }
.gx-record img, .gx-record i { grid-row: 1 / 3; justify-self: center; width: 40px; height: 40px; border-radius: 6px; object-fit: cover; }
.gx-record i { width: 11px; height: 11px; background: #00857b; border: 2px solid var(--pe-panel); border-radius: 50%; }
div.gx-record i { background: var(--ui-text-muted); }
.gx-adjust, .gx-sync .act-btn { flex: none; min-height: 34px; height: auto; white-space: normal; }
.gx-block > :deep(.seg) { width: 100%; }
.gx-block > :deep(.seg .seg-btn) { flex: 1; padding-inline: 4px; white-space: nowrap; }
.gx-main h3 { margin: 0; font-size: var(--sd-fs-body); font-weight: 600; color: var(--ui-text-muted); }
.gx-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.gx-ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gx-num, .gx-sub { flex: none; font-variant-numeric: tabular-nums; font-weight: 400; }
.gx-sub { min-height: 1.5em; font-size: var(--sd-fs-cap); color: var(--ui-text-muted); }
.gx-saved { margin-bottom: 6px; color: var(--ui-text-highlighted); }
.gx-field { display: grid; grid-template-columns: 2.6em minmax(0, 1fr); align-items: center; gap: 8px; min-height: 36px; }
.gx-zones { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-variant-numeric: tabular-nums; }
.gx-select :deep(.rm-btn) { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: 36px; padding: 0 10px; border-color: var(--ui-border-accented); background: var(--ui-bg); color: var(--ui-text-highlighted); font: inherit; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gx-zones .gx-select { min-width: min(136px, 100%); }
.gx-zones :deep(.rm-pop[popover]:not(:has(.help-tip-btn))) { max-height: min(320px, 50dvh - 36px); }
.gx-zones .gx-select :deep(.rm-btn) { padding-inline: 6px; gap: 4px; }
.gx-clock { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.gx-parts { display: flex; gap: 4px; }
.gx-clock label { display: flex; align-items: center; gap: 2px; }
.gx-clock :deep(.seg-btn) { min-width: 0; padding-inline: 11px; }
.gx-field:lang(en) { grid-template-columns: auto minmax(0, 1fr); gap: 6px; }
.gx-field:lang(en) > :first-child { min-width: 4.5em; white-space: nowrap; }
.gx-clock:lang(en) :deep(.seg-btn) { padding-inline: 7px; }
.gx-clock input { box-sizing: border-box; width: 34px; height: 32px; padding: 0 2px; border: 1px solid var(--ui-border-accented); border-radius: var(--sd-r-ctl); background: var(--ui-bg); color: var(--ui-text-highlighted); font: inherit; text-align: center; font-variant-numeric: tabular-nums; appearance: textfield; }
.gx-clock input::-webkit-inner-spin-button { display: none; }
.gx-clock input:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: -1px; }
.gx-align { display: flex; align-items: center; gap: 8px; }
.gx-sync .gx-row { flex-wrap: wrap; gap: 4px; }
.gx-sync.pending { background: var(--pe-on); border-radius: 9px; padding: 10px; }
.gx-sync.pending h3 { color: var(--ui-text-highlighted); }
.gx-sync.pending .gx-num { padding: 2px 6px; border-radius: 6px; background: #006c64; color: white; }
.gx-hint { color: var(--ui-text); line-height: 1.4; font-size: var(--sd-fs-cap); }
.gx-align img { width: 48px; height: 36px; border-radius: 6px; object-fit: cover; }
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
@media (min-width: 761px) and (max-width: 1100px) {
  .gx-main { grid-template-columns: 178px minmax(0, 1fr) 268px; }
  .gx-camera { grid-template-columns: minmax(0, 1fr); }
  .gx-camera .gx-num { font-size: var(--sd-fs-cap); color: var(--ui-text-muted); }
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
  .gx-file { margin: 0; padding: 0; }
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
