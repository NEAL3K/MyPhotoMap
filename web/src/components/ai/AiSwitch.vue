<template>
  <button type="button" class="ai-switch" role="switch" :aria-checked="on" :data-some="!on && some ? '' : undefined"
    :aria-label="label" :disabled="disabled" @click="emit('change', !on)"><i /></button>
</template>

<script setup lang="ts">
/** 识别的开关。some 是几个图库里只开了一部分，圆点停在中间，点一下全部开启 */
defineProps<{ on: boolean; label: string; some?: boolean; disabled?: boolean }>()
const emit = defineEmits<{ change: [on: boolean] }>()
</script>

<style scoped>
.ai-switch {
  --k: 1px;
  position: relative;
  flex: none;
  width: calc(40 * var(--k));
  height: calc(28 * var(--k));
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.ai-switch::before {
  content: '';
  position: absolute;
  top: calc(5 * var(--k));
  left: calc(2 * var(--k));
  width: calc(36 * var(--k));
  height: calc(18 * var(--k));
  border-radius: 99px;
  background: color-mix(in srgb, var(--ui-text-highlighted) 22%, transparent);
  transition: background-color 0.18s;
}

i {
  position: absolute;
  top: calc(8 * var(--k));
  left: calc(5 * var(--k));
  width: calc(12 * var(--k));
  height: calc(12 * var(--k));
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgb(0 0 0 / 27%);
  transition: transform 0.18s;
}

.ai-switch[aria-checked='true']::before {
  background: var(--sg-accent);
}

.ai-switch[aria-checked='true'] i {
  transform: translateX(calc(18 * var(--k)));
}

.ai-switch[data-some]::before {
  background: color-mix(in srgb, var(--sg-accent) 45%, transparent);
}

.ai-switch[data-some] i {
  transform: translateX(calc(9 * var(--k)));
}

.ai-switch:focus-visible {
  border-radius: 8px;
  outline: 2px solid var(--sg-accent);
}

.ai-switch:disabled {
  opacity: 0.35;
  cursor: default;
}

/* 列表里字大，开关跟着放大 */
@media (min-width: 1700px) {
  .ai-switch.large {
    --k: 1.25px;
  }
}

html[data-motion='low'] .ai-switch::before,
html[data-motion='low'] i {
  transition: none;
}
</style>
