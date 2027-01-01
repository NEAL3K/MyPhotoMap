<template>
  <div ref="strip" class="strip" role="group" @wheel="onWheel" @focusin="onFocus" @scroll.passive="onScroll"
    @pointerdown.passive="cancel" @touchstart.passive="cancel">
    <div class="track" :style="{ width: track.width + 'px' }">
      <button v-for="{ p, i } in visible" :key="p.id" type="button" :data-film-index="i" :style="{ left: track.left(i) + 'px' }"
        :aria-label="label(p)" :aria-pressed="p.id === current && !ended"
        :disabled="p.id === other || (p.id !== current && blocked?.(p.id, other))" @click="emit('choose', p.id)">
        <CompareThumb :photo="p" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { fixedTrack, useFilmWindow } from '../gallery/useFilmWindow'
import { picked } from '../../composables/picks'
import { ui } from '../../composables/uiText'
import type { Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import { fileNameOf, folderLabel } from '../../utils/compareApi'
import CompareThumb from './CompareThumb.vue'

const props = defineProps<{
  members: Photo[]
  current: string
  other: string
  ended: boolean
  blocked?: (a: string, b: string) => boolean
}>()
const emit = defineEmits<{ choose: [id: string] }>()
const trash = useTrashStore()
function label(p: Photo) {
  return [folderLabel(p) + ' / ' + fileNameOf(p), p.rating && ui('{0} 星', p.rating),
    picked.value.has(p.id) && ui('已加入选片夹'), trash.has(p.id) && ui('垃圾桶')].filter(Boolean).join(' · ')
}

const strip = ref<HTMLElement | null>(null)
const step = ref(98)
const positions = computed(() => new Map(props.members.map((p, i) => [p.id, i])))
const { track, indices, onWheel, onFocus, onScroll, cancel } = useFilmWindow(
  strip, () => fixedTrack(props.members.length, step.value),
  () => positions.value.get(props.current) ?? -1,
  {
    revealOnly: true,
    measure: el => { step.value = parseFloat(getComputedStyle(el).getPropertyValue('--step')) },
  },
)
const visible = computed(() => indices.value.map(i => ({ p: props.members[i], i })))
</script>

<style scoped>
.strip {
  --step: 98px;
  --height: 58px;
  min-width: 0;
  overflow: auto hidden;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #fff4 transparent;
}
.track { position: relative; height: calc(var(--height) + 6px); }
button {
  position: absolute;
  top: 3px;
  margin-left: 3px;
  width: calc(var(--step) - 6px);
  height: var(--height);
  padding: 0;
  border: none;
  border-radius: 4px;
  overflow: hidden;
  background: var(--v-bg);
  opacity: .68;
  cursor: pointer;
}
button:hover, button:focus-visible, button[aria-pressed='true'] { opacity: 1; }
button[aria-pressed='true'] { box-shadow: 0 0 0 2.5px var(--sg-accent); }
button:focus-visible { outline: 2px solid white; }
button:disabled { opacity: .34; cursor: default; }
@media (min-width: 1700px) { .strip { --step: 128px; --height: 76px; } }
@media (max-height: 540px) and (orientation: landscape) { .strip { --step: 70px; --height: 40px; } }
</style>
