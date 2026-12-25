<template>
  <div>
    <div class="sr-row">
      <span class="sr-name">
        <label class="sr-label" :for="inputId">{{ label }}</label>
        <HelpTip :text="hint" />
      </span>
      <input
        :id="inputId"
        class="sr-range"
        type="range"
        :min="1"
        :max="max"
        step="1"
        :value="modelValue"
        :disabled="disabled"
        @input="emit('update:modelValue', read($event))"
        @change="emit('change', read($event))"
      />
      <span class="sr-num">{{ modelValue }}</span>
    </div>
    <p v-if="errorText" class="sr-err" role="alert">{{ errorText }}</p>
  </div>
</template>

<script setup lang="ts">
// 「名称 + 滑块 + 数字」一行：扫描线程、HEIC 同时解码共用
import { useId } from 'vue'
import HelpTip from '../settings/HelpTip.vue'

const props = defineProps<{
  modelValue: number
  label: string
  hint: string
  max: number
  /** 能选到的最大值，默认到头；拖过了就停在这里 */
  limit?: number
  disabled?: boolean
  errorText?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: number): void
  (e: 'change', value: number): void
}>()

const inputId = useId()

function read(e: Event): number {
  const el = e.target as HTMLInputElement
  const n = Math.max(1, Math.min(props.limit ?? props.max, Math.round(Number(el.value)) || 1))
  // 数值没变时界面不会重画，滑块要自己拉回来
  el.value = String(n)
  return n
}
</script>

<style scoped>
.sr-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sr-label {
  flex-shrink: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.sr-name {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  /* 上下排几条时由外层给同样的宽度，滑块左端对齐 */
  min-width: var(--slider-label-width, 0);
}

.sr-range {
  flex: 1;
  min-width: 0;
  margin: 0;
  accent-color: var(--ui-text-highlighted);
  cursor: pointer;
}

.sr-range:disabled {
  opacity: 0.45;
  cursor: default;
}

.sr-range:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 2px;
  border-radius: 4px;
}

.sr-num {
  width: 28px;
  flex-shrink: 0;
  text-align: right;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
}

.sr-err {
  margin: 4px 0 0;
  font-size: var(--sd-fs-cap);
  line-height: 1.4;
  color: var(--ui-error, #e5484d);
}
</style>
