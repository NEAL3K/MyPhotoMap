<template>
  <div ref="root" class="layout-menu" @focusout="onFocusOut">
    <button ref="trigger" type="button" class="tool-btn" :aria-expanded="open" @click="open = !open">
      <span class="label">{{ label }}</span>
      <svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
    </button>
    <div v-if="open" class="menu" role="group" :aria-label="ui('文件夹')">
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <FolderTreePopover v-else :filter="{ folders }" :folders="tree" :tip="tip" @change="emit('update:folders', $event.folders ?? [])" />
    </div>
  </div>
</template>

<script setup lang="ts">
/** 对照照片页选文件夹：与筛选栏的文件夹条件是同一棵树 */
import { computed, ref, watch } from 'vue'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { ui } from '../../composables/uiText'
import { fetchFolders } from '../../utils/compareApi'
import { folderDisplayName } from '../../utils/folderPath'
import type { LibraryFolderTree } from '../../utils/suggestionsApi'
import FolderTreePopover from '../album/filter/FolderTreePopover.vue'

const props = defineProps<{ folders: string[]; /** 没选时按钮上的文字 */ placeholder: string; tip?: string }>()
const emit = defineEmits<{ 'update:folders': [folders: string[]] }>()

const label = computed(() => {
  const n = props.folders.length
  return !n ? props.placeholder : n === 1 ? folderDisplayName(props.folders[0]) : ui('{0} 个文件夹', n)
})

const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const open = ref(false)
usePopoverDismiss(open, root, trigger)

const tree = ref<LibraryFolderTree[]>([])
const error = ref('')
watch(open, async (on) => {
  if (!on) return
  try {
    tree.value = await fetchFolders()
    error.value = ''
  } catch (e) {
    error.value = (e as Error).message
  }
})

function onFocusOut(event: FocusEvent) {
  if (event.relatedTarget && !root.value?.contains(event.relatedTarget as Node)) open.value = false
}
</script>

<style scoped src="../toolbarMenu.css"></style>
<style scoped>
.tool-btn {
  max-width: 100%;
  height: 36px;
  padding: 0 14px;
  border-radius: 18px;
  font-family: inherit;
  font-size: 15px;
}

.label { overflow: hidden; text-overflow: ellipsis; }

.menu {
  right: auto;
  left: 0;
  padding: 14px;
}

.err { margin: 0; font-size: 14px; }

@media (max-width: 1024px), (pointer: coarse) {
  .tool-btn { height: 44px; border-radius: 22px; }
}

/* 窄屏时浮层与所在的一行同宽 */
@media (max-width: 740px) {
  .layout-menu { position: static; flex: 0 1 auto; min-width: 0; }
  .menu { right: 0; }
}
</style>
