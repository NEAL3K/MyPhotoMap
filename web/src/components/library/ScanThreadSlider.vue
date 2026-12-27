<template>
  <SliderRow
    label="扫描线程"
    :hint="`CPU ${physicalCores} 核 ${logicalCores} 线程，默认用 ${defaultThreads} 个；线程越多越快，扫描时电脑会更忙`"
    :model-value="modelValue"
    :max="Math.max(1, maxThreads)"
    :disabled="disabled"
    :error-text="errorText"
    @update:model-value="emit('update:modelValue', $event)"
    @change="emit('change', $event)"
  />
</template>

<script setup lang="ts">
import SliderRow from './SliderRow.vue'

defineProps<{
  modelValue: number
  physicalCores: number
  logicalCores: number
  defaultThreads: number
  maxThreads: number
  disabled?: boolean
  errorText?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: number): void
  (e: 'change', value: number): void
}>()
</script>
