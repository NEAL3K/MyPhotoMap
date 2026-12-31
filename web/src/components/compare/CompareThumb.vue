<template>
  <img :class="{ trashed: trash.has(photo.id) }" :src="photo.thumbnailUrl" alt="" draggable="false" />
  <span v-if="photo.rating" class="stars"><StarIcon />{{ photo.rating }}</span>
  <PickIcon v-if="picked.has(photo.id)" class="picked" added />
  <TrashIcon v-if="trash.has(photo.id)" class="trash" />
</template>

<script setup lang="ts">
import { picked } from '../../composables/picks'
import type { Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import StarIcon from '../rating/StarIcon.vue'
import PickIcon from '../gallery/PickIcon.vue'
import TrashIcon from '../trash/TrashIcon.vue'

defineProps<{ photo: Photo }>()
const trash = useTrashStore()
</script>

<style scoped>
img { display: block; width: 100%; height: 100%; object-fit: cover; }
img.trashed { filter: grayscale(1) brightness(.45); }
.stars, .picked, .trash { position: absolute; color: #ffd66b; filter: drop-shadow(0 0 2px #000); }
.stars { left: 6px; bottom: 3px; display: flex; align-items: center; gap: 3px; font-size: 14px; }
.stars svg { fill: currentColor; width: 15px; height: 15px; }
.picked { right: 5px; top: 4px; width: 20px; }
.trash { inset: 0; margin: auto; width: 26px; color: white; }
</style>
