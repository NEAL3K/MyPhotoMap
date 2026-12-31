<template>
  <section class="pane">
    <p v-if="!person && error" class="empty" role="alert">{{ error }}</p>
    <template v-else-if="person">
      <!-- 整页时这几样放进顶上一条，窗口里单独一行 -->
      <header class="pane-head" :class="{ lifted: bar }">
        <Teleport :to="bar?.start" :disabled="!bar?.start">
          <div class="who">
            <PersonAvatar :cover="person.cover" :name="person.name" />
            <form v-if="naming" class="rename" @submit.prevent="saveName">
              <input ref="nameRef" v-model="draft" class="name-input" type="text" maxlength="40" :aria-label="ui('名字')" autocomplete="off" spellcheck="false"
                :disabled="busy" @keydown.esc="cancelName" />
              <button type="button" class="act-btn quiet" :disabled="busy" @click="naming = false">{{ ui('取消') }}</button>
              <button type="submit" class="act-btn primary" :disabled="busy || (!draft.trim() && !person.name)">{{ ui('保存') }}</button>
            </form>
            <template v-else>
              <h3 class="pane-title">
                <button type="button" class="name-btn" :class="{ blank: !person.name }" :aria-label="person.name ? `${person.name} ${ui('改名')}` : undefined" @click="startName">
                  {{ person.name ?? ui('添加名字') }}
                </button>
              </h3>
              <span class="muted">{{ ui('{0} 张', person.photoCount) }}</span>
            </template>
          </div>
        </Teleport>
        <Teleport :to="bar?.end" :disabled="!bar?.end">
          <div v-if="!naming" class="pane-end">
            <button v-if="others.length" type="button" class="act-btn" @click="openPick('merge')">{{ ui('合并人物') }}</button>
            <button type="button" class="act-btn" :disabled="busy" @click="hide">{{ person.hidden ? ui('取消隐藏') : ui('隐藏') }}</button>
          </div>
        </Teleport>
        <Teleport :to="bar?.center" :disabled="!bar?.center">
          <component :is="bar ? PageTabs : SegmentedControl" v-model="view" class="views" :aria-label="person.name ?? ui('未命名')" :options="views" />
        </Teleport>
      </header>

      <div ref="scrollRef" class="pane-scroll" @scroll.passive="keepScroll">
        <PhotoRows v-if="view === 'photos'" :rows="rows">
          <template #cell="{ cell }">
            <RowPhoto :cell="cell" :data-pid="cell.card.photo.id" :data-part="cell.part"
              :aria-label="`${ui('查看')} ${cell.card.photo.title ?? ''}`" @click="emit('view', cell.card.photo.id, person.photoIds)" />
          </template>
        </PhotoRows>
        <ul v-else-if="view === 'merged'" class="merged">
          <li v-for="m in person.merged" :key="m.id">
            <PersonAvatar :cover="m.cover" :name="m.name" />
            <span v-if="m.name">{{ m.name }}</span>
            <span class="muted">{{ ui('{0} 张', m.photoCount) }}</span>
            <button type="button" class="act-btn" :disabled="busy" @click="unmerge(m.id)">{{ ui('撤销合并') }}</button>
          </li>
        </ul>
        <FaceGrid v-else :key="view" v-model:selected="selected" :faces="faces" @open="emit('open', $event, faces)" />
        <p v-if="view === 'missed' && candidates.data.value && !faces.length" class="empty">{{ ui('没有相似的人脸') }}</p>
        <p v-else-if="view === 'missed' && candidates.error.value" class="empty" role="alert">{{ candidates.error.value }}</p>
      </div>

      <PhotoPeek v-if="bar && view === 'photos'" :host="rows.host.value" v-bind="rows.peek" />
      <div v-if="picked.length" class="pane-bar">
        <span class="muted">{{ ui('已选 {0} 张', picked.length) }}</span>
        <button type="button" class="act-btn quiet" @click="clear">{{ ui('取消选择') }}</button>
        <template v-if="view === 'missed'">
          <button type="button" class="act-btn" :disabled="busy" @click="reject">{{ ui('不是同一人') }}</button>
          <button type="button" class="act-btn primary" :disabled="busy" @click="accept">{{ ui('是同一人') }}</button>
        </template>
        <template v-else>
          <button type="button" class="act-btn" :disabled="busy" @click="remove">{{ ui('移出') }}</button>
          <button type="button" class="act-btn" :disabled="busy" @click="openPick('move')">{{ ui('移到…') }}</button>
          <!-- 全选了就是原来这一组，没有可拆的 -->
          <button v-if="picked.length < faces.length" type="button" class="act-btn primary" :disabled="busy" @click="split">{{ ui('拆成新人物') }}</button>
        </template>
      </div>
    </template>

    <PersonPick v-if="picking === 'move'" :title="ui('移到')" :people="others" :like="{ refs: picked }" create :busy="busy" :error="pickError" @pick="move" @close="picking = null" />
    <PersonPick v-else-if="picking === 'merge'" :title="ui('合并人物')" :people="others" :like="{ personId: id }" multi :busy="busy" @picks="merge" @close="picking = null" />
    <ConfirmDialog v-if="same" :title="ui('和已有的「{0}」是同一人？', same.name!)" :confirm-label="ui('合并')" :busy="busy" @confirm="mergeSame" @cancel="same = null">
      <div class="pair">
        <PersonAvatar :cover="person!.cover" :name="person!.name" />
        <PersonAvatar :cover="same.cover" :name="same.name" />
      </div>
    </ConfirmDialog>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { usePeopleActions, usePeopleList, withSkipped, type Notify } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import {
  assignFaces, fetchCandidates, fetchPerson, hidePeople, rejectFaces, renamePerson, unmergePerson,
  type Destination, type FaceItem, type PersonSummary,
} from '../../utils/peopleApi'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import PhotoRows from '../gallery/PhotoRows.vue'
import PhotoPeek from '../gallery/PhotoPeek.vue'
import RowPhoto from '../gallery/RowPhoto.vue'
import { useScrollRows } from '../gallery/useScrollRows'
import PageTabs from '../page/PageTabs.vue'
import SegmentedControl from '../settings/SegmentedControl.vue'
import FaceGrid from './FaceGrid.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonPick from './PersonPick.vue'
import { useKeptScroll } from './useKeptScroll'

