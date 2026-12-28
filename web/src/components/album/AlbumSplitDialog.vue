<template>
  <DialogShell class="sd-shell" :class="{ anchored: panelHeight }" :style="layout" :title="ui('{0} {1} 张到相册', action === 'move' ? ui('移动') : ui('复制'), ids.length)" :width="540" :busy="busy" initial-focus=".sd-opt[tabindex='0']" @close="emit('close')">
    <div ref="content" class="sd-content" @keydown.enter="onEnter">
      <p v-if="emptiesSource" class="sd-intro">{{ ui('选中的是这本相册的全部照片，移走后原相册会变成空相册。') }}</p>
      <p v-else-if="action === 'move'" class="sd-intro">{{ ui('移走后，原相册里不再有它们。') }}</p>

      <div class="sd-region">
        <div ref="list" class="sd-list" role="radiogroup" :aria-label="ui('目标相册')" @keydown="onListKey">
          <button type="button" role="radio" class="sd-opt" :class="{ on: choice === 'new' }" :aria-checked="choice === 'new'"
            :tabindex="choice === 'new' ? 0 : -1" data-choice="new" @click="choice = 'new'">
            <span class="sd-dot" aria-hidden="true"></span>
            <span class="sd-text">
              <span class="sd-name">{{ ui('新相册') }}</span>
            </span>
          </button>

          <!-- 读取中、读取失败、没有别的相册都在标题下面提示 -->
          <p class="sd-group" id="sd-existing">{{ ui('已有的相册') }}</p>
          <button v-for="a in albums" :key="a.id" type="button" role="radio" class="sd-opt" :class="{ on: choice === a.id }"
            :aria-checked="choice === a.id" :tabindex="choice === a.id ? 0 : -1" :data-choice="a.id" @click="choice = a.id">
            <span class="sd-dot" aria-hidden="true"></span>
            <span class="sd-text">
              <span class="sd-name">{{ a.name }}</span>
              <span class="sd-sub">{{ rowSub(a) }}</span>
            </span>
          </button>
          <p v-if="loadingAlbums" class="sd-hint">{{ ui('正在读取相册…') }}</p>
          <p v-else-if="loadError" class="sd-hint">{{ loadError }}</p>
          <p v-else-if="!albums.length" class="sd-hint">{{ ui('还没有别的相册。') }}</p>
        </div>

        <div class="sd-detail" :style="{ height: detailHeight + 'px' }">
          <div ref="fields" class="sd-pane" :inert="choice !== 'new'">
            <AlbumFields v-model:name="name" v-model:description="description" :base-filter="null" />
          </div>
          <div ref="note" class="sd-pane" :inert="!targetAlbum?.filter">
            <p class="sd-note">{{ ui('收纳范围不变。') }}</p>
          </div>
        </div>
      </div>

      <p v-if="error" class="sd-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ ui('取消') }}</button>
      <button type="button" class="ds-btn primary" :disabled="!canSubmit" @click="submit">{{ busy ? ui('正在处理…') : action === 'move' ? ui('移到') : ui('复制') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 拆分的确认框：选目标——新建一本相册（默认叫「原相册名 · 拆分」，可改名、写说明），或放进一本已有的相册（列表里不含当前这本）。
 * 「移到」时目标相册记手动加入、原相册记手动移出；「复制到」时只有目标相册记手动加入，原相册不动。
 * 目标是按条件收纳的相册也行：靠手动加入，不改它的收纳范围。
 * 新相册的名称和说明用相册设置、建议确认共用的表单（AlbumFields），以后表单里新增的设置项这里自然也有。
 * 键盘：目标列表上用上下键换选，回车确认，Esc 关闭（固定键，不进快捷键设置）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AlbumFields from './AlbumFields.vue'
import DialogShell from './DialogShell.vue'
import { fetchAlbums, fetchMembership, formatRange, newestFirst, splitAlbum, type AlbumSummary } from '../../utils/albumsApi'

const MAX_NAME = 100
const SUFFIX = ' · ' + ui('拆分')

const props = defineProps<{
  album: AlbumSummary
  ids: string[]
  action: 'move' | 'copy'
  /** 原相册里一共有多少张（用来提示「全部移走」） */
  total: number
}>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'done', target: { id: number; name: string; isNew: boolean }, action: 'move' | 'copy', count: number): void
}>()

