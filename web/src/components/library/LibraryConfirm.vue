<template>
  <Transition name="lc-fade">
    <div v-if="show" class="lc-mask" @click.self="onCancel">
      <div class="lc-panel" role="alertdialog" aria-modal="true" :aria-label="title">
        <h3 class="lc-title">{{ title }}</h3>
        <div class="lc-body">
          <slot />
        </div>
        <p v-if="error" class="lc-error">{{ error }}</p>
        <div class="lc-actions">
          <button type="button" class="act-btn quiet" :disabled="busy" @click="onCancel">取消</button>
          <button type="button" class="act-btn" :class="danger ? 'danger' : 'primary'" :disabled="busy" @click="emit('confirm')">
            {{ confirmText }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'

const props = defineProps<{
  show: boolean
  title: string
  confirmText: string
  danger?: boolean
  busy?: boolean
  error?: string
}>()
const emit = defineEmits<{ (e: 'confirm'): void; (e: 'cancel'): void }>()

function onCancel() {
  if (props.busy) return
  emit('cancel')
}

// 捕获阶段拦截 Esc，避免同时关闭图库对话框
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !props.show) return
  e.stopImmediatePropagation()
  e.preventDefault()
  onCancel()
}

onMounted(() => document.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown, true))
</script>

<style scoped>
.lc-mask {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.4);
}

.lc-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 420px;
  max-width: 100%;
  max-height: 100%;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 22px 24px;
  box-sizing: border-box;
  border-radius: 12px;
  border: 1px solid var(--sd-chrome-line);
  background: var(--sd-content);
  color: var(--ui-text);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.3);
  /* 面板不在 .lib-main 内，单独套一份日夜配色 */
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
}

:global(html.dark .lc-panel) {
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
}

.lc-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--sd-chrome-strong);
}

.lc-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: var(--sd-fs-body);
  line-height: 1.6;
  color: var(--ui-text-muted);
}

.lc-body :deep(p) {
  margin: 0;
}

.lc-error {
  margin: 0;
  font-size: var(--sd-fs-body);
  color: var(--sd-warn);
}

.lc-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

/* 非危险操作用实心主按钮 */
.lc-actions .act-btn.primary {
  border: 0;
  background: var(--ui-text-highlighted);
  color: var(--ui-bg);
}

.lc-actions .act-btn.primary:hover:not(:disabled) {
  background: var(--ui-text-highlighted);
  opacity: 0.88;
}

.lc-actions .act-btn:disabled {
  opacity: 0.45;
  cursor: default;
  pointer-events: none;
}

.lc-fade-enter-active,
.lc-fade-leave-active {
  transition: opacity 0.15s ease;
}

.lc-fade-enter-from,
.lc-fade-leave-to {
  opacity: 0;
}

:global(html[data-motion='low'] .lc-fade-enter-active),
:global(html[data-motion='low'] .lc-fade-leave-active) {
  transition: none;
}
</style>
