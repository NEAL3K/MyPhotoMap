<template>
  <Teleport to="body">
    <ConfirmDialog v-if="scenes.asking" :title="scenes.asking.title" :message="scenes.asking.message"
      :confirm-label="scenes.asking.label" :disabled="scenes.blocked" :busy="scenes.busy" :busy-label="scenes.progress || undefined"
      :error="scenes.saveError" @cancel="scenes.asking = null" @confirm="scenes.save">
      <img v-if="scenes.asking.photo" class="confirm-photo" :src="scenes.asking.photo.thumbnailUrl" alt="" />
    </ConfirmDialog>
  </Teleport>
</template>
<script setup lang="ts">
import ConfirmDialog from '../album/ConfirmDialog.vue'
import type { Scenes } from './useScenes'
defineProps<{ scenes: Scenes }>()
</script>
<style scoped>
.confirm-photo { display: block; margin: auto; max-height: 32vh; max-width: 100%; border-radius: 8px; }
</style>
