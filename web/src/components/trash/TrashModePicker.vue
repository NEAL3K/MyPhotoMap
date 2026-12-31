<template>
  <div class="mode-picker" @pointerenter="onEnter" @pointerleave="onLeave" @focusin="onFocus" @focusout="onBlur">
    <slot />
    <div v-if="open" class="panel" :class="align">
      <FileOptions :current="trash.defaultFiles" :dark="dark" :only="only" :count="count" @pick="chooseFiles" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 包着「放进垃圾桶」按钮：鼠标停上去（或用 Tab 聚焦）时在上方展开三项。
 * 点其中一项只换选项，面板留着，不会把照片放进垃圾桶
 */
import { computed, onUnmounted, ref } from 'vue'
import FileOptions from './FileOptions.vue'
import { chooseFiles } from './chooseFiles'
import { useTrashStore } from '../../stores/trash'
import type { TrashFiles } from '../../utils/trashFiles'

const props = defineProps<{
  /** 能不能展开。只有一种文件的照片也展开，因为这里换的是之后一直用的选项 */
  active: boolean
  align: 'right' | 'center'
  dark?: boolean
  only?: string
  count?: (files: TrashFiles) => { n: number; skipped: number }
}>()

const trash = useTrashStore()
const hovered = ref(false)
const flashing = ref(false)
const open = computed(() => flashing.value || (hovered.value && props.active))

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
  if (e.pointerType === 'touch') return
  clearTimeout(timer)
  hovered.value = true
}
// 稍等一下再收起，鼠标略微划出去不会马上没了
const onLeave = () => closeIn(260)
function onFocus(e: FocusEvent) {
  if (!(e.target as HTMLElement).matches(':focus-visible')) return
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
</style>
