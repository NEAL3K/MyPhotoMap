<template>
  <SegmentedControl class="page-tabs" :options="options" :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)" />
</template>

<script setup lang="ts" generic="T extends string">
/** 顶上正中间的切换，四页同一个样子。aria-label 写在组件标签上 */
import SegmentedControl, { type SegmentedOption } from '../settings/SegmentedControl.vue'

defineProps<{ options: ReadonlyArray<SegmentedOption<T>>; modelValue: T }>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
</script>

<style scoped>
.page-tabs.seg {
  height: 36px;
  box-sizing: border-box;
  padding: 3px;
  border: 1px solid color-mix(in srgb, var(--gray-text) 8%, transparent);
  border-radius: 10px;
  background: transparent;
}

.page-tabs :deep(.seg-btn) {
  min-width: var(--tab-w, 96px);
  height: 100%;
  padding: 0 14px;
  border-radius: 8px;
  font-size: var(--pf-btn, 16px);
}

.page-tabs.seg :deep(.seg-thumb) {
  border-radius: 8px;
  background: color-mix(in srgb, var(--gray-text) 13%, var(--gray-bg));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--gray-text) 32%, transparent);
}

@media (min-width: 1700px) {
  .page-tabs.seg {
    height: 40px;
  }

  .page-tabs :deep(.seg-btn) {
    min-width: var(--tab-w, 113px);
  }
}

@media (max-width: 800px) {
  .page-tabs :deep(.seg-btn) {
    min-width: 0;
  }
}
</style>
