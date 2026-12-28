<template>
  <section class="pane">
    <p v-if="!person && error" class="empty" role="alert">{{ error }}</p>
    <template v-else-if="person">
      <header class="pane-head">
        <PersonAvatar :cover="person.cover" :name="person.name" />
        <h3 class="pane-title">{{ person.name }}</h3>
        <span class="muted">{{ ui('{0} 张', person.photoCount) }}</span>
        <div class="pane-end">
          <button type="button" class="act-btn" @click="openPick('rename')">{{ ui('改名') }}</button>
          <button v-if="others.length" type="button" class="act-btn" @click="openPick('merge')">{{ ui('合并人物') }}</button>
        </div>
        <div class="views">
          <SegmentedControl v-model="view" :aria-label="person.name" :options="views" />
        </div>
      </header>

      <div ref="scrollRef" class="pane-scroll" @scroll.passive="keepScroll">
        <ul v-if="person.merged.length" class="merged">
          <li v-for="m in person.merged" :key="m.id">
            <span>{{ ui('「{0}」已合入', m.name) }}</span>
            <button type="button" class="act-btn" :disabled="busy" @click="startUnmerge(m)">{{ ui('撤销合并') }}</button>
          </li>
        </ul>

        <ul v-if="view === 'photos'" class="photos">
          <li v-for="p in photos" :key="p.id">
            <button type="button" class="photo" :aria-label="`${ui('查看')} ${p.title ?? ''}`" @click="emit('view', p.id, person.photoIds)">
              <img :src="p.thumbnailUrl" alt="" loading="lazy" decoding="async" />
            </button>
          </li>
        </ul>
        <FaceGrid v-else :key="view" v-model:selected="selected" :faces="faces" @open="emit('open', $event, faces)" />
        <p v-if="view === 'missed' && candidates.data.value && !faces.length" class="empty">{{ ui('没有相似的人脸') }}</p>
      </div>

      <footer v-if="view !== 'photos' && faces.length" class="pane-bar">
        <template v-if="picked.length">
          <span class="muted">{{ ui('已选 {0} 张', picked.length) }}</span>
          <button type="button" class="act-btn quiet" @click="selected = new Set()">{{ ui('取消选择') }}</button>
          <button type="button" class="act-btn" :disabled="busy" @click="reject">{{ ui('不是「{0}」', person.name) }}</button>
          <button v-if="view === 'missed'" type="button" class="act-btn primary" :disabled="busy" @click="confirm">{{ ui('是「{0}」', person.name) }}</button>
          <template v-else>
            <button type="button" class="act-btn" :disabled="busy" @click="split">{{ ui('另分一组') }}</button>
            <button type="button" class="act-btn primary" :disabled="busy" @click="openPick('move')">{{ ui('改为…') }}</button>
          </template>
        </template>
        <!-- 高度和有按钮时一样，选中第一张时内容不跳 -->
        <span v-else class="muted idle">{{ view === 'missed' ? ui('选中是「{0}」的', person.name) : ui('有认错的，先选中') }}</span>
      </footer>
    </template>

    <PersonPick v-if="picking === 'rename'" :title="ui('改名')" :people="[]" create :initial="person!.name" :confirm-label="ui('保存')" :busy="busy" :error="pickError" @pick="onRename" @close="picking = null" />
    <PersonPick v-else-if="picking === 'move'" :title="ui('改为')" :people="others" create :busy="busy" :error="pickError" @pick="onMove" @close="picking = null" />
    <PersonPick v-else-if="picking === 'merge'" :title="ui('「{0}」合入谁？', person!.name)" :people="others" @pick="onMergePick" @close="picking = null" />
    <ConfirmDialog v-if="into" :title="ui('把「{0}」合入「{1}」？', person!.name, into.name)" :confirm-label="ui('合并')" :busy="busy" :error="pickError" @confirm="merge" @cancel="into = null">
      <div class="pair">
        <PersonAvatar :cover="person!.cover" :name="person!.name" />
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        <PersonAvatar :cover="into.cover" :name="into.name" />
      </div>
    </ConfirmDialog>
    <!-- 合并之后才确认的脸，不知道原本是哪个人的 -->
    <DialogShell v-if="splitting" :title="ui('撤销合并')" :width="460" :busy="busy" class="unmerge" @close="splitting = null">
      <p>{{ ui('合并后确认的 {0} 张还不确定属于谁。', splitting.unsure) }}</p>
      <p v-if="pickError" class="error" role="alert">{{ pickError }}</p>
      <template #footer>
        <button type="button" class="ds-btn" :disabled="busy" @click="splitting = null">{{ ui('取消') }}</button>
        <button type="button" class="ds-btn" :disabled="busy" @click="unmerge(splitting, false)">{{ ui('留给「{0}」', person!.name) }}</button>
        <button type="button" class="ds-btn primary" :disabled="busy" @click="unmerge(splitting, true)">{{ ui('退回待确认') }}</button>
      </template>
    </DialogShell>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onDeactivated, onMounted, ref, watch } from 'vue'
