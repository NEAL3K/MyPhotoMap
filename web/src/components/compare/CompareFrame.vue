<template>
  <!-- 画框：两边一样大、比例一样，照片在里面完整显示。缩放只变换里面的图层 -->
  <div ref="boxRef" class="frame" :class="{ magnified: frame.z > 1 }" :style="{ '--ratio': ratio }">
    <div ref="pictureRef" class="picture" :style="pictureStyle">
      <div class="layer" :class="{ eased }" :style="{ transform }">
        <img v-if="photo.thumbnailUrl" class="img thumb-img" :src="photo.thumbnailUrl" alt="" draggable="false" />
        <img v-if="baseSrc && !failed" class="img base base-img" decoding="async" :class="{ loaded }" :src="baseSrc" alt="" draggable="false" @load="onLoad" @error="onError" />
        <img v-if="fullSrc" class="img" :src="fullSrc" alt="" draggable="false" />
        <div v-if="tiles.length" class="tiles">
          <img v-for="t in tiles" :key="t.key" class="tile" :src="t.src" :style="t.style" alt="" draggable="false" />
        </div>
      </div>
    </div>
    <span v-if="failed" class="failed">{{ ui('读取失败') }}</span>
    <span v-if="badge" class="badge">{{ badge }}</span>
  </div>
</template>

<script setup lang="ts">
/** 对照查看里的一张照片：先缩略图，再屏幕尺寸预览；放大到比预览更清晰时按看到的部分取原图（与照片查看器同一套瓦片） */
import { computed, onMounted, onUnmounted, ref, toRef, watch } from 'vue'
import { ui } from '../../composables/uiText'
import type { Photo } from '../../stores/photos'
import { screenSource, type useImagePreload } from '../gallery/useImagePreload'
import { useTileLayer } from '../gallery/useTileLayer'
import { MIN_MAX_ZOOM, type Frame } from './compareFrames'

const props = defineProps<{
  photo: Photo
  preload: ReturnType<typeof useImagePreload>
  frame: Frame
  /** 画框的宽高比 */
  ratio: number
  badge: string
  /** 这次变化要不要过渡（点按钮、双击时） */
  eased: boolean
}>()

const boxRef = ref<HTMLElement | null>(null)
const pictureRef = ref<HTMLElement | null>(null)

// ---- 照片在画框里的位置（画框的比例）----
const own = computed(() => props.photo.aspectRatio || (props.photo.width && props.photo.height ? props.photo.width / props.photo.height : props.ratio))
const fit = computed(() => (own.value >= props.ratio ? { w: 1, h: props.ratio / own.value } : { w: own.value / props.ratio, h: 1 }))
const pictureStyle = computed(() => {
  const { w, h } = fit.value
  return { width: `${w * 100}%`, height: `${h * 100}%`, left: `${(1 - w) * 50}%`, top: `${(1 - h) * 50}%` }
})
// frame 是画框的变换，换算成照片自己的
const shift = computed(() => {
  const { x, y, z } = props.frame
  const { w, h } = fit.value
  return { x: (x + ((z - 1) * (1 - w)) / 2) / w, y: (y + ((z - 1) * (1 - h)) / 2) / h }
})
const transform = computed(() => (props.frame.z === 1 ? undefined : `translate(${shift.value.x * 100}%, ${shift.value.y * 100}%) scale(${props.frame.z})`))

// ---- 画框里照片的实际大小 ----
const size = ref({ w: 0, h: 0 })
const dpr = ref(window.devicePixelRatio || 1)
let observer: ResizeObserver | null = null
onMounted(() => {
  observer = new ResizeObserver(() => {
    const el = pictureRef.value
    if (el) size.value = { w: el.offsetWidth, h: el.offsetHeight }
    dpr.value = window.devicePixelRatio || 1
  })
  observer.observe(pictureRef.value!)
})
onUnmounted(() => observer?.disconnect())

/** 最多放大到几倍：至少 4 倍，像素多的到 100% */
const maxZoom = computed(() => Math.max(MIN_MAX_ZOOM, size.value.w && props.photo.width ? props.photo.width / (size.value.w * dpr.value) : 0))

// ---- 平时显示的一层 ----
const brokenPreview = ref(false)
const loaded = ref(false)
const failed = ref(false)
const baseWidth = ref(0)
const baseSrc = ref('')
watch(() => screenSource(props.photo, brokenPreview.value), (url, _, cleanup) => {
  let active = true
  cleanup(() => { active = false })
  baseSrc.value = url && props.preload.ready(url) || ''
  if (!baseSrc.value && url) void props.preload.load(url).then(src => {
    if (active) baseSrc.value = src
  })
}, { immediate: true })
function onLoad(e: Event) {
  baseWidth.value = (e.target as HTMLImageElement).naturalWidth
  loaded.value = true
}
function onError() {
  if (!brokenPreview.value && props.photo.previewUrl) brokenPreview.value = true
  else failed.value = true
}

// ---- 放大后取原图 ----
const target = computed(() => ({ k: props.frame.z, tx: shift.value.x * size.value.w, ty: shift.value.y * size.value.h }))
const tileLayer = useTileLayer({
  photoId: computed(() => props.photo.id),
  raw: ref(false),
  stageRef: boxRef,
  frameRef: pictureRef,
  target,
  frameWidth: computed(() => size.value.w),
  dpr,
  moving: ref(false),
})
const tiles = tileLayer.tiles
const needsMore = computed(() =>
  props.frame.z > 1 && baseWidth.value > 0 && (props.photo.width ?? 0) > baseWidth.value * 1.05 && size.value.w * props.frame.z * dpr.value > baseWidth.value * 1.05)
watch(needsMore, (on) => (on ? tileLayer.activate() : tileLayer.deactivate()))
// 瓦片取不到时退回整张原图
const fullSrc = computed(() => (needsMore.value && tileLayer.failed.value && !failed.value ? props.photo.originalUrl : null))

watch(toRef(() => props.photo.id), () => {
  brokenPreview.value = loaded.value = failed.value = false
  baseWidth.value = 0
  tileLayer.reset()
})

defineExpose({ el: boxRef, picture: pictureRef, maxZoom })
</script>

<style scoped>
.frame {
  position: relative;
  width: min(100cqw, 100cqh * var(--ratio));
  aspect-ratio: var(--ratio);
  overflow: hidden;
  background: var(--v-bg);
  cursor: zoom-in;
  touch-action: none;
  user-select: none;
}

.frame.magnified { cursor: grab; }
.frame.magnified:active { cursor: grabbing; }

.picture { position: absolute; }

.layer {
  position: absolute;
  inset: 0;
  transform-origin: 0 0;
}

.layer.eased { transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1); }
html[data-motion='low'] .layer.eased { transition: none; }

.img,
.tile {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.base { opacity: 0; }
.base.loaded { opacity: 1; }

.tiles {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.tile { transform-origin: 0 0; }

.failed {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #f5f1eb;
  font-size: 15px;
}

.badge {
  position: absolute;
  top: 8px;
  left: 8px;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.62);
  color: #f5f1eb;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
</style>
