<template>
  <div ref="strip" class="strip" role="group" @wheel="scroll.onWheel" @scroll.passive="onScroll"
    @pointerdown.passive="scroll.cancel" @touchstart.passive="scroll.cancel">
    <div class="track" :style="{ width: members.length * step + 'px' }">
      <button v-for="(p, i) in visible" :key="p.id" type="button" :style="{ left: (start + i) * step + 'px' }"
        :aria-label="label(p)" :aria-pressed="p.id === current && !ended"
        :disabled="p.id === other || (p.id !== current && blocked?.(p.id, other))" @click="emit('choose', p.id)">
        <CompareThumb :photo="p" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useSmoothHScroll } from '../../composables/useSmoothHScroll'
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

// 两条胶片都只画可见范围及两侧几张。用实际格宽定位，几百张时也不用先挂上全部图片。
const strip = ref<HTMLElement | null>(null)
const scroll = useSmoothHScroll(strip)
const step = ref(98)
const left = ref(0)
const width = ref(0)
const start = computed(() => Math.max(0, Math.floor(left.value / step.value) - 3))
const visible = computed(() => props.members.slice(start.value, start.value + Math.ceil(width.value / step.value) + 7))
function onScroll() {
  scroll.onScroll()
  left.value = strip.value?.scrollLeft ?? 0
}
function reveal() {
  if (!strip.value) return
  const pos = props.members.findIndex(p => p.id === props.current) * step.value
  if (pos < left.value || pos + step.value > left.value + width.value) {
    scroll.scrollToX(pos + (step.value - width.value) / 2, false)
    onScroll()
  }
}
const observer = new ResizeObserver(() => {
  const el = strip.value
  if (!el) return
  width.value = el.clientWidth
  step.value = parseFloat(getComputedStyle(el).getPropertyValue('--step'))
})
onMounted(() => observer.observe(strip.value!))
onUnmounted(() => observer.disconnect())
watch([width, step, () => props.current], reveal, { flush: 'post' })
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
