<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">图库</span>
    </div>
    <div class="btn-group">
      <button type="button" class="act-btn" @click="showScanModal = true">扫描</button>
      <button type="button" class="act-btn danger" @click="showResetModal = true">重置</button>
    </div>
  </div>
  <div class="row row-block">
    <span class="row-label">成片识别</span><HelpTip :text="['文件夹名命中时，其中的照片视为成片', '放在这些文件夹里的照片会被识别为修过的作品']" />
    <input v-model="foldersText" class="text-input" type="text" placeholder="如 outputs、exports" spellcheck="false"
      aria-label="成片识别" :disabled="foldersBusy" @blur="saveFolders" @keydown.enter.prevent="saveFolders" />
    <p v-if="foldersStatus" class="desc" :class="{ 'is-error': foldersError }">{{ foldersStatus }}</p>
  </div>

  <!-- 扫描 / 重置模态框（内部已 Teleport 到 body） -->
  <ScanModal v-model:show="showScanModal" @scan-complete="photos.markScanned()" />
  <ResetModal v-model:show="showResetModal" />
</template>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import { usePhotosStore } from '../../../stores/photos'
import HelpTip from '../HelpTip.vue'
import ScanModal from '../../ScanModal.vue'
import ResetModal from '../../ResetModal.vue'

const photos = usePhotosStore()
const showScanModal = ref(false)
const showResetModal = ref(false)

// 告知设置对话框：子模态框打开时 Esc 不应关闭下层的设置对话框
const childModalOpen = inject<Ref<boolean> | null>('settingsChildModalOpen', null)
const anyModal = computed(() => showScanModal.value || showResetModal.value)
watch(anyModal, (v) => {
  if (childModalOpen) childModalOpen.value = v
})
onBeforeUnmount(() => {
  if (childModalOpen) childModalOpen.value = false
})

// 成片识别：挂载时读取，失焦 / 回车保存
const foldersText = ref('')
const foldersSaved = ref('')
const foldersBusy = ref(false)
const foldersStatus = ref('')
const foldersError = ref(false)

function parseFolders(text: string): string[] {
  return [...new Set(text.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean))]
}

async function loadFolders() {
  try {
    const res = await fetch('/api/config/edited-folders')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    foldersText.value = foldersSaved.value = (data.folders as string[]).join('、')
    foldersStatus.value = ''
    foldersError.value = false
  } catch (e: any) {
    foldersError.value = true
    foldersStatus.value = `读取失败：${e?.message || e}`
  }
}

async function saveFolders() {
  if (foldersBusy.value) return
  const folders = parseFolders(foldersText.value)
  const text = folders.join('、')
  if (text === foldersSaved.value) {
    foldersText.value = text
    return
  }
  foldersBusy.value = true
  foldersError.value = false
  foldersStatus.value = '保存中…'
  try {
    const res = await fetch('/api/config/edited-folders', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folders }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    foldersText.value = foldersSaved.value = (data.folders as string[]).join('、')
    foldersStatus.value = `已保存 · 识别出 ${data.summary?.edited ?? 0} 张`
  } catch (e: any) {
    foldersError.value = true
    foldersStatus.value = `保存失败：${e?.message || e}`
  } finally {
    foldersBusy.value = false
  }
}

onMounted(loadFolders)
</script>
