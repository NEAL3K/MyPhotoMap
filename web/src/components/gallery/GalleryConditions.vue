<template>
  <div class="conds" role="group" :aria-label="ui('筛选条件')">
    <div class="chips">
      <span v-for="c in conditions" :key="c.key" class="chip">
        <span class="chip-text" v-tooltip.bottom.overflow="c.label">{{ c.label }}</span>
        <button type="button" :aria-label="ui('移除条件：{0}', c.label)" @click="emit('drop', c)"><XIcon /></button>
      </span>
      <span v-if="sceneText" class="chip">
        <span class="chip-text">{{ sceneText }}</span>
        <button type="button" :aria-label="ui('移除条件：{0}', sceneText)" @click="emit('drop-scene')"><XIcon /></button>
      </span>
    </div>
    <button type="button" class="act" @click="emit('clear')">{{ ui('清空条件') }}</button>
    <button v-if="canSave" type="button" class="act" :disabled="saveDisabled" @click="emit('save')">{{ ui('存成相册') }}</button>
    <span v-if="shown !== undefined" class="count" role="status">
      <template v-if="isEnglish"><b>{{ shown }} of </b>{{ photoCountText(total) }}</template>
      <template v-else>筛出 <b>{{ shown }}</b> 张 · 共 {{ total }} 张</template>
    </span>
  </div>
</template>

<script lang="ts">
/** 这一行的高度（px）。排版和滚动定位在它出现的同一帧就要用到，所以是固定值 */
export const CONDITIONS_HEIGHT = 40
</script>

<script setup lang="ts">
/** 画廊当前的筛选条件，固定在顶部栏和日期行下面。位置由画廊页的 --cond-top 决定 */
import { h } from 'vue'
import { isEnglish, photoCountText, ui } from '../../composables/uiText'
import type { Condition } from '../../utils/galleryConditions'

defineProps<{
  conditions: Condition[]
  /** 场景与物品不属于相册条件，单独一个标签 */
  sceneText: string
  canSave: boolean
  saveDisabled: boolean
  /** 筛出的张数。结果还没回来，或按相关性排序时不写 */
  shown?: number
  total: number
}>()
const emit = defineEmits<{ drop: [condition: Condition]; 'drop-scene': []; clear: []; save: [] }>()

const XIcon = () => h('svg', {
  viewBox: '0 0 24 24', width: 11, height: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'aria-hidden': 'true',
}, h('path', { d: 'M5 5l14 14M19 5L5 19' }))
</script>

<style scoped>
.conds {
  position: fixed;
  top: var(--cond-top);
  left: var(--nav-w);
  right: var(--scroll-lock-w, 0px);
  z-index: 27;
  display: flex;
  align-items: center;
  gap: 4px;
  box-sizing: border-box;
  height: 40px;
  padding: 0 calc(72px - var(--scroll-lock-w, 0px)) 4px var(--main-left);
  background: var(--g-bg);
  font-size: 15px;
}

/* 放不下时横向滚动，这一行始终一样高 */
.chips {
  display: flex;
  min-width: 0;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.chip {
  display: inline-flex;
  flex: none;
  align-items: center;
  box-sizing: border-box;
  height: 32px;
  padding-left: 12px;
  border: 1px solid var(--g-border);
  border-radius: 99px;
  background: var(--g-surface);
}

.chip-text {
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  height: 32px;
  border: 0;
  background: none;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.chip button {
  width: 30px;
  height: 30px;
  border-radius: 99px;
  color: var(--g-text-muted);
}

.act {
  padding: 0 9px;
  border-radius: 8px;
  color: var(--sg-accent);
}

.chip button:hover,
.act:hover:not(:disabled) {
  background: color-mix(in srgb, var(--g-text) 9%, transparent);
}

.act:disabled {
  opacity: 0.5;
  cursor: default;
}

button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.count {
  margin-left: auto;
  padding-left: 12px;
  color: var(--g-text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.count b {
  color: var(--g-text);
  font-weight: 500;
}
</style>
