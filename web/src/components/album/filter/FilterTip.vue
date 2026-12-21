<template>
  <p class="ft"><slot /></p>
</template>

<script setup lang="ts">
/** 浮层底部的说明文字：位置、字号、颜色在所有筛选浮层里一致 */
</script>

<style scoped>
.ft {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}
</style>
