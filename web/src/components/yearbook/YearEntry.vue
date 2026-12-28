<template>
  <!-- 年度画册的入口，和左边的年份箭头一样高。悬停或键盘聚焦时向右排出当年每个月的一张照片，点击进入。
       照片浮在这一行右边的空处，底边和按钮对齐，展开时下面的热力图不动 -->
  <button ref="root" type="button" class="ye" :class="{ open }" :aria-label="ui('打开 {0} 年度画册', year)"
    @pointerenter="onEnter" @pointerleave="hovered = false" @focus="onFocus" @blur="focused = false" @click="emit('open')">
    <span class="ye-pill">
      <svg viewBox="0 0 20 16" aria-hidden="true"><path d="M10 3.2C8.2 1.9 5.4 1.4 1.8 1.6v11.2c3.6-.2 6.4.3 8.2 1.6 1.8-1.3 4.6-1.8 8.2-1.6V1.6C14.6 1.4 11.8 1.9 10 3.2zm0 0v11.2" /></svg>
      {{ ui('年度画册') }}
    </span>
    <span class="ye-strip" aria-hidden="true">
      <img v-for="p in pictures" :key="p.id" :src="p.thumbnailUrl" alt="" decoding="async" draggable="false" :style="{ width: `${widthOf(p)}px` }" />
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { loadYearBook } from '../../utils/yearBook'

const props = defineProps<{ year: string }>()
const emit = defineEmits<{ (e: 'open'): void }>()

const store = usePhotosStore()
const HEIGHT = 40
const GAP = 4
const root = ref<HTMLElement | null>(null)
const hovered = ref(false)
const focused = ref(false)
const open = computed(() => hovered.value || focused.value)

const widthOf = (p: Photo) => Math.round(HEIGHT * (p.aspectRatio || 1.5))

// 第一次展开时才读，每个月一张
const pictures = shallowRef<Photo[]>([])
const clear = () => { pictures.value = [] }
watch(() => props.year, clear)
// 排好的照片可能比变窄后的窗口还宽
onMounted(() => window.addEventListener('resize', clear))
onBeforeUnmount(() => window.removeEventListener('resize', clear))
watch([open, () => props.year], async ([on, year]) => {
  if (!on) return
  try {
    const book = await loadYearBook(year, store.version)
    if (year !== props.year || !root.value) return
    const byId = new Map(store.items.map((p) => [p.id, p]))
    // 照片不裁切，放不下时从张数少的月份开始去掉
    let room = root.value.parentElement!.getBoundingClientRect().right - root.value.getBoundingClientRect().right - 12
    const shown = new Set<string>()
    for (const m of [...book.months].sort((a, b) => b.photos - a.photos)) {
      const p = byId.get(m.picks[0])
      if (!p?.thumbnailUrl) continue
      room -= widthOf(p) + GAP
      if (room < 0) break
      shown.add(p.id)
    }
    pictures.value = book.months.flatMap((m) => (shown.has(m.picks[0]) ? byId.get(m.picks[0])! : []))
  } catch { /* 读不到就不展开，打开画册后会提示 */ }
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
.ye {
  position: relative;
  margin-left: 14px;
  padding: 0;
  border: 0;
  background: none;
  font-family: var(--font-kaiti);
  cursor: pointer;
}

/* 看起来和年份箭头一样高，点按范围上下各多出一些 */
.ye::before {
  content: '';
  position: absolute;
  inset: -6px 0;
}

.ye-pill {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 24px;
  padding: 0 11px 0 9px;
  border: 1px solid var(--g-border);
  border-radius: 999px;
  background: var(--g-surface);
  color: var(--g-text-muted);
  font-size: 16px;
  line-height: 1;
  white-space: nowrap;
  transition: border-color 0.2s, color 0.2s;
}

.ye-pill svg {
  width: 16px;
  height: 13px;
  fill: none;
  stroke: var(--g-accent);
  stroke-width: 1.3;
  stroke-linejoin: round;
}

.ye.open .ye-pill {
  border-color: var(--g-accent);
  color: var(--g-accent);
}

.ye:focus-visible {
  outline: none;
}

.ye:focus-visible .ye-pill {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

.ye-strip {
  position: absolute;
  z-index: 6;
  bottom: 0;
  left: 100%;
  display: flex;
  gap: 4px;
  padding-left: 12px;
  clip-path: inset(0 100% 0 0);
  pointer-events: none;
  transition: clip-path 0.45s cubic-bezier(0.25, 0.8, 0.25, 1);
}

.ye.open .ye-strip {
  clip-path: inset(0);
  pointer-events: auto;
}

.ye-strip img {
  flex: none;
  height: 40px;
  border-radius: 3px;
}

html[data-motion='low'] .ye-strip {
  transition: none;
}
</style>
