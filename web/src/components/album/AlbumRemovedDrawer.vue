<template>
  <Teleport to="body">
    <div class="rd-root">
    <Transition name="rd-fade" appear>
      <div class="rd-backdrop" aria-hidden="true" @click="close"></div>
    </Transition>
    <Transition name="rd-slide" appear>
      <aside ref="panelEl" class="rd-panel" role="dialog" aria-modal="true" aria-labelledby="rd-title" tabindex="-1">
        <header class="rd-head">
          <div class="rd-titles">
            <h2 id="rd-title">{{ ui('已移出') }}</h2>
            <p class="rd-sub">
              <template v-if="loading">{{ ui('读取中…') }}</template>
              <template v-else-if="history">
                <template v-if="moves.length || !historyError">
                  {{ ui(more || historyError ? '已列出 {0} 次移动' : '共 {0} 次移动', moves.length) }}<template v-if="blocked"> {{ ui('· {0} 次无法撤销', blocked) }}</template>
                </template>
              </template>
              <template v-else>
                {{ ui('共 {0} 张', photos.length) }}<template v-if="missingCount > 0"> {{ ui('· 另有 {0} 条记录对应的照片已不在图库', missingCount) }}</template>
              </template>
            </p>
          </div>
          <button type="button" class="rd-close" :aria-label="ui('关闭')" @click="close">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </header>

        <div v-if="moves.length || history || historyError" class="rd-switch">
          <SegmentedControl v-model="view" :options="views" :disabled="busy" :aria-label="ui('已移出照片的处理方式')" />
        </div>

        <div v-if="history" ref="historyBody" class="rd-body" key="history">
          <p v-if="historyError" class="rd-err" role="alert">{{ historyError }}</p>
          <p v-else-if="!moves.length" class="rd-note">{{ ui('没有可查看的移动记录。') }}</p>
          <div v-for="m in moves" :key="m.firstId" class="rd-move">
            <button type="button" class="rd-choice" :aria-pressed="picked === m.firstId"
              :disabled="busy" :aria-label="moveLabel(m)" @click="pick(m)">
              <span class="rd-move-title">
                <span class="rd-target" v-tooltip.overflow="m.target || ''">{{ m.target ? ui('移到「{0}」', m.target) : ui('目标相册已删除') }}</span>
                <span>{{ photoCountText(m.count) }}</span>
              </span>
              <time :datetime="m.movedAt">{{ moveTime(m) }}</time>
              <span v-if="m.photoIds.length" class="rd-strip">
                <span v-for="id in visibleIds(m)" :key="id" class="rd-photo">
                  <img v-if="byId.get(id)?.thumbnailUrl" :src="byId.get(id)!.thumbnailUrl!" alt="" loading="lazy" decoding="async" />
                  <span v-else>{{ byId.has(id) ? ui('无缩略图') : ui('已变更') }}</span>
                  <span v-if="picked === m.firstId && byId.has(id)" class="rd-caption" v-tooltip.overflow="byId.get(id)?.title || ''">{{ byId.get(id)?.title }}</span>
                </span>
              </span>
              <span v-if="m.reason" class="rd-reason">{{ displayError(m.reason) }} · {{ ui('无法整次撤销') }}</span>
            </button>
            <button v-if="picked === m.firstId && shown < m.photoIds.length" type="button" class="rd-link"
              :disabled="busy" @click="shown += 48">{{ ui('查看更多照片') }}</button>
          </div>
          <button v-if="more" type="button" class="rd-link" :disabled="busy || paging" @click="loadMore">{{ ui('更早的移动') }}</button>
        </div>

        <div v-if="!history" class="rd-bar">
          <button type="button" class="rd-link" :disabled="!photos.length || busy" @click="toggleAll">
            {{ allSelected ? ui('取消全选') : ui('全选') }}
          </button>
          <span class="rd-picked" aria-live="polite">
            <template v-if="selectedCount">{{ ui('已选 {0} 张', selectedCount) }}</template>
          </span>
        </div>

        <div v-if="!history" class="rd-body">
          <p v-if="loading" class="rd-note">{{ ui('正在读取已移出的照片…') }}</p>
          <p v-else-if="loadError" class="rd-note is-err">{{ loadError }}</p>
          <p v-else-if="!photos.length" class="rd-note">
            {{ missingCount > 0 ? ui('移出记录对应的照片已不在图库中。') : ui('没有被手动移出的照片。') }}
          </p>

          <div v-else class="rd-grid" role="list" :aria-label="ui('被手动移出的照片')">
            <button v-for="p in photos" :key="p.id" type="button" class="rd-item"
              :class="{ on: selected.has(p.id), 'no-match': hasFilter && !p.matchesFilter }"
              role="listitem" :aria-pressed="selected.has(p.id)" :aria-label="itemAria(p)"
              :disabled="busy" @click="toggle(p.id)">
              <div class="rd-thumb">
                <img v-if="p.thumbnailUrl" :src="p.thumbnailUrl" :alt="p.title || ''" loading="lazy" decoding="async" />
                <span v-else class="rd-no-thumb" aria-hidden="true">{{ ui('无缩略图') }}</span>
                <span class="rd-check" aria-hidden="true">
                  <svg v-if="selected.has(p.id)" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                    stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 5" /></svg>
                </span>
                <span v-if="hasFilter && !p.matchesFilter" class="rd-tag"
                  v-tooltip="ui('当前筛选条件不再包含这张，放回只会清掉移出记录')">{{ ui('不符条件') }}</span>
              </div>
              <div class="rd-meta">
                <span class="rd-date">{{ formatDate(p) }}</span>
                <span v-if="p.locationName" class="rd-place" v-tooltip.overflow="p.locationName || ''">{{ p.locationName }}</span>
              </div>
            </button>
          </div>
        </div>

        <footer class="rd-foot">
          <div class="rd-preview" aria-live="polite">
            <p v-if="actionError" class="rd-err" role="alert">{{ actionError }}</p>
            <p v-else-if="history" class="rd-preview-text">{{ movePreview }}</p>
            <p v-else-if="previewText" class="rd-preview-text">{{ previewText }}</p>
          </div>
          <div class="rd-actions">
            <button type="button" class="rd-btn" :disabled="busy" @click="close">{{ ui('关闭') }}</button>
            <button v-if="history" type="button" class="rd-btn primary" :disabled="busy || !chosen?.undo"
              :aria-label="ui('撤销选中的移动')" @click="undoMove">{{ busy ? ui('正在撤销…') : ui('撤销') }}</button>
            <span v-else class="tip-host" v-tooltip="selectedCount || busy ? '' : ui('先勾选要放回的照片')">
              <button type="button" class="rd-btn primary" :disabled="!selectedCount || busy" @click="doRestore">
                {{ busy ? ui('正在放回…') : selectedCount ? ui('放回（{0}）', selectedCount) : ui('放回') }}
              </button>
            </span>
          </div>
        </footer>
      </aside>
    </Transition>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { displayError } from '../../locales/errors'
