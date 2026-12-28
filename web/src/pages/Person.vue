<template>
  <div class="people-page gallery-theme">
    <PageTopBar :title="person?.name ?? ui('人物')" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />
    <div class="sky-band-stars" aria-hidden="true"></div>
    <main>
      <header class="head">
        <button type="button" class="icon-btn back" :aria-label="ui('返回人物')" @click="leave">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <template v-if="person">
          <PersonAvatar :cover="person.cover" :name="person.name" />
          <h1>{{ person.name }}</h1>
          <span class="count">{{ ui('{0} 张', person.photoCount) }}</span>
          <div class="head-end">
            <button v-if="status?.lastOp" type="button" class="icon-btn" v-tooltip.bottom="undoTip" :aria-label="undoTip" :disabled="busy" @click="undo(status.lastOp.id)">
              <UndoIcon />
            </button>
            <button type="button" class="btn" @click="openPick('rename')">{{ ui('改名') }}</button>
            <button v-if="others.length" type="button" class="btn" @click="openPick('merge')">{{ ui('合并人物') }}</button>
          </div>
        </template>
      </header>

      <p v-if="!person && error" class="empty" role="alert">{{ error }}</p>

      <template v-else-if="person">
        <ul v-if="person.merged.length" class="merged">
          <li v-for="m in person.merged" :key="m.id">
            <span>{{ ui('「{0}」已合入', m.name) }}</span>
            <button type="button" class="btn" :disabled="busy" @click="startUnmerge(m)">{{ ui('撤销合并') }}</button>
          </li>
        </ul>

        <div class="tabs" role="tablist" :aria-label="person.name">
          <button v-for="v in views" :key="v.value" type="button" role="tab" class="tab" :aria-selected="view === v.value" @click="setView(v.value)">{{ v.label }}</button>
        </div>

        <ul v-if="view === 'photos'" class="photos">
          <li v-for="p in photos" :key="p.id">
            <button type="button" class="photo" :aria-label="`${ui('查看')} ${p.title ?? ''}`" @click="openIn(p.id, person.photoIds)">
              <img :src="p.thumbnailUrl" alt="" loading="lazy" decoding="async" />
            </button>
          </li>
        </ul>

        <template v-else>
          <FaceGrid :key="view" v-model:selected="selected" :faces="faces" @open="openPhoto($event, faces)" />
          <p v-if="view === 'missed' && candidates.data.value && !faces.length" class="empty">{{ ui('没有相似的人脸') }}</p>
          <div v-if="faces.length && (picked.length || view === 'missed')" class="act-bar">
            <template v-if="picked.length">
              <span class="hint">{{ ui('已选 {0} 张', picked.length) }}</span>
              <button type="button" class="btn" @click="selected = new Set()">{{ ui('取消选择') }}</button>
              <button type="button" class="btn" :disabled="busy" @click="reject">{{ ui('不是「{0}」', person.name) }}</button>
              <button v-if="view === 'missed'" type="button" class="btn primary" :disabled="busy" @click="confirm">{{ ui('是「{0}」', person.name) }}</button>
              <template v-else>
                <button type="button" class="btn" :disabled="busy" @click="split">{{ ui('另分一组') }}</button>
                <button type="button" class="btn primary" :disabled="busy" @click="openPick('move')">{{ ui('改为…') }}</button>
              </template>
            </template>
            <span v-else class="hint">{{ ui('选中是「{0}」的', person.name) }}</span>
          </div>
        </template>
      </template>
    </main>

    <PhotoViewer v-model:photo-id="viewer.id" :photos="viewerPhotos" :face-ref="viewer.ref" />

    <div class="confirm-host">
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
    </div>
    <AlbumToast :notice="notice" variant="album" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTopBar from '../components/PageTopBar.vue'
import AlbumToast from '../components/album/AlbumToast.vue'
import ConfirmDialog from '../components/album/ConfirmDialog.vue'
import DialogShell from '../components/album/DialogShell.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import FaceGrid from '../components/people/FaceGrid.vue'
import PersonAvatar from '../components/people/PersonAvatar.vue'
import PersonPick from '../components/people/PersonPick.vue'
import { usePeoplePage } from '../components/people/usePeoplePage'
import UndoIcon from '../components/trash/UndoIcon.vue'
import { releasePeople, usePeopleList } from '../composables/people'
import { ui } from '../composables/uiText'
import {
  assignFaces, fetchCandidates, fetchPeople, fetchPerson, mergePeople, rejectFaces, renamePerson, unmergePerson,
  type MergedPerson, type OpResult, type PersonSummary,
} from '../utils/peopleApi'

