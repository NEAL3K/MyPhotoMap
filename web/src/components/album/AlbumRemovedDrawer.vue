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
            <p v-if="missingCount && !loading" class="rd-sub">{{ ui('{0} 张已不在图库', missingCount) }}</p>
          </div>
          <button type="button" class="rd-close" :aria-label="ui('关闭')" @click="close">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </header>

        <div class="rd-body">
          <p v-if="loading" class="rd-note">{{ ui('正在读取已移出的照片…') }}</p>
          <p v-else-if="loadError" class="rd-note is-err" role="alert">{{ loadError }}</p>
          <p v-else-if="!rows.length" class="rd-note">{{ ui('没有被手动移出的照片。') }}</p>
          <template v-for="(row, index) in visibleRows" :key="row.key">
            <h3 v-if="row.early && !rows[index - 1]?.early" class="rd-older">{{ ui('早期记录') }}</h3>
            <article class="rd-event" :class="{ done: row.result }">
              <div class="rd-line">
                <button type="button" class="rd-summary" :aria-expanded="expanded.has(row.key)"
                  :aria-controls="'rd-details-' + index" @click="toggle(row)">
                  <span class="rd-stack" aria-hidden="true">
                    <span v-for="id in row.ids.slice(0, 3)" :key="id">
                      <img v-if="thumb(row, id)" :src="thumb(row, id)" alt="" loading="lazy" />
                    </span>
                  </span>
                  <span class="rd-info">
                    <span class="rd-title"><strong v-tooltip.overflow="title(row)">{{ title(row) }}</strong> · {{ photoCountText(row.ids.length) }}</span>
                    <time :datetime="row.when">{{ time(row.when) }}</time>
                  </span>
                  <svg viewBox="0 0 18 18" aria-hidden="true"><path d="m4 7 5 5 5-5" /></svg>
                </button>
                <button type="button" class="rd-undo" :aria-disabled="!!busy || !canUndo(row)"
                  :aria-label="[action(row), title(row), time(row.when)].join(' · ')" :aria-describedby="'rd-note-' + index"
                  @click="undo(row, $event)">{{ action(row) }}</button>
              </div>
              <div v-show="expanded.has(row.key)" :id="'rd-details-' + index">
                <div v-if="expanded.has(row.key)" class="rd-strip">
                  <div v-for="id in row.ids.slice(0, expanded.get(row.key))" :key="id" class="rd-photo">
                    <img v-if="thumb(row, id)" :src="thumb(row, id)" alt="" loading="lazy" decoding="async" />
                    <span v-else>{{ photo(row, id) ? ui('无缩略图') : ui('已变更') }}</span>
                    <span class="rd-caption" v-tooltip.overflow="photo(row, id)?.title || ''">{{ photo(row, id)?.title }}</span>
                    <span v-if="row.skipReasons?.has(id)" class="rd-muted">{{ displayError(row.skipReasons.get(id)!) }}</span>
                    <span v-else-if="row.excluded?.has(id) && row.safe.has(id)" class="rd-muted">{{ ui('仅清除移出记录') }}</span>
                    <span v-else-if="row.move && !row.safe.has(id) && (row.result || !namedPair(row))" class="rd-muted">{{ row.result ? ui('已跳过') : ui('不撤销') }}</span>
                    <span v-else-if="row.move && row.safe.has(id) && hasFilter" class="rd-muted">{{ row.byRule?.has(id) ? ui('按条件收录') : ui('手动加入') }}</span>
                  </div>
                </div>
                <button v-if="expanded.has(row.key) && (expanded.get(row.key) || 0) < row.ids.length" type="button" class="rd-link"
                  @click="expanded.set(row.key, (expanded.get(row.key) || 0) + 48)">{{ ui('查看更多照片') }}</button>
              </div>
              <p :id="'rd-note-' + index" class="rd-reason" role="status" aria-atomic="true">{{ note(row) }}</p>
            </article>
          </template>
          <button v-if="more || visibleRows.length < rows.length" type="button" class="rd-link" :disabled="!!busy || paging" @click="showMore">{{ ui('更早的记录') }}</button>
          <p v-if="error" class="rd-err" role="alert">{{ error }}</p>
        </div>
      </aside>
    </Transition>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { picksWindow } from '../../composables/settingsControl'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { albumMoveTitle, ui, photoCountText } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import { useAppEvents } from '../../composables/appEvents'
import { instantWallTime } from '../../utils/localDay'
import {
  fetchAllRemovedPhotos, fetchAlbumMoves, restoreEarlyRemoval, undoAlbumMove,
  type AlbumSummary, type AlbumMove, type RemovedPhoto, type UndoResult,
} from '../../utils/albumsApi'

