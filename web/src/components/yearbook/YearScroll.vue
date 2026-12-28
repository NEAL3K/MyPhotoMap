<template>
  <!-- 年度画册的入口：一轴手卷。平时只露出题签，悬停或键盘聚焦时向右展开，点击进入。
       整个浮在年份那一行右边的空处，展开时下面的热力图不动 -->
  <div ref="root" class="ys">
    <button type="button" class="ys-btn" :class="{ open: unrolled }" :style="{ '--open-w': `${openWidth}px` }"
      :aria-label="ui('打开 {0} 年度画册', year)" @pointerenter="onEnter" @pointerleave="hovered = false"
      @focus="onFocus" @blur="focused = false" @click="emit('open')">
      <span class="ys-paper" aria-hidden="true">
        <span class="ys-slip">{{ ui('年度画册') }}</span>
        <span class="ys-strip">
          <img v-for="p in pictures" :key="p.id" :src="p.thumbnailUrl" alt="" decoding="async" draggable="false"
            :style="{ aspectRatio: Math.min(1.8, Math.max(0.7, p.aspectRatio || 1.5)) }" />
        </span>
      </span>
      <span class="ys-rod" aria-hidden="true"></span>
      <span class="ys-rod end" aria-hidden="true"></span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { loadYearBook } from '../../utils/yearBook'

const props = defineProps<{ year: string }>()
const emit = defineEmits<{ (e: 'open'): void }>()

const store = usePhotosStore()
const CLOSED = 148
const root = ref<HTMLElement | null>(null)
const hovered = ref(false)
const focused = ref(false)
const openWidth = ref(CLOSED)
const unrolled = computed(() => hovered.value || focused.value)

// 卷面上的照片：第一次展开时才读，每个月一张
const pictures = shallowRef<Photo[]>([])
watch(() => props.year, () => { pictures.value = [] })
watch([unrolled, () => props.year], async ([on, year]) => {
  if (!on) return
  // 展开到这一行的右端，最宽 620
  const row = root.value!.parentElement!.getBoundingClientRect()
  openWidth.value = Math.max(CLOSED, Math.min(620, row.right - root.value!.getBoundingClientRect().left - 8))
  try {
    const book = await loadYearBook(year, store.version)
    if (year !== props.year) return
    const ids = new Set(book.months.flatMap((m) => m.picks.slice(0, 1)))
    pictures.value = store.items.filter((p) => ids.has(p.id) && p.thumbnailUrl).reverse()
  } catch { /* 读不到时只展开空白的卷面，打开画册后会提示 */ }
})

// 触屏点一下就进画册，不先展开
function onEnter(e: PointerEvent) {
  hovered.value = e.pointerType !== 'touch'
}
function onFocus(e: FocusEvent) {
  focused.value = (e.target as HTMLElement).matches(':focus-visible')
}
</script>

<style scoped>
.ys {
  position: relative;
  width: 148px;
  height: 27px;
  margin-left: 22px;
}

.ys-btn {
  --w: 148px;
  position: absolute;
  z-index: 6;
  top: 50%;
  left: 0;
  width: var(--w);
  height: 46px;
  margin-top: -23px;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.ys-btn.open {
  --w: var(--open-w);
}

.ys-btn:focus-visible {
  outline: 2px solid var(--g-accent);
  outline-offset: 5px;
}

/* 卷面一直是展开后的宽度，用裁切露出一段，展开时照片不跟着变形 */
.ys-paper {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: var(--open-w);
  min-width: 148px;
  display: flex;
  align-items: stretch;
  background:
    repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.05) 0 2px, transparent 2px 7px),
    repeating-linear-gradient(-45deg, rgba(255, 255, 255, 0.05) 0 2px, transparent 2px 7px),
    #3d5670;
  box-shadow: inset 0 3px 0 -1px #b99a55, inset 0 -3px 0 -1px #b99a55;
  clip-path: inset(0 calc(100% - var(--w)) 0 0);
  transition: clip-path 0.5s cubic-bezier(0.25, 0.8, 0.25, 1);
}

.ys-slip {
  flex: none;
  box-sizing: border-box;
  width: 108px;
  margin: 8px 0 8px 20px;
  font-size: 18px;
  line-height: 28px;
  text-align: center;
  color: #33291a;
  background: #f5ecd8;
  box-shadow: 0 0 0 1px #b99a55;
}

.ys-strip {
  flex: 1;
  min-width: 0;
  display: flex;
  gap: 4px;
  margin: 5px 16px 5px 20px;
  overflow: hidden;
  background: #efe5cf;
}

.ys-strip img {
  height: 100%;
  object-fit: cover;
}

.ys-rod {
  position: absolute;
  top: -4px;
  bottom: -4px;
  left: -5px;
  width: 10px;
  border-radius: 2px;
  /* 上下两端是浅色的轴头 */
  background:
    linear-gradient(#efe3c6 0 5px, transparent 5px calc(100% - 5px), #efe3c6 calc(100% - 5px)),
    linear-gradient(90deg, #4a3019, #a87a4a 40%, #5c3d21 80%, #3a2512);
  box-shadow: 1px 2px 5px rgba(0, 0, 0, 0.3);
}

/* 右边的轴裹着还没展开的部分，展开后变细 */
.ys-rod.end {
  transform: translateX(var(--w)) scaleX(1.5);
  transition: transform 0.5s cubic-bezier(0.25, 0.8, 0.25, 1);
}

.open .ys-rod.end {
  transform: translateX(var(--w));
}

html[data-motion='low'] .ys-paper,
html[data-motion='low'] .ys-rod.end {
  transition: none;
}

@media (max-width: 420px) {
  .ys {
    margin-left: 14px;
  }
}
</style>
