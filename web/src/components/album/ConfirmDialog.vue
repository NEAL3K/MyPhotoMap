<template>
  <DialogShell :title="title" :width="460" :busy="busy" initial-focus=".cd-cancel" @close="emit('cancel')">
    <p class="cd-text">{{ message }}</p>
    <p v-if="detail" class="cd-detail">{{ detail }}</p>
    <p v-if="error" class="cd-error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="ds-btn cd-cancel" :disabled="busy" @click="emit('cancel')">{{ cancelLabel }}</button>
      <button type="button" class="ds-btn" :class="danger ? 'danger' : 'primary'" :disabled="busy" @click="emit('confirm')">{{ busy ? busyLabel : confirmLabel }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
/**
 * 通用确认框：一句标题、一段说明、「取消」和确认两个按钮。
 * 焦点默认落在「取消」上，回车不会误触破坏性的确认；Tab 在两个按钮间切换，Esc 取消。
 * 确认后的实际操作由上层做：busy 时按钮禁用，出错时把提示放进 error。
 */
import DialogShell from './DialogShell.vue'

withDefaults(defineProps<{
  title: string
  message: string
  detail?: string
  confirmLabel?: string
  cancelLabel?: string
  busyLabel?: string
  danger?: boolean
  busy?: boolean
  error?: string
}>(), { confirmLabel: '确定', cancelLabel: '取消', busyLabel: '处理中…', danger: false, busy: false })

const emit = defineEmits<{ (e: 'confirm'): void; (e: 'cancel'): void }>()
</script>

<style scoped>
.cd-text {
  margin: 0;
  font-size: 15px;
  line-height: 1.7;
  color: var(--p-text);
}

.cd-detail {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--p-muted);
}

.cd-error {
  margin: 12px 0 0;
  font-size: 13px;
  color: #b4472c;
}

:global(.dark .cd-error) {
  color: #e48a6c;
}
</style>
