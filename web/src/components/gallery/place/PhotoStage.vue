<template>
  <section class="pe-mid" aria-label="照片">
    <div ref="stageRef" class="pe-stage" tabindex="-1" role="group" :aria-label="current ? `第 ${index + 1} 张，共 ${photos.length} 张` : undefined">
      <template v-if="current">
        <img v-if="current.thumbnailUrl" :key="`t${current.id}`" class="pe-shot" :src="current.thumbnailUrl" alt="" draggable="false" />
        <img v-if="large?.id === current.id" :key="`l${current.id}`" class="pe-shot" :src="large.src" alt="" draggable="false" @error="onLargeError" />
      </template>
      <button v-show="index > 0" type="button" class="pe-nav is-prev" aria-label="上一张" @click="step(-1)">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
      </button>
      <button v-show="index < photos.length - 1" type="button" class="pe-nav is-next" aria-label="下一张" @click="step(1)">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
      </button>
    </div>

    <div class="pe-count-row">
      <template v-if="photos.length">
        <span>已选 {{ picked.size }} 张</span>
        <button v-if="photos.length > 1" type="button" class="pe-link" @click="toggleAll">{{ allPicked ? '取消全选' : '全选' }}</button>
      </template>
    </div>

    <!-- 只画看得见的那一段缩略图 -->
    <div ref="filmRef" class="pe-film" @wheel="smooth.onWheel" @scroll.passive="onScroll" @pointerdown.passive="smooth.cancel" @touchstart.passive="smooth.cancel">
      <div class="pe-film-row" :style="{ width: `${photos.length * STEP}px` }">
        <div v-for="i in shown" :key="photos[i].id" class="pe-cell" :class="{ on: picked.has(photos[i].id), current: i === index }" :style="{ left: `${i * STEP}px` }">
          <button type="button" class="pe-cell-photo" :tabindex="i === index ? 0 : -1" :aria-current="i === index ? 'true' : undefined"
            :aria-label="[`第 ${i + 1} 张`, photos[i].label].filter(Boolean).join('，')" v-tooltip="photos[i].label" @click="show(i)">
            <img v-if="photos[i].thumbnailUrl" :src="photos[i].thumbnailUrl!" alt="" draggable="false" />
          </button>
          <span v-if="photos[i].named" class="pe-cell-dot" aria-hidden="true"></span>
          <button type="button" class="pe-tick" :tabindex="i === index ? 0 : -1" :aria-pressed="picked.has(photos[i].id)" :aria-label="`选择第 ${i + 1} 张`" @click="toggle(i)">
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
/** 一组照片：上面是当前照片的大图，下面是全部缩略图，右上角的圆圈勾选 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useSmoothHScroll } from '../../../composables/useSmoothHScroll'
import { isAllSelected, toggleAllSelected } from '../../../utils/gallerySelection'
import { useImagePreload } from '../useImagePreload'

export interface StagePhoto {
  id: string
  thumbnailUrl: string | null
  imageUrl: string | null
  /** 悬停缩略图时的说明 */
  label?: string
  /** 单独命名过 */
  named?: boolean
}

const props = defineProps<{
  photos: StagePhoto[]
  /** 换了一组照片时先看哪一张；没有就看第一张 */
  startId: string | null
}>()
const picked = defineModel<Set<string>>('picked', { required: true })

const index = ref(0)
const current = computed(() => props.photos[index.value] as StagePhoto | undefined)

// ---- 勾选 ----
const ids = computed(() => new Set(props.photos.map((p) => p.id)))
const allPicked = computed(() => isAllSelected(ids.value, picked.value))
const toggleAll = () => { picked.value = toggleAllSelected(ids.value, picked.value) }
function toggle(i: number) {
  const id = props.photos[i]?.id
  if (!id) return
  const next = new Set(picked.value)
  if (!next.delete(id)) next.add(id)
  picked.value = next
}

