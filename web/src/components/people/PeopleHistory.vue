<template>
  <DialogShell :title="ui('操作历史')" :width="600" class="history-shell" initial-focus=".ds-foot .ds-btn" @close="emit('close')">
    <div class="body">
      <!-- 不随清单滚动：连着撤几步时按钮一直在原处 -->
      <div v-if="history?.total" class="undo-bar">
        <span class="n">{{ ui('可撤销 {0} 步，最多 {1} 步', history.steps, history.limit) }}</span>
        <button v-if="history.redo" type="button" class="act" :disabled="locked" @click="act(() => redo(history!.redo!.id, history!.head))">{{ redoText(history.redo.ops) }}</button>
        <button v-if="history.undo" type="button" class="act primary" :disabled="locked" @click="act(() => undo(history!.undo!.id, history!.head))">{{ undoText([history.undo]) }}</button>
      </div>
      <p v-if="failed" class="error" role="alert">{{ failed }}</p>
      <div ref="listRef" class="list">
        <ol v-if="history?.items.length" class="steps">
          <li v-for="s in history.items" :key="s.id" :data-op="s.id" class="step" :class="{ next: s.id === history.undo?.id, undone: s.undone, found: s.id === found, can: canOpen(s) }" @click="onRow(s, $event)">
            <div class="head">
              <component :is="canOpen(s) ? 'button' : 'span'" class="what" :type="canOpen(s) ? 'button' : undefined" :aria-expanded="canOpen(s) ? opened === s.id : undefined" :tabindex="canOpen(s) ? undefined : -1">{{ titleOf(s) }}</component>
              <button v-if="stateOf(s)" type="button" class="link state" @click="locate(stateOf(s)!.id)">{{ stateOf(s)!.text }}</button>
              <time class="time" :datetime="s.at">{{ timeText(s.at) }}</time>
              <svg v-if="canOpen(s)" class="chevron" :class="{ up: opened === s.id }" viewBox="0 0 12 12" aria-hidden="true"><path d="m2 4 4 4 4-4" /></svg>
            </div>
            <HistoryWho :op="s" />
            <span v-if="countOf(s)" class="n count">{{ countOf(s) }}</span>
            <ul v-if="s.ops.length" class="links">
              <li v-for="op in opened === s.id ? s.ops : s.ops.slice(0, LINKS)" :key="op.id">
                <button type="button" class="link op" @click="locate(op.id)"><span>{{ whatText(op) }}</span><HistoryWho :op="op" /></button>
              </li>
            </ul>
            <span v-if="s.ops.length > LINKS && opened !== s.id" class="n">+{{ s.ops.length - LINKS }}</span>
            <Transition name="fold">
              <div v-if="opened === s.id && (faces || !s.detail?.faces)" class="fold">
                <div class="fold-in">
                  <template v-if="faces">
                    <ul class="faces">
                      <li v-for="f in faces.slice(0, limit)" :key="f.ref"><img :src="cropUrl(f.ref)" alt="" loading="lazy" decoding="async" /></li>
                    </ul>
                    <button v-if="faces.length > limit" type="button" class="link" @click="limit += PAGE">{{ ui('显示更多') }}</button>
                    <p v-if="faces.length < s.detail!.faces!" class="n">{{ ui('{0} 张人脸已不在图库中', s.detail!.faces! - faces.length) }}</p>
                  </template>
                  <ul v-if="s.acts.length > 1" class="links">
                    <li v-for="a in s.acts" :key="a.id"><button type="button" class="link op" @click="locate(a.id)"><span>{{ actText(a.kind) }}</span><time class="time">{{ timeText(a.at) }}</time></button></li>
                  </ul>
                  <button v-if="s.back" type="button" class="act" :disabled="locked" @click="openReturn(s.id)">{{ ui('回到此操作之后') }}</button>
                </div>
              </div>
            </Transition>
          </li>
        </ol>
        <button v-if="history && history.items.length < history.total" type="button" class="link" @click="showMore">{{ ui('显示更多') }}</button>
        <p v-if="history && !history.total" class="none">{{ ui('没有操作记录') }}</p>
        <p v-else-if="!history && error" class="none" role="alert">{{ error }}</p>
      </div>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" @click="emit('close')">{{ ui('关闭') }}</button>
    </template>
  </DialogShell>
  <ReturnDialog v-if="preview" :preview="preview" :busy="busy" :error="returnError" @confirm="runReturn" @close="preview = null" />
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { peopleStatus, usePeopleActions, usePeopleList, type Notify } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { cropUrl, fetchHistory, fetchHistoryFaces, fetchReturn, type FaceItem, type HistoryItem, type ReturnPreview } from '../../utils/peopleApi'
import DialogShell from '../album/DialogShell.vue'
import HistoryWho from './HistoryWho.vue'
import ReturnDialog from './ReturnDialog.vue'
import { redoText, timeText, undoText, whatText } from './historyText'

