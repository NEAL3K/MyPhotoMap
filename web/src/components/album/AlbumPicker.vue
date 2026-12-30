<template>
  <div ref="rootRef" class="album-picker" :class="[`v-${variant}`, `at-${placement}`, `align-${align}`]" role="dialog"
    :aria-label="title" @click.stop>
    <header class="ap-head">
      <span class="ap-title">{{ title }}</span>
      <span class="ap-sub">{{ ui('{0} 张照片', photoIds.length) }}</span>
    </header>

    <!-- 新建相册：只含手动加入的照片（没有筛选条件）；移出模式不提供 -->
    <div v-if="mode !== 'remove'" class="ap-new">
      <button v-if="!creating" type="button" class="ap-new-btn" :disabled="busy" @click="startCreate">{{ ui('＋ 新建相册…') }}</button>
      <div v-else class="ap-new-row">
        <input ref="inputRef" v-model="newName" class="ap-input" type="text" maxlength="100" spellcheck="false"
          :placeholder="ui('相册名称，回车创建')" :aria-label="ui('新相册名称')" :disabled="busy" @keydown.stop="onInputKey" />
        <button type="button" class="ap-create" :disabled="busy || !newName.trim()" @click="doCreate">{{ ui('创建') }}</button>
      </div>
    </div>

    <div class="ap-list" role="list">
      <p v-if="loading" class="ap-hint">{{ ui('读取中…') }}</p>
      <p v-else-if="loadError" class="ap-hint ap-err">{{ loadError }}</p>
      <p v-else-if="!rows.length" class="ap-hint">{{ emptyHint }}</p>
      <template v-else>
        <button v-for="r in rows" :key="r.album.id" type="button" class="ap-row"
          :class="{ full: r.state === 'all', part: r.state === 'some' }" role="listitem"
          :disabled="busy || (mode === 'add' && r.state === 'all')" :aria-pressed="mode === 'toggle' ? r.state === 'all' : undefined"
          @click="onRow(r)">
          <span class="ap-box" aria-hidden="true">
            <svg v-if="r.state === 'all'" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
              stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 5" /></svg>
            <svg v-else-if="r.state === 'some'" viewBox="0 0 16 16" width="12" height="12" fill="none"
              stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 8h8" /></svg>
          </span>
          <span class="ap-name">{{ r.album.name }}</span>
          <span v-if="r.state === 'some'" class="ap-part-count">{{ r.members }}/{{ photoIds.length }}</span>
          <span class="ap-total">{{ ui('{0} 张', r.album.photoCount) }}</span>
        </button>
      </template>
    </div>
    <Teleport v-if="asking" to="body">
      <ConfirmDialog :title="ui('把 {0} 张照片移出「{1}」？', asking.ids.length, asking.album.name)" :message="ui('其中 {0} 张不在当前结果中。', asking.outside)"
        :confirm-label="ui('移出')" :busy="busy" @cancel="asking = null" @confirm="takeOut(asking.album, asking.ids)" />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import ConfirmDialog from './ConfirmDialog.vue'
import {
  addToAlbum, albumPhotoGuard, createAlbum, fetchAlbums, fetchMembership, removeFromAlbum,
  type AlbumMembership, type AlbumSummary,
} from '../../utils/albumsApi'
import { usePhotosStore } from '../../stores/photos'
import { showResult } from '../../composables/useNotice'
import { useAppEvents } from '../../composables/appEvents'

/**
 * 相册选择器（弹出层）：画廊的批量加入 / 移出和查看器里的单张加入 / 移出共用。
 *   add    列出全部相册，点击把目标照片中尚不在该相册里的全部手动加入；已全部在内的相册置灰
 *   remove 只列出至少含一张目标照片的相册，点击把其中属于它的目标照片手动移出；含画廊当前结果以外的照片时先确认
 *   toggle 每本相册一个勾选框，点击立即加入 / 移出（用于单张照片）
 * 成员状态来自服务端（成员 = 手动加入 ∪ 筛选条件归入 − 手动移出），相册被别处改动时自动刷新。
 */