const props = defineProps<{ album: AlbumSummary }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'undone', text: string, returnIds: string[]): void
}>()
const panelEl = ref<HTMLElement | null>(null)
let opener: HTMLElement | null = null

type Row = {
  key: string
  when: string
  ids: string[]
  safe: Set<string>
  byRule?: Set<string>
  hidden: Set<string>
  early?: RemovedPhoto
  move?: AlbumMove
  excluded?: Set<string>
  skipReasons?: Map<string, string>
  result?: UndoResult
}
const loading = ref(true)
const paging = ref(false)
const more = ref(false)
const busy = ref('')
const error = ref('')
const loadError = ref('')
const expanded = ref(new Map<string, number>())
const photos = ref(new Map<string, RemovedPhoto>())
const rows = ref<Row[]>([])
const earlyLimit = ref(40)
const visibleRows = computed(() => {
  const start = rows.value.findIndex(row => row.early)
  return start < 0 ? rows.value : rows.value.slice(0, start + earlyLimit.value)
})
async function showMore(event: MouseEvent) {
  const previous = visibleRows.value.length
  const button = event.currentTarget
  if (more.value) await load(true)
  else earlyLimit.value += 40
  await nextTick()
  if (document.activeElement === button || document.activeElement === document.body) {
    panelEl.value?.querySelectorAll<HTMLButtonElement>('.rd-summary')[previous]?.focus()
  }
}
const hasFilter = computed(() => !!props.album.filter && !!Object.keys(props.album.filter).length)
const missingCount = ref(0)
let seq = 0
let pages = 1
let refreshPending = false
let lastClick = -Infinity
let cursor: number | undefined

function title(row: Row) {
  if (row.early) return ui('移出记录')
  const m = row.move!
  return m.removal ? ui('已移出') : m.target ? albumMoveTitle(m.target) : ui('目标相册已删除')
}
function time(when: string) {
  return instantWallTime(when)?.toISOString().slice(0, 19).replace('T', ' ').replace(/-/g, '.') || ui('无日期')
}
function photo(row: Row, id: string) {
  return row.hidden.has(id) ? undefined : photos.value.get(id)
}
function thumb(row: Row, id: string) {
  return photo(row, id)?.thumbnailUrl || undefined
}
function canUndo(row: Row) {
  return !loadError.value && !row.result && !!(row.early || row.move?.undo)
}
function action(row: Row) {
  if (busy.value === row.key) return ui('正在处理…')
  if (row.result) return row.early ? row.result.restored ? ui('已加回') : ui('已清除') : ui('已撤销')
  if (row.early) return hasFilter.value ? ui('恢复按条件收录') : ui('加回本相册')
  if (!row.move?.undo) return ui('已变更')
  return row.safe.size < row.ids.length ? ui('撤销 {0} 张', row.safe.size) : ui('撤销')
}
function namedPair(row: Row) {
  if (!row.move || row.ids.length !== 2 || row.safe.size !== 1) return
  const first = photo(row, row.move.safeIds[0])?.title
  const other = photo(row, row.ids.find(id => !row.safe.has(id))!)?.title
  if (first && other && first !== other) return { first, other }
}
function mixedReasons(skips: AlbumMove['skips']) {
  if (new Set(skips.map(s => s.code)).size < 2) return
  return new Map(skips.map(s => [s.id, s.reason]))
}
function note(row: Row) {
  const { result, early, move } = row
  if (result) {
    if (early) return result.restored ? ui('已加回「{0}」', props.album.name) : ui('已清除移出记录，照片不符合当前条件。')
    if (!result.returnedIds.length && !result.skipped) return ui('已清除移出记录')
    return result.skipped ? ui('已撤销 {0} 张，跳过 {1} 张。', result.restored, result.skipped) : ui('已撤销 {0} 张。', result.restored)
  }
  if (early) {
    if (!hasFilter.value) return ''
    return early.matchesFilter ? ui('恢复后仅按当前条件收回「{0}」。', props.album.name) : ui('不符合当前条件，仅清除本相册的移出记录。')
  }
  if (!move) return ''
  const skipped = row.ids.length - row.safe.size
  if (row.excluded?.size) {
    const cleared = ui('{0} 张原本不在相册中，仅清除移出记录。', row.excluded.size)
    return skipped ? [cleared, move.reason && displayError(move.reason), ui('跳过 {0} 张', skipped)].filter(Boolean).join(' ') : cleared
  }
  if (move.skips[0]?.code === 'target') return ''
  const pair = namedPair(row)
  if (pair) {
    if (move.skips[0]?.code === 'member') {
      return ui('只撤回「{0}」。「{1}」后来又被加入或移出过相册。', pair.first, pair.other)
    }
    return [ui('只撤回「{0}」，跳过「{1}」。', pair.first, pair.other), move.reason && displayError(move.reason)].filter(Boolean).join(' ')
  }
  if (skipped) return [move.reason && displayError(move.reason), ui('跳过 {0} 张', skipped)].filter(Boolean).join(' · ')
  const original = move.kept === 1 && photo(row, move.keptIds[0])?.title
  if (original) return ui('「{0}」原本就在目标相册，撤销后仍保留。', original)
  return move.kept ? ui('目标相册原有的 {0} 张会保留。', move.kept) : ''
}
function toggle(row: Row) {
  if (!expanded.value.delete(row.key)) expanded.value.set(row.key, 48)
}

