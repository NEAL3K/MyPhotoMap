<template>
  <div ref="root" class="card-description">
    <!-- 量尺寸用：完整原文和「… 全文」各排一份，不显示，也不读出来 -->
    <div class="probe" aria-hidden="true">
      <p ref="full">{{ text }}</p>
      <span ref="tail" class="tail">…<span class="read">{{ ui('全文') }}<svg viewBox="0 0 12 12"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg></span></span>
    </div>
    <p v-if="cut === null || !text" class="shown">{{ text }}</p>
    <p v-else class="shown">{{ text.slice(0, cut) }}<span class="tail">…<button type="button" class="read" :aria-label="`${ui('全文')} · ${name}`"
      @click="emit('read')">{{ ui('全文') }}<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg></button></span></p>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册墙卡片上的说明：最多三行。放不下时第三行的文字后面接「… 全文」，由相册墙打开扉页（AlbumReader）。
 * 是否放得下按完整原文量，和按钮在不在无关，不会因为按钮占了地方而来回切换。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { excerptCut } from '../../utils/excerptCut'

const props = defineProps<{ text: string | null; name: string }>()
const emit = defineEmits<{ (e: 'read'): void }>()

const ROWS = 3
const root = ref<HTMLElement>()
const full = ref<HTMLElement>()
const tail = ref<HTMLElement>()
const cut = ref<number | null>(null) // 留下多少个字；null 表示三行放得下

function measure() {
  const p = full.value
  const node = p?.firstChild
  if (!p || !node || !tail.value) {
    cut.value = null
    return
  }
  const style = getComputedStyle(p)
  const rows = Math.round(p.offsetHeight / parseFloat(style.lineHeight))
  if (!(rows > ROWS)) {
    cut.value = null
    return
  }
  const box = p.getBoundingClientRect()
  const range = document.createRange()
  const boxOf = (i: number) => {
    range.setStart(node, i)
    range.setEnd(node, i + 1)
    const rects = range.getClientRects()
    return rects.length ? rects[rects.length - 1] : undefined
  }
  // 多留半个字：全角标点在行末和行中的宽度不同
  const edge = box.right - tail.value.getBoundingClientRect().width - parseFloat(style.fontSize) / 2
  cut.value = excerptCut(props.text!, boxOf, (row) => box.top + (box.height * row) / rows, ROWS, edge)
}

let width = 0
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(() => {
    if (root.value!.clientWidth === width) return // 只有行数变了
    width = root.value!.clientWidth
    measure()
  })
  observer.observe(root.value!)
  document.fonts.addEventListener('loadingdone', measure)
  width = root.value!.clientWidth
  measure()
})
onBeforeUnmount(() => {
  observer.disconnect()
  document.fonts.removeEventListener('loadingdone', measure)
})
watch(() => [props.text, ui('全文')], measure, { flush: 'post' })
</script>

<style scoped>
.card-description {
  position: relative;
  min-height: 1lh; /* 没有说明时仍保留一行高度 */
}

p {
  margin: 0;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.probe {
  position: absolute;
  inset: 0 0 auto;
  height: 0;
  overflow: hidden;
  visibility: hidden;
}

.tail {
  white-space: nowrap;
}

.probe .tail {
  position: absolute;
  top: 0;
  left: 0;
}

/* 与正文同高，不撑高第三行；可点区域向外扩到 32px 以上，多出的部分主要在文字下面 */
.read {
  position: relative;
  z-index: 1; /* 在铺满卡片的相册链接之上 */
  display: inline-block;
  margin: 0 0 0 0.35em;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: none;
  color: #875413;
  font: inherit;
  text-shadow: inherit;
  cursor: pointer;
}

button.read {
  pointer-events: auto; /* 卡片上的文字不接收指针，见 AlbumWall 的 .go */
}

button.read::after {
  content: '';
  position: absolute;
  inset: -5px -10px -12px -6px;
}

html.dark .read:not(:hover) {
  color: #dfc599;
}

.read svg {
  display: inline-block;
  width: 11px;
  height: 11px;
  margin-left: 1px;
  vertical-align: -1px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.read:hover {
  color: var(--p-text);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.read:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
</style>
