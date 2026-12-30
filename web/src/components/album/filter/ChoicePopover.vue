<template>
  <div class="choices" role="group" :aria-label="label">
    <button v-for="o in options" :key="String(o.value)" type="button" :aria-pressed="value === o.value"
      :disabled="o.count === 0 && value !== o.value" @click="emit('choose', o.value)">
      {{ o.label }}<span v-if="o.count !== undefined">{{ o.count }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
/** 只能选一个的条件浮层（成片、格式），画廊的筛选弹窗用。undefined 表示不限 */
type Value = boolean | undefined
defineProps<{ label: string; value: Value; options: { value: Value; label: string; count?: number }[] }>()
const emit = defineEmits<{ choose: [value: Value] }>()
</script>

<style scoped>
.choices {
  display: grid;
  gap: 2px;
  width: min(220px, calc(100vw - 60px));
}

button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--p-text);
  font: inherit;
  font-size: 16px;
  text-align: left;
  cursor: pointer;
}

button:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

button[aria-pressed='true'] {
  color: var(--sg-accent);
}

button:disabled {
  opacity: 0.4;
  cursor: default;
}

button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

span {
  color: var(--p-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
</style>
