<template>
  <span v-if="count != null" class="trash-tag" role="img" :aria-label="ui('{0} 张在垃圾桶里', count)">
    <TrashIcon width="14" height="14" />{{ count }}
  </span>
  <span v-else class="trash-stamp" :class="{ small }" role="img" :aria-label="ui('在垃圾桶里')">
    <TrashIcon />
  </span>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import TrashIcon from './TrashIcon.vue'

// 只有部分成员在垃圾桶里的组才用右下角的张数。
defineProps<{ count?: number; small?: boolean }>()
</script>

<style scoped src="./trashMark.css"></style>
<style scoped>
.trash-stamp {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 44px;
  height: 44px;
  color: white;
  filter: drop-shadow(0 0 2px #000);
  pointer-events: none;
}
.trash-stamp.small { width: 26px; height: 26px; }
.trash-stamp svg { display: block; width: 100%; height: 100%; }
</style>
