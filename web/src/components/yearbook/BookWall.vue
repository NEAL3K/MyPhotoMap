<template>
  <!-- 几张照片不裁切地排满所在区域；点开进照片查看器 -->
  <div ref="root" class="bw" :style="flow ? { height: `${layout.height}px` } : undefined">
    <button v-for="(it, i) in shown" :key="i" type="button" class="bw-print" :style="place(i)" :aria-label="labelOf(it)"
      @click="open(it.photo, $event)">
      <span class="bw-photo" :style="{ height: `${layout.boxes[i]?.h ?? 0}px` }"><BookImage :photo="it.photo" /></span>
      <span v-if="lines" class="bw-cap">
        <span v-tooltip.overflow="it.caption[0]" class="bw-line">{{ it.caption[0] }}</span>
        <span v-if="lines > 1" v-tooltip.overflow="it.caption[1]" class="bw-line bw-sub">{{ it.caption[1] }}</span>
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Photo } from '../../stores/photos'
import { photoDayKey } from '../../utils/localDay'
import { dayText } from '../../utils/yearBook'
import { VIEW } from './view'
import BookImage from './BookImage.vue'
import { wallLayout } from './wallLayout'

const props = defineProps<{
  /** 照片编号，和它下面的文字（一行或两行） */
  items: { id: string | null; caption?: string[] }[]
  /** 点开后可以前后翻看的照片；不给就是这面墙上的几张 */
  list?: (p: Photo) => Photo[]
  onReturn?: (id: string) => void
  /** 互相对照的几张排成一行，一样高 */
  row?: boolean
  /** 张数不必放全：少放几张能明显放大时，只放前几张（至少两张） */
  some?: boolean
  /** 上下居中 */
  middle?: boolean
}>()

const { flow, byId, open: view } = inject(VIEW)!
const root = ref<HTMLElement | null>(null)
const size = ref({ w: 0, h: 0 })
const all = computed(() =>
  props.items.flatMap(({ id, caption }) => {
    const photo = id ? byId.value.get(id) : undefined
    return photo ? [{ photo, caption: (caption ?? []).filter(Boolean) }] : []
  }),
)
const lines = computed(() => Math.max(0, ...all.value.map((it) => it.caption.length)))
const layout = computed(() => {
  const { w, h } = size.value
  const ratios = all.value.map(({ photo }) => Math.min(3, Math.max(0.4, photo.aspectRatio || 1.5)))
  const fit = (n: number) => wallLayout(ratios.slice(0, n), w, flow.value ? null : h, 16, lines.value ? 8 + lines.value * 24 : 0, props.row ? 1 : undefined)
  let best = fit(ratios.length)
  if (props.some && !flow.value) {
    const area = (l: typeof best) => l.boxes.reduce((n, b) => n + b.w * b.h, 0)
    for (let n = ratios.length - 1; n >= 2; n--) {
      const next = fit(n)
      if (area(next) > area(best) * 1.1) best = next
    }
  }
  const top = props.middle && !flow.value ? Math.max(0, (h - best.height) / 2) : 0
  return { height: best.height, boxes: best.boxes.map((b) => ({ ...b, y: b.y + top })) }
})
const shown = computed(() => all.value.slice(0, layout.value.boxes.length))

function place(i: number) {
  const b = layout.value.boxes[i]
  return b && { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px` }
}

function labelOf({ photo, caption }: { photo: Photo; caption: string[] }) {
  const day = photoDayKey(photo)
  return caption.join(' · ') || [day && dayText(day), photo.locationName].filter(Boolean).join(' · ') || photo.title || photo.id
}

function open(p: Photo, e: MouseEvent) {
  view(p.id, props.list?.(p) ?? shown.value.map((it) => it.photo), e.currentTarget as HTMLElement, props.onReturn)
}

let ro: ResizeObserver | null = null
onMounted(() => {
  ro = new ResizeObserver(([entry]) => { size.value = { w: entry.contentRect.width, h: entry.contentRect.height } })
  ro.observe(root.value!)
})
onBeforeUnmount(() => ro?.disconnect())
</script>

<style scoped>
.bw {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.bw-print {
  position: absolute;
  display: block;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: zoom-in;
}

.bw-print:focus-visible {
  outline: 2px solid var(--g-text);
  outline-offset: 4px;
}

.bw-photo {
  display: block;
  box-shadow: var(--yb-shadow);
  transition: box-shadow 0.25s ease;
}

.bw-print:hover .bw-photo {
  box-shadow: var(--yb-shadow-hover);
}

.bw-cap {
  display: block;
  padding-top: 8px;
}

.bw-line {
  display: block;
  height: 24px;
  overflow: hidden;
  font-size: 17px;
  line-height: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bw-sub {
  font-size: 15px;
  color: var(--yb-soft);
}
</style>
