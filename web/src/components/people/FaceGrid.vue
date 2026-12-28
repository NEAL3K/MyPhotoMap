<template>
  <ul class="faces">
    <li v-for="(f, i) in faces" :key="f.ref" class="face" :class="{ selected: selected.has(f.ref) }">
      <button type="button" class="pick" :aria-pressed="selected.has(f.ref)" :aria-label="ui('选择第 {0} 张人脸', i + 1)" @click="toggle(f.ref, $event.shiftKey)">
        <img :src="cropUrl(f.ref)" alt="" loading="lazy" decoding="async" draggable="false" />
        <SelectionMark v-if="selected.has(f.ref)" :selected="true" />
      </button>
      <button type="button" class="open" :aria-label="ui('查看照片')" @click="emit('open', f)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" /></svg>
      </button>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { selectCard } from '../../utils/gallerySelection'
import { cropUrl, type FaceItem } from '../../utils/peopleApi'
import SelectionMark from '../gallery/SelectionMark.vue'

/** 一组人脸：点一张选中（Shift 连选），右下角打开它所在的照片 */
const props = defineProps<{ faces: FaceItem[] }>()
const selected = defineModel<Set<string>>('selected', { required: true })
const emit = defineEmits<{ (e: 'open', face: FaceItem): void }>()

let anchor: string | null = null
function toggle(ref: string, shift: boolean) {
  selected.value = selectCard(selected.value, props.faces.map((f) => f.ref), ref, anchor, shift)
  anchor = ref
}
</script>

<style scoped>
.faces {
  --g-accent: var(--sg-accent);
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.face {
  position: relative;
  aspect-ratio: 1;
  border-radius: 10px;
}

.face.selected {
  box-shadow: 0 0 0 3px var(--sg-accent);
}

.pick {
  display: block;
  width: 100%;
  height: 100%;
  padding: 0;
  overflow: hidden;
  border: none;
  border-radius: inherit;
  background: var(--ui-bg-accented);
  cursor: pointer;
}

.pick img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.open {
  position: absolute;
  right: 6px;
  bottom: 6px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(18, 18, 18, 0.55);
  color: #fff;
  cursor: pointer;
}

.open svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.open:hover {
  background: rgba(18, 18, 18, 0.8);
}

.pick:focus-visible,
.open:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

@media (max-width: 760px) {
  .faces {
    grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
    gap: 8px;
  }
}
</style>
