<template>
  <Teleport to="body">
    <div class="pe-backdrop" v-on="dismiss">
      <div ref="rootRef" class="settings-dialog pe-root" role="dialog" aria-modal="true" :aria-label="ui('按 GPX 填位置')" tabindex="-1" @keydown.stop @focusin="keys.remember">
        <header class="pe-top" :inert="!!plan || leaving">
          <h2 class="gx-title">{{ ui('按 GPX 填位置') }}</h2>
          <button type="button" class="pe-icon pe-close" :aria-label="ui('关闭')" :disabled="busy" @click="tryClose">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>

        <div class="pe-main gx-main" :inert="!!plan || leaving">
          <PlacePhotos ref="stage" v-model:picked="picked" class="pe-fill" :photos="tiles" set-key="gpx" :start-id="null" track-view @notice="(text) => (error = text)">
            <div class="pe-map"><TrackSketch v-model:anchor="anchor" :track="track" :spots="spots" :span="span" :limit-ms="limit * 60_000" :anchor-label="anchorLabel" /></div>
            <template #caption="{ item }">
              <span class="pe-thumb-name gx-cap" :class="{ ok: results.get(item.id)?.ok || savedIds.has(item.id) }"><b>{{ item.label }}</b><span v-if="item.note">{{ item.note }}</span></span>
            </template>
          </PlacePhotos>

          <section class="pe-right gx-right">
            <div class="gx-scroll">
              <div class="gx-block">
                <h3>{{ ui('轨迹') }}</h3>
                <input ref="fileRef" type="file" accept=".gpx,application/gpx+xml" hidden @change="onFile" />
                <button v-if="!fileName" type="button" class="act-btn gx-file" :disabled="busy" @click="fileRef?.click()">{{ ui('选择 GPX 文件') }}</button>
                <template v-else>
                  <div class="gx-row">
                    <span class="gx-ellipsis" v-tooltip.overflow="fileName">{{ fileName }}</span>
                    <button type="button" class="pe-link" :disabled="busy" @click="fileRef?.click()">{{ ui('更换') }}</button>
                  </div>
                  <span class="gx-sub">{{ reading ? ui('读取中…') : trackRange }}</span>
                </template>
              </div>

              <div v-for="c in cameras" :key="c.key" class="gx-block" role="group" :aria-label="c.name">
                <h3 class="gx-row"><span class="gx-ellipsis" v-tooltip.overflow="c.name">{{ c.name }}</span><span class="gx-num">{{ photoCountText(c.count) }}</span></h3>
                <div class="gx-field">
                  <span>{{ ui('时区') }}</span>
                  <span class="gx-zones">
                    <span v-if="c.zones">{{ c.zones }}</span>
                    <RowMenu v-if="c.missing" class="gx-select" :choice-label="`${c.name} ${ui('时区')}`" :placeholder="ui('选择时区')" :disabled="busy"
                      :items="ZONES.map((z) => ({ id: z, label: `UTC${z}`, checked: z === c.clock.zone, action: () => (c.clock.zone = z) }))" />
                  </span>
                </div>
                <div class="gx-field">
                  <span>{{ ui('时钟') }}</span>
                  <span class="gx-clock">
                    <SegmentedControl :model-value="c.clock.fast ? 'fast' : 'slow'" :options="SIDES" :aria-label="`${c.name} ${ui('时钟')}`" :disabled="busy" @change="(v) => (c.clock.fast = v === 'fast')" />
                    <label v-for="(u, i) in UNITS" :key="u.size"><input type="number" min="0" :max="u.max" step="1" :value="part(c.clock, i)" :disabled="busy" :aria-label="`${c.name} ${ui('时钟')} ${ui(u.label)}`" @change="setPart(c.clock, i, $event)" />{{ ui(u.label) }}</label>
                  </span>
                </div>
              </div>

              <div v-if="track && references.length" class="gx-block">
                <h3 class="gx-row"><span>{{ ui('对准轨迹点') }}</span><span class="gx-num">{{ anchorLabel || ui('在轨迹上点选') }}</span></h3>
                <div class="gx-align">
                  <img v-if="reference?.thumbnailUrl" :src="reference.thumbnailUrl" alt="" />
                  <RowMenu class="gx-select" :choice-label="ui('参照照片')" :disabled="busy"
                    :items="references.map((p) => ({ id: p.id, label: stamp(p.dateTaken), checked: p.id === reference?.id, action: () => (referenceId = p.id) }))" />
                  <button type="button" class="act-btn" :disabled="busy || anchor === null" @click="align">{{ ui('对准') }}</button>
                </div>
              </div>

              <div class="gx-block">
                <h3>{{ ui('前后记录点最多相隔') }}</h3>
                <SegmentedControl v-model="limit" :options="LIMITS" :aria-label="ui('前后记录点最多相隔')" :disabled="busy" />
              </div>
            </div>

            <div class="gx-result" aria-live="polite">
              <div v-if="saves.length" class="gx-row gx-saved">
                <span>{{ ui('已给 {0} 张照片填上位置', saves[saves.length - 1].ids.length) }}</span>
                <button type="button" class="pe-link" :disabled="busy" @click="undo">{{ ui('撤销') }}</button>
              </div>
              <strong>{{ ui('可填 {0} / {1} 张', ready.length, picked.size) }}</strong>
              <div v-for="r in skipped" :key="r.why" class="gx-row"><span>{{ ui(REASONS[r.why]) }}</span><span class="gx-num">{{ photoCountText(r.count) }}</span></div>
            </div>
            <SaveButton :blocked="blocked" :saving="busy" :error="error" @save="confirm" />
          </section>
        </div>

        <ConfirmDialog v-if="plan" :title="ui('给 {0} 张照片填上位置？', plan.items.length)" :confirm-label="ui('填上位置')" :busy-label="ui('保存中…')" :busy="busy" @cancel="plan = null" @confirm="save">
          <p v-if="plan.skipped">{{ ui('其余 {0} 张跳过。', plan.skipped) }}</p>
          <p v-for="line in plan.clocks" :key="line">{{ line }}</p>
          <p>{{ ui('拍摄时间和原图不变。') }}</p>
        </ConfirmDialog>
        <ConfirmDialog v-if="leaving" :title="ui('有未保存的修改')" :message="ui('放弃后，这些修改将丢失。')" :cancel-label="ui('继续编辑')" :confirm-label="ui('放弃修改')" danger @cancel="leaving = false" @confirm="close" />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 按 GPX 轨迹给选中的照片填位置：选文件 → 按相机核对时区和时钟 → 预览 → 确认后保存。
 * 轨迹只在本机读取和计算，确认前不发任何请求；保存时只提交这些照片各自的坐标
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { isEnglish, photoCountText, ui } from '../../../composables/uiText'
import { dialogKeys } from '../../../composables/dialogKeys'
import { useOverlayDismiss } from '../../../composables/overlayDismiss'
import { usePhotosStore, type Photo } from '../../../stores/photos'
import { GpxError, type GpxErrorCode, type GpxTrack } from '../../../utils/gpx'
import { readGpx } from '../../../utils/gpxFile'
import { alignClock, cameraKey, hasReliableTime, matchPhoto, photoInstant, zoneOf, type CameraClock, type PhotoMatch, type SkipReason } from '../../../utils/gpxPhotos'
import { instantWallTime, localWallTime, photoDayKey, takenMs } from '../../../utils/localDay'
import { isUnplaced, photoPoint } from '../../../utils/photoPoint'
import { fillPlaces, restoreFill, type FillExpect, type FillItem } from '../../../utils/placesApi'
import '../../settings/settings.css'
import SegmentedControl from '../../settings/SegmentedControl.vue'
import { lockPageScroll } from '../../settings/useScrollLock'
import RowMenu from '../../library/RowMenu.vue'
import ConfirmDialog from '../../album/ConfirmDialog.vue'
import PlacePhotos, { type PlacePhoto } from '../place/PlacePhotos.vue'
import SaveButton from '../place/SaveButton.vue'
import { placeFailure } from '../place/placeText'
import '../place/placeDialog.css'
import TrackSketch, { type Spot } from './TrackSketch.vue'