const choice = ref<'new' | number>('new')
// 原名太长时截短，免得加上后缀超过名称上限
const name = ref(props.album.name.slice(0, MAX_NAME - SUFFIX.length) + SUFFIX)
const description = ref('')
const busy = ref(false)
const error = ref('')

// ---- 已有的相册：排除当前这本；顺序同相册墙 ----
const albums = ref<AlbumSummary[]>([])
const loadingAlbums = ref(true)
const loadError = ref('')
const already = ref(new Map<number, number>()) // 相册 id → 选中的照片里已经在这本相册里的张数

onMounted(async () => {
  try {
    const [list, membership] = await Promise.all([fetchAlbums(), fetchMembership(props.ids)])
    albums.value = list.filter((a) => a.id !== props.album.id).sort(newestFirst)
    already.value = new Map(membership.map((m) => [m.albumId, m.memberIds.length]))
  } catch (e: any) {
    loadError.value = ui('读取相册列表失败：{0}。仍可新建相册。', e?.message || ui('未知错误'))
  } finally {
    loadingAlbums.value = false
  }
})

const targetAlbum = computed(() => (typeof choice.value === 'number' ? albums.value.find((a) => a.id === choice.value) ?? null : null))

// 表单始终挂载，按实际高度给列表和表单分配同一块空间。
const content = ref<HTMLElement>()
const list = ref<HTMLElement>()
const fields = ref<HTMLElement>()
const note = ref<HTMLElement>()
const fieldsHeight = ref(0)
const noteHeight = ref(0)
const detailHeight = computed(() => choice.value === 'new' ? fieldsHeight.value : targetAlbum.value?.filter ? noteHeight.value : 0)
const panelHeight = ref(0)
const layout = computed(() => ({
  '--fields-height': fieldsHeight.value + 'px',
  '--panel-half': panelHeight.value ? panelHeight.value / 2 + 'px' : undefined,
}))

// 首次换选前记住新相册状态的高度，短列表收起时只移动下边缘。
watch(choice, () => {
  if (!panelHeight.value) panelHeight.value = content.value?.closest('.ds-panel')?.getBoundingClientRect().height ?? 0
})

function revealChoice() {
  list.value?.querySelector<HTMLElement>('.sd-opt.on')?.scrollIntoView({ block: 'nearest' })
}

function measurePanes() {
  fieldsHeight.value = fields.value!.offsetHeight
  noteHeight.value = note.value!.offsetHeight
}
const sizes = new ResizeObserver(measurePanes)
const visibility = new ResizeObserver(() => {
  if (list.value?.contains(document.activeElement)) revealChoice()
})
onMounted(() => {
  measurePanes()
  sizes.observe(fields.value!)
  sizes.observe(note.value!)
  visibility.observe(list.value!)
})
onBeforeUnmount(() => {
  sizes.disconnect()
  visibility.disconnect()
})

function rowSub(a: AlbumSummary): string {
  const parts = [formatRange(a.dateFrom, a.dateTo), ui('{0} 张', a.photoCount)].filter(Boolean)
  const n = already.value.get(a.id) ?? 0
  if (n) parts.push(n >= props.ids.length ? ui('这些照片已全在里面') : ui('其中 {0} 张已在里面', n))
  return parts.join(' · ')
}

const emptiesSource = computed(() => props.action === 'move' && props.ids.length >= props.total)
const canSubmit = computed(() => !busy.value && (choice.value !== 'new' || !!name.value.trim()))

// 上下键在目标之间换选（循环），选中的同时拿到焦点；回车直接确认
function onListKey(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    submit()
    return
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
  e.preventDefault()
  const order: ('new' | number)[] = ['new', ...albums.value.map((a) => a.id)]
  const i = order.indexOf(choice.value)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? order.length - 1
    : e.key === 'ArrowDown' ? (i + 1) % order.length : (i - 1 + order.length) % order.length
  choice.value = order[next]
  nextTick(() => {
    list.value?.querySelector<HTMLElement>('.sd-opt.on')?.focus({ preventScroll: true })
    revealChoice()
  })
}

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  error.value = ''
  const existing = targetAlbum.value
  try {
    const r = await splitAlbum(props.album.id, props.ids, props.action, existing
      ? { kind: 'existing', album: existing }
      : { kind: 'new', name: name.value.trim(), description: description.value.trim() || null })
    emit('done', { id: r.album.id, name: r.album.name, isNew: r.created }, props.action, r.changed)
  } catch (e: any) {
    error.value = ui('操作失败：{0}。内容未改动，可重试。', e?.message || ui('未知错误'))
    busy.value = false
  }
}