/** 操作历史：每次操作一条，写着当时涉及谁、动了几张脸；撤销和重做也各是一条，和原来那条互相能找到 */
const props = defineProps<{ notify: Notify }>()
const emit = defineEmits<{ (e: 'close'): void }>()

// 失败写在这个窗口里；成功的提示换掉窗口下面那条旧的「撤销」
const failed = ref('')
const { busy, undo, redo, returnTo } = usePeopleActions((text, error, action) => {
  if (error) failed.value = text
  else props.notify(text, false, action)
})

/** 列到多早：条数，或者一直到要找的那一条 */
const size = ref(100)
let reach: number | undefined
const { data: history, error, load } = usePeopleList(() => fetchHistory(size.value, reach))
onMounted(load)
watch(() => peopleStatus.value?.head, load)
/** 清单还没跟上最新的状态时不能点，免得撤错 */
const locked = computed(() => busy.value || history.value?.head !== peopleStatus.value?.head)
function showMore() {
  size.value = history.value!.items.length + 100
  void load()
}

function act(work: () => Promise<boolean>) {
  failed.value = ''
  void work()
}

// ---- 每一条写什么 ----
const LINKS = 3
const isTravel = (s: HistoryItem) => s.kind === 'undo' || s.kind === 'redo'
const actText = (kind: string) => (kind === 'undo' ? ui('撤销') : kind === 'redo' ? ui('重做') : ui('撤销合并'))
function titleOf(s: HistoryItem): string {
  if (!isTravel(s)) return whatText(s)
  if (s.ops.length < 2) return actText(s.kind)
  return s.kind === 'undo' ? undoText(s.ops) : redoText(s.ops)
}
function countOf(s: HistoryItem): string {
  const d = s.detail
  if (isTravel(s)) return ''
  if (!d || (!d.from.length && !d.to && !d.photos)) return ui('旧记录，没有详情')
  return [d.faces && ui('{0} 张人脸', d.faces), d.photos && d.photos !== d.faces && ui('{0} 张照片', d.photos)].filter(Boolean).join(' · ')
}
/** 现在怎样，点了去看是哪一次撤销、重做或撤销合并 */
function stateOf(s: HistoryItem): { id: number; text: string } | null {
  const last = s.acts.find((a) => a.kind !== 'unmerge')
  if (s.undone) return { id: last!.id, text: ui('已撤销') }
  const apart = s.acts.filter((a) => a.kind === 'unmerge' && !a.undone)
  if (apart.length) return { id: apart[0].id, text: apart.length < s.detail!.from.length ? ui('已撤销合并 {0} 位', apart.length) : ui('已撤销合并') }
  return last ? { id: last.id, text: ui('已重做') } : null
}

// ---- 展开 ----
const canOpen = (s: HistoryItem) => !!s.detail?.faces || s.back || s.acts.length > 1 || s.ops.length > LINKS
const PAGE = 120
const limit = ref(PAGE)
const opened = ref<number | null>(null)
const faces = ref<FaceItem[] | null>(null)
function onRow(s: HistoryItem, e: MouseEvent) {
  // 链接、按钮各做各的；展开的内容里点空白也不收起
  if (!canOpen(s) || (e.target as Element).closest('.link, .act, .fold')) return
  void toggle(s)
}
async function toggle({ id, detail }: HistoryItem) {
  const open = opened.value !== id
  opened.value = open ? id : null
  faces.value = null
  limit.value = PAGE
  failed.value = ''
  if (!open || !detail?.faces) return
  try {
    const list = await fetchHistoryFaces(id)
    if (opened.value === id) faces.value = list
  } catch (e) {
    if (opened.value !== id) return
    opened.value = null
    failed.value = ui('读取失败：{0}', (e as Error).message)
  }
}

// ---- 找到对应的那一条 ----
const listRef = ref<HTMLElement | null>(null)
const found = ref<number | null>(null)
let timer = 0
async function locate(id: number) {
  const row = () => listRef.value?.querySelector<HTMLElement>(`[data-op="${id}"]`)
  if (!row()) {
    reach = id
    await load()
    await nextTick()
  }
  const el = row()
  if (!el) return
  found.value = id
  clearTimeout(timer)
  timer = window.setTimeout(() => { found.value = null }, 2600)
  el.scrollIntoView({ block: 'center', behavior: document.documentElement.dataset.motion === 'low' ? 'auto' : 'smooth' })
  el.querySelector<HTMLElement>('.what')?.focus({ preventScroll: true })
}
onUnmounted(() => clearTimeout(timer))