import { peopleBusy as busy, releasePeople, usePeopleList } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import {
  assignFaces, fetchCandidates, fetchPerson, mergePeople, rejectFaces, renamePerson, unmergePerson,
  type FaceItem, type MergedPerson, type OpResult, type PersonSummary,
} from '../../utils/peopleApi'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import DialogShell from '../album/DialogShell.vue'
import SegmentedControl from '../settings/SegmentedControl.vue'
import FaceGrid from './FaceGrid.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonPick from './PersonPick.vue'
import { useKeptScroll } from './useKeptScroll'

/** 单个人物：看照片、改正认错的脸、补回漏掉的、合并 */
const props = defineProps<{ id: number; people: PersonSummary[] }>()
const emit = defineEmits<{
  /** 打开一张照片，在这些照片里翻页 */
  (e: 'view', photoId: string, ids: string[]): void
  (e: 'open', face: FaceItem, faces: FaceItem[]): void
  (e: 'notice', text: string, error?: boolean, opId?: number): void
  /** 换成看另一个人 */
  (e: 'person', id: number): void
  /** 这个人已经没有了（撤销了命名、清除了人物） */
  (e: 'gone'): void
}>()

const detail = usePeopleList(() => fetchPerson(props.id))
const { data: person, error } = detail
// 切去看别的以后这一份还留着，也会跟着更新；只有正看着它时才换到别处
const active = ref(true)
onActivated(() => { active.value = true })
onDeactivated(() => { active.value = false })
watch([active, person, error, () => props.people], () => {
  if (!active.value) return
  // 已经合进别人的，转到合并后的人物
  if (person.value && person.value.id !== props.id) emit('person', person.value.id)
  else if (error.value && !props.people.some((p) => p.id === props.id)) emit('gone')
})
const others = computed(() => props.people.filter((p) => p.id !== person.value?.id))
const store = usePhotosStore()
const photoById = computed(() => new Map(store.items.map((p) => [p.id, p])))

// ---- 照片、人脸、可能漏掉的 ----
const views = computed(() => [
  { value: 'photos' as const, label: ui('照片') },
  { value: 'faces' as const, label: ui('人脸') },
  { value: 'missed' as const, label: ui('可能遗漏') },
])
const view = ref<'photos' | 'faces' | 'missed'>('photos')
const scrollRef = ref<HTMLElement | null>(null)
const keepScroll = useKeptScroll(scrollRef, () => view.value)
// 第一次切到「可能遗漏」才找
const wantMissed = ref(false)
const candidates = usePeopleList(() => (wantMissed.value ? fetchCandidates(props.id) : null))

