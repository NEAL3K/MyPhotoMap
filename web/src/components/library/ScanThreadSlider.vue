<template>
  <div class="sts">
    <div class="sts-row">
      <span class="sts-name">
        <label class="sts-label" :for="inputId">扫描线程</label>
        <HelpTip :text="`CPU ${physicalCores} 核 ${logicalCores} 线程，默认用 ${defaultThreads} 个；线程越多越快，扫描时电脑会更忙`" />
      </span>
      <input
        :id="inputId"
        class="sts-range"
        type="range"
        :min="1"
        :max="maxThreads"
        step="1"
        :value="modelValue"
        :disabled="disabled"
        aria-label="扫描线程"
        @input="onInput"
        @change="onChange"
      />
      <span class="sts-num">{{ modelValue }}</span>
    </div>
    <p v-if="errorText" class="sts-err" role="alert">{{ errorText }}</p>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import HelpTip from '../settings/HelpTip.vue'

const props = defineProps<{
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

const inputId = useId()

function clamp(raw: string): number {
  const n = Math.round(Number(raw))
  if (!Number.isFinite(n)) return props.defaultThreads
  return Math.max(1, Math.min(Math.max(1, props.maxThreads), n))
}

function onInput(e: Event) {
  emit('update:modelValue', clamp((e.target as HTMLInputElement).value))
}

function onChange(e: Event) {
  emit('change', clamp((e.target as HTMLInputElement).value))
}
</script>

<style scoped>
.sts-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sts-name {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
}

.sts-label {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.sts-range {
  flex: 1;
  min-width: 0;
  margin: 0;
  accent-color: var(--ui-text-highlighted);
  cursor: pointer;
}

.sts-range:disabled {
  opacity: 0.45;
  cursor: default;
}

.sts-range:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 2px;
  border-radius: 4px;
}

.sts-num {
  width: 28px;
  flex-shrink: 0;
  text-align: right;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
}

.sts-err {
  margin: 4px 0 0;
  font-size: var(--sd-fs-cap);
  line-height: 1.4;
  color: var(--ui-error, #e5484d);
}
</style>
