<template>
  <div ref="root" class="covers" :class="{ mix: layout === 'mix', picking: slotOn !== null }"
    :style="{ '--cols': grid.cols, '--rows': grid.rows }" role="group" :aria-label="ui('封面')">
    <div v-for="(c, i) in covers.slice(0, grid.shown)" :key="i" class="cell"
      :class="{ big: isBig(i), on: slotOn === i, tall: isTall(i) }">
      <button type="button" class="pick"
        :aria-label="ui('换第 {0} 张封面', i + 1)" :aria-pressed="slotOn === null ? undefined : slotOn === i"
        @click="emit('pick', i)">
        <img v-if="src(c.thumbnailUrl)" :src="src(c.thumbnailUrl)!" alt="" decoding="async" draggable="false" @error="emit('error', c.thumbnailUrl)" />
        <!-- 缩略图只有 460px 宽，大的那张再盖一层预览图 -->
        <img v-if="isBig(i) && c.previewUrl && c.previewUrl !== badPreview" :key="c.previewUrl" class="sharp" :class="{ ready: ready === c.previewUrl }"
          :src="c.previewUrl" alt="" decoding="async" draggable="false" @load="onSharp($event, c.previewUrl)" @error="badPreview = c.previewUrl" />
        <span class="pen" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
            <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
          </svg>
        </span>
      </button>
      <span v-if="slotOn === i" class="tip-host reroll" v-tooltip="busy ? ui('正在更换封面') : c.hasPin ? '' : changeTip">
        <button type="button" class="act-btn quiet" :disabled="busy || (!c.hasPin && !!changeTip)" @click="emit('single')">
          {{ c.hasPin ? ui('改回自动挑选') : ui('换一张') }}
        </button>
      </span>
    </div>
    <p v-if="!covers.length" class="none">{{ ui('没有照片') }}</p>
  </div>
</template>

<script setup lang="ts">
/** 图库页左上角的封面。点一格就去给它换照片 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { afterPaint } from '../gallery/afterPaint'
import { coverGrid, type CoverLayout } from './libraryCover'
import type { LibraryCover } from './types'

const props = defineProps<{
  covers: LibraryCover[]
  changeTip: string
  busy: boolean
  layout: CoverLayout
  /** 正在换哪一格；null 是没在换 */
  slotOn: number | null
  /** 缩略图的地址，读取失败时为 null */
  src: (url: string) => string | null
}>()
const emit = defineEmits<{ single: []; pick: [slot: number]; error: [url: string]; shown: [count: number] }>()

const root = ref<HTMLElement>()
const box = ref({ width: 0, height: 0 })
const grid = computed(() => coverGrid(props.layout, props.covers.length, box.value.width, box.value.height))
watch(() => grid.value.shown, (n) => emit('shown', n), { immediate: true })

const isBig = (i: number) => props.layout === 'mix' && i === 0
/** 小图是单数时，最后一张占满上下两排，不留空格 */
const isTall = (i: number) => {
  const { shown, rows } = grid.value
  const small = props.layout === 'mix' ? shown - 1 : shown
  return rows === 2 && small % 2 === 1 && i === shown - 1 && !isBig(i)
}

const ready = ref<string | null>(null)
const badPreview = ref<string | null>(null)
function onSharp(e: Event, url: string) {
  void afterPaint(e.target as HTMLImageElement).then(() => { ready.value = url })
}

let observer: ResizeObserver | null = null
onMounted(() => {
  const measure = () => { box.value = { width: root.value!.clientWidth, height: root.value!.clientHeight } }
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(root.value!)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<style scoped>
.covers {
  display: grid;
  grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
  gap: 4px;
  height: var(--cover-h);
  overflow: hidden;
  border-radius: 10px;
  background: var(--gray-bg);
}

.covers.mix {
  grid-template-columns: calc(var(--cover-h) * 1.5) repeat(var(--cols), minmax(0, 1fr));
}

.cell {
  position: relative;
  min-width: 0;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  border: 0;
  background: var(--ui-bg-accented);
  color: #fff;
  cursor: pointer;
}

.cell.big,
.cell.tall {
  grid-row: span 2;
}

.cell img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 36%;
  transition: filter 0.16s ease;
}

.cell .sharp {
  opacity: 0;
  transition: opacity 0.3s ease, filter 0.16s ease;
}

.cell .sharp.ready {
  opacity: 1;
}

/* 停在哪张上，哪张稍微变暗，中间淡淡出现「笔和纸」 */
.pen {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: #0006;
  opacity: 0;
  transition: opacity 0.16s ease;
}

.pen svg {
  width: 32px;
  opacity: 0.88;
}

.big .pen svg,
.covers:not(.mix) .tall .pen svg {
  width: 42px;
}

.covers:not(.picking) .cell:is(:hover, :focus-visible) .pen {
  opacity: 1;
}

.pick {
  position: absolute;
  inset: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.cell .reroll {
  position: absolute;
  right: 8px;
  bottom: 8px;
  max-width: calc(100% - 16px);
  z-index: 1;
}

.reroll .act-btn {
  background: var(--ui-bg);
}

.pick:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

/* 换的时候框住这一格，其他格压暗 */
.picking .cell:not(.on) img {
  filter: brightness(0.55);
}

.picking .cell:not(.on):hover img {
  filter: brightness(0.85);
}

.cell.on::after {
  pointer-events: none;
  content: '';
  position: absolute;
  inset: 0;
  box-shadow: inset 0 0 0 4px var(--sg-accent), inset 0 0 0 5px #0006;
}

.none {
  grid-column: 1 / -1;
  margin: auto;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

/* 没有鼠标的设备：右下角一直留一个图标 */
@media (hover: none) {
  .covers:not(.picking) .pen {
    inset: auto 8px 8px auto;
    width: 38px;
    height: 38px;
    border-radius: 10px;
    background: #141414c4;
    opacity: 1;
  }

  .covers:not(.picking) .cell .pen svg {
    width: 20px;
  }

  .covers:not(.picking).mix .cell:not(.big) .pen {
    display: none;
  }
}

html[data-motion='low'] .cell img,
html[data-motion='low'] .pen {
  transition: none;
}
</style>
