<template>
  <DialogShell :title="title" :width="460" :busy="busy" class="cd-shell" initial-focus=".cd-cancel" @close="emit('cancel')">
    <p v-if="message" class="cd-text">{{ message }}</p>
    <p v-if="detail" class="cd-detail">{{ detail }}</p>
    <div v-if="$slots.default" class="cd-content"><slot /></div>
    <p v-if="error" class="cd-error" role="alert">{{ error }}</p>
    <template #footer>
      <label v-if="skipId" class="cd-skip"><input v-model="skip" type="checkbox" :disabled="busy" />{{ ui('以后不再显示') }}</label>
      <button type="button" class="ds-btn cd-cancel" :disabled="busy" @click="emit('cancel')">{{ cancelLabel ?? ui('取消') }}</button>
      <button type="button" class="ds-btn cd-confirm" :class="danger ? 'danger' : 'primary'" :disabled="busy || disabled" @click="emit('confirm', submittedId(skipId, skip, true))">{{ busy ? busyLabel ?? ui('处理中…') : confirmLabel ?? ui('确定') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 通用确认框：一句标题、一段说明、「取消」和确认两个按钮。
 * 焦点默认落在「取消」上，回车不会误触破坏性的确认；Tab 在两个按钮间切换，Esc 取消。
 * 确认后的实际操作由上层做：busy 时按钮禁用，出错时把提示放进 error。
 * 传 skipId 就在左下角多一个「以后不再显示」：勾选并确认后由调用方在操作成功时记住（composables/confirmSkip.ts）。
 */
import { ref } from 'vue'
import DialogShell from './DialogShell.vue'
import { submittedId, type ConfirmChoice, type ConfirmId } from '../../composables/confirmSkip'

withDefaults(defineProps<{
  title: string
  message?: string
  detail?: string
  confirmLabel?: string
  cancelLabel?: string
  busyLabel?: string
  danger?: boolean
  busy?: boolean
  error?: string
  skipId?: ConfirmId
  disabled?: boolean
}>(), { danger: false, busy: false })

const emit = defineEmits<{ (e: 'confirm', id?: ConfirmChoice): void; (e: 'cancel'): void }>()

const skip = ref(false)
</script>

<style scoped>
.cd-shell {
  --p-text: var(--ui-text-highlighted);
  --p-muted: var(--ui-text-muted);
  --p-line: var(--ui-border-accented);
  --cd-danger: #b4472c;
  position: fixed;
  inset: 0;
  z-index: 1200;
}

.dark .cd-shell,
.cd-shell.dark {
  color-scheme: dark;
  --cd-danger: #e48a6c;
}

.cd-shell :deep(.ds-foot) {
  flex-wrap: wrap;
}

.cd-shell :deep(.ds-foot .ds-btn.danger) {
  background: transparent;
  color: var(--cd-danger);
  border-color: currentColor;
}

.cd-shell :deep(.ds-foot .ds-btn.danger:hover:not(:disabled)) {
  background: color-mix(in srgb, var(--cd-danger) 10%, transparent);
}

.cd-content {
  display: grid;
  gap: 10px;
  font-size: var(--pf-btn, 15px);
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.cd-content :deep(p) {
  margin: 0;
}

@media (max-width: 470px) {
  .cd-skip { flex-basis: 100%; }
}

.cd-text {
  margin: 0;
  font-size: var(--pf-btn, 15px);
  line-height: 1.7;
  color: var(--p-text);
}

.cd-skip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  margin-right: auto;
  font-size: var(--pf-sub, 14px);
  color: var(--p-muted);
  cursor: pointer;
  white-space: nowrap;
}

.cd-skip input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--sg-accent);
  cursor: pointer;
}

.cd-detail {
  margin: 10px 0 0;
  font-size: var(--pf-sub, 13px);
  line-height: 1.7;
  color: var(--p-muted);
}

.cd-error {
  margin: 12px 0 0;
  font-size: var(--pf-sub, 13px);
  color: #b4472c;
}

:global(.dark .cd-error) {
  color: #e48a6c;
}
</style>
