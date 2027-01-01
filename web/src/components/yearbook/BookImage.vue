<template>
  <!-- 先显示缩略图；放得比缩略图大时，再排队读高像素预览盖上去。没有预览、读取失败或已关闭时保持缩略图 -->
  <span ref="root" class="bi" :style="placeholderStyle(photo)">
    <img v-if="near && photo.thumbnailUrl && !broken" :src="photo.thumbnailUrl" alt="" decoding="async" draggable="false" @error="broken = true" />
    <img v-if="sharp" class="bi-sharp" :class="{ on: shown }" :src="sharp" alt="" decoding="async" draggable="false"
      @load="onLoad" @error="onError" />
  </span>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Photo } from '../../stores/photos'
import { placeholderStyle } from '../../utils/thumbhash'
import { afterPaint } from '../gallery/afterPaint'
import { queueImage } from './imageQueue'

const props = defineProps<{ photo: Photo; thumbnailOnly?: boolean }>()

const THUMB_WIDTH = 460 // 缩略图的宽度（server/src/services/thumbnail.ts）

const root = ref<HTMLElement | null>(null)
const near = ref(false)
const broken = ref(false) // 缩略图没读出来：只留占位底色，下次翻到再试
const sharp = ref<string | null>(null)
const shown = ref(false)
let release: (() => void) | null = null
let seen: IntersectionObserver | null = null
let sized: ResizeObserver | null = null

function drop() {
  release?.()
  release = null
  sharp.value = null
  shown.value = false
}

function plan() {
  const el = root.value
  const url = props.photo.previewUrl
  if (props.thumbnailOnly || !el || !near.value || !url || release) return
  // 裁切显示时按盖满方框需要的宽度算
  const need = Math.max(el.clientWidth, el.clientHeight * (props.photo.aspectRatio || 1.5)) * window.devicePixelRatio
  if (need <= THUMB_WIDTH * 1.1) return
  release = queueImage(el, () => { sharp.value = url })
}

function onLoad(e: Event) {
  release?.()
  const id = props.photo.id
  void afterPaint(e.target as HTMLImageElement).then(() => { if (sharp.value && props.photo.id === id) shown.value = true })
}

function onError() {
  release?.()
  sharp.value = null
}

watch(() => [props.photo.id, props.photo.previewUrl], () => { broken.value = false; drop(); plan() })

onMounted(() => {
  // 前后一页之内才开始读，离开后放掉大图
  seen = new IntersectionObserver(([entry]) => {
    near.value = entry.isIntersecting
    broken.value = false
    if (near.value) plan()
    else drop()
  }, { root: root.value!.closest('.yb-strip'), rootMargin: props.thumbnailOnly ? '0px' : '60% 100%' })
  seen.observe(root.value!)
  sized = new ResizeObserver(plan)
  sized.observe(root.value!)
})
onBeforeUnmount(() => {
  seen?.disconnect()
  sized?.disconnect()
  drop()
})
</script>

<style scoped>
.bi {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.bi img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.bi-sharp {
  opacity: 0;
  transition: opacity 0.35s ease;
}

.bi-sharp.on {
  opacity: 1;
}

html[data-motion='low'] .bi-sharp {
  transition: none;
}
</style>
