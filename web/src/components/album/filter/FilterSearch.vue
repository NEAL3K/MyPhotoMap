<template>
  <input
    :value="modelValue"
    type="text"
    class="fs"
    :placeholder="placeholder"
    :aria-label="label"
    spellcheck="false"
    @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
  />
</template>

<script setup lang="ts">
/** 筛选浮层顶部的搜索框：地点、器材共用，样式一致 */
defineProps<{ modelValue: string; placeholder: string; label: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>()
</script>

<style scoped>
.fs {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 0 11px;
  font-size: 13px;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 8px;
  outline: none;
}

.fs:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}
</style>