const props = defineProps<{ photoIds: string[] }>()
const emit = defineEmits<{ (e: 'close', last?: { previous: unknown[]; count: number }): void }>()

const MAX_SAVE = 5000 // 一次请求的大小有上限，撤销也要能一次放回
const store = usePhotosStore()
const stage = ref<InstanceType<typeof PlacePhotos> | null>(null)
const rootRef = ref<HTMLElement | null>(null)
const fileRef = ref<HTMLInputElement | null>(null)

// ---- 照片：打开时选中的这一批，内容跟着图库更新，已不在图库里的自动去掉 ----
const photos = computed<Photo[]>(() => {
  const wanted = new Set(props.photoIds)
  // 时间不可靠的排在最后，免得混进按时间排的照片里
  const at = (p: Photo) => (hasReliableTime(p) ? takenMs(p) ?? Number.MAX_VALUE : Number.MAX_VALUE)
  return store.items.filter((p) => wanted.has(p.id)).sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : 1))
})
const picked = ref(new Set(props.photoIds))
watch(photos, (list) => {
  const here = new Set(list.map((p) => p.id))
  if ([...picked.value].some((id) => !here.has(id))) picked.value = new Set([...picked.value].filter((id) => here.has(id)))
}, { immediate: true })
const chosen = computed(() => photos.value.filter((p) => picked.value.has(p.id)))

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
  if (!file) return
  cancelRead()
  const token = ++readToken
  track.value = null
  anchor.value = null
  plan.value = null
  message.value = ''
  fileError.value = null
  fileName.value = file.name
  reading.value = true
  const { done, cancel } = readGpx(file)
  cancelRead = cancel
  try {
    const result = await done
    if (token === readToken) track.value = result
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
  for (const p of chosen.value) {
    if (!isUnplaced(p) || !hasReliableTime(p)) continue
    const key = cameraKey(p)
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  const nameOf = (list: Photo[]) => list[0].cameraName || ui('未记录相机')
  const names = [...groups.values()].map(nameOf)
  return [...groups].map(([key, list]) => {
    const own = [...new Set(list.filter((p) => zoneOf(p)).map((p) => `UTC${p.tzOffset}${p.tzInferred ? ui('（推断）') : ''}`))]
    const name = nameOf(list), serial = list[0].bodySerial
    // 两台同型号的机身用序列号末四位区分；认不出相机的一张一项，用拍摄时间区分
    const tail = serial ? serial.slice(-4) : list[0].cameraName ? '' : stamp(list[0].dateTaken)
    return {
      key, count: list.length, clock: clocks.get(key)!,
      name: tail && names.filter((n) => n === name).length > 1 ? `${name} · ${tail}` : name,
      zones: own.join(isEnglish.value ? ', ' : '、'),
      missing: list.some((p) => !zoneOf(p)),
    }
  })
})
const part = (c: CameraClock, i: number) => Math.floor(c.seconds / UNITS[i].size) % (UNITS[i].max + 1)
function setPart(c: CameraClock, i: number, e: Event) {
  const input = e.target as HTMLInputElement
  const n = Math.min(UNITS[i].max, Math.max(0, Math.floor(Number(input.value)) || 0))
  c.seconds += (n - part(c, i)) * UNITS[i].size
  input.value = String(n)
}

