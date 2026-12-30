<template>
  <PillButton class="back">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m11 5-7 7 7 7M4.5 12H20" /></svg><slot>{{ ui('返回画廊') }}</slot>
  </PillButton>
</template>

<script setup lang="ts">
/** 条件行最左边：离开搜索结果，回到搜索前的位置 */
import { ui } from '../../../composables/uiText'
import PillButton from './PillButton.vue'
</script>

<style scoped>
.back.find-btn {
  height: 32px;
  margin-right: 4px;
  padding: 0 12px;
}
</style>