import { ui, isEnglish, photoCountText } from '../../composables/uiText'
/**
 * 已移出照片侧栏：分页拉取当前相册里所有手动移出（mode = -1）的照片，支持勾选 / 全选并一键放回。
 * - 按筛选条件收纳的相册：放回调 POST /api/albums/:id/photos/reset 清除 mode = -1 记录，
 *   用 GET /api/albums/:id/removed 返回的 matchesFilter 实时预览哪些会重新收进、哪些不会回来但仍会清掉记录；
 * - 无筛选条件的固定成员相册：放回调 POST /api/albums/:id/photos 写回 mode = 1，让照片真正回到相册。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { useAppEvents } from '../../composables/appEvents'
import { instantWallTime } from '../../utils/localDay'
import {
  addToAlbum, fetchAllRemovedPhotos, resetAlbumPhotos, fetchAlbumMoves, undoAlbumMove, type AlbumMove,
  type AlbumSummary, type RemovedPhoto,
} from '../../utils/albumsApi'

const props = defineProps<{ album: AlbumSummary }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'undone', restored: number): void
  (e: 'restored', payload: { returnIds: string[]; clearedCount: number; hasFilter: boolean }): void
}>()

const hasFilter = computed(() => props.album.filter != null && Object.keys(props.album.filter).length > 0)

const panelEl = ref<HTMLElement | null>(null)
let opener: HTMLElement | null = null

const photos = ref<RemovedPhoto[]>([])
const loading = ref(true)
const loadError = ref('')
const selected = ref<Set<string>>(new Set())
const busy = ref(false)
const actionError = ref('')

// manualRemovedCount 可能包含已从 photos 表删除的孤立记录
const missingCount = computed(() => Math.max(0, props.album.manualRemovedCount - photos.value.length))

const views = computed(() => [{ value: 'photos', label: ui('放回照片') }, { value: 'moves', label: ui('撤销移动') }] as const)
const view = ref<'photos' | 'moves'>('photos')
const history = computed(() => view.value === 'moves')
const moves = ref<AlbumMove[]>([])
const blocked = computed(() => moves.value.filter(m => m.reason).length)
const historyError = ref('')
const more = ref(false)
const paging = ref(false)
const picked = ref<number | null>(null)
const historyBody = ref<HTMLElement | null>(null)
const shown = ref(48)
const byId = computed(() => new Map(photos.value.map(p => [p.id, p])))
const chosen = computed(() => moves.value.find(m => m.firstId === picked.value))
const movePreview = computed(() => {
  const m = chosen.value
  if (!m) return ui('选择一次移动，同时恢复两本相册的收录。')
  if (m.reason) return ui('如需单独放回，请切换到「放回照片」。')
  if (!m.kept) return ui('原相册恢复 {0} 张，目标相册移出这 {0} 张。', m.count)
  if (m.kept === m.count) return ui('原相册恢复 {0} 张，目标相册原有的照片全部保留。', m.count)
  return ui('原相册恢复 {0} 张，目标相册移出 {1} 张，保留原有的 {2} 张。', m.count, m.count - m.kept, m.kept)
})
watch(view, () => {
  picked.value = null
  actionError.value = ''
})
function pick(m: AlbumMove) {
  if (busy.value) return
  picked.value = picked.value === m.firstId ? null : m.firstId
  shown.value = 48
  actionError.value = ''
  nextTick(revealPicked)
}
function revealPicked() {
  const body = historyBody.value
  const button = body?.querySelector<HTMLElement>('.rd-choice[aria-pressed="true"]')
  if (body && button) button.scrollIntoView({ block: button.offsetHeight > body.clientHeight ? 'start' : 'nearest' })
}
function visibleIds(m: AlbumMove) {
  return m.photoIds.slice(0, picked.value === m.firstId ? shown.value : 4)
}
function moveTime(m: AlbumMove) {
  return instantWallTime(m.movedAt)?.toISOString().slice(0, 19).replace('T', ' ').replace(/-/g, '.') || ''
}
function moveLabel(m: AlbumMove) {
  return [moveTime(m), m.target && ui('移到「{0}」', m.target), photoCountText(m.count), m.reason && displayError(m.reason)].filter(Boolean).join(isEnglish.value ? ', ' : '，')
}
async function loadMore() {
  if (paging.value || !more.value) return
  const mine = seq
  paging.value = true
  try {
    const page = await fetchAlbumMoves(props.album.id, moves.value.at(-1)?.firstId)
    if (mine !== seq) return
    moves.value.push(...page.moves)
    more.value = page.hasMore
    historyError.value = ''
  } catch (e: any) {
    if (mine === seq) historyError.value = e?.message || ui('读取移动记录失败')
  } finally {
    paging.value = false
  }
}
async function undoMove() {
  const move = chosen.value
  if (busy.value || !move?.undo) return
  const source = props.album.id
  busy.value = true
  actionError.value = ''
  try {
    const { restored } = await undoAlbumMove(source, move.undo)
    if (source !== props.album.id) return
    picked.value = null
    emit('undone', restored)
    await load()
    if (!moves.value.length && !photos.value.length && !historyError.value && !loadError.value) emit('close')
  } catch (e: any) {
    if (source !== props.album.id) return
    actionError.value = e?.message || ui('撤销移动失败')
    await load()
  } finally {
    busy.value = false
    await nextTick()
    panelEl.value?.querySelector<HTMLElement>('.seg-btn.active')?.focus({ preventScroll: true })
  }
}

let seq = 0
async function load() {
  const mine = ++seq
  try {
    const [r, page] = await Promise.all([
      fetchAllRemovedPhotos(props.album.id),
      fetchAlbumMoves(props.album.id).catch(() => null),
    ])
    if (mine !== seq) return
    const previous = chosen.value?.undo?.signature
    historyError.value = page ? '' : ui('读取移动记录失败')
    moves.value = page?.moves || []
    more.value = !!page?.hasMore
    if (!chosen.value || previous !== chosen.value.undo?.signature) picked.value = null
    photos.value = r.photos
    loadError.value = ''
    // 剔除已不存在的勾选
    const alive = new Set(r.photos.map((p) => p.id))
    const next = new Set<string>()
    for (const id of selected.value) if (alive.has(id)) next.add(id)
    selected.value = next
  } catch (e: any) {
    if (mine !== seq) return
    moves.value = []
    more.value = false
    historyError.value = ui('读取移动记录失败')
    loadError.value = e?.message || ui('读取已移出照片失败')
  } finally {
    if (mine === seq) loading.value = false
  }
}

onMounted(() => {
  window.addEventListener('resize', revealPicked)
  load()
})
watch(() => props.album.id, () => {
  view.value = 'photos'
  moves.value = []
  picked.value = null
  selected.value = new Set()
  loading.value = true
  load()
})
useAppEvents((e) => {
  if (e.type === 'albums-changed' && e.albumId != null && e.albumId !== props.album.id && !moves.value.length) return
  load()
})

const selectedCount = computed(() => selected.value.size)
const allSelected = computed(() => photos.value.length > 0 && selected.value.size === photos.value.length)

function toggle(id: string) {
  if (busy.value) return
  const next = new Set(selected.value)
  if (!next.delete(id)) next.add(id)
  selected.value = next
  actionError.value = ''
}

function toggleAll() {
  if (busy.value || !photos.value.length) return
  selected.value = allSelected.value ? new Set() : new Set(photos.value.map((p) => p.id))
  actionError.value = ''
}

// 放回前预览文案：区分固定成员相册与有筛选条件相册
const selectedPhotos = computed(() => photos.value.filter((p) => selected.value.has(p.id)))
const matchCount = computed(() => selectedPhotos.value.filter((p) => p.matchesFilter).length)
const nonMatchCount = computed(() => selectedCount.value - matchCount.value)

const previewText = computed(() => {
  if (!selectedCount.value) return moves.value.length ? ui('放回只影响本相册，其他相册不变。') : ''
  if (!hasFilter.value && moves.value.length) return ui('这 {0} 张将放回本相册，其他相册不变。', selectedCount.value)
  if (!hasFilter.value) return ui('放回后，这 {0} 张会重新手动加入相册。', selectedCount.value)
  if (nonMatchCount.value === 0) return ui('放回后，这 {0} 张都会重新收进相册。', matchCount.value)
  if (matchCount.value === 0) return ui('这 {0} 张不符合当前条件，不会出现，但移出记录会清掉。', nonMatchCount.value)
  return ui('放回后 {0} 张重新收进相册，{1} 张不符合当前条件（不会出现，但移出记录会清掉）。', matchCount.value, nonMatchCount.value)
})

async function doRestore() {
  if (!selectedCount.value || busy.value) return
  const picked = selectedPhotos.value
  const ids = picked.map((p) => p.id)
  const returnIds = hasFilter.value ? picked.filter((p) => p.matchesFilter).map((p) => p.id) : [...ids]
  busy.value = true
  actionError.value = ''
  try {
    if (hasFilter.value) await resetAlbumPhotos(props.album.id, ids)
    else await addToAlbum(props.album.id, ids)
    const remaining = photos.value.length - ids.length
    selected.value = new Set()
    emit('restored', { returnIds, clearedCount: ids.length, hasFilter: hasFilter.value })
    if (remaining <= 0) emit('close')
    else await load()
  } catch (e: any) {
    actionError.value = e?.message || ui('放回失败')
  } finally {
    busy.value = false
  }
}

function formatDate(p: RemovedPhoto): string {
  // 移出时间是操作时间，按本机时区；没有移出时间时显示拍摄日
  const removed = instantWallTime(p.removedAt)
  if (removed) return ui('移出于 {0}', removed.toISOString().slice(0, 10).replace(/-/g, '.'))
  return p.localDay ? p.localDay.replace(/-/g, '.') : ui('无日期')
}

function itemAria(p: RemovedPhoto): string {
  const base = [p.title || p.localDay || ui('照片'), p.locationName].filter(Boolean).join(isEnglish.value ? ', ' : '，')
  const state = selected.value.has(p.id) ? ui('已选') : ui('未选')
  const tip = hasFilter.value && !p.matchesFilter ? ui('，不符合当前筛选条件') : ''
  return isEnglish.value ? `${base} (${state}${tip})` : `${base}（${state}${tip}）`
}

// ---- 关闭与焦点管理 ----
function close() {
  if (busy.value) return
  emit('close')
}

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
function focusables(): HTMLElement[] {
  return Array.from(panelEl.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((el) => el.offsetParent !== null)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation()
    e.preventDefault()
    close()
    return
  }
  if (e.key !== 'Tab') return
  const list = focusables()
  if (!list.length) {
    e.preventDefault()
    return
  }
  const first = list[0]
  const last = list[list.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (!panelEl.value?.contains(active)) {
    e.preventDefault()
    first.focus()
  } else if (e.shiftKey && (active === first || active === panelEl.value)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

onMounted(async () => {
  const a = document.activeElement as HTMLElement | null
  opener = a && a !== document.body ? a : null
  window.addEventListener('keydown', onKey, true)
  await nextTick()
  const target = focusables()[0] || panelEl.value
  target?.focus({ preventScroll: true })
})

onBeforeUnmount(() => {
  seq++
  window.removeEventListener('resize', revealPicked)
  window.removeEventListener('keydown', onKey, true)
  if (opener && opener.isConnected) opener.focus({ preventScroll: true })
})
</script>

<style scoped>
.rd-root {
  --p-bg: #f3f0ea;
  --p-text: #1a1814;
  --p-muted: #7a7366;
  --p-line: rgba(26, 24, 20, 0.16);
}

html.dark .rd-root {
  --p-bg: #0e0e0d;
  --p-text: #ece8df;
  --p-muted: #8f897c;
  --p-line: rgba(236, 232, 223, 0.18);
}

.rd-switch { padding: 0 28px 14px; }
.rd-switch :deep(.seg) {
  display: inline-flex; position: relative; padding: 3px; border-radius: 9px;
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}
.rd-switch :deep(.seg-thumb) {
  position: absolute; left: 0; border-radius: 6px; background: var(--sg-panel);
  box-shadow: 0 1px 3px rgb(0 0 0 / 12%); pointer-events: none; opacity: 0;
}
.rd-switch :deep(.seg-thumb.is-on) { opacity: 1; }
.rd-switch :deep(.seg-btn) {
  position: relative; padding: 0 15px; min-height: 34px; border-radius: 6px;
  background: none; color: inherit; border: none; font: inherit; font-size: 14px; cursor: pointer;
}
.rd-switch :deep(.active) { font-weight: 600; }
.rd-switch :deep(.seg-btn:focus-visible), .rd-choice:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 2px; }
.rd-move { margin: 0 0 12px; }
.rd-choice {
  scroll-margin-block: 6px;
  display: block; width: 100%; padding: 12px; border: none; text-align: left; color: inherit; font: inherit;
  background: color-mix(in srgb, var(--p-text) 4%, transparent); border-radius: 10px; cursor: pointer;
}
.rd-choice:hover { background: color-mix(in srgb, var(--p-text) 8%, transparent); }
.rd-choice[aria-pressed="true"] { background: var(--sg-accent-soft); box-shadow: inset 0 0 0 2px var(--sg-accent); }
.rd-move-title { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 16px; white-space: nowrap; }
.rd-target { overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
.rd-choice[aria-pressed="true"] .rd-target { white-space: normal; overflow-wrap: anywhere; }
.rd-choice time { font: 12px/1.8 var(--font-mono); color: var(--p-muted); }
.rd-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: 7px; }
.rd-photo { min-width: 0; font-size: 12px; }
.rd-photo img, .rd-photo > span:first-child {
  display: grid; place-items: center; width: 100%; aspect-ratio: 4 / 3; border-radius: 5px; object-fit: cover;
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}
.rd-caption { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 3px; }
.rd-reason { display: block; margin-top: 8px; font-size: 14px; }
.rd-move .rd-link { margin: 4px 0 0; }
@media (max-width: 440px), (max-height: 540px) {
  .rd-panel .rd-head { padding: 12px 16px 8px; }
  .rd-panel .rd-switch, .rd-panel .rd-bar { padding: 0 16px 8px; }
  .rd-panel .rd-body { padding: 4px 16px 12px; }
  .rd-panel .rd-foot { padding: 8px 16px 12px; gap: 6px; }
}

.rd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 510;
  background: rgba(20, 16, 10, 0.24);
}

html.dark .rd-backdrop {
  background: rgba(0, 0, 0, 0.45);
}

.rd-panel {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 511;
  display: flex;
  flex-direction: column;
  width: min(540px, 100vw);
  color: var(--p-text);
  background: var(--sg-panel);
  border-left: 1px solid var(--p-line);
  box-shadow: var(--sg-shadow);
  outline: none;
}

.rd-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 22px 20px 14px 28px;
}

.rd-titles {
  flex: 1;
  min-width: 0;
}

.rd-head h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.rd-sub {
  margin: 2px 0 0;
  font-size: 13px;
  color: var(--p-muted);
}

.rd-close {
  flex: none;
  width: 34px;
  height: 34px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--p-muted);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.rd-close svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
}

.rd-close:hover {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
  color: var(--p-text);
}

.rd-close:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.rd-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 28px 12px;
}

.rd-link {
  min-height: 32px;
  padding: 0 10px;
  margin-left: -10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--p-text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.rd-link:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}

.rd-link:disabled {
  opacity: 0.4;
  cursor: default;
}

.rd-link:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.rd-picked {
  font-size: 13px;
  color: var(--p-muted);
}

.rd-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 4px 28px 20px;
  overscroll-behavior: contain;
}

.rd-note {
  margin: 48px 0;
  text-align: center;
  font-size: 14px;
  color: var(--p-muted);
}

.rd-note.is-err,
.rd-err {
  color: #b4472c;
}

html.dark .rd-note.is-err,
html.dark .rd-err {
  color: #e48a6c;
}

.rd-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  gap: 12px;
}

.rd-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--p-text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  outline: none;
}

.rd-item:disabled {
  opacity: 0.65;
  cursor: default;
}

.rd-thumb {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  border-radius: 8px;
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--p-text) 10%, transparent);
  transition: box-shadow 0.15s ease, opacity 0.15s ease;
}

.rd-item.no-match:not(.on) .rd-thumb img {
  opacity: 0.62;
}

.rd-item.on .rd-thumb {
  box-shadow: inset 0 0 0 2px var(--sg-accent), 0 0 0 2px var(--sg-accent);
}

.rd-item:focus-visible .rd-thumb {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.rd-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.2s ease, opacity 0.15s ease;
}

.rd-item:hover:not(:disabled) .rd-thumb img {
  transform: scale(1.03);
}

.rd-no-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  font-size: 12px;
  color: var(--p-muted);
}

.rd-check {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  border: 1.5px solid rgba(255, 255, 255, 0.9);
  background: rgba(20, 18, 14, 0.36);
  color: #fffaf0;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.rd-check svg {
  width: 13px;
  height: 13px;
}

.rd-item.on .rd-check {
  border-color: var(--sg-accent);
  background: var(--sg-accent);
}

html.dark .rd-item.on .rd-check {
  color: #1a1610;
}

.rd-tag {
  position: absolute;
  left: 6px;
  bottom: 6px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(20, 18, 14, 0.72);
  color: #f4efe6;
  font-size: 11px;
  line-height: 1.3;
}

.rd-meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  padding: 0 2px;
}

.rd-date {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--p-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rd-place {
  font-size: 12px;
  color: var(--p-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rd-foot {
  padding: 14px 28px 20px;
  border-top: 1px solid var(--p-line);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.rd-preview {
  min-height: 18px;
}

.rd-preview-text,
.rd-err {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
}

.rd-preview-text {
  color: var(--p-muted);
}

.rd-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.rd-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 0 16px;
  border: 1px solid var(--p-line);
  border-radius: 8px;
  background: transparent;
  color: var(--p-text);
  font-family: inherit;
  font-size: 14px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, filter 0.15s ease;
}

.rd-btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.rd-btn.primary {
  color: #fffaf0;
  background: var(--sg-accent);
  border-color: var(--sg-accent);
}

html.dark .rd-btn.primary {
  color: #1a1610;
}

.rd-btn.primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.rd-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.rd-btn:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.rd-fade-enter-active,
.rd-fade-leave-active {
  transition: opacity 0.2s ease;
}

.rd-fade-enter-from,
.rd-fade-leave-to {
  opacity: 0;
}

.rd-slide-enter-active,
.rd-slide-leave-active {
  transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.rd-slide-enter-from,
.rd-slide-leave-to {
  transform: translateX(100%);
}

html[data-motion='low'] .rd-fade-enter-active,
html[data-motion='low'] .rd-fade-leave-active,
html[data-motion='low'] .rd-slide-enter-active,
html[data-motion='low'] .rd-slide-leave-active,
html[data-motion='low'] .rd-btn,
html[data-motion='low'] .rd-close,
html[data-motion='low'] .rd-link,
html[data-motion='low'] .rd-thumb,
html[data-motion='low'] .rd-thumb img,
html[data-motion='low'] .rd-check {
  transition: none;
}
</style>