// ---- 匹配 ----
const limit = ref(2)
const LIMITS = computed(() => [2, 5, 10].map((n) => ({ value: n, label: ui('{0} 分钟', n) })))
const REASONS = {
  placed: '已有地点', time: '没有可靠的拍摄时间', zone: '缺少时区', outside: '超出轨迹时间', break: '轨迹中断', gap: '前后记录点相隔过久',
  conflict: '同一时间有多处位置', meridian: '轨迹跨 180° 经线', speed: '轨迹速度异常',
} as const satisfies Record<SkipReason, string>
const results = computed(() => new Map(photos.value.map((p) => [p.id, matchPhoto(p, track.value, clockOf(p), limit.value * 60_000)])))
const ready = computed(() => chosen.value.flatMap((p) => {
  const m = results.value.get(p.id)
  return m?.ok ? [{ p, m }] : []
}))
const skipped = computed(() => (Object.keys(REASONS) as SkipReason[])
  .map((why) => ({ why, count: chosen.value.filter((p) => { const m = results.value.get(p.id); return m?.ok === false && m.why === why }).length }))
  .filter((r) => r.count))

const savedIds = computed(() => new Set(saves.value.flatMap((s) => s.ids)))
const spots = computed<Spot[]>(() => [
  ...photos.value.flatMap((p): Spot[] => {
    const at = photoPoint(p)
    return at ? [{ id: p.id, ...at, kind: savedIds.value.has(p.id) ? 'saved' : 'placed' }] : []
  }),
  ...ready.value.map(({ p, m }): Spot => ({ id: p.id, lat: m.lat, lng: m.lng, kind: 'match' })),
])
const span = computed<[number, number] | null>(() => {
  let from = Infinity, to = -Infinity
  for (const p of chosen.value) {
    const at = photoInstant(p, clockOf(p))
    if (at != null) { from = Math.min(from, at); to = Math.max(to, at) }
  }
  return from <= to ? [from, to] : null
})

