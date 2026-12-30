<template>
  <DialogShell :title="ui('选择识别范围')" :width="516" :busy="busy" class="scope-shell" @close="emit('close')">
    <FolderTreePopover scope :filter="filter" :folders="folders" @change="filter = $event" />
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ ui('取消') }}</button>
      <button type="button" class="ds-btn primary" :disabled="busy || !filter.folders?.length" @click="start">{{ ui('开始识别') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { refreshStatus } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { startPeople } from '../../utils/peopleApi'
import type { LibraryFolderTree, PhotoFilter } from '../../utils/suggestionsApi'
import DialogShell from '../album/DialogShell.vue'
import FolderTreePopover from '../album/filter/FolderTreePopover.vue'

/** 选哪些文件夹里的照片识别人物；默认一个都不选 */
const props = defineProps<{ selected: string[] }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const filter = ref<PhotoFilter>(props.selected.length ? { folders: [...props.selected] } : {})
const folders = ref<LibraryFolderTree[]>([])
const busy = ref(false)
const error = ref('')

onMounted(async () => {
  try {
    const res = await fetch('/api/libraries/folders')
    if (!res.ok) throw new Error(ui('请求失败（{0}）', res.status))
    folders.value = ((await res.json()) as { libraries: LibraryFolderTree[] }).libraries
  } catch (e) {
    error.value = ui('读取失败：{0}', (e as Error).message)
  }
})

async function start() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await startPeople(filter.value.folders)
    await refreshStatus()
    emit('close')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.scope-shell {
  --p-text: var(--ui-text-highlighted);
  --p-muted: var(--ui-text-muted);
  --p-line: var(--ui-border-accented);
  --p-bg: var(--sg-panel);
  position: fixed;
  inset: 0;
  z-index: 1200;
  font-family: var(--font-kaiti);
}

.scope-shell :deep(button),
.scope-shell :deep(input) {
  font-family: inherit;
}

.error {
  margin: 10px 0 0;
  color: #b4472c;
  font-size: var(--pf-sub, 14px);
}

html.dark .error {
  color: #e48a6c;
}
</style>
