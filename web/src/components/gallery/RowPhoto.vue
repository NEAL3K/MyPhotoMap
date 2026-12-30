<template>
  <button type="button" class="row-photo" :style="{ left: `${cell.left}px`, top: `${cell.top}px`, width: `${cell.width}px`, height: `${cell.height}px`, ...placeholderStyle(cell.card.photo) }">
    <img :src="cell.card.photo.thumbnailUrl" alt="" decoding="async" draggable="false" />
    <slot />
  </button>
</template>

<script setup lang="ts">
/** 等高行里只管点一下的照片（某个人的照片、地点、换封面），放进 PhotoRows 的 cell 插槽。aria-label 写在组件标签上 */
import { placeholderStyle } from '../../utils/thumbhash'
import type { Cell } from './galleryRows'

defineProps<{ cell: Cell }>()
</script>

<style scoped>
.row-photo {
  position: absolute;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: var(--card-radius, 3px);
  background-color: var(--ui-bg-accented);
  cursor: pointer;
}

.row-photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.row-photo:hover img {
  filter: brightness(1.1);
}

.row-photo:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}
</style>
