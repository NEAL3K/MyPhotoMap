<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">图库</span>
    </div>
    <div class="btn-group">
      <button type="button" class="act-btn danger" @click="showResetModal = true">重置</button>
    </div>
  </div>
  <div class="row row-block">
    <span class="row-label">成片文件夹</span><HelpTip :text="['修图软件处理过的照片会自动识别为成片', '这里是补充规则：放在这些文件夹里的照片一律算成片，适合没留下修图痕迹的照片']" />
    <input v-model="foldersText" class="text-input" type="text" placeholder="如 outputs、exports" spellcheck="false"
      aria-label="成片文件夹" :disabled="foldersBusy" @blur="saveFolders" @keydown.enter.prevent="saveFolders" />
    <p v-if="foldersStatus" class="desc" :class="{ 'is-error': foldersError }">{{ foldersStatus }}</p>
  </div>
  <PreviewSetting />
  <ResidenceSetting />

  <!-- 重置模态框（内部已 Teleport 到 body）；扫描入口在图库对话框里 -->
  <ResetModal v-model:show="showResetModal" />
</template>

<script setup lang="ts">
import { inject, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import HelpTip from '../HelpTip.vue'
import ResetModal from '../../ResetModal.vue'
import PreviewSetting from './PreviewSetting.vue'
import ResidenceSetting from './ResidenceSetting.vue'

const showResetModal = ref(false)

// 告知设置对话框：子模态框打开时 Esc 不应关闭下层的设置对话框
const childModalOpen = inject<Ref<boolean> | null>('settingsChildModalOpen', null)
watch(showResetModal, (v) => {
  if (childModalOpen) childModalOpen.value = v
})
onBeforeUnmount(() => {
  if (childModalOpen) childModalOpen.value = false
})

// 成片文件夹：挂载时读取，失焦 / 回车保存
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
