<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="6" />
    <circle cx="12" cy="12" r="10" stroke-dasharray=".1 3.04" :opacity="playing ? 0.35 : undefined" />
    <circle v-if="playing" ref="ring" class="ring" cx="12" cy="12" r="10" stroke-dasharray="0 62.8" />
  </svg>
</template>

<script setup lang="ts">
/** 实况照片的图标。播放时外圈按进度走一圈 */
import { onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{ playing?: boolean; video?: HTMLVideoElement | null }>()
const ring = ref<SVGCircleElement | null>(null)
let raf = 0

function tick() {
  const v = props.video
  ring.value?.setAttribute('stroke-dasharray', `${v?.duration ? (v.currentTime / v.duration) * 62.8 : 0} 62.8`)
  raf = requestAnimationFrame(tick)
}
watch(() => props.playing, (on) => {
  cancelAnimationFrame(raf)
  if (on) raf = requestAnimationFrame(tick)
}, { immediate: true })
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<style scoped>
.ring {
  stroke: #f0e68c;
  stroke-width: 2.2;
  transform: rotate(-90deg);
  transform-origin: 12px 12px;
}
</style>