/** 单个人物：把混进来的脸拆成新人物、移给别人，补回漏掉的，合并，看照片 */
const props = defineProps<{
  id: number
  people: PersonSummary[]
  notify: Notify
  /** 顶上一条里的三处位置；窗口里没有 */
  bar: { start: HTMLElement | null; center: HTMLElement | null; end: HTMLElement | null } | null
}>()
const emit = defineEmits<{
  /** 打开一张照片，在这些照片里翻页 */
  (e: 'view', photoId: string, ids: string[]): void
  (e: 'open', face: FaceItem, faces: FaceItem[]): void
  /** into 指明用谁的名字；不写由人物窗口决定 */
  (e: 'merge', ids: number[], into?: number): void
  /** 换成看另一个人 */
  (e: 'person', id: number): void
  /** 这个人已经没有了（脸都移走了、撤销了拆分、清除了人物） */
  (e: 'gone'): void
}>()
const { busy, run } = usePeopleActions(props.notify)

const detail = usePeopleList(() => fetchPerson(props.id))
const { data: person, error } = detail
watch([person, error, () => props.people], () => {
  // 已经合进别人的，转到合并后的人物
  if (person.value && person.value.id !== props.id) emit('person', person.value.id)
  else if (error.value && !props.people.some((p) => p.id === props.id)) emit('gone')
})
const others = computed(() => props.people.filter((p) => p.id !== props.id))
const store = usePhotosStore()
const photoById = computed(() => new Map(store.items.map((p) => [p.id, p])))

// ---- 人脸、照片、可能漏掉的、合并进来的 ----
type View = 'faces' | 'photos' | 'missed' | 'merged'
const views = computed(() => [
  { value: 'faces' as const, label: ui('人脸') },
  { value: 'photos' as const, label: ui('照片') },
  { value: 'missed' as const, label: ui('可能遗漏') },
  ...(person.value?.merged.length ? [{ value: 'merged' as const, label: ui('已合并') }] : []),
])
const view = ref<View>('faces')
const scrollRef = ref<HTMLElement | null>(null)
const keepScroll = useKeptScroll(scrollRef, () => view.value)
// 第一次切到「可能遗漏」才找
const wantMissed = ref(false)
const candidates = usePeopleList(() => (wantMissed.value ? fetchCandidates(props.id) : null))

const photos = computed(() => person.value?.photoIds.flatMap((p) => photoById.value.get(p) ?? []) ?? [])
const parts = computed(() => [{ key: 'all', cards: photos.value.map((photo) => ({ photo, seq: null })) }])
const rows = useScrollRows({ scroller: scrollRef, parts, target: 235, head: 0 })
const faces = computed(() => (view.value === 'missed' ? candidates.data.value ?? [] : view.value === 'faces' ? person.value?.faces ?? [] : []))
const selected = ref(new Set<string>())
const picked = computed(() => faces.value.map((f) => f.ref).filter((r) => selected.value.has(r)))
function clear(): boolean {
  const any = picked.value.length > 0
  selected.value = new Set()
  return any
}
defineExpose({ clear })