async function load(append = false) {
  const mine = ++seq
  const source = props.album.id
  paging.value = true
  try {
    const removed = await fetchAllRemovedPhotos(source)
    if (mine !== seq) return
    const current = new Map(removed.photos.map(p => [p.id, p]))
    // 本次打开内把已完成行留在原位，避免连点时下一行移到指针下。重开后只列仍有移出项的记录。
    const retained = rows.value.filter(row => row.result || (append && row.move))
    const known = new Set(retained.map(r => r.key))
    const next: Row[] = [...retained]
    let before = append ? cursor : undefined
    let hasMore = false
    let loaded = append ? pages : 0
    do {
      const page = await fetchAlbumMoves(source, before)
      if (mine !== seq) return
      for (const move of page.moves) {
        const key = 'm' + move.firstId
        if (known.has(key)) continue
        next.push({
          key, move, ids: move.photoIds, when: move.movedAt,
          excluded: new Set(move.excludedIds), skipReasons: mixedReasons(move.skips),
          safe: new Set(move.safeIds), hidden: new Set(move.hiddenIds), byRule: new Set(move.byRuleIds),
        })
      }
      before = page.moves.at(-1)?.firstId
      hasMore = page.hasMore && !!before
      loaded++
    } while (!append && hasMore && loaded < pages)
    if (!hasMore) for (const early of removed.photos) {
      const key = 'p' + early.id + '/' + early.removedAt
      if (!early.recorded && !known.has(key)) next.push({ key, early, ids: [early.id], when: early.removedAt || '', safe: new Set(), hidden: new Set() })
    }
    for (const row of retained) {
      if (row.result) for (const id of row.ids) {
        const old = photos.value.get(id)
        if (old && !current.has(id)) current.set(id, old)
      }
    }
    next.sort((a, b) => Number(!!a.early) - Number(!!b.early) || (a.move && b.move
      ? b.move.firstId - a.move.firstId : b.when.localeCompare(a.when) || a.key.localeCompare(b.key)))
    pages = loaded
    cursor = before
    more.value = hasMore
    missingCount.value = Math.max(0, props.album.manualRemovedCount - removed.total)
    photos.value = current
    const active = document.activeElement
    const heldFocus = active && panelEl.value?.contains(active)
    rows.value = next
    if (!append && heldFocus) nextTick(() => {
      if (document.activeElement === document.body && !active.isConnected) panelEl.value?.focus()
    })
    loadError.value = ''
  } catch (e: any) {
    if (mine === seq) loadError.value = e?.message || ui('读取已移出照片失败')
  } finally {
    if (mine === seq) loading.value = paging.value = false
  }
}

async function undo(row: Row, event: MouseEvent) {
  if (busy.value || !canUndo(row) || event.detail > 1 || (event.detail && performance.now() - lastClick < 500)) return
  lastClick = performance.now()
  const source = props.album.id
  busy.value = row.key
  error.value = ''
  seq++
  try {
    let result: UndoResult
    if (row.early) {
      const { returned } = await restoreEarlyRemoval(source, row.early)
      result = { restored: Number(returned), returnedIds: returned ? row.ids : [] }
    } else {
      result = await undoAlbumMove(source, row.move!.undo!)
    }
    if (source !== props.album.id) return
    row.result = result
    // 提交前可能又有改动，以写事务返回的结果为准。
    for (const skip of result.skips ?? []) {
      row.safe.delete(skip.id)
      if (skip.code === 'photo' || skip.code === 'record') row.hidden.add(skip.id)
    }
    row.skipReasons = mixedReasons(result.skips ?? [])
    emit('undone', note(row), result.returnedIds)
  } catch (e: any) {
    if (source === props.album.id) error.value = e?.message || ui('撤销失败')
  } finally {
    refreshPending = false
    if (source === props.album.id) await load()
    busy.value = ''
    if (refreshPending) load()
  }
}

