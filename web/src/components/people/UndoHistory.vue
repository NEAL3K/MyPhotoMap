<template>
  <DialogShell :title="ui('撤销历史')" :width="600" class="history-shell" initial-focus=".ds-foot .ds-btn" @close="emit('close')">
    <!-- 高度固定：撤掉一步后，「撤销」还在原来的位置 -->
    <div class="body">
      <p v-if="history && steps.length" class="left">{{ ui('从最近一步开始撤销，还有 {0} 步，最多保留 {1} 步', steps.length, history.limit) }}</p>
      <p v-if="failed" class="error" role="alert">{{ failed }}</p>
      <ol v-if="steps.length" class="steps">
        <li v-for="(s, i) in steps" :key="s.id" class="step" :class="{ next: i === 0 }">
          <div class="head">
            <span class="what">{{ s.what }}</span>
            <time class="time" :datetime="s.at">{{ timeText(s.at) }}</time>
            <button v-if="i === 0" type="button" class="undo" :aria-label="`${ui('撤销')} ${s.what}`" :disabled="busy" @click="undoStep(s.id)">{{ ui('撤销') }}</button>
          </div>
          <div v-if="s.names" class="who">
            <PersonAvatar :cover="s.to!.cover" :name="s.names[1]" />
            <span v-if="s.names[0]" class="name old">{{ s.names[0] }}</span>
            <svg v-if="s.names[0] && s.names[1]" class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            <span v-if="s.names[1]" class="name">{{ s.names[1] }}</span>
          </div>
          <div v-else-if="s.from.length || s.to" class="who">
            <span v-for="p in s.from.slice(0, SHOWN)" :key="p.id" class="person">
              <PersonAvatar :cover="p.cover" :name="p.name" />
              <span :class="p.name ? 'name' : 'sr-only'">{{ p.name ?? ui('未命名') }}</span>
            </span>
            <span v-if="s.from.length > SHOWN" class="n">+{{ s.from.length - SHOWN }}</span>
            <svg v-if="s.from.length && s.to" class="arrow" viewBox="0 0 24 24" role="img" :aria-label="ui('移到')"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            <span v-if="s.to" class="person">
              <PersonAvatar :cover="s.to.cover" :name="s.to.name" />
              <span :class="s.to.name ? 'name' : 'sr-only'">{{ s.to.name ?? ui('未命名') }}</span>
            </span>
          </div>
          <button v-if="s.faces" type="button" class="count" :aria-expanded="opened === s.id" @click="toggle(s.id)">
            {{ ui('{0} 张人脸', s.faces) }}<template v-if="s.photos !== s.faces"> · {{ ui('{0} 张照片', s.photos ?? 0) }}</template>
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2 4 4 4 4-4" /></svg>
          </button>
          <span v-else-if="s.photos" class="n">{{ ui('{0} 张照片', s.photos) }}</span>
          <span v-else-if="!s.from.length && !s.to" class="n">{{ ui('旧记录，没有详情') }}</span>
          <Transition name="fold">
            <div v-if="opened === s.id && faces" class="fold">
              <div class="fold-in">
                <ul class="faces">
                  <li v-for="f in faces.slice(0, limit)" :key="f.ref"><img :src="cropUrl(f.ref)" alt="" loading="lazy" decoding="async" /></li>
                </ul>
                <button v-if="faces.length > limit" type="button" class="count" @click="limit += PAGE">{{ ui('显示更多') }}</button>
                <p v-if="faces.length < s.faces!" class="n">{{ ui('{0} 张人脸已不在图库中', s.faces! - faces.length) }}</p>
              </div>
            </div>
          </Transition>
        </li>
      </ol>
      <p v-else-if="history" class="none">{{ ui('没有可撤销的操作') }}</p>
      <p v-else-if="error" class="none" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" @click="emit('close')">{{ ui('关闭') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { peopleStatus, usePeopleActions, usePeopleList, type Notify } from '../../composables/people'
import { isEnglish, ui } from '../../composables/uiText'
import { instantWallTime } from '../../utils/localDay'
import { cropUrl, fetchHistory, fetchHistoryFaces, type FaceItem, type HistoryItem } from '../../utils/peopleApi'
import DialogShell from '../album/DialogShell.vue'
import PersonAvatar from './PersonAvatar.vue'

/** 撤销历史：每次操作一行，写着当时涉及谁、动了几张脸；只有最近一步能撤 */
const props = defineProps<{ notify: Notify }>()
const emit = defineEmits<{ (e: 'close'): void }>()

// 失败写在这个窗口里；成功的提示换掉窗口下面那条旧的「撤销」
const failed = ref('')
const { busy, undo } = usePeopleActions((text, error) => {
  if (error) failed.value = text
  else props.notify(text)
})

const { data: history, error, load } = usePeopleList(fetchHistory)
onMounted(load)
const lastId = computed(() => peopleStatus.value?.lastOp?.id ?? 0)
watch(lastId, load)
/** 刚撤掉的一步不等清单读回来就去掉；「撤销」只会对着现在真正的最近一步 */
const steps = computed(() => (history.value?.items ?? []).filter((s) => s.id <= lastId.value).map((s) => ({
  ...s, what: whatText(s), from: s.detail?.from ?? [], to: s.detail?.to ?? null, names: s.detail?.names ?? null, faces: s.detail?.faces ?? null, photos: s.detail?.photos ?? null,
})))

async function undoStep(id: number) {
  failed.value = ''
  await undo(id)
}