// 在名称、说明这类单行输入框里按回车就确认
function onEnter(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t instanceof HTMLInputElement && t.type === 'text') {
    e.preventDefault()
    submit()
  }
}
</script>

<style scoped>
.sd-shell.anchored :deep(.ds-panel) {
  /* 窗口缩放或出现错误提示时，两端仍留出外壳原有的 24px。 */
  translate: -50% clamp(24px - 50vh, 0px - var(--panel-half), 50vh - 24px - 100%);
}

@media (max-height: 480px) {
  .sd-shell :deep(.ds-title) { padding-top: 10px; }
  .sd-shell :deep(.ds-foot) { padding-block: 8px 10px; }
  .sd-shell :deep(.ds-body) { padding-top: 8px; }
}

@media (max-height: 400px) and (min-width: 480px) {
  .sd-pane :deep(.af-meta) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sd-pane :deep(.af-input) { min-width: 0; }
}

.sd-shell :deep(.ds-body),
.sd-content,
.sd-region {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.sd-region {
  max-height: calc(252px + var(--fields-height));
}

.sd-intro {
  margin: 0 0 14px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--p-text);
}

/* 目标列表：一行一个，靠留白分组、选中行淡淡压底，不画线 */
.sd-list {
  min-height: 48px;
  box-sizing: border-box;
  overflow-y: auto;
  scrollbar-gutter: stable;
  margin: 0 -8px;
  padding: 0 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overscroll-behavior: contain;
}

/* 细滚动条：只留一道低调的滑块，没有上下箭头（标准的 scrollbar-width 在这里仍会画出小箭头，所以用 webkit 写法） */
.sd-list::-webkit-scrollbar {
  width: 6px;
}

.sd-list::-webkit-scrollbar-track {
  background: transparent;
}

.sd-list::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: color-mix(in srgb, var(--p-muted) 50%, transparent);
}

.sd-list::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--p-muted) 75%, transparent);
}

.sd-group {
  margin: 14px 0 4px 10px;
  font-size: 12px;
  letter-spacing: 0.07em;
  color: var(--p-muted);
}

.sd-opt {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 6px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--p-text);
  font-family: var(--font-kaiti);
  text-align: left;
  cursor: pointer;
  outline: none;
}

.sd-opt:hover {
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.sd-opt.on {
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

.sd-opt:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.sd-dot {
  flex: none;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1.5px solid color-mix(in srgb, var(--p-text) 45%, transparent);
  border-radius: 50%;
}

.sd-opt.on .sd-dot {
  border: 5px solid var(--sg-accent);
}

.sd-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sd-name {
  font-size: 15px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sd-sub {
  font-size: 12px;
  line-height: 1.4;
  color: var(--p-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sd-hint,
.sd-note {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--p-muted);
}

.sd-detail {
  position: relative;
  flex: none;
  overflow: clip;
  overflow-clip-margin: 4px;
}

.anchored .sd-detail {
  transition: height 240ms cubic-bezier(.2, .7, .2, 1);
}

.sd-pane {
  position: absolute;
  inset: 0 0 auto;
  padding-top: 18px;
  transition: opacity 160ms;
}

.sd-pane[inert] {
  opacity: 0;
  transition-duration: 100ms;
}

.sd-pane .sd-note {
  margin-top: 0;
}

html[data-motion='low'] .anchored .sd-detail,
html[data-motion='low'] .sd-pane {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .anchored .sd-detail, .sd-pane {
    transition: none;
  }
}

.sd-error {
  margin: 12px 0 0;
  font-size: 13px;
  color: #b4472c;
}

:global(.dark .sd-error) {
  color: #e48a6c;
}
</style>
