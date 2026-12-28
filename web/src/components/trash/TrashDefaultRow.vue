<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">{{ ui('删除照片') }}</span>
      <p v-if="error" class="desc is-error" role="alert">{{ error }}</p>
    </div>
    <FileChecks :choice="trash.defaultFiles" :disabled="saving" @toggle="toggle" />
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { ref } from 'vue'
import FileChecks from './FileChecks.vue'
import { useTrashStore } from '../../stores/trash'
import { toggleFile, type FileKey } from '../../utils/trashFiles'

const trash = useTrashStore()
const saving = ref(false)
const error = ref('')
async function toggle(key: FileKey) {
  saving.value = true
  try {
    await trash.setDefault(toggleFile(trash.defaultFiles, key))
    error.value = ''
  } catch (e) {
    error.value = ui('保存失败：{0}', (e as Error).message)
  } finally {
    saving.value = false
  }
}
</script>