// ---- 回到某一条之后 ----
const preview = ref<ReturnPreview | null>(null)
const returnError = ref('')
async function openReturn(id: number) {
  failed.value = ''
  returnError.value = ''
  try {
    preview.value = await fetchReturn(id)
  } catch (e) {
    failed.value = (e as Error).message
  }
}
async function runReturn() {
  const { keep, head } = preview.value!
  returnError.value = ''
  if (await returnTo(keep.id, head, (text) => { returnError.value = text })) preview.value = null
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
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  height: min(560px, 62vh);
}

.undo-bar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-height: 34px;
  padding: 0 18px 12px 0;
}

.undo-bar .n {
  margin-right: auto;
  font-size: var(--pf-sub, 15px);
}

.list {
  flex: 1;
  min-height: 0;
  padding: 2px 4px 2px 2px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.steps {
  margin: 0;
  padding: 0;
  list-style: none;
}

.step {
  --avatar: 44px;
  display: grid;
  gap: 6px;
  padding: 9px 14px;
  border-radius: 12px;
  font-size: var(--pf-main, 16px);
  transition: box-shadow 0.3s ease;
}

.step.can {
  cursor: pointer;
}

.step.can:hover {
  background: color-mix(in srgb, var(--p-text) 4%, transparent);
}

/* 下一次撤销的就是这一步 */
.step.next {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.step.found {
  box-shadow: 0 0 0 2px var(--sg-accent);
}

.step.undone .what {
  color: var(--p-muted);
}

.step.undone > .who,
.step.undone .faces {
  opacity: 0.55;
}

.head {
  display: flex;
  align-items: center;
  gap: 6px 12px;
  min-height: 30px;
}

.what {
  padding: 0;
  border: 0;
  background: none;
  color: var(--p-text);
  font-size: var(--pf-main, 17px);
  text-align: left;
  cursor: inherit;
}

.time,
.n,
.link {
  color: var(--p-muted);
  font-size: var(--pf-sub, 14px);
  font-variant-numeric: tabular-nums;
}

.time {
  margin-left: auto;
  white-space: nowrap;
}

.act {
  flex: none;
  justify-self: start;
  min-height: 34px;
  max-width: 100%;
  padding: 0 14px;
  border: 1px solid var(--p-line);
  border-radius: 8px;
  background: none;
  color: var(--p-text);
  font-size: var(--pf-sub, 15px);
  cursor: pointer;
}

.act:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.act.primary {
  border-color: var(--sg-accent);
  background: var(--sg-accent);
  color: #fffaf0;
}

html.dark .act.primary {
  color: #1a1610;
}

.act.primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.act:disabled {
  opacity: 0.45;
  cursor: default;
}

.link {
  min-height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  cursor: pointer;
}

.link:hover {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
  color: var(--p-text);
}

.state {
  flex: none;
  color: var(--sg-accent);
}

.links {
  display: grid;
  justify-items: start;
  gap: 2px;
  margin: 0 0 0 -8px;
  padding: 0;
  list-style: none;
}

.link.op {
  --avatar: 28px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 4px 8px;
  font-size: var(--pf-sub, 15px);
  text-align: left;
}

.link.op .time {
  margin-left: 0;
}

.chevron {
  flex: none;
  width: 12px;
  height: 12px;
  fill: none;
  stroke: var(--p-muted);
  stroke-width: 1.5;
  transition: transform 0.2s ease;
}

.chevron.up {
  transform: rotate(180deg);
}

.fold {
  display: grid;
  grid-template-rows: 1fr;
}

.fold-in {
  display: grid;
  gap: 8px;
  min-height: 0;
  padding: 2px;
  overflow: hidden;
}

.faces {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 6px;
  margin: 0;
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
  margin: 0;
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
  font-size: var(--pf-main, 16px);
  text-align: center;
}

.error {
  margin: 0 0 12px;
  color: #b4472c;
  font-size: var(--pf-sub, 15px);
}

html.dark .error {
  color: #e48a6c;
}

.act:focus-visible,
.link:focus-visible,
.what:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

@media (max-width: 480px) {
  .head {
    flex-wrap: wrap;
  }
}

html[data-motion='low'] .step,
html[data-motion='low'] .chevron,
html[data-motion='low'] .fold-enter-active,
html[data-motion='low'] .fold-leave-active {
  transition: none;
}
</style>