onMounted(() => load())
watch(() => props.album.id, () => {
  pages = 1
  earlyLimit.value = 40
  cursor = undefined
  rows.value = []
  photos.value.clear()
  expanded.value.clear()
  more.value = false
  error.value = ''
  loading.value = true
  load()
})
useAppEvents(event => {
  // 拆分、撤销、重连和照片变化仍全量刷新。只有已看全列表才能排除无关相册。
  if (event.type === 'albums-changed' && event.albumId && !event.photo && event.albumId !== props.album.id &&
      !paging.value && !more.value && !loadError.value && !rows.value.some(row => row.move?.targetId === event.albumId)) return
  if (busy.value) refreshPending = true
  else load()
})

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
  if (picksWindow.value) return
  if (e.defaultPrevented || e.isComposing) return
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return }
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

.rd-event {
  padding: 12px; margin-bottom: 10px; border-radius: 10px;
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}
.rd-line, .rd-summary, .rd-title { display: flex; align-items: center; gap: 10px; }
.rd-summary, .rd-undo {
  background: transparent; color: inherit; font: inherit; border: 0;
  border-radius: 8px; cursor: pointer; min-height: 44px; padding: 0;
}
.rd-summary { flex: 1; min-width: 0; text-align: left; }
.rd-stack { position: relative; width: 60px; height: 46px; flex: none; }
.rd-stack > span, .rd-stack img {
  position: absolute; width: 52px; height: 39px; object-fit: cover; border-radius: 5px;
  background: var(--p-line);
}
.rd-stack > span { left: 0; bottom: 1px; z-index: 3; }
.rd-stack > span:nth-child(2) { transform: translate(4px,-3px) rotate(4deg); z-index: 2; }
.rd-stack > span:nth-child(3) { transform: translate(7px,-5px) rotate(8deg); z-index: 1; }
.rd-info { flex: 1; min-width: 0; }
.rd-title { gap: 4px; font-size: 15px; white-space: nowrap; }
.rd-title strong { overflow: hidden; text-overflow: ellipsis; }
.rd-summary[aria-expanded=true] .rd-title { flex-wrap: wrap; }
.rd-summary[aria-expanded=true] strong { white-space: normal; overflow-wrap: anywhere; }
.rd-summary time { display: block; overflow-wrap: anywhere; margin-top: 4px; font: 12px/1.45 var(--font-mono); color: var(--p-muted); }
.rd-summary svg { flex: none; width: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; }
.rd-summary[aria-expanded=true] svg { transform: rotate(180deg); }
.rd-undo { overflow-wrap: anywhere; padding: 0 12px; font-size: 14px; font-weight: 600; color: var(--sg-accent); background: var(--sg-accent-soft); max-width: 36%; }
.rd-undo[aria-disabled=true] { background: none; color: var(--p-muted); cursor: default; }
.rd-summary:hover strong, .done .rd-reason { color: var(--sg-accent); }
.rd-summary:focus-visible, .rd-undo:focus-visible, .rd-undo[aria-disabled=false]:hover { outline: 2px solid var(--sg-accent); outline-offset: 2px; }
.rd-strip { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 8px; margin-top: 12px; }
.rd-photo { min-width: 0; font-size: 12px; }
.rd-photo img, .rd-photo > span:first-child {
  display: grid; place-items: center; width: 100%; aspect-ratio: 4/3; border-radius: 5px;
  object-fit: cover; background: var(--p-line);
}
.rd-caption { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 3px; }
.rd-muted, .rd-reason, .rd-older { color: var(--p-muted); }
.rd-reason { margin: 7px 0 0; font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
.rd-reason:empty { display: none; }
.rd-older { margin: 20px 0 8px; font-size: 15px; }
@media (max-width: 440px), (max-height: 540px) {
  .rd-panel .rd-head { padding: 12px 16px 8px; }
  .rd-panel .rd-body { padding: 4px 16px 12px; }
  .rd-line, .rd-summary { gap: 6px; }
  .rd-undo { padding: 0 8px; }
  .rd-title { flex-wrap: wrap; }
  .rd-strip { grid-template-columns: repeat(3,minmax(0,1fr)); }
}
@media (max-width: 380px) {
  .rd-stack { width: 40px; height: 34px; }
  .rd-stack > span, .rd-stack img { width: 33px; height: 25px; }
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
html[data-motion='low'] .rd-close,
html[data-motion='low'] .rd-link {
  transition: none;
}
</style>
