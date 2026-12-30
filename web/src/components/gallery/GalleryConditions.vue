<template>
  <div class="conds" role="group" :aria-label="ui('筛选条件')">
    <div class="line">
      <slot name="date" />
      <slot name="status" />
      <!-- FindPhotos 把按画面找图的状态放到这里 -->
      <div ref="statusHost" class="status"></div>
      <button v-for="c in conditions" :key="c.key" type="button" class="chip" :aria-label="ui('移除条件：{0}', c.label)" @click="emit('drop', c)">
        <span class="chip-text" v-tooltip.bottom.overflow="c.label">{{ c.label }}</span><XIcon />
      </button>
      <button v-if="sceneText" type="button" class="chip" :aria-label="ui('移除条件：{0}', sceneText)" @click="emit('drop-scene')">
        <span class="chip-text">{{ sceneText }}</span><XIcon />
      </button>
      <template v-if="conditions.length || sceneText">
        <button type="button" class="act" @click="emit('clear')">{{ ui('清空条件') }}</button>
        <button v-if="canSave" type="button" class="act" :disabled="saveDisabled" @click="emit('save')">{{ ui('存成相册') }}</button>
      </template>
    </div>
    <span v-if="total !== undefined" class="total" role="status">{{ isEnglish ? photoCountText(total) : `共 ${total} 张` }}</span>
  </div>
</template>

<script lang="ts">
/** 这一行的高度（px）。排版和滚动定位在它出现的同一帧就要用到，所以是固定值 */
export const CONDITIONS_HEIGHT = 38
</script>

<script setup lang="ts">
/**
 * 顶部栏下面的一行，只在有内容时出现：筛选条件、搜照片文字和按画面找图的状态，右端是结果的张数。
 * 窗口窄时一直在，最前面是日期。
 */
import { h, ref } from 'vue'
import { isEnglish, photoCountText, ui } from '../../composables/uiText'
import type { Condition } from '../../utils/galleryConditions'

defineProps<{
  conditions: Condition[]
  /** 场景与物品不属于相册条件，单独一个标签 */
  sceneText: string
  canSave: boolean
  saveDisabled: boolean
  /** 结果的张数。还没回来时不写 */
  total?: number
}>()
const emit = defineEmits<{ drop: [condition: Condition]; 'drop-scene': []; clear: []; save: [] }>()

const statusHost = ref<HTMLElement | null>(null)
defineExpose({ statusHost })

const XIcon = () => h('svg', {
  viewBox: '0 0 24 24', width: 11, height: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6, 'stroke-linecap': 'round', 'aria-hidden': 'true',
}, h('path', { d: 'M5 5l14 14M19 5L5 19' }))
</script>

<style scoped>
.conds {
  position: fixed;
  top: var(--bar-h);
  left: var(--nav-w);
  right: var(--scroll-lock-w, 0px);
  z-index: 27;
  display: flex;
  align-items: center;
  gap: 4px;
  box-sizing: border-box;
  height: 38px;
  padding: 0 calc(var(--edge) - var(--scroll-lock-w, 0px)) 0 var(--inset);
  background: color-mix(in srgb, var(--g-bg) 98%, transparent);
  font-size: 15px;
}

/* 放不下时左右滚动，这一行始终一样高 */
.line {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 4px;
  min-width: 0;
  height: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}

.line > *,
.line > :slotted(*) {
  flex: none;
}

.status:empty {
  display: none;
}

.line :deep(.pill) {
  height: 32px;
  padding: 0 12px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 9px 0 12px;
  border: 1px solid var(--g-border);
  border-radius: 99px;
  background: color-mix(in srgb, var(--g-bg) 91%, var(--g-text));
  color: var(--g-text);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

html.dark .chip {
  border-color: #ffffff24;
}

.chip:hover {
  background: color-mix(in srgb, var(--g-bg) 86%, var(--g-text));
}

.chip-text {
  max-width: 280px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.chip svg {
  flex: none;
  color: var(--g-text-muted);
}

.act {
  height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--gold);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

.act:hover:not(:disabled) {
  background: color-mix(in srgb, var(--g-text) 7%, transparent);
}

.act:disabled {
  opacity: 0.5;
  cursor: default;
}

.chip:focus-visible,
.act:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: -2px;
}

.total {
  flex: none;
  padding-left: 12px;
  color: var(--g-text-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
