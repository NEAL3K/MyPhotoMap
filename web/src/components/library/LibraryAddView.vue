<template>
  <div class="lav">
    <div v-if="step === 'pick'" key="pick" class="lav-step">
      <div class="lav-back-slot" aria-hidden="true"></div>
      <h3 class="lav-title">{{ ui('添加图库') }}</h3>
      <div class="lav-steps" :aria-label="ui('添加步骤')">
        <span class="lav-step-dot on" data-n="1">{{ isEnglish ? 'Choose folder' : '选择文件夹' }}</span>
        <span class="lav-step-dot" data-n="2">{{ ui('确认') }}</span>
      </div>

      <FolderPicker
        :start-path="selectedPath || null"
        :selected-prefix="ui('将扫描：')"
        :empty-hint="ui('进入一个文件夹，扫描的就是它和里面所有子文件夹')"
        :next-text="ui('下一步')"
        @next="goConfirm"
        @cancel="emit('cancel')"
        @update:folder="emit('update:folder', $event)"
      />
    </div>

    <div v-else key="confirm" class="lav-step">
      <button type="button" class="lav-back" @click="goPick">{{ ui('← 重新选择文件夹') }}</button>
      <h3 class="lav-title">{{ ui('添加图库') }}</h3>
      <div class="lav-steps" :aria-label="ui('添加步骤')">
        <span class="lav-step-dot ok" data-n="1">{{ isEnglish ? 'Choose folder' : '选择文件夹' }}</span>
        <span class="lav-step-dot on" data-n="2">{{ ui('确认') }}</span>
      </div>

      <div class="lav-card">
        <div class="lav-kv">{{ ui('文件夹') }}</div>
        <div class="lav-kv-v">{{ selectedPath }}</div>
        <div class="lav-does">
          <span>{{ ui('读取照片和拍摄信息') }}</span>
          <span>{{ ui('生成缩略图') }}</span>
          <span>{{ ui('不复制、不改动原图') }}</span>
        </div>
      </div>

      <div class="lav-card">
        <ScanThreadSlider
          v-model="draftThreads"
          :physical-cores="physicalCores"
          :logical-cores="logicalCores"
          :default-threads="defaultThreads"
          :max-threads="maxThreads"
          :disabled="starting"
        />
      </div>

      <div class="lav-foot">
        <span class="lav-sel"></span>
        <button type="button" class="act-btn quiet" :disabled="starting" @click="emit('cancel')">{{ ui('取消') }}</button>
        <button type="button" class="act-btn primary" :disabled="starting" @click="startScan">
          {{ starting ? ui('启动中…') : ui('开始扫描') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import { onMounted, ref, watch } from 'vue'
import FolderPicker from './FolderPicker.vue'
import ScanThreadSlider from './ScanThreadSlider.vue'
import { useScanThreads } from '../../composables/scanThreads'
import { showResult } from '../../composables/useNotice'
import { adoptTask, type TaskInfo } from '../../composables/tasks'
import './library-wizard.css'

export type AddStep = 'pick' | 'confirm'

const emit = defineEmits<{
  (e: 'cancel'): void
  (e: 'started', task: TaskInfo, folderPath: string): void
  (e: 'update:step', value: AddStep): void
  (e: 'update:folder', value: string): void
}>()

const step = ref<AddStep>('pick')
// 第 1 步选定的文件夹；从第 2 步返回时选文件夹页回到它
const selectedPath = ref('')

const {
  threadCount,
  defaultThreads,
  physicalCores,
  logicalCores,
  maxThreads,
  loadScanThreads,
  saveScanThreads,
} = useScanThreads()

const draftThreads = ref(threadCount.value)
const starting = ref(false)

function goConfirm(path: string) {
  if (!path) return
  selectedPath.value = path
  emit('update:folder', path)
  draftThreads.value = threadCount.value
  step.value = 'confirm'
  emit('update:step', 'confirm')
}

function goPick() {
  step.value = 'pick'
  emit('update:step', 'pick')
}

async function startScan() {
  if (starting.value || !selectedPath.value) return
  starting.value = true
  try {
    // 保存用户选择的扫描线程数，之后扫描、重新扫描和批量重新扫描都会默认用它
    await saveScanThreads(draftThreads.value).catch(() => { /* 保存失败不阻断扫描 */ })
    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folderPath: selectedPath.value,
        threadCount: draftThreads.value,
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      // 409 且带回了正在运行的扫描任务：直接接管并切到该图库显示进度条
      if (res.status === 409 && data?.task) {
        adoptTask(data.task as TaskInfo)
        emit('started', data.task as TaskInfo, selectedPath.value)
        return
      }
      showResult(displayError(String(data?.message || data?.error || ui('扫描失败'))), true)
      return
    }
    if (data?.task) {
      adoptTask(data.task as TaskInfo)
      emit('started', data.task as TaskInfo, selectedPath.value)
    }
  } catch (e: any) {
    showResult(ui('扫描失败：{0}', e?.message || ui('无法连接到服务器')), true)
  } finally {
    starting.value = false
  }
}

watch(threadCount, (v) => {
  if (step.value === 'pick') draftThreads.value = v
})

onMounted(() => {
  emit('update:step', 'pick')
  emit('update:folder', '')
  void loadScanThreads().then(() => {
    draftThreads.value = threadCount.value
  })
})

defineExpose({
  handleEscape(): boolean {
    if (step.value === 'confirm') {
      goPick()
      return true
    }
    return false
  },
})
</script>
