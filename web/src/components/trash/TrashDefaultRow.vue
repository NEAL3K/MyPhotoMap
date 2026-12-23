<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">删除照片</span><HelpTip text="同名的 JPG 和 RAW，划掉的是默认删除的" />
      <p v-if="error" class="desc is-error" role="alert">{{ error }}</p>
    </div>
    <FileChips :choices="[trash.defaultFiles]" @toggle="toggle" />
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import HelpTip from '../settings/HelpTip.vue'
import FileChips from './FileChips.vue'
import { useTrashStore } from '../../stores/trash'
import { toggleFile, type FileKey } from '../../utils/trashFiles'

const trash = useTrashStore()
const error = ref('')
async function toggle(key: FileKey) {
  try {
    await trash.setDefault(toggleFile(trash.defaultFiles, key))
    error.value = ''
  } catch (e) {
    error.value = `保存失败：${(e as Error).message}`
  }
}
</script>
