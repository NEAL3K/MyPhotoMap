<template>
  <div class="maint-head">
    <h2 class="title">{{ ui('空间与维护') }}<slot name="help" /></h2>
    <slot />
    <CacheTotal :bytes="bytes" :ready="ready" />
  </div>
</template>

<script setup lang="ts">
/** 「空间与维护」的标题行：左边标题，右边缓存合计。列表和关系图共用，切换时位置不变 */
import { ui } from '../../composables/uiText'
import CacheTotal from './CacheTotal.vue'

defineProps<{ bytes: number; ready: boolean }>()
</script>

<style scoped>
.maint-head {
  display: flex;
  align-items: center;
  gap: 8px 28px;
  min-height: 26px;
  margin-bottom: 14px;
}

.title {
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 0;
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--pf-main, var(--sd-fs-body));
  font-weight: 600;
  letter-spacing: 0.05em;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}
</style>
