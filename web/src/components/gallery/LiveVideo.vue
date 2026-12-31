<template>
  <video ref="el" :src="src" :loop="loop" playsinline disablepictureinpicture disableremoteplayback
    @playing="emit('playing')" @ended="emit('ended')" @loadedmetadata="onMeta" @error="emit('fail')"></video>
</template>

<script setup lang="ts">
/** 实况照片的那段视频：挂载就播放，移除时立即停下并中断下载 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ src: string; muted: boolean; loop?: boolean }>()
const emit = defineEmits<{ playing: []; ended: []; fail: [] }>()

const el = ref<HTMLVideoElement | null>(null)
let gone = false

onMounted(() => {
  const video = el.value!
  video.muted = props.muted
  video.play().catch((e: Error) => {
    // 还没开始就停下会报 AbortError，不算失败
    if (!gone && e.name !== 'AbortError') emit('fail')
  })
})
watch(() => props.muted, (muted) => { if (el.value) el.value.muted = muted })
onBeforeUnmount(() => {
  gone = true
  const video = el.value!
  video.pause()
  video.removeAttribute('src')
  video.load()
})

// 解不了画面时，有的浏览器不报错，只放声音
function onMeta() {
  if (!el.value?.videoWidth) emit('fail')
}

defineExpose({ el, pause: () => el.value?.pause() })
</script>
