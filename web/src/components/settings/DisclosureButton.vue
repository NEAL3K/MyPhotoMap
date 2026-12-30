<template>
  <button type="button" class="disclosure" :class="{ standalone: !$slots.default }" :disabled="disabled"
    :aria-label="$slots.default ? undefined : label" :aria-expanded="open" @click="open = !open">
    <span class="title">{{ label }}</span>
    <span v-if="$slots.default" class="value"><slot /></span>
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6 4l4 4-4 4" />
    </svg>
  </button>
</template>

<script setup lang="ts">
defineProps<{ label: string; disabled?: boolean }>()
const open = defineModel<boolean>({ required: true })
</script>

<style scoped>
.disclosure {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 32px;
  padding: 6px 12px 4px;
  border: 0;
  border-radius: 10px 10px 0 0;
  background: transparent;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  text-align: left;
  cursor: pointer;
}

/* 图库在标题下还有常驻的用量条。单独使用时，标题行自己带上同一块底色。 */
.standalone {
  flex: none;
  justify-content: space-between;
  min-height: 36px;
  padding-block: 6px;
  border-radius: 10px;
  background: var(--ui-bg-accented);
}

.disclosure:disabled { opacity: 0.5; cursor: default; }
.disclosure:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: 2px; }
.title {
  font-size: var(--sd-fs-body);
  font-weight: 500;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}
.value {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
  white-space: nowrap;
}
svg { flex-shrink: 0; color: var(--ui-text-muted); transition: transform 0.15s ease; }
.standalone svg { width: 16px; height: 16px; color: var(--ui-text-highlighted); }
.disclosure[aria-expanded=true] svg { transform: rotate(90deg); }
@media (pointer: coarse) {
  .standalone { min-height: 40px; }
}
html[data-motion='low'] svg { transition: none; }
@media (prefers-reduced-motion: reduce) {
  svg { transition: none; }
}
</style>
