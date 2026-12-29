<template>
  <div class="row pf-row">
    <div class="row-text">
      <span class="row-label">{{ ui('存放位置') }}</span><HelpTip :text="help" />
      <p v-if="error" class="desc is-error" role="alert">{{ error }}</p>
      <p v-else-if="pickFolder" class="desc pf-path">
        <span v-tooltip.overflow="toDisplayPath(pickFolder)">{{ toDisplayPath(pickFolder) }}</span>
        <button type="button" class="pf-change" :disabled="busy" @click="openPicker">{{ ui('更改') }}</button>
      </p>
    </div>
    <SegmentedControl :aria-label="ui('存放位置')" :options="options" :model-value="current" :disabled="busy || current === null"
      @update:model-value="choose" />
  </div>
  <div class="row pf-row">
    <div class="row-text">
      <span class="row-label">{{ ui('格式偏好') }}</span><HelpTip :text="[ui('仅有一种格式时，加入现有格式。')]" />
    </div>
    <PickModeControl :model-value="pickMode" @update:model-value="rememberMode" />
  </div>
  <div v-if="pickExample" class="example">
    <span class="desc">{{ ui('示例') }}</span>
    <div>{{ toDisplayPath(pickExample.source) }}</div>
    <div>→&nbsp;{{ toDisplayPath(pickExample.target) }}</div>
  </div>
  <Teleport to="body">
    <DialogShell v-if="picking" class="pick-shell" :title="ui('选择选片夹')" :width="620" :busy="busy" @close="picking = false">
      <div class="settings-dialog pf-picker">
        <FolderPicker :start-path="pickFolder" :selected-prefix="ui('选片夹：')" :empty-hint="ui('进入要用作选片夹的文件夹')"
          :next-text="busy ? ui('保存中…') : ui('确定')" @next="save" @cancel="picking = false" @update:folder="pickerError = ''" />
        <p class="pf-error" :role="pickerError ? 'alert' : undefined">{{ pickerError }}</p>
      </div>
    </DialogShell>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import PickModeControl from '../gallery/PickModeControl.vue'
import { linkWarning, loadPickFolder, pickExample, pickFolder, pickMode, rememberMode, savePickFolder } from '../../composables/picks'
import { toDisplayPath } from '../../utils/libraryName'
import DialogShell from '../album/DialogShell.vue'
import FolderPicker from '../library/FolderPicker.vue'
import HelpTip from './HelpTip.vue'
import SegmentedControl from './SegmentedControl.vue'

const options = computed(() => [
  { value: 'beside', label: ui('原图旁') }, { value: 'folder', label: ui('指定文件夹') },
] as const)
const help = computed(() => [
  ui('原图旁：放入每张原图所在文件夹下的 MyPhotoMap_picked'),
  ui('指定文件夹：须和原图在同一个磁盘，按原文件夹的层级分开存放'),
  ui('只影响以后加入的照片，已加入的留在原处'),
  linkWarning(),
])
const current = computed(() => (pickFolder.value === undefined ? null : pickFolder.value ? 'folder' : 'beside'))

const busy = ref(false)
const error = ref('')
const picking = ref(false)
const pickerError = ref('')

function openPicker() {
  error.value = pickerError.value = ''
  picking.value = true
}

function choose(value: 'beside' | 'folder') {
  if (value === current.value) return
  if (value === 'folder') openPicker()
  else void save(null)
}

async function save(folder: string | null) {
  if (busy.value) return
  busy.value = true
  error.value = pickerError.value = ''
  try {
    await savePickFolder(folder)
    picking.value = false
  } catch (e) {
    const text = ui('保存失败：{0}', displayError((e as Error).message))
    if (picking.value) pickerError.value = text
    else error.value = text
  } finally {
    busy.value = false
  }
}

onMounted(async () => {
  if (pickFolder.value !== undefined) return
  try {
    await loadPickFolder()
  } catch (e) {
    error.value = ui('读取失败：{0}', displayError((e as Error).message))
  }
})
</script>

<style scoped src="../gallery/pickShell.css"></style>
<style scoped>
/* 路径只在指定文件夹时有，行高按两行预留，切换时下面的设置不移动 */
.settings-dialog .pf-row { min-height: 74px; box-sizing: border-box; }

.example { font-size: var(--sd-fs-body); line-height: 1.6; overflow-wrap: anywhere; padding-top: 12px; }
.pf-row :deep(.seg-btn) { min-height: 32px; }
.pf-path { display: flex; gap: 8px; min-width: 0; }
.pf-path span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.pf-change {
  flex-shrink: 0;
  margin: -8px 0;
  padding: 8px 4px;
  border: 0;
  background: none;
  color: var(--ui-text-highlighted);
  font-size: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.pf-change:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: -4px; border-radius: 6px; }

/* 只留文件夹列表一处滚动 */
.pick-shell :deep(.ds-body) { display: flex; overflow: hidden; scrollbar-gutter: auto; padding-bottom: 18px; }

.pf-picker {
  --sd-base: transparent;
  --sd-chrome-hover: var(--ui-bg-accented);
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.pf-picker :deep(.lav-list) { min-height: 100px; height: 340px; }
.pf-picker :deep(.act-btn.primary) { color: #fffaf0; background: var(--sg-accent); border-color: var(--sg-accent); }
.pf-picker :deep(.act-btn:disabled) { opacity: 0.45; cursor: default; }
:global(html.dark .pf-picker .act-btn.primary) { color: #1a1610; }

.pf-error { min-height: 20px; margin: 8px 0 0; font-size: var(--sd-fs-body); color: var(--ui-error, #e5484d); }

@media (max-width: 640px) {
  .settings-dialog .pf-row { flex-wrap: wrap; row-gap: 8px; }
  .pf-row .row-text { flex: 1 0 100%; }
}

@media (max-width: 450px) {
  .pf-row :deep(.seg-btn) { padding-inline: 5px; font-size: var(--sd-fs-body); }
}
</style>