onMounted(detail.load)
watch(person, (p) => {
  if (view.value === 'merged' && !p?.merged.length) view.value = 'faces'
})
watch(view, (v) => {
  selected.value = new Set()
  if (v !== 'missed' || wantMissed.value) return
  wantMissed.value = true
  void candidates.load()
})

// ---- 整理选中的脸 ----
const picking = ref<'move' | 'merge' | null>(null)
const pickError = ref('')
function openPick(what: 'move' | 'merge') {
  pickError.value = ''
  picking.value = what
}
const reject = async () => { if (await run(() => rejectFaces(picked.value, props.id), ui('已排除 {0} 张', picked.value.length))) clear() }
const accept = async () => { if (await run(() => assignFaces(picked.value, { personId: props.id }), withSkipped(ui('已归入 {0} 张', picked.value.length)))) clear() }
const remove = async () => { if (await run(() => rejectFaces(picked.value, props.id), ui('已移出 {0} 张', picked.value.length))) clear() }
const split = async () => { if (await run(() => assignFaces(picked.value, { unnamed: true }), withSkipped(ui('已拆成新人物')))) clear() }
async function move(to: Destination) {
  const name = 'name' in to ? to.name : 'personId' in to ? others.value.find((p) => p.id === to.personId)?.name : null
  const done = withSkipped(name ? ui('已移到「{0}」', name) : ui('已移动'))
  if (!(await run(() => assignFaces(picked.value, to), done, { onError: text => { pickError.value = text } }))) return
  picking.value = null
  clear()
}

// ---- 整个人物 ----
const naming = ref(false)
const draft = ref('')
const nameRef = ref<HTMLInputElement | null>(null)
/** 写的名字已经有人用：问是不是同一人 */
const same = ref<PersonSummary | null>(null)
async function startName() {
  draft.value = person.value?.name ?? ''
  naming.value = true
  await nextTick()
  nameRef.value?.select()
  nameRef.value?.focus()
}
function cancelName(e: KeyboardEvent) {
  // 输入法收起候选框的 Esc 不算取消
  e.stopPropagation()
  if (!e.isComposing) naming.value = false
}
async function saveName() {
  const text = draft.value.trim()
  if (text === (person.value?.name ?? '')) {
    naming.value = false
    return
  }
  same.value = others.value.find((p) => p.name && p.name.toLowerCase() === text.toLowerCase()) ?? null
  if (same.value) return
  if (await run(() => renamePerson(props.id, text), text ? ui('已改名') : ui('已去掉名字'))) naming.value = false
}
function mergeSame() {
  const into = same.value!.id
  same.value = null
  naming.value = false
  emit('merge', [props.id, into], into)
}
function merge(ids: number[]) {
  picking.value = null
  emit('merge', [props.id, ...ids])
}
const hide = () => run(() => hidePeople([props.id], !person.value!.hidden), person.value!.hidden ? ui('已取消隐藏') : ui('已隐藏'), { showUndo: false })
const unmerge = (id: number) => run(() => unmergePerson(id), ui('已撤销合并'), { showUndo: false })
</script>

<style scoped src="./people-pane.css"></style>
<style scoped>
.pane-head {
  --avatar: 56px;
  min-height: 56px;
}

.pane-head.lifted {
  display: none;
}

.who {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.pane-title {
  margin-left: -8px;
}

/* 在顶上一条里 */
.page-bar .who {
  --avatar: 40px;
}

.page-bar .who .pane-title {
  font-size: calc(var(--pf-main, 18px) * 1.1);
}

.page-bar .views {
  --tab-w: 0;
}

.lifted + .pane-scroll {
  padding-top: 16px;
}

.page-bar .pane-end {
  flex: none;
  margin: 0 14px 0 0;
}

.name-btn {
  display: block;
  max-width: 100%;
  min-height: 32px;
  padding: 2px 8px;
  overflow: hidden;
  border: 0;
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: text;
}

.name-btn.blank {
  color: var(--ui-text-muted);
}

.name-btn:hover {
  background: var(--ui-bg-accented);
}

.rename {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.name-input {
  box-sizing: border-box;
  width: min(320px, 100%);
  min-width: 0;
  height: 40px;
  margin-left: -11px;
  padding: 0 10px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-title);
}

.name-input:focus {
  outline: none;
  border-color: var(--sg-accent);
}

/* 窗口里切换在第二行 */
.pane-head::after {
  content: '';
  order: 1;
  width: 100%;
  margin-top: -4px;
}

.pane-head > .views {
  order: 2;
}

.merged {
  --avatar: 56px;
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.merged li {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 68px;
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-name);
}

.merged .act-btn {
  margin-left: auto;
}

.name-btn:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.pair {
  --avatar: 84px;
  display: flex;
  justify-content: center;
  gap: 18px;
  padding: 8px 0;
}
</style>
