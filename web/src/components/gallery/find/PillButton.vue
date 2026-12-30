<template>
  <button type="button" class="find-btn"><slot /></button>
</template>

<script setup lang="ts">
/** 搜索结果里的按钮：返回画廊、显示全部、以文搜图 */
</script>

<style scoped>
.find-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 99px;
  background: color-mix(in srgb, var(--g-text) 9%, transparent);
  color: var(--g-text);
  font-family: var(--font-kaiti);
  font-size: 16px;
  white-space: nowrap;
  cursor: pointer;
}

.find-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--g-text) 15%, transparent);
}

.find-btn:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: -2px;
}

.find-btn :deep(svg) {
  flex: none;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
