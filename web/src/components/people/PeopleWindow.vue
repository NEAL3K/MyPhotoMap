<template>
  <!-- btn-scope 让里面的按钮和图库用同一套样式 -->
  <div class="settings-dialog btn-scope people-overlay" v-on="overlay">
    <div ref="panelRef" class="panel" role="dialog" aria-modal="true" :aria-label="label" tabindex="-1" @focusin="keys.remember">
      <header class="top">
        <slot name="start" />
        <slot name="center" />
        <div class="top-end">
          <slot name="end" />
          <BarButton icon="close" :aria-label="ui('关闭人物')" @click="emit('close')" />
        </div>
      </header>
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
/** 从大图里查看人物时的窗口外框，插槽和 ToolPage 一样。盖在大图上，关闭后回到这张照片 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import { ui } from '../../composables/uiText'
import BarButton from '../page/BarButton.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import '../settings/settings.css'
import '../library/library-buttons.css'

defineProps<{ label: string }>()
const emit = defineEmits<{ close: []; escape: [] }>()

const panelRef = ref<HTMLElement | null>(null)
const overlay = useOverlayDismiss(() => emit('close'))
const keys = dialogKeys(() => panelRef.value, () => emit('escape'))
function onKeydown(e: KeyboardEvent) {
  // 从这里又打开了大图：按键归大图
  if (!document.querySelector('.viewer.nested')) keys.onKey(e)
}
// 下面是大图，它要铺满整个窗口，不留滚动条的空白
const unlockScroll = lockPageScroll('padding')
onMounted(() => {
  keys.open()
  document.addEventListener('keydown', onKeydown)
  panelRef.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
  keys.close()
})
</script>

<style scoped>
/* 高于大图（1000）：从大图里也能打开；低于设置（1050）、地点（1100）和确认框 */
.people-overlay {
  position: fixed;
  inset: 0;
  z-index: 1010;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
  overscroll-behavior: contain;
}

.panel {
  --sd-base: #f1eee6;
  --sd-chrome-line: #e2ddd1;
  --sd-chrome-text: var(--ui-text-muted);
  --sd-chrome-strong: var(--ui-text-highlighted);
  --sd-chrome-hover: #e4dfd3;
  --sd-content: #faf8f3;
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
  /* 操作结果的提示 */
  --p-bg: var(--sd-content);
  --p-text: var(--ui-text-highlighted);
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(1140px, 94vw);
  height: min(820px, 92vh);
  overflow: hidden;
  border: 1px solid #d6d0c3;
  border-radius: 16px;
  background: var(--sd-base);
  color: var(--ui-text);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

html.dark .panel {
  --sd-base: #18181a;
  --sd-chrome-line: rgba(255, 255, 255, 0.08);
  --sd-chrome-text: #a1a1a8;
  --sd-chrome-strong: #f4f4f5;
  --sd-chrome-hover: rgba(255, 255, 255, 0.1);
  --sd-content: #1f1f22;
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
  border-color: var(--sd-chrome-line);
}

.panel:focus {
  outline: none;
}

.top {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 12px 14px 12px 24px;
  border-bottom: 1px solid var(--sd-chrome-line);
}

.top :deep(.back) {
  margin-left: -12px;
}

.top :deep(.find) {
  margin-left: 12px;
}

.top-end {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}

.panel > :deep(.main) {
  background: var(--sd-content);
}

/* 让开底部的操作条 */
.panel > :deep(.album-toast) {
  position: absolute;
  bottom: 84px;
  max-width: calc(100% - 32px);
}

@media (max-width: 760px) {
  /* 放不下时查找框单独一行 */
  .top {
    flex-wrap: wrap;
    padding: 8px 10px 8px 16px;
  }
  .top :deep(.find) {
    order: 1;
    width: calc(100% - 6px);
    margin-left: 0;
  }
  .top-end {
    flex: 0 1 auto;
    margin-left: auto;
  }
}
</style>

<!-- 进出场的 class 由外层的 Transition 加在根元素上 -->
<style>
.people-fade-enter-active,
.people-fade-leave-active {
  transition: opacity 0.2s ease;
}

.people-fade-enter-active > .panel,
.people-fade-leave-active > .panel {
  transition: transform 0.2s ease;
}

.people-fade-enter-from,
.people-fade-leave-to {
  opacity: 0;
}

.people-fade-enter-from > .panel,
.people-fade-leave-to > .panel {
  transform: scale(0.96) translateY(8px);
}

html[data-motion='low'] .people-fade-enter-active,
html[data-motion='low'] .people-fade-leave-active,
html[data-motion='low'] .people-fade-enter-active > .panel,
html[data-motion='low'] .people-fade-leave-active > .panel {
  transition: none;
}
</style>