function whatText({ kind, detail: d }: HistoryItem): string {
  const n = d?.from.length ?? 0
  switch (kind) {
    case 'split': return d && !n && d.to ? ui('设为新人物') : ui('拆成新人物')
    case 'assign': return d?.made ? ui('移到新人物') : d?.photos && !d.faces ? ui('添加人物') : ui('移动人脸')
    case 'reject': return d?.to ? ui('不是同一人') : ui('移出')
    case 'allow': return ui('取消排除')
    case 'rename': return !d?.names ? ui('改名') : !d.names[0] ? ui('添加名字') : !d.names[1] ? ui('去掉名字') : ui('改名')
    case 'merge': return n ? ui('合并 {0} 位人物', n + 1) : ui('合并人物')
    case 'unmerge': return ui('撤销合并')
    case 'hide': return n > 1 ? ui('隐藏 {0} 位人物', n) : ui('隐藏人物')
    case 'show': return n > 1 ? ui('取消隐藏 {0} 位人物', n) : ui('取消隐藏人物')
    case 'keep': return ui('保留人物')
    default: return ui('去掉人物')
  }
}

const thisYear = instantWallTime(new Date().toISOString())?.getUTCFullYear()
function timeText(at: string): string {
  const d = instantWallTime(at)
  if (!d) return ''
  const en = isEnglish.value
  return d.toLocaleString(en ? 'en-US' : 'zh-CN', {
    timeZone: 'UTC', ...(d.getUTCFullYear() === thisYear ? {} : { year: 'numeric' }), month: en ? 'short' : 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
}

// ---- 展开看这一步动了哪些脸 ----
const SHOWN = 6
const PAGE = 120
const limit = ref(PAGE)
const opened = ref<number | null>(null)
const faces = ref<FaceItem[] | null>(null)
async function toggle(id: number) {
  const open = opened.value !== id
  opened.value = open ? id : null
  if (!open) return
  faces.value = null
  limit.value = PAGE
  failed.value = ''
  try {
    const list = await fetchHistoryFaces(id)
    if (opened.value === id) faces.value = list
  } catch (e) {
    if (opened.value !== id) return
    opened.value = null
    failed.value = ui('读取失败：{0}', (e as Error).message)
  }
}
</script>

<style scoped>
.history-shell {
  --p-text: var(--ui-text-highlighted);
  --p-muted: var(--ui-text-muted);
  --p-line: var(--ui-border-accented);
  position: fixed;
  inset: 0;
  z-index: 1200;
  font-family: var(--font-kaiti);
}

.history-shell button {
  font-family: inherit;
}

.history-shell :deep(.ds-body) {
  display: flex;
  overflow: hidden;
  padding-right: 14px;
}

.body {
  flex: 1;
  min-width: 0;
  height: min(560px, 62vh);
  padding-right: 4px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.left {
  margin: 0 0 12px;
  color: var(--p-muted);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}

.steps {
  margin: 0;
  padding: 0;
  list-style: none;
}

.step {
  --avatar: 44px;
  padding: 9px 14px;
  border-radius: 12px;
}

/* 下一次撤销的就是这一步 */
.step.next {
  margin-bottom: 8px;
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 34px;
}

.what {
  color: var(--p-text);
  font-size: 17px;
}

.time,
.n,
.count {
  color: var(--p-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.time {
  margin-left: auto;
  white-space: nowrap;
}

.undo {
  flex: none;
  min-height: 34px;
  padding: 0 16px;
  border: 1px solid var(--sg-accent);
  border-radius: 8px;
  background: var(--sg-accent);
  color: #fffaf0;
  font-size: 15px;
  cursor: pointer;
}

html.dark .undo {
  color: #1a1610;
}

.undo:hover:not(:disabled) {
  filter: brightness(1.06);
}

.undo:disabled {
  opacity: 0.45;
  cursor: default;
}

.who {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  margin: 6px 0;
}

.person {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.name {
  min-width: 0;
  color: var(--p-text);
  font-size: 16px;
  overflow-wrap: anywhere;
}

.name.old {
  color: var(--p-muted);
}

.arrow {
  flex: none;
  width: 20px;
  height: 20px;
  fill: none;
  stroke: var(--p-muted);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.count {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  margin-left: -8px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  cursor: pointer;
}

.count:hover {
  color: var(--p-text);
}

.count svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  transition: transform 0.2s ease;
}

.count[aria-expanded='true'] svg {
  transform: rotate(180deg);
}

.fold {
  display: grid;
  grid-template-rows: 1fr;
}

.fold-in {
  min-height: 0;
  overflow: hidden;
}

.faces {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 6px;
  margin: 6px 0;
  padding: 0;
  list-style: none;
}

.faces li {
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: 8px;
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.faces img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.fold-in p {
  margin: 4px 0;
}

.fold-enter-active {
  transition: opacity 0.2s ease;
}

.fold-leave-active {
  transition: grid-template-rows 0.2s ease, opacity 0.2s ease;
}

.fold-enter-from {
  opacity: 0;
}

.fold-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}

.none {
  margin: 0;
  padding: 120px 0;
  color: var(--p-muted);
  font-size: 16px;
  text-align: center;
}

.error {
  margin: 0 0 12px;
  color: #b4472c;
  font-size: 15px;
}

html.dark .error {
  color: #e48a6c;
}

.undo:focus-visible,
.count:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

html[data-motion='low'] .count svg,
html[data-motion='low'] .fold-enter-active,
html[data-motion='low'] .fold-leave-active {
  transition: none;
}
</style>
