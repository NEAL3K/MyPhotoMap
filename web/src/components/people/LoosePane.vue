<template>
  <section class="pane">
    <div v-if="data?.total" class="pane-scroll">
      <!-- 原图变了以后对不上位置的：先看照片再决定 -->
      <ul v-if="lost.length" class="lost">
        <li v-for="f in lost" :key="f.ref">
          <button type="button" class="lost-photo" :aria-label="ui('查看照片')" @click="emit('open', f, lost)">
            <img :src="thumbOf(f.photoId)" alt="" loading="lazy" decoding="async" />
          </button>
          <p>{{ f.lost ? ui('照片里有「{0}」吗？', f.lost) : ui('照片里有这个人吗？') }}</p>
          <button type="button" class="act-btn" :disabled="busy" @click="settle(f.ref, false)">{{ ui('没有') }}</button>
          <button type="button" class="act-btn" :disabled="busy" @click="settle(f.ref, true)">{{ ui('有') }}</button>
        </li>
      </ul>
      <FaceGrid v-if="loose.length" v-model:selected="selected" :faces="loose" @open="emit('open', $event, loose)" />
      <div v-if="loose.length < data.total - lost.length" class="more">
        <button type="button" class="act-btn" @click="more">{{ ui('显示更多') }}</button>
      </div>
    </div>
    <p v-else-if="data" class="empty">{{ ui('没有零散人脸') }}</p>
    <p v-else-if="error" class="empty" role="alert">{{ error }}</p>

    <div v-if="picked.length" class="pane-bar">
      <span class="muted">{{ ui('已选 {0} 张', picked.length) }}</span>
      <button type="button" class="act-btn quiet" @click="clear">{{ ui('取消选择') }}</button>
      <button type="button" class="act-btn" :disabled="busy" @click="create">{{ ui('设为新人物') }}</button>
      <button type="button" class="act-btn primary" :disabled="busy" @click="openPick">{{ ui('移到…') }}</button>
    </div>

    <PersonPick v-if="picking" :title="ui('移到')" :people="people" :like="{ refs: picked }" create :busy="busy" :error="pickError" @pick="move" @close="picking = false" />
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { usePeopleActions, usePeopleList, withSkipped, type Notify } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import { assignFaces, fetchLoose, settleMark, type Destination, type FaceItem, type PersonSummary } from '../../utils/peopleApi'
import FaceGrid from './FaceGrid.vue'
import PersonPick from './PersonPick.vue'

/** 零散人脸：没归到任何人的脸，和原图变了以后对不上位置的人物。只在主人想看时打开 */
const props = defineProps<{ people: PersonSummary[]; notify: Notify }>()
const emit = defineEmits<{ (e: 'open', face: FaceItem, faces: FaceItem[]): void }>()
const { busy, run } = usePeopleActions(props.notify)

const PAGE = 120
const limit = ref(PAGE)
const { data, error, load } = usePeopleList(() => fetchLoose(limit.value))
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

const selected = ref(new Set<string>())
const picked = computed(() => loose.value.map((f) => f.ref).filter((r) => selected.value.has(r)))
function clear(): boolean {
  const any = picked.value.length > 0
  selected.value = new Set()
  return any
}
defineExpose({ clear })

const picking = ref(false)
const pickError = ref('')
function openPick() {
  pickError.value = ''
  picking.value = true
}

const settle = (ref: string, keep: boolean) => run(() => settleMark(ref, keep), keep ? ui('已保留') : ui('已去掉'))
async function create() {
  if (await run(() => assignFaces(picked.value, { unnamed: true }), withSkipped(ui('已设为新人物')))) clear()
}
async function move(to: Destination) {
  const name = 'name' in to ? to.name : 'personId' in to ? props.people.find((p) => p.id === to.personId)?.name : null
  const done = withSkipped(name ? ui('已移到「{0}」', name) : ui('已移动'))
  if (!(await run(() => assignFaces(picked.value, to), done, { onError: text => { pickError.value = text } }))) return
  picking.value = false
  clear()
}
</script>

<style scoped src="./people-pane.css"></style>
<style scoped>
.pane-scroll {
  padding-top: 24px;
}

.lost {
  margin: 0 0 24px;
  padding: 0;
  list-style: none;
}

.lost li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
}

.lost p {
  flex: 1;
  margin: 0;
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-name);
}

.lost-photo {
  flex: none;
  width: 96px;
  height: 64px;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 8px;
  background: var(--ui-bg-accented);
  cursor: pointer;
}

.lost-photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lost-photo:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.more {
  padding-top: 20px;
  text-align: center;
}
</style>
