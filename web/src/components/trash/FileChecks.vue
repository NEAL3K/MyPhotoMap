<template>
  <div class="checks">
    <label v-for="key in keys" :key="key">
      <input type="checkbox" :checked="isDeleted(choice, key)" :disabled="disabled" @change="emit('toggle', key)" />
      {{ ui('删 {0}', key === 'jpg' ? jpgLabel ?? 'JPG' : 'RAW') }}
    </label>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { isDeleted, type FileKey, type TrashFiles } from '../../utils/trashFiles'
const keys = ['jpg', 'raw'] as const
defineProps<{ choice: TrashFiles; disabled?: boolean; jpgLabel?: string }>()
const emit = defineEmits<{ toggle: [key: FileKey] }>()
</script>

<style scoped>
.checks, label { display: flex; align-items: center; white-space: nowrap; }
.checks { gap: 18px; }
label { gap: 6px; cursor: pointer; padding: 6px 0; }
input { width: 17px; height: 17px; margin: 0; accent-color: var(--g-accent, #a8812a); cursor: inherit; }
</style>
