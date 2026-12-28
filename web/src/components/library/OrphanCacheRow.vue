<template>
  <p v-if="files > 0" class="ocr">
    <span>{{ ui('另有无对应照片的残留缓存 {0}', formatBytes(bytes)) }}</span>
    <span class="ocr-sep" aria-hidden="true"> · </span>
    <span class="tip-host" v-tooltip="hasActiveTask ? ui('有任务在进行，完成后再清理') : ''">
      <button type="button" class="ocr-clean" :disabled="hasActiveTask || busy"
        :aria-label="ui('清理残留缓存')" @click="emit('clean')">{{ ui('清理') }}</button>
    </span>
  </p>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { formatBytes } from './types'

defineProps<{
  files: number
  bytes: number
  hasActiveTask?: boolean
  busy?: boolean
}>()

const emit = defineEmits<{
  (e: 'clean'): void
}>()
</script>

<style scoped>
.ocr {
  display: flex;
  align-items: center;
  margin: 0;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.ocr-sep {
  white-space: pre;
}

.ocr-clean {
  min-width: 32px;
  min-height: 32px;
  margin: -6px 0 -6px -4px;
  padding: 0 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
  transition: color 0.15s ease;
}

.ocr-clean:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
  text-decoration: underline;
}

.ocr-clean:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.ocr-clean:disabled {
  opacity: 0.45;
  cursor: default;
}

html[data-motion='low'] .ocr-clean {
  transition: none;
}
</style>
