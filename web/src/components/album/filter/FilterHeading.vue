<template>
  <h4 class="fh"><slot /></h4>
</template>

<script setup lang="ts">
/** 筛选浮层里一列（或一块）的小标题：地点、器材的各列共用 */
</script>

<style scoped>
.fh {
  margin: 0;
  min-height: 16px;
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--p-muted);
}
</style>
