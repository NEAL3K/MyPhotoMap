<template>
  <section class="pane">
    <!-- 整组确认后停在结果上，下一步由用户决定 -->
    <div v-if="receipt" class="receipt" role="status">
      <PersonAvatar :cover="receipt.cover" :name="receipt.name" />
      <h3 class="pane-title">{{ ui('已确认「{0}」', receipt.name) }}</h3>
      <span class="muted">{{ ui('{0} 张', receipt.n) }}</span>
      <div class="receipt-acts" :inert="busy">
        <button v-if="list.length" ref="nextRef" type="button" class="act-btn primary" @click="receipt = null">{{ ui('下一组') }}</button>
        <button type="button" class="act-btn" @click="emit('person', receipt.id)">{{ ui('查看照片') }}</button>
        <button v-if="(peopleStatus?.lastOp?.id ?? 0) <= receipt.opId" type="button" class="act-btn" @click="emit('undo', receipt.opId)">{{ ui('撤销') }}</button>
      </div>
    </div>

    <template v-else-if="group">
      <header class="pane-head">
        <PersonAvatar v-if="group.name" :cover="coverOf(group.personId)" :name="group.name" />
        <h3 class="pane-title">{{ group.name ? ui('是「{0}」吗？', group.name) : group.faces.length > 1 ? ui('这些是同一个人吗？') : ui('这是谁？') }}</h3>
        <div class="pane-end">
          <span class="muted">{{ index + 1 }} / {{ list.length }}</span>
          <button type="button" class="icon-btn" :aria-label="ui('上一组')" :disabled="list.length < 2" @click="go(-1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <button type="button" class="icon-btn" :aria-label="ui('下一组')" :disabled="list.length < 2" @click="go(1)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>
      </header>

      <div ref="scrollRef" class="pane-scroll" @scroll.passive="keepScroll">
        <FaceGrid :key="group.key" v-model:selected="selected" :faces="group.faces" @open="emit('open', $event, group.faces)" />
      </div>

      <footer class="pane-bar">
        <template v-if="picked.length">
          <span class="muted">{{ ui('已选 {0} 张', picked.length) }}</span>
          <button type="button" class="act-btn quiet" @click="selected = new Set()">{{ ui('取消选择') }}</button>
          <button type="button" class="act-btn" :disabled="busy" @click="reject">{{ group.name ? ui('不是「{0}」', group.name) : ui('移出这组') }}</button>
          <button v-if="picked.length < group.faces.length" type="button" class="act-btn" :disabled="busy" @click="split">{{ ui('另分一组') }}</button>
          <button type="button" class="act-btn primary" :disabled="busy" @click="picking = picked">{{ group.name ? ui('改为…') : ui('确认人物') }}</button>
        </template>
        <template v-else>
          <span v-if="group.faces.length > 1" class="muted">{{ ui('有认错的，先选中') }}</span>
          <button v-if="group.name" type="button" class="act-btn" :disabled="busy" @click="reject">{{ ui('不是「{0}」', group.name) }}</button>
          <button v-if="group.name" type="button" class="act-btn" :disabled="busy" @click="picking = allRefs">{{ ui('改为…') }}</button>
          <button v-if="group.name" type="button" class="act-btn primary" :disabled="busy" @click="confirmAll({ personId: group.personId! })">{{ ui('确认整组') }}</button>
          <button v-else type="button" class="act-btn primary" :disabled="busy" @click="picking = allRefs">{{ people.length ? ui('确认人物') : ui('命名并确认') }}</button>
        </template>
      </footer>
    </template>

    <p v-else-if="groups" class="empty">{{ ui('没有待确认的人物') }}</p>
    <p v-else-if="error" class="empty" role="alert">{{ error }}</p>

    <PersonPick v-if="picking" :title="people.length ? ui('确认人物') : ui('命名并确认')" :people="people" :exclude="group?.personId ? [group.personId] : []" create
      :busy="busy" :error="pickError" @pick="onPick" @close="closePick" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { peopleBusy as busy, peopleStatus, releasePeople, usePeopleList } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { assignFaces, fetchPending, rejectFaces, type FaceItem, type PersonSummary } from '../../utils/peopleApi'
import FaceGrid from './FaceGrid.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonPick from './PersonPick.vue'
import { useKeptScroll } from './useKeptScroll'