// ---- 缩略图条 ----
const STEP = 92 // 每格 84px，间隔 8px
const PAD = 16
const filmRef = ref<HTMLElement | null>(null)
const smooth = useSmoothHScroll(filmRef)
const view = ref({ x: 0, w: 1200 })
const shown = computed(() => {
  const from = Math.max(0, Math.floor((view.value.x - PAD) / STEP) - 4)
  const to = Math.min(props.photos.length, Math.ceil((view.value.x + view.value.w) / STEP) + 4)
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k)
})
function measure() {
  const el = filmRef.value
  if (el) view.value = { x: el.scrollLeft, w: el.clientWidth }
}
function onScroll() {
  smooth.onScroll()
  measure()
}
/** 当前这格不在画面里时，滚到刚好看得见，并露出旁边一格 */
function reveal(animate: boolean) {
  const el = filmRef.value
  if (!el) return
  const left = index.value * STEP
  const right = left + STEP + PAD * 2
  if (left - STEP < el.scrollLeft) smooth.scrollToX(left - STEP, animate)
  else if (right + STEP > el.scrollLeft + el.clientWidth) smooth.scrollToX(right + STEP - el.clientWidth, animate)
}

const stageRef = ref<HTMLElement | null>(null)
const focus = () => stageRef.value?.focus({ preventScroll: true })
function show(i: number) {
  if (i < 0 || i >= props.photos.length) return
  index.value = i
  reveal(true)
}
const step = (n: number) => show(index.value + n)

// 换了一组：从指定的那张开始。同一组重新读取（保存之后）时留在原来那张
watch(() => props.photos, (list, old) => {
  const keep = old?.length && list.some((p) => p.id === old[0].id) ? old[index.value]?.id : null
  index.value = Math.max(0, list.findIndex((p) => p.id === (keep ?? props.startId)))
  void nextTick(() => { measure(); reveal(false) })
}, { immediate: true })

let ro: ResizeObserver | null = null
onMounted(() => {
  ro = new ResizeObserver(measure)
  ro.observe(filmRef.value!)
  reveal(false)
})
onBeforeUnmount(() => {
  ro?.disconnect()
  clearTimeout(timer)
  preload.clear()
})

// ---- 大图 ----
// 缩略图先垫着。大图用已有的预览，没有预览的用原图；不请求现场生成预览的地址。相邻两张只预读预览，原图太大不预读
const preload = useImagePreload()
const large = shallowRef<{ id: string; src: string } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
const light = (p: StagePhoto | undefined) => (p?.imageUrl?.startsWith('/screen/') ? p.imageUrl : null)

watch(current, (p, old) => {
  if (p?.id === old?.id && p?.imageUrl === old?.imageUrl) return
  clearTimeout(timer)
  const url = p?.imageUrl
  if (!p || !url) {
    large.value = null
    return
  }
  const around = [light(props.photos[index.value - 1]), light(props.photos[index.value + 1])]
  preload.keep([url, ...around])
  const ready = preload.ready(url)
  large.value = ready ? { id: p.id, src: ready } : null
  // 按住方向键快速翻过去的照片不读大图
  timer = setTimeout(async () => {
    const src = await preload.load(url)
    if (current.value?.id !== p.id) return
    large.value = { id: p.id, src }
    for (const u of around) void preload.load(u)
  }, ready ? 0 : 120)
}, { immediate: true })

// 预览文件被清掉了：改用原图，仍读不到就留着缩略图
async function onLargeError() {
  const failed = large.value
  large.value = null
  const p = current.value
  if (!failed || !p || !light(p)) return
  const res = await fetch(`/api/photos?ids=${encodeURIComponent(p.id)}`).catch(() => null)
  const url = res?.ok ? (await res.json())[0]?.originalUrl : null
  if (url && url !== failed.src && current.value?.id === p.id) large.value = { id: p.id, src: url }
}

defineExpose({ step, focus, toggleCurrent: () => toggle(index.value) })
</script>
