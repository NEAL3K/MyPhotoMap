<template>
  <div ref="root" class="layout-menu" @focusout="onFocusOut">
    <button ref="trigger" type="button" class="act-btn tool-btn" :aria-label="label" :aria-expanded="open" @click="open = !open">
      <span class="label" v-tooltip.overflow="label">{{ label }}</span>
      <svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
    </button>
    <div v-if="open" ref="menu" class="menu" role="group" :aria-label="ui('文件夹')">
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <FolderTreePopover v-else :filter="{ folders }" :folders="tree" :tip="tip" @change="emit('update:folders', $event.folders ?? [])" />
    </div>
  </div>
</template>

<script setup lang="ts">
/** 对照照片窗口选文件夹：与筛选栏的文件夹条件是同一棵树 */
import { computed, ref, watch } from 'vue'
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { ui, isEnglish } from '../../composables/uiText'
import { fetchFolders } from '../../utils/compareApi'
import { folderDisplayName } from '../../utils/folderPath'
import type { LibraryFolderTree } from '../../utils/suggestionsApi'
import FolderTreePopover from '../album/filter/FolderTreePopover.vue'

const props = defineProps<{ folders: string[]; /** 没选时按钮上的文字 */ placeholder: string; tip?: string }>()
const emit = defineEmits<{ 'update:folders': [folders: string[]] }>()

const label = computed(() => {
  const n = props.folders.length
  return !n ? props.placeholder : n <= 2 ? props.folders.map((f) => folderDisplayName(f)).join(isEnglish.value ? ', ' : '、') : ui('{0} 个文件夹', n)
})

const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const open = ref(false)
usePopoverDismiss(open, root, trigger)

// 单张结果的文件夹按钮可能在滚动区底部。按可用空间翻到上方，并让树本身缩短。
watch(menu, (el, _, cleanup) => {
  const button = trigger.value
  if (!el || !button) return
  cleanup(autoUpdate(button, el, async () => {
    const { x, y } = await computePosition(button, el, {
      strategy: 'fixed', placement: 'bottom-start',
      middleware: [
        offset(8), flip({ padding: 12 }),
        size({ padding: 12, apply({ availableHeight }) {
          el.style.setProperty('--fp-avail', availableHeight + 'px')
        } }),
        shift({ padding: 12, crossAxis: true }),
      ],
    })
    Object.assign(el.style, { left: x + 'px', top: y + 'px', visibility: 'visible' })
  }))
}, { flush: 'post' })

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
.layout-menu { min-width: 0; flex-shrink: 1; }
.layout-menu .tool-btn { max-width: 100%; height: var(--sd-ctl-h); border-radius: var(--sd-r-ctl); font-size: var(--sd-fs-name); color: var(--ui-text); }
.label { overflow: hidden; text-overflow: ellipsis; }
.chev { flex: none; }

.menu {
  visibility: hidden;
  position: fixed;
  right: auto;
  width: min(490px, calc(100vw - 24px));
  padding: 14px;
  background: var(--p-bg);
}

.menu :deep(.fd) { --cl-h: clamp(48px, calc(var(--fp-avail, 100vh) - 230px), 300px); }
.menu :deep(.cl) { scrollbar-gutter: stable; }
.err { margin: 0; font-size: var(--sd-fs-body); }
</style>
