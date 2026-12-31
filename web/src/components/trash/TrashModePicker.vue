<template>
  <div class="mode-picker" @pointerenter="onEnter" @pointerleave="onLeave" @focusin="onFocus" @focusout="onBlur">
    <slot />
    <div v-if="open" class="panel" :class="[align, { down }]">
      <FileOptions :current="itemFiles ?? trash.defaultFiles" :restore="!!itemFiles" :dark="dark" :only="only" :count="count" @pick="pick" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 包着「放进垃圾桶」按钮：鼠标停上去（或用 Tab 聚焦）时展开三项。
 * 点其中一项只换选项，面板留着，不会把照片放进垃圾桶
 */
import { computed, onUnmounted, ref } from 'vue'
import FileOptions from './FileOptions.vue'
import { chooseFiles } from './chooseFiles'
import { useTrashStore } from '../../stores/trash'
import type { TrashFiles } from '../../utils/trashFiles'

const props = defineProps<{
  /** 普通照片可换之后的默认选项，桶内只有成对文件可换。 */
  active: boolean
  align: 'right' | 'center'
  dark?: boolean
  down?: boolean
  /** 已在垃圾桶里时只改这一张，未放入时改默认选项。 */
  itemFiles?: TrashFiles
  only?: string
  count?: (files: TrashFiles) => { n: number; skipped: number }
}>()

const emit = defineEmits<{ change: [files: TrashFiles] }>()
function pick(files: TrashFiles) {
  if (props.itemFiles) emit('change', files)
  else void chooseFiles(files)
}

const trash = useTrashStore()
const hovered = ref(false)
const flashing = ref(false)
const open = computed(() => props.active && (flashing.value || hovered.value))

let timer: ReturnType<typeof setTimeout> | undefined
function close() {
  clearTimeout(timer)
  hovered.value = flashing.value = false
}
function closeIn(ms: number) {
  clearTimeout(timer)
  timer = setTimeout(close, ms)
}
function onEnter(e: PointerEvent) {
  if (e.pointerType === 'touch' || !props.active) return
  clearTimeout(timer)
  hovered.value = true
}
// 稍等一下再收起，鼠标略微划出去不会马上没了
function onLeave(e: PointerEvent) {
  if (!props.down || !(e.currentTarget as HTMLElement).querySelector(':focus-visible')) closeIn(260)
}
function onFocus(e: FocusEvent) {
  if (!props.active || !(e.target as HTMLElement).matches(':focus-visible')) return
  clearTimeout(timer)
  hovered.value = true
}
function onBlur(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null) && !(e.currentTarget as HTMLElement).matches(':hover')) close()
}
/** 用快捷键换了选项：露出来一下，让人看见换成了什么 */
function flash() {
  flashing.value = true
  if (!hovered.value) closeIn(1500)
}
onUnmounted(() => clearTimeout(timer))
defineExpose({ open, flash, close })
</script>

<style scoped>
.mode-picker {
  position: relative;
  display: flex;
  align-items: center;
}
.panel {
  position: absolute;
  z-index: 3;
  bottom: calc(100% + 10px);
  width: max-content;
}
.panel.right { right: 0; }
.panel.center { left: 50%; translate: -50% 0; }
/* 面板和按钮之间垫一段，鼠标移过去时不会收起 */
.panel::after {
  content: '';
  position: absolute;
  inset: 100% 0 auto;
  height: 14px;
}
.panel.down {
  bottom: auto;
  top: calc(100% + 12px);
  max-width: min(256px, 100vw - 24px);
}
.panel.down::after { inset: auto 0 100%; }
.panel.down :deep(.options) {
  max-height: calc(100dvh - var(--v-top-h) - 24px);
  overflow-y: auto;
  min-width: min(190px, 100vw - 24px);
}
@media (max-width: 560px) {
  .mode-picker:has(.panel.down) { position: static; }
  .panel.down.center { right: 0; left: auto; translate: none; }
}
</style>
