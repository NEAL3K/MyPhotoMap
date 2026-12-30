<template>
  <svg viewBox="0 0 24 24" role="img" :aria-label="ui('已完成')"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
</template>

<script setup lang="ts">
/** 识别完了的勾 */
import { ui } from '../../composables/uiText'
</script>

<style scoped>
svg {
  display: inline-block;
  width: 14px;
  height: 14px;
  margin-left: 7px;
  vertical-align: -2px;
  fill: none;
  stroke: var(--sd-ok);
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