/** 待确认：一次看一组，确认整组，或选中认错的几张单独处理 */
const props = defineProps<{ people: PersonSummary[] }>()
const emit = defineEmits<{
  (e: 'open', face: FaceItem, faces: FaceItem[]): void
  (e: 'notice', text: string, error?: boolean, opId?: number): void
  (e: 'undo', opId: number): void
  /** 看这个人的照片 */
  (e: 'person', id: number): void
}>()

const { data: groups, error, load } = usePeopleList(fetchPending)
onMounted(load)

const list = computed(() => groups.value ?? [])
const key = ref('')
const index = ref(0)
const group = computed(() => list.value[index.value] ?? null)
const selected = ref(new Set<string>())
const allRefs = computed(() => group.value?.faces.map((f) => f.ref) ?? [])
const picked = computed(() => allRefs.value.filter((r) => selected.value.has(r)))

// 清单变了：正在看的组还在就留在这组，不在了停在原来的位置
watch(list, (next) => {
  const at = next.findIndex((g) => g.key === key.value)
  index.value = at >= 0 ? at : Math.max(0, Math.min(index.value, next.length - 1))
})
watch(() => group.value?.key, (now) => {
  key.value = now ?? ''
  selected.value = new Set()
})
function show(k: string) {
  key.value = k
  const at = list.value.findIndex((g) => g.key === k)
  if (at >= 0) index.value = at
}
const scrollRef = ref<HTMLElement | null>(null)
const keepScroll = useKeptScroll(scrollRef, () => key.value)
function go(step: number) {
  index.value = (index.value + step + list.value.length) % list.value.length
}
const coverOf = (id: number | null) => props.people.find((p) => p.id === id)?.cover ?? null

// ---- 操作 ----
const picking = ref<string[] | null>(null)
const pickError = ref('')
const receipt = ref<{ id: number; name: string; n: number; cover: string; opId: number; group: string } | null>(null)
const nextRef = ref<HTMLButtonElement | null>(null)
// 这一笔在哪里撤销的都算（右上角、提示里、别的窗口）：编号只增不减，最近一笔比它早就是已经撤掉了
watch(peopleStatus, (s) => {
  if (!receipt.value || !s || (s.lastOp?.id ?? 0) >= receipt.value.opId) return
  show(receipt.value.group)
  receipt.value = null
})
watch(busy, (on) => {
  if (!on && document.activeElement === document.body) nextRef.value?.focus({ preventScroll: true })
}, { flush: 'post' })

async function act<T>(work: () => Promise<T>): Promise<T | null> {
  if (busy.value) return null
  busy.value = true
  pickError.value = ''
  try {
    const result = await work()
    selected.value = new Set()
    picking.value = null
    return result
  } catch (e) {
    if (picking.value) pickError.value = (e as Error).message
    else emit('notice', (e as Error).message, true)
    return null
  } finally {
    void releasePeople()
  }
}

function closePick() {
  picking.value = null
  pickError.value = ''
}

const nameOf = (to: { personId: number } | { name: string }) => ('name' in to ? to.name : props.people.find((p) => p.id === to.personId)?.name ?? '')

async function confirmAll(to: { personId: number } | { name: string }) {
  const refs = allRefs.value
  const name = nameOf(to)
  const cover = group.value?.faces[0]
  const from = key.value
  const r = await act(() => assignFaces(refs, to))
  if (!r?.personId || !cover) return
  receipt.value = { id: r.personId, name, n: refs.length, cover: coverOf(r.personId) ?? cover.ref, opId: r.opId, group: from }
}

async function onPick(to: { personId: number } | { name: string }) {
  const refs = picking.value ?? []
  if (refs.length === allRefs.value.length) return confirmAll(to)
  const name = nameOf(to)
  const r = await act(() => assignFaces(refs, to))
  if (r) emit('notice', ui('已确认「{0}」', name), false, r.opId)
}

async function reject() {
  const name = group.value?.name
  const r = await act(() => rejectFaces(picked.value.length ? picked.value : allRefs.value))
  if (r) emit('notice', name ? ui('已记住「不是{0}」', name) : ui('已移到待核对'), false, r.opId)
}

async function split() {
  const r = await act(() => assignFaces(picked.value, { unnamed: true }))
  if (r) emit('notice', ui('已另分一组'), false, r.opId)
}
</script>

<style scoped src="./people-pane.css"></style>
<style scoped>
.receipt {
  --avatar: 96px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 110px 24px 0;
}

.receipt .pane-title {
  max-width: 100%;
  margin-top: 8px;
}

.receipt-acts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
}
</style>
