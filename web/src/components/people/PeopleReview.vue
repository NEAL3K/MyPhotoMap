<template>
  <section class="pane">
    <template v-if="data?.total">
      <!-- 宽屏左侧已经选着这一项，只有窄屏需要标题 -->
      <header class="pane-head narrow-only">
        <h3 class="pane-title">{{ ui('待核对') }}</h3>
      </header>
      <div ref="scrollRef" class="pane-scroll" @scroll.passive="keepScroll">
        <!-- 原图变了以后对不上位置的：先看照片再决定 -->
        <ul v-if="lost.length" class="lost">
          <li v-for="f in lost" :key="f.ref">
            <button type="button" class="lost-photo" :aria-label="ui('查看照片')" @click="emit('open', f, lost)">
              <img :src="thumbOf(f.photoId)" alt="" loading="lazy" decoding="async" />
            </button>
            <p>{{ ui('照片有变化，还有「{0}」吗？', f.lost!) }}</p>
            <button type="button" class="act-btn" :disabled="busy" @click="settle(f.ref, false)">{{ ui('没有') }}</button>
            <button type="button" class="act-btn" :disabled="busy" @click="settle(f.ref, true)">{{ ui('有') }}</button>
          </li>
        </ul>
        <FaceGrid v-if="loose.length" v-model:selected="selected" :faces="loose" @open="emit('open', $event, loose)" />
        <div v-if="loose.length < data.total - lost.length" class="more">
          <button type="button" class="act-btn" @click="more">{{ ui('显示更多') }}</button>
        </div>
      </div>
      <footer v-if="loose.length" class="pane-bar">
        <template v-if="picked.length">
          <span class="muted">{{ ui('已选 {0} 张', picked.length) }}</span>
          <button type="button" class="act-btn quiet" @click="selected = new Set()">{{ ui('取消选择') }}</button>
        </template>
        <button type="button" class="act-btn primary" :disabled="busy || !picked.length" @click="picking = true">{{ ui('确认人物') }}</button>
      </footer>
    </template>
    <p v-else-if="data" class="empty">{{ ui('没有待核对的人脸') }}</p>
    <p v-else-if="error" class="empty" role="alert">{{ error }}</p>

    <PersonPick v-if="picking" :title="people.length ? ui('确认人物') : ui('命名并确认')" :people="people" create :busy="busy" :error="pickError" @pick="onPick"
      @close="picking = false; pickError = ''" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { peopleBusy as busy, releasePeople, usePeopleList } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import { assignFaces, fetchReview, settleMark, type FaceItem, type OpResult, type PersonSummary } from '../../utils/peopleApi'
import FaceGrid from './FaceGrid.vue'
import PersonPick from './PersonPick.vue'
import { useKeptScroll } from './useKeptScroll'

/** 待核对：没有归属的脸，和原图变了以后对不上位置的人物 */
const props = defineProps<{ people: PersonSummary[] }>()
const emit = defineEmits<{
  (e: 'open', face: FaceItem, faces: FaceItem[]): void
  (e: 'notice', text: string, error?: boolean, opId?: number): void
}>()

const PAGE = 120
const limit = ref(PAGE)
const { data, error, load } = usePeopleList(() => fetchReview(limit.value))
onMounted(load)
function more() {
  limit.value += PAGE
  void load()
}

const lost = computed(() => data.value?.items.filter((f) => f.lost !== null) ?? [])
const loose = computed(() => data.value?.items.filter((f) => f.lost === null) ?? [])
const photos = usePhotosStore()
const thumbs = computed(() => new Map(photos.items.map((p) => [p.id, p.thumbnailUrl])))
const thumbOf = (id: string) => thumbs.value.get(id)

const scrollRef = ref<HTMLElement | null>(null)
const keepScroll = useKeptScroll(scrollRef, () => '')

const selected = ref(new Set<string>())
const picked = computed(() => loose.value.map((f) => f.ref).filter((r) => selected.value.has(r)))
const picking = ref(false)
const pickError = ref('')

async function act(work: () => Promise<OpResult>, done: string) {
  if (busy.value) return
  busy.value = true
  pickError.value = ''
  try {
    const r = await work()
    selected.value = new Set()
    picking.value = false
    emit('notice', done, false, r.opId)
  } catch (e) {
    if (picking.value) pickError.value = (e as Error).message
    else emit('notice', (e as Error).message, true)
  } finally {
    void releasePeople()
  }
}

const settle = (ref: string, keep: boolean) => act(() => settleMark(ref, keep), keep ? ui('已保留') : ui('已去掉'))
function onPick(to: { personId: number } | { name: string }) {
  const name = 'name' in to ? to.name : props.people.find((p) => p.id === to.personId)?.name ?? ''
  void act(() => assignFaces(picked.value, to), ui('已确认「{0}」', name))
}
</script>

<style scoped src="./people-pane.css"></style>
<style scoped>
@media (min-width: 761px) {
  .narrow-only {
    display: none;
  }
  .pane-scroll {
    padding-top: 22px;
  }
}

.lost {
  display: grid;
  gap: 10px;
  margin: 0 0 24px;
  padding: 0;
  list-style: none;
}

.lost li {
  display: flex;
  align-items: center;
  gap: 12px;
}

.lost p {
  flex: 1;
  margin: 0;
  font-size: var(--sd-fs-name);
}

.lost-photo {
  width: 108px;
  height: 72px;
  padding: 0;
  overflow: hidden;
  border: none;
  border-radius: 8px;
  background: var(--ui-bg-accented);
  cursor: pointer;
}

.lost-photo img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lost-photo:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 2px;
}

.more {
  margin-top: 20px;
  text-align: center;
}
</style>