const photos = computed(() => person.value?.photoIds.flatMap((p) => photoById.value.get(p) ?? []) ?? [])
const faces = computed(() => (view.value === 'missed' ? candidates.data.value ?? [] : person.value?.faces ?? []))
const selected = ref(new Set<string>())
const picked = computed(() => faces.value.map((f) => f.ref).filter((r) => selected.value.has(r)))

onMounted(detail.load)
watch(view, (v) => {
  selected.value = new Set()
  if (v !== 'missed' || wantMissed.value) return
  wantMissed.value = true
  void candidates.load()
})

// ---- 操作 ----
const picking = ref<'rename' | 'move' | 'merge' | null>(null)
const pickError = ref('')
const into = ref<PersonSummary | null>(null)
const splitting = ref<MergedPerson | null>(null)

function openPick(what: 'rename' | 'move' | 'merge') {
  pickError.value = ''
  picking.value = what
}

async function act(work: () => Promise<OpResult>, done: string): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  pickError.value = ''
  try {
    const r = await work()
    selected.value = new Set()
    picking.value = into.value = splitting.value = null
    emit('notice', done, false, r.opId)
    return true
  } catch (e) {
    if (picking.value || into.value || splitting.value) pickError.value = (e as Error).message
    else emit('notice', (e as Error).message, true)
    return false
  } finally {
    void releasePeople()
  }
}

const reject = () => act(() => rejectFaces(picked.value, props.id), ui('已记住「不是{0}」', person.value!.name))
const confirm = () => act(() => assignFaces(picked.value, { personId: props.id }), ui('已确认「{0}」', person.value!.name))
const split = () => act(() => assignFaces(picked.value, { unnamed: true }), ui('已另分一组'))

type Pick = { personId: number } | { name: string }
function onMove(to: Pick) {
  const name = 'name' in to ? to.name : others.value.find((p) => p.id === to.personId)?.name ?? ''
  void act(() => assignFaces(picked.value, to), ui('已改为「{0}」', name))
}
function onRename(to: Pick) {
  if (!('name' in to)) return
  if (to.name === person.value!.name) picking.value = null
  else void act(() => renamePerson(props.id, to.name), ui('已改名'))
}
function onMergePick(to: Pick) {
  picking.value = null
  pickError.value = ''
  into.value = 'personId' in to ? others.value.find((p) => p.id === to.personId) ?? null : null
}
async function merge() {
  const target = into.value!
  const name = person.value!.name
  if (await act(() => mergePeople(props.id, target.id), ui('「{0}」已合入「{1}」', name, target.name))) emit('person', target.id)
}

function startUnmerge(m: MergedPerson) {
  pickError.value = ''
  if (m.unsure) splitting.value = m
  else void unmerge(m, false)
}
const unmerge = (m: MergedPerson, back: boolean) => act(() => unmergePerson(m.id, back), ui('已撤销合并'))
</script>

<style scoped src="./people-pane.css"></style>
<style scoped>
.pane-head {
  --avatar: 48px;
}

.views {
  width: 100%;
  margin-top: 4px;
}

.idle {
  line-height: 30px;
}

.merged {
  margin: 0 0 14px;
  padding: 0;
  list-style: none;
}

.merged li {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
}

.photos {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.photo {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 2;
  padding: 0;
  overflow: hidden;
  border: none;
  border-radius: 10px;
  background: var(--ui-bg-accented);
  cursor: pointer;
}

.photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.photo:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.pair {
  --avatar: 72px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  padding: 8px 0;
}

.pair svg {
  width: 24px;
  height: 24px;
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.unmerge {
  --p-text: var(--ui-text-highlighted);
  --p-muted: var(--ui-text-muted);
  --p-line: var(--ui-border-accented);
  position: fixed;
  inset: 0;
  z-index: 1200;
}

.unmerge p {
  margin: 0;
  font-size: 16px;
}

.unmerge .ds-btn {
  font-family: var(--font-kaiti);
}

.unmerge .error {
  margin-top: 10px;
  color: #b4472c;
}

@media (max-width: 760px) {
  .photos {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
}
</style>
