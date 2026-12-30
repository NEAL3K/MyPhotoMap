<template>
  <button type="button" :class="adding ? 'list-adding' : 'list-add'" :aria-label="adding ? undefined : label"
    :aria-current="adding ? 'true' : undefined" @click="!adding && emit('add')">
    <span :class="adding ? [thumbClass, 'list-placeholder'] : undefined" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </span>
    <slot v-if="adding" />
  </button>
</template>

<script setup lang="ts">
/** 侧栏末尾的添加按钮。开始添加后留在原位，显示选中行和虚线封面。 */
defineProps<{ adding: boolean; label: string; thumbClass: string }>()
const emit = defineEmits<{ (e: 'add'): void }>()
</script>

<style scoped>
.list-adding {
  margin-top: 4px;
}

svg {
  display: block;
}

button.list-adding .list-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border: 1.5px dashed color-mix(in srgb, var(--sd-chrome-text, var(--ui-text-muted)) 55%, transparent);
  background: transparent;
  color: var(--sd-chrome-text, var(--ui-text-muted));
}

.list-add {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  height: var(--list-add-h, 52px);
  margin-top: 4px;
  padding: 0;
  border: 1px dashed color-mix(in srgb, var(--sd-chrome-text, var(--ui-text-muted)) 50%, transparent);
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text, var(--ui-text-muted));
  cursor: pointer;
}

.list-add:hover:not(:disabled) {
  border-color: var(--sd-chrome-strong, var(--ui-text-highlighted));
  color: var(--sd-chrome-strong, var(--ui-text-highlighted));
}

.list-add:focus-visible {
  outline: 2px solid var(--sd-chrome-text, var(--ui-text-muted));
  outline-offset: 1px;
}
</style>