// ---- 显示 ----
function pad(n: number) { return String(n).padStart(2, '0') }
const manyDays = computed(() => new Set(photos.value.filter(hasReliableTime).map(photoDayKey)).size > 1)
const clockText = (d: Date, day: boolean) => `${day ? `${d.getUTCMonth() + 1}/${d.getUTCDate()} ` : ''}${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
function stamp(wall?: string | null) {
  const d = localWallTime(wall)
  return d ? clockText(d, manyDays.value) : ''
}
function resultText(id: string, m: PhotoMatch | null | undefined) {
  if (savedIds.value.has(id)) return ui('已填')
  if (!m) return ''
  if (m.ok === false) return ui(REASONS[m.why])
  return m.before || m.after ? ui('前 {0} 秒 · 后 {1} 秒', Math.round(m.before / 1000), Math.round(m.after / 1000)) : ui('记录点')
}
const tiles = computed<PlacePhoto[]>(() => photos.value.map((p) => {
  const note = resultText(p.id, results.value.get(p.id))
  return { id: p.id, thumbnailUrl: p.thumbnailUrl ?? null, label: hasReliableTime(p) ? stamp(p.dateTaken) : '', name: note || stamp(p.dateTaken), note }
}))

// 轨迹的时间按照片的时区显示，方便和相机上的钟点对照
const shownZone = computed(() => {
  const p = reference.value ?? chosen.value.find((x) => zoneOf(x, clockOf(x)))
  return (p && zoneOf(p, clockOf(p))) || '+00:00'
})
const trackTime = (ms: number, day: boolean) => clockText(instantWallTime(new Date(ms).toISOString(), shownZone.value)!, day)
const trackRange = computed(() => {
  const x = track.value
  return x ? `${trackTime(x.t[x.order[0]], true)} – ${trackTime(x.t[x.order[x.order.length - 1]], true)} UTC${shownZone.value}` : ''
})

// ---- 对准：让参照照片正好落在点选的轨迹点上，算出这台相机快慢多少 ----
const anchor = ref<number | null>(null)
const anchorLabel = computed(() => (track.value && anchor.value !== null ? trackTime(track.value.t[anchor.value], false) : ''))
const references = computed(() => photos.value.filter((p) => photoInstant(p, clockOf(p)) != null))
const referenceId = ref('')
const reference = computed(() => references.value.find((p) => p.id === referenceId.value) ?? references.value[0])
watch(() => stage.value?.current?.id, (id) => { if (id && references.value.some((p) => p.id === id)) referenceId.value = id })
watch(references, () => { if (reference.value) referenceId.value = reference.value.id }, { immediate: true })
function align() {
  const p = reference.value
  if (!p || !track.value || anchor.value === null) return
  const clock = clocks.get(cameraKey(p))!
  const next = alignClock(p, clock, track.value.t[anchor.value])
  message.value = next ? '' : ui('相差超过 24 小时，无法对准')
  if (next) Object.assign(clock, next)
}

// ---- 保存与撤销 ----
type Plan = { items: FillItem[]; expected: FillExpect[]; skipped: number; clocks: string[] }
const plan = shallowRef<Plan | null>(null)
const busy = ref(false)
const message = ref('')
const error = computed({
  get: () => (fileError.value ? ui(FILE_ERRORS[fileError.value]) : message.value),
  set: (text: string) => { message.value = text },
})
const saves = ref<{ ids: string[]; previous: unknown[] }[]>([])
const blocked = computed(() => (!track.value ? ui('先选择 GPX 文件') : !ready.value.length ? ui('没有可填的照片') : ready.value.length > MAX_SAVE ? ui('一次最多填 {0} 张', MAX_SAVE) : ''))

const signature = (list: { p: Photo; m: { lat: number; lng: number } }[]) => JSON.stringify(list.map(({ p, m }) => [p.id, m.lat, m.lng, p.dateTaken, p.tzOffset]))
let planned = ''
/** 按此刻的预览定下要保存的内容，保存的就是确认框里这一份 */
function confirm() {
  if (busy.value || blocked.value) return
  message.value = ''
  planned = signature(ready.value)
  plan.value = {
    items: ready.value.map(({ p, m }) => ({ photoIds: [p.id], place: { name: null, lat: m.lat, lng: m.lng, city: null, country: null, groupId: null } })),
    expected: ready.value.map(({ p }) => ({ id: p.id, dateTaken: p.dateTaken!, tzOffset: p.tzOffset || null })),
    skipped: picked.value.size - ready.value.length,
    clocks: cameras.value.flatMap((c) => {
      const bits = [c.missing && c.clock.zone ? `UTC${c.clock.zone}` : '', c.clock.seconds
        ? ui(c.clock.fast ? '快' : '慢') + ' ' + UNITS.map((u, i) => [part(c.clock, i), ui(u.label)] as const).filter(([n]) => n).map(([n, u]) => `${n} ${u}`).join(' ') : ''].filter(Boolean)
      return bits.length ? [`${c.name}${isEnglish.value ? ': ' : '：'}${bits.join(isEnglish.value ? ', ' : '，')}`] : []
    }),
  }
}
// 确认框开着时别处改了这些照片（填了地点、重新扫描、清库）：收起确认框，按新的预览重新核对
watch(ready, (list) => {
  if (!plan.value || busy.value || signature(list) === planned) return
  plan.value = null
  message.value = ui('照片有变化，请重新核对')
})

async function save() {
  const now = plan.value
  if (!now || busy.value) return
  busy.value = true
  try {
    const r = await fillPlaces(now.items, now.expected)
    const ids = now.items.flatMap((i) => i.photoIds)
    saves.value = [...saves.value, { ids, previous: r.previous }]
    const done = new Set(ids)
    picked.value = new Set([...picked.value].filter((id) => !done.has(id)))
  } catch (e) {
    message.value = placeFailure('保存失败', e)
    store.reload() // 多半是照片已在别处改过，读回来重新预览
  } finally {
    busy.value = false
    plan.value = null
  }
}

async function undo() {
  const last = saves.value[saves.value.length - 1]
  if (!last || busy.value) return
  busy.value = true
  message.value = ''
  try {
    await restoreFill(last.previous)
    saves.value = saves.value.slice(0, -1)
    const here = new Set(photos.value.map((p) => p.id))
    picked.value = new Set([...picked.value, ...last.ids.filter((id) => here.has(id))])
  } catch (e) {
    message.value = placeFailure('撤销失败', e)
    store.reload()
  } finally {
    busy.value = false
  }
}

// ---- 打开、关闭和键盘 ----
const leaving = ref(false)
function close() {
  const last = saves.value[saves.value.length - 1]
  emit('close', last && { previous: last.previous, count: last.ids.length })
}
function tryClose() {
  if (busy.value) return
  if (track.value && ready.value.length) leaving.value = true
  else close()
}
const dismiss = useOverlayDismiss(tryClose)
const keys = dialogKeys(() => rootRef.value, () => { if (!stage.value?.unzoom()) tryClose() })
function onKeydown(e: KeyboardEvent) {
  if (plan.value || leaving.value) return
  // 菜单开着时 Esc 只收起菜单
  if (e.key === 'Escape' && rootRef.value?.querySelector('.rm-btn.open')) return
  const big = rootRef.value?.querySelector('dialog[open]')
  if (e.key === 'Escape' || (e.key === 'Tab' && !big)) return keys.onKey(e)
  if (!rootRef.value?.contains(e.target as Node)) e.stopPropagation()
  if (!big || e.isComposing) return
  // 看大图时：方向键翻页，空格勾选
  if (e.key === ' ' && !(e.target as HTMLElement).closest('button')) {
    if (!e.repeat) stage.value?.toggleCurrent()
  } else if (!stage.value?.handleKey(e)) return
  e.preventDefault()
}
let unlock = () => {}
onMounted(async () => {
  keys.open()
  unlock = lockPageScroll('padding')
  window.addEventListener('keydown', onKeydown, true)
  await nextTick()
  rootRef.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  readToken++
  cancelRead()
  window.removeEventListener('keydown', onKeydown, true)
  keys.close()
  unlock()
})
</script>

<style scoped>
.gx-title { margin: 0; font-size: var(--sd-fs-section); font-weight: 600; color: var(--ui-text-highlighted); }
.gx-main { grid-template-columns: minmax(0, 1fr) clamp(300px, 27%, 380px); }
.gx-right { padding: 12px 6px 12px 12px; }
.gx-scroll { flex: 1; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; scrollbar-width: thin; display: flex; flex-direction: column; gap: 26px; padding-right: 2px; }
.gx-block { display: grid; gap: 8px; min-width: 0; }
.gx-block h3 { margin: 0; font-size: var(--sd-fs-body); font-weight: 600; color: var(--ui-text-muted); }
.gx-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.gx-ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gx-num, .gx-sub { flex: none; font-variant-numeric: tabular-nums; font-weight: 400; }
.gx-sub { min-height: 1.5em; font-size: var(--sd-fs-cap); color: var(--ui-text-muted); }
.gx-saved { margin-bottom: 6px; color: var(--ui-text-highlighted); }
.gx-file { justify-self: start; }
.gx-field { display: grid; grid-template-columns: 2.6em minmax(0, 1fr); align-items: center; gap: 8px; min-height: 36px; }
.gx-zones { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-variant-numeric: tabular-nums; }
.gx-select :deep(.rm-btn) { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; height: 36px; padding: 0 10px; border-color: var(--ui-border-accented); background: var(--ui-bg); color: var(--ui-text-highlighted); font: inherit; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gx-zones .gx-select { min-width: 136px; }
.gx-clock { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.gx-clock label { display: flex; align-items: center; gap: 2px; }
.gx-clock :deep(.seg-btn) { min-width: 0; padding-inline: 11px; }
.gx-field:lang(en) { grid-template-columns: auto minmax(0, 1fr); gap: 6px; }
.gx-field:lang(en) > :first-child { min-width: 4.5em; white-space: nowrap; }
.gx-clock:lang(en) :deep(.seg-btn) { padding-inline: 7px; }
.gx-clock input { box-sizing: border-box; width: 34px; height: 32px; padding: 0 2px; border: 1px solid var(--ui-border-accented); border-radius: var(--sd-r-ctl); background: var(--ui-bg); color: var(--ui-text-highlighted); font: inherit; text-align: center; font-variant-numeric: tabular-nums; appearance: textfield; }
.gx-clock input::-webkit-inner-spin-button { display: none; }
.gx-clock input:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: -1px; }
.gx-align { display: flex; align-items: center; gap: 8px; }
.gx-align img { width: 48px; height: 36px; border-radius: 6px; object-fit: cover; }
.gx-align .gx-select { flex: 1; min-width: 0; }
.gx-result { display: grid; gap: 4px; flex: none; padding-right: 8px; font-variant-numeric: tabular-nums; color: var(--ui-text-muted); }
.gx-result strong { font-size: var(--sd-fs-section); font-weight: 600; color: var(--ui-text-highlighted); }
.gx-cap { display: grid; border-radius: 0 0 6px 6px; inset-inline: 0; bottom: 0; padding: 3px 6px 4px; text-align: left; line-height: 1.35; font-variant-numeric: tabular-nums; }
.gx-cap b { font-weight: 500; }
.gx-cap span { overflow: hidden; text-overflow: ellipsis; color: #ffd9b0; }
.gx-cap.ok span { color: #b5f2df; }
@media (max-width: 760px) {
  .gx-scroll { overflow: visible; }
  .gx-title { padding-left: 6px; }
}
</style>
