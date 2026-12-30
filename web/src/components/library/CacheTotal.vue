<template>
  <span class="cache-total">{{ ui('缓存') }} <b>{{ ready ? formatBytes(bytes) : '—' }}</b></span>
</template>

<script setup lang="ts">
/** 「缓存 xx MB」：列表和关系图的标题行、全部图库的容量条上方共用 */
import { ui } from '../../composables/uiText'
import { formatBytes } from './types'

defineProps<{ bytes: number; ready: boolean }>()
</script>

<style scoped>
.cache-total {
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
  white-space: nowrap;
}

.cache-total b {
  font-weight: 600;
  color: var(--ui-text-highlighted);
}
</style>
