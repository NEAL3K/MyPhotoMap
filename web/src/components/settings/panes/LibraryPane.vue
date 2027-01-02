<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">{{ ui('图库') }}</span>
    </div>
    <div class="btn-group">
      <button type="button" class="act-btn danger" @click="showResetModal = true">{{ ui('重置') }}</button>
    </div>
  </div>
  <div class="row row-block">
    <span class="row-label">{{ ui('成片文件夹') }}</span><HelpTip :text="[ui('修图软件处理过的照片会自动识别为成片'), ui('这里是补充规则：放在这些文件夹里的照片一律算成片，适合没留下修图痕迹的照片')]" />
    <input v-model="foldersText" class="text-input" type="text" :placeholder="ui('如 outputs、exports')" spellcheck="false"
      :aria-label="ui('成片文件夹')" :disabled="foldersBusy" @blur="saveFolders" @keydown.enter.prevent="saveFolders" />
    <p v-if="foldersStatus" class="desc" :class="{ 'is-error': foldersError }">{{ foldersStatus }}</p>
  </div>
  <div class="row">
    <div class="row-text"><span class="row-label">{{ ui('选片夹') }}</span></div>
    <button type="button" class="act-btn" :aria-label="ui('选片夹设置')" @click="openPicks(true)">{{ ui('去设置') }}</button>
  </div>
  <div class="row row-block">
    <span class="row-label">{{ ui('预览缓存上限') }}</span><HelpTip :text="[ui('只管「按需」的预览；「常驻」的不受影响'), ui('超出后先清掉最久没看的，默认 1 GB（1024 MB）')]" />
    <div class="cache-limit-row">
      <div class="cache-presets" role="group" :aria-label="ui('预览缓存上限快捷档位')">
        <button v-for="p in CACHE_PRESETS" :key="p.mb" type="button" class="act-btn cache-chip"
          :class="{ active: cacheLimitMb === String(p.mb) }" :aria-pressed="cacheLimitMb === String(p.mb)"
          :disabled="cacheLimitBusy" @click="pickCachePreset(p.mb)">{{ p.label }}</button>
      </div>
      <div class="cache-custom">
        <input v-model="cacheLimitMb" class="text-input cache-input" type="number" min="16" step="64"
          :aria-label="ui('自定义预览缓存上限（MB）')" :disabled="cacheLimitBusy" @blur="saveCacheLimit"
          @keydown.enter.prevent="saveCacheLimit" />
        <span class="cache-unit">MB</span>
      </div>
    </div>
    <p v-if="cacheLimitStatus" class="desc" :class="{ 'is-error': cacheLimitError }">{{ cacheLimitStatus }}</p>
  </div>
  <div class="row row-block">
    <span class="row-label">{{ ui('画面相似 · 向量缓存上限') }}</span><HelpTip :text="[
      ui('自动模式使用任务启动时可用内存的 5%，最高 1 GiB。也可选择固定上限。'),
      ui('调低上限可以减少向量缓存占用的内存，计算可能变慢，分组结果不变。'),
    ]" />
    <div class="cache-presets cache-limit-row" role="group" :aria-label="ui('向量缓存上限')">
      <button v-for="size in memory.choices" :key="size" type="button" class="act-btn cache-chip"
        :class="{ active: memory.limitMiB === size }" :aria-pressed="memory.limitMiB === size"
        :disabled="memoryBusy" @click="changeMemory(size)">
        {{ size === 0 ? ui('自动（推荐）') : size === 1024 ? '1 GiB' : size + ' MiB' }}
      </button>
    </div>
    <p class="desc" :class="{ 'is-error': memoryError }" aria-live="polite">{{ memoryError || ui('下次计算画面相似的照片时生效') }}</p>
  </div>
  <div class="row row-block scan-sliders">
    <ScanThreadSlider
      v-model="scanThreads"
      :physical-cores="physicalCores"
      :logical-cores="logicalCores"
      :default-threads="defaultThreads"
      :max-threads="maxThreads"
      :disabled="scanThreadsSaving"
      :error-text="scanThreadsError"
      @change="onScanThreadsChange"
    />
    <SliderRow
      v-if="heicMemoryGb.length"
      v-model="heicDecodes"
      :label="ui('HEIC 同时解码')"
      :hint="ui('扫描时约占 {0} GB 内存', heicMemoryGb[heicDecodes - 1]?.toFixed(1))"
      :max="maxThreads"
      :limit="scanThreads"
      :disabled="heicSaving"
      :error-text="heicError"
      @change="saveHeicDecodes"
    />
  </div>
  <ResidenceSetting />

  <!-- 重置模态框（内部已 Teleport 到 body）；扫描入口在图库对话框里 -->
  <ResetModal v-model:show="showResetModal" />
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
import { formatLimitMb, formatSize } from '../../../utils/fileSize'
import { inject, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import HelpTip from '../HelpTip.vue'
import { openPicks } from '../../../composables/settingsControl'
import ResetModal from '../../ResetModal.vue'
import ResidenceSetting from './ResidenceSetting.vue'
import ScanThreadSlider from '../../library/ScanThreadSlider.vue'
import SliderRow from '../../library/SliderRow.vue'
import { useScanThreads } from '../../../composables/scanThreads'

const memory = ref<{ limitMiB: number | null; choices: number[] }>({ limitMiB: null, choices: [] })
const memoryBusy = ref(false)
const memoryError = ref('')
async function changeMemory(limitMiB?: number) {
  if (memoryBusy.value || limitMiB === memory.value.limitMiB) return
  memoryBusy.value = true
  memoryError.value = ''
  try {
    const response = await fetch('/api/config/picture-memory', limitMiB === undefined ? {} : {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limitMiB }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    memory.value = await response.json()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    memoryError.value = limitMiB === undefined ? ui('读取失败：{0}', reason) : ui('保存失败：{0}', reason)
  } finally {
    memoryBusy.value = false
  }
}

const showResetModal = ref(false)

// 告知设置对话框：子模态框打开时 Esc 不应关闭下层的设置对话框
const childModalOpen = inject<Ref<boolean> | null>('settingsChildModalOpen', null)
watch(showResetModal, (v) => {
  if (childModalOpen) childModalOpen.value = v
})
onBeforeUnmount(() => {
  if (childModalOpen) childModalOpen.value = false
})

// 「按需」高像素预览的缓存上限
const CACHE_PRESETS = [
  { mb: 256, label: '256 MB' },
  { mb: 512, label: '512 MB' },
  { mb: 1024, label: '1 GB' },
  { mb: 2048, label: '2 GB' },
  { mb: 5120, label: '5 GB' },
]
const cacheLimitMb = ref('1024')
const cacheLimitSaved = ref('1024')
const cacheLimitBusy = ref(false)
const cacheLimitStatus = ref('')
const cacheLimitError = ref(false)

async function loadCacheLimit() {
  try {
    const res = await fetch('/api/config/preview-cache-limit')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    cacheLimitMb.value = cacheLimitSaved.value = String(data.limitMb ?? 1024)
    cacheLimitStatus.value = ''
    cacheLimitError.value = false
  } catch (e: any) {
    cacheLimitError.value = true
    cacheLimitStatus.value = ui('读取失败：{0}', e?.message || e)
  }
}

async function pickCachePreset(mb: number) {
  cacheLimitMb.value = String(mb)
  await saveCacheLimit()
}

async function saveCacheLimit() {
  if (cacheLimitBusy.value) return
  const num = Math.round(Number(cacheLimitMb.value))
  if (!Number.isFinite(num) || num < 16) {
    cacheLimitError.value = true
    cacheLimitStatus.value = ui('缓存上限至少为 16 MB')
    return
  }
  const text = String(num)
  if (text === cacheLimitSaved.value) {
    cacheLimitMb.value = text
    return
  }
  cacheLimitBusy.value = true
  cacheLimitError.value = false
  cacheLimitStatus.value = ui('保存中…')
  try {
    const res = await fetch('/api/config/preview-cache-limit', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limitMb: num }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    cacheLimitMb.value = cacheLimitSaved.value = String(data.limitMb)
    const ev = Number(data.evicted ?? 0)
    const freed = Number(data.freedBytes ?? 0)
    cacheLimitStatus.value = ev > 0
      ? ui('已保存 · 上限 {0}（已清理 {1} 张，腾出 {2}）', formatLimitMb(data.limitMb), ev, formatSize(freed))
      : ui('已保存 · 上限 {0}', formatLimitMb(data.limitMb))
  } catch (e: any) {
    cacheLimitError.value = true
    cacheLimitStatus.value = ui('保存失败：{0}', e?.message || e)
  } finally {
    cacheLimitBusy.value = false
  }
}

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
    foldersStatus.value = ui('读取失败：{0}', e?.message || e)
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
  foldersStatus.value = ui('保存中…')
  try {
    const res = await fetch('/api/config/edited-folders', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folders }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    foldersText.value = foldersSaved.value = (data.folders as string[]).join('、')
    foldersError.value = !!data.pending
    foldersStatus.value = data.pending
      ? ui('成片文件夹已保存。张数统计失败，下次扫描时会重新统计。')
      : ui('已保存 · 识别出 {0} 张', data.summary?.edited ?? 0)
  } catch (e: any) {
    foldersError.value = true
    foldersStatus.value = ui('保存失败：{0}', e?.message || e)
  } finally {
    foldersBusy.value = false
  }
}

const {
  threadCount: scanThreads,
  defaultThreads,
  physicalCores,
  logicalCores,
  maxThreads,
  saving: scanThreadsSaving,
  error: scanThreadsError,
  loadScanThreads,
  saveScanThreads,
  heicDecodes,
  heicMemoryGb,
  heicSaving,
  heicError,
  saveHeicDecodes,
} = useScanThreads()

async function onScanThreadsChange(val: number) {
  await saveScanThreads(val).catch(() => { /* 错误已写入 scanThreadsError */ })
}

onMounted(() => {
  void loadFolders()
  void loadCacheLimit()
  void changeMemory()
  void loadScanThreads()
})
</script>

<style scoped>
.settings-dialog .row.scan-sliders {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  container-type: inline-size;
}

.scan-sliders :deep(.sr-row) {
  display: grid;
  grid-template-columns: 9em minmax(0, 260px) auto;
  justify-content: start;
}

.scan-sliders :deep(.sr-label) {
  flex-shrink: 1;
  white-space: normal;
  overflow-wrap: anywhere;
}

.scan-sliders :deep(.sr-range) {
  width: 100%;
}

@container (max-width: 360px) {
  .scan-sliders :deep(.sr-row) {
    grid-template-columns: minmax(0, 260px) auto;
    row-gap: 6px;
  }

  .scan-sliders :deep(.sr-name) {
    grid-column: 1 / -1;
  }
}

.cache-limit-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.cache-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.cache-chip {
  height: 30px;
  padding: 0 10px;
  font-size: var(--sd-fs-body);
}

.cache-chip.active {
  border-color: var(--ui-text-highlighted);
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.cache-custom {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.cache-input {
  width: 96px !important;
  margin-top: 0 !important;
  font-variant-numeric: tabular-nums;
}

.cache-unit {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}
</style>