const props = withDefaults(defineProps<{
  photoIds: string[]
  mode: 'add' | 'remove' | 'toggle'
  variant: 'gallery' | 'viewer'
  /** 弹出方向：向上（贴着底部操作条）或向下（贴着顶部按钮） */
  placement?: 'up' | 'down'
  align?: 'left' | 'right'
  /** 不在画廊当前结果中的照片。要移出的照片里有它们时先确认 */
  outsideIds?: ReadonlySet<string>
}>(), { placement: 'down', align: 'left' })

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'notice', text: string, error: boolean): void
}>()

const title = computed(() => (props.mode === 'add' ? ui('加入相册') : props.mode === 'remove' ? ui('移出相册') : ui('加入或移出相册')))

const rootRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)

// ---- 数据 ----
const albums = ref<AlbumSummary[]>([])
const membership = ref<Map<number, Set<string>>>(new Map())
const loading = ref(true)
const loadError = ref('')
let loadSeq = 0

async function reload() {
  const seq = ++loadSeq
  const ids = props.photoIds
  try {
    const [list, mem] = await Promise.all([fetchAlbums(), ids.length ? fetchMembership(ids) : Promise.resolve([] as AlbumMembership[])])
    if (seq !== loadSeq) return // 已有更新的一次读取
    albums.value = list
    membership.value = new Map(mem.map((m) => [m.albumId, new Set(m.memberIds)]))
    loadError.value = ''
  } catch (e) {
    if (seq !== loadSeq) return
    loadError.value = (e as Error).message || ui('读取相册失败')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

onMounted(reload)
// 查看器切到另一张照片时重新读取；别处改动相册（命令行、别的窗口）时刷新
watch(() => props.photoIds.join('\n'), () => reload())
useAppEvents(() => {
  reload()
})

type Row = { album: AlbumSummary; members: number; state: 'none' | 'some' | 'all' }
const rows = computed<Row[]>(() => {
  const total = props.photoIds.length
  const out: Row[] = []
  for (const a of albums.value) {
    const members = membership.value.get(a.id)?.size ?? 0
    const state = members === 0 ? 'none' : members >= total ? 'all' : 'some'
    if (props.mode === 'remove' && members === 0) continue
    out.push({ album: a, members, state })
  }
  return out
})
const emptyHint = computed(() =>
  props.mode === 'remove' ? ui('所选照片不在任何相册里') : ui('还没有相册，点上面的「新建相册」')
)

// ---- 操作 ----
const busy = ref(false)

function finish(text: string) {
  emit('notice', text, false)
  if (props.mode !== 'toggle') emit('close')
}
function fail(e: unknown) {
  emit('notice', (e as Error).message || ui('操作失败'), true)
}

const asking = shallowRef<{ album: AlbumSummary; ids: string[]; outside: number } | null>(null)

async function run(action: () => Promise<void>) {
  busy.value = true
  try {
    await action()
    await reload()
  } catch (e) {
    fail(e)
  } finally {
    busy.value = false
    asking.value = null
  }
}

function takeOut(album: AlbumSummary, ids: string[]) {
  void run(async () => {
    const n = await removeFromAlbum(album.id, ids)
    finish(ui('已移出「{0}」· {1} 张', album.name, n))
  })
}

function onRow(r: Row) {
  if (busy.value) return
  const members = membership.value.get(r.album.id) ?? new Set<string>()
  if (props.mode === 'remove' || (props.mode === 'toggle' && r.state === 'all')) {
    const ids = props.photoIds.filter((id) => members.has(id))
    const outside = ids.filter((id) => props.outsideIds?.has(id)).length
    if (outside) asking.value = { album: r.album, ids, outside }
    else takeOut(r.album, ids)
    return
  }
  void run(async () => {
    const n = await addToAlbum(r.album.id, props.photoIds.filter((id) => !members.has(id)))
    finish(ui('已加入「{0}」· {1} 张', r.album.name, n))
  })
}

// ---- 新建相册 ----
const creating = ref(false)
const newName = ref('')

async function startCreate() {
  creating.value = true
  await nextTick()
  inputRef.value?.focus()
}

function onInputKey(e: KeyboardEvent) {
  // 输入法组字时的回车是确认候选词，不是创建
  if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault()
    doCreate()
  }
}

let disposed = false
async function doCreate() {
  const name = newName.value.trim()
  if (!name || busy.value) return
  busy.value = true
  // 新建和加入是一项操作，等待新建时即使翻页或浮层关闭也只加入发起时的照片。
  const ids = [...props.photoIds]
  const { check, invalid, stop } = albumPhotoGuard(usePhotosStore())
  let created: AlbumSummary | null = null
  try {
    created = await createAlbum(name, check)
    const n = await addToAlbum(created.id, ids, check)
    const message = ui('已新建「{0}」并加入 {1} 张', created.name, n)
    if (disposed) return showResult(message)
    creating.value = false
    newName.value = ''
    finish(message)
    await reload()
  } catch (e) {
    if (created) {
      // 相册建好了但加入失败：说明情况，相册留在列表里，可以再点它重试
      creating.value = false
      newName.value = ''
      const message = ui('已新建「{0}」，但加入照片失败：{1}', created.name, (e as Error).message)
      if (disposed || invalid()) return showResult(message, true)
      emit('notice', message, true)
      await reload()
    } else {
      if (disposed) return showResult((e as Error).message || ui('操作失败'), true)
      fail(e)
    }
  } finally {
    stop()
    busy.value = false
  }
}

// ---- 关闭：Esc 与点击外部 ----
// Esc 在捕获阶段处理并拦下：先收起新建输入，再关闭选择器；不会传给查看器 / 画廊，它们不会同时响应 Esc
function onKeydownCapture(e: KeyboardEvent) {
  if (asking.value) return // 由确认框处理
  if (e.key !== 'Escape' || e.repeat || e.isComposing || e.defaultPrevented) return
  e.stopPropagation()
  e.stopImmediatePropagation()
  e.preventDefault()
  if (creating.value) {
    creating.value = false
    newName.value = ''
  } else {
    emit('close')
  }
}

// 点在选择器及其触发按钮（父元素）之外时关闭；触发按钮自己负责开关。
// 这次点击若落在图片、空白处（不是按钮 / 链接 / 输入框），吞掉它，避免同时触发「点空白关闭查看器」之类的操作
function onPointerDownCapture(e: PointerEvent) {
  const root = rootRef.value
  const target = e.target as Element | null
  if (!root || !target || asking.value) return
  if (root.contains(target) || root.parentElement?.contains(target)) return
  emit('close')
  const swallow = (ev: MouseEvent) => {
    cleanup()
    if (!(ev.target as Element | null)?.closest('button, a, input, textarea, select, [role="button"]')) ev.stopPropagation()
  }
  const cleanup = () => {
    window.removeEventListener('click', swallow, true)
    window.clearTimeout(timer)
  }
  window.addEventListener('click', swallow, true)
  const timer = window.setTimeout(cleanup, 600)
}

onMounted(() => {
  window.addEventListener('keydown', onKeydownCapture, true)
  window.addEventListener('pointerdown', onPointerDownCapture, true)
})
onUnmounted(() => {
  disposed = true
  window.removeEventListener('keydown', onKeydownCapture, true)
  window.removeEventListener('pointerdown', onPointerDownCapture, true)
})
</script>

<style scoped>
.album-picker {
  /* 主题变量：画廊跟随页面的日 / 夜，查看器固定深色 */
  --ap-bg: var(--g-float-bg, #fffdf8);
  --ap-text: var(--g-text, #3a3225);
  --ap-muted: var(--g-text-muted, #8a7d66);
  --ap-border: var(--g-float-border, rgba(120, 95, 40, 0.16));
  --ap-accent: var(--g-accent, #a8812a);
  --ap-hover: var(--g-float-hover, rgba(120, 95, 40, 0.07));
  --ap-on-accent: #fff;

  position: absolute;
  z-index: 30;
  width: 300px;
  max-width: calc(100vw - 24px);
  box-sizing: border-box;
  padding: 10px;
  border: 1px solid var(--ap-border);
  border-radius: 12px;
  background: var(--ap-bg);
  backdrop-filter: blur(16px) saturate(1.2);
  color: var(--ap-text);
  /* 弹出层不继承按钮的字体，显式指定楷体，与画廊 / 查看器其余文字一致 */
  font-family: var(--font-kaiti);
  font-size: 15px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
  text-align: left;
}

html.dark .v-gallery {
  --ap-on-accent: #05070f;
}

.v-viewer {
  --ap-bg: rgba(22, 22, 28, 0.96);
  --ap-text: #f2f2f2;
  --ap-muted: rgba(255, 255, 255, 0.55);
  --ap-border: rgba(255, 255, 255, 0.14);
  --ap-accent: #6cb4ff;
  --ap-hover: rgba(255, 255, 255, 0.09);
  --ap-on-accent: #0a1018;
  backdrop-filter: blur(20px);
}

.at-up {
  bottom: calc(100% + 10px);
}

.at-down {
  top: calc(100% + 8px);
}

.align-left {
  left: 0;
}

.align-right {
  right: 0;
}

.ap-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 4px 8px;
}

.ap-title {
  font-family: var(--font-kaiti);
  font-weight: 600;
  font-size: 16px;
}

.ap-sub {
  font-family: var(--font-kaiti);
  font-size: 13px;
  color: var(--ap-muted);
}

.ap-new {
  padding: 0 0 6px;
  border-bottom: 1px solid var(--ap-border);
  margin-bottom: 6px;
}

.ap-new-btn {
  width: 100%;
  padding: 7px 8px;
  border: 1px dashed var(--ap-border);
  border-radius: 8px;
  background: transparent;
  color: var(--ap-accent);
  font-family: var(--font-kaiti);
  font-size: 15px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s;
}

.ap-new-btn:hover:not(:disabled) {
  background: var(--ap-hover);
  border-color: var(--ap-accent);
}

.ap-new-row {
  display: flex;
  gap: 6px;
}

.ap-input {
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  border: 1px solid var(--ap-border);
  border-radius: 8px;
  background: var(--ap-hover);
  color: var(--ap-text);
  font-family: var(--font-kaiti);
  font-size: 15px;
  outline: none;
}

.ap-input:focus {
  border-color: var(--ap-accent);
}

.ap-create {
  flex-shrink: 0;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: var(--ap-accent);
  color: var(--ap-on-accent);
  font-family: var(--font-kaiti);
  font-size: 14px;
  cursor: pointer;
}

.ap-create:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ap-list {
  max-height: 280px;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.ap-hint {
  margin: 0;
  padding: 14px 6px;
  text-align: center;
  font-family: var(--font-kaiti);
  font-size: 14px;
  color: var(--ap-muted);
}

.ap-err {
  color: #e5484d;
}

.ap-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ap-text);
  font-family: var(--font-kaiti);
  font-size: 15px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s;
}

.ap-row:hover:not(:disabled) {
  background: var(--ap-hover);
}

.ap-row:disabled {
  cursor: default;
  opacity: 0.6;
}

.ap-box {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 1.5px solid var(--ap-muted);
  border-radius: 5px;
  color: var(--ap-on-accent);
  transition: background-color 0.15s, border-color 0.15s;
}

.ap-row.full .ap-box,
.ap-row.part .ap-box {
  border-color: var(--ap-accent);
  background: var(--ap-accent);
}

.ap-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ap-part-count {
  flex-shrink: 0;
  font-family: var(--font-kaiti);
  font-size: 13px;
  color: var(--ap-accent);
  font-variant-numeric: tabular-nums;
}

.ap-total {
  flex-shrink: 0;
  min-width: 3.2em;
  text-align: right;
  font-family: var(--font-kaiti);
  font-size: 13px;
  color: var(--ap-muted);
  font-variant-numeric: tabular-nums;
}
</style>