/** 单个人物：看照片、改正认错的脸、补回漏掉的、合并 */
const router = useRouter()
const route = useRoute()
const id = computed(() => Number(route.params.id))
const { mapTheme, status, notice, notify, busy, undo, undoTip, photoById, viewer, viewerPhotos, openIn, openPhoto, onNotice } = usePeoplePage({
  escape: () => leave(),
  blocked: () => !!picking.value || !!into.value || !!splitting.value,
})

const detail = usePeopleList(() => (id.value ? fetchPerson(id.value) : null), (p) => {
  // 已经合进别人的，转到合并后的人物
  if (p.id !== id.value) void router.replace({ path: `/gallery/people/${p.id}`, query: route.query })
})
const { data: person, error } = detail
const people = usePeopleList(fetchPeople)
const others = computed(() => (people.data.value ?? []).filter((p) => p.id !== person.value?.id))
const candidates = usePeopleList(() => (view.value === 'missed' && id.value ? fetchCandidates(id.value) : null))

// ---- 照片、人脸、可能漏掉的 ----
const views = computed(() => [
  { value: 'photos' as const, label: ui('照片') },
  { value: 'faces' as const, label: ui('人脸') },
  { value: 'missed' as const, label: ui('可能遗漏') },
])
type View = 'photos' | 'faces' | 'missed'
const view = computed<View>(() => (route.query.view === 'faces' || route.query.view === 'missed' ? route.query.view : 'photos'))
const setView = (v: View) => void router.replace({ query: v === 'photos' ? {} : { view: v } })

const photos = computed(() => person.value?.photoIds.flatMap((p) => photoById.value.get(p) ?? []) ?? [])
const faces = computed(() => (view.value === 'missed' ? candidates.data.value ?? [] : person.value?.faces ?? []))
const selected = ref(new Set<string>())
const picked = computed(() => faces.value.map((f) => f.ref).filter((r) => selected.value.has(r)))

onMounted(() => {
  void detail.load()
  void people.load()
  void candidates.load()
})
watch(id, () => void detail.load())
watch([view, id], () => {
  selected.value = new Set()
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
    onNotice(done, false, r.opId)
    return true
  } catch (e) {
    if (picking.value || into.value || splitting.value) pickError.value = (e as Error).message
    else notify((e as Error).message, true)
    return false
  } finally {
    void releasePeople()
  }
}

const reject = () => act(() => rejectFaces(picked.value, id.value), ui('已记住「不是{0}」', person.value!.name))
const confirm = () => act(() => assignFaces(picked.value, { personId: id.value }), ui('已确认「{0}」', person.value!.name))
const split = () => act(() => assignFaces(picked.value, { unnamed: true }), ui('已另分一组'))

type Pick = { personId: number } | { name: string }
function onMove(to: Pick) {
  const name = 'name' in to ? to.name : others.value.find((p) => p.id === to.personId)?.name ?? ''
  void act(() => assignFaces(picked.value, to), ui('已改为「{0}」', name))
}
function onRename(to: Pick) {
  if (!('name' in to)) return
  if (to.name === person.value!.name) picking.value = null
  else void act(() => renamePerson(id.value, to.name), ui('已改名'))
}
function onMergePick(to: Pick) {
  picking.value = null
  pickError.value = ''
  into.value = 'personId' in to ? others.value.find((p) => p.id === to.personId) ?? null : null
}
async function merge() {
  const target = into.value!
  const name = person.value!.name
  if (await act(() => mergePeople(id.value, target.id), ui('「{0}」已合入「{1}」', name, target.name))) void router.replace(`/gallery/people/${target.id}`)
}

function startUnmerge(m: MergedPerson) {
  pickError.value = ''
  if (m.unsure) splitting.value = m
  else void unmerge(m, false)
}
const unmerge = (m: MergedPerson, back: boolean) => act(() => unmergePerson(m.id, back), ui('已撤销合并'))

function leave() {
  if (String(router.options.history.state.back ?? '').startsWith('/gallery/people?tab=known')) router.back()
  else void router.push('/gallery/people?tab=known')
}
</script>

<style scoped src="../components/gallery/galleryTheme.css"></style>
<style scoped src="../components/people/people.css"></style>
<style scoped>
.head {
  --avatar: 52px;
}

.head h1 {
  font-size: 26px;
}

.merged {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}

.merged li {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  color: var(--p-muted);
  font-size: 16px;
}

.merged .btn {
  min-height: 32px;
  color: var(--p-text);
}

.photos {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 14px;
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
  background: var(--g-surface);
  box-shadow: var(--g-shadow);
  cursor: pointer;
}

.photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.photo:hover {
  box-shadow: var(--g-shadow-hover);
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
  stroke: var(--p-muted);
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

@media (max-width: 740px) {
  .photos {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
}
</style>
