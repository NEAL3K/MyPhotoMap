<template>
  <!-- 遮罩层 -->
  <Teleport to="body">
    <Transition name="modal-fade">
      <div v-if="show" class="modal-overlay" @click.self="handleCancel">
        <!-- 磨砂玻璃容器 -->
        <div class="modal-container" ref="containerRef">
          <Transition name="step-fade" mode="out-in" @before-leave="onBeforeStepLeave" @enter="onStepEnter"
            @after-enter="onAfterStepEnter">
            <!-- 输入路径阶段 -->
            <ScanInputStep v-if="step === 'input'" key="input" ref="inputStepRef" v-model:folderPath="folderPath"
              :input-error="inputError" :is-shaking="isShaking" :show-error-collapse="showErrorCollapse"
              :error-content-height="errorContentHeight" @confirm="handleConfirmPath" @cancel="handleCancel" />

            <!-- 确认扫描阶段 -->
            <ScanConfirmStep v-else-if="step === 'confirm'" key="confirm" :folder-path="folderPath"
              :cpu-cores="cpuCores" :has-hyper-threading="hasHyperThreading" :max-threads="maxThreads"
              v-model:thread-count="threadCount" @start-scan="handleStartScan" @back="step = 'input'" />

            <!-- 扫描中阶段 -->
            <ScanProgressStep v-else-if="step === 'scanning'" key="scanning" :display-progress="displayProgress"
              :current-file="currentFile" />

            <!-- 结果显示阶段 -->
            <ScanResultStep v-else-if="step === 'result'" key="result" :result="result"
              :show-file-record-modal="showFileRecordModal" :current-category="currentCategory"
              @stat-click="handleStatClick" @confirm="handleReload" />
          </Transition>
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- 文件记录框 (独立组件) -->
  <FileRecordModal v-model:show="showFileRecordModal" :category="currentCategory" :files="currentFileList"
    :category-config="categoryConfigData" @before-enter="handleRecordBeforeEnter"
    @before-leave="handleRecordBeforeLeave" />
</template>

<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted, computed } from 'vue'
import FileRecordModal from './FileRecordModal.vue'
import ScanInputStep from './scan/ScanInputStep.vue'
import ScanConfirmStep from './scan/ScanConfirmStep.vue'
import ScanProgressStep from './scan/ScanProgressStep.vue'
import ScanResultStep from './scan/ScanResultStep.vue'
import { createProgressAdapter, type ProgressAdapter } from '../utils/progressAdapter'
import { ProgressTracker } from '../utils/progressTracker'
import type { Step, CategoryType, ScanResult, FileDetails } from './scan/types'
import { categoryConfig } from './scan/types'


const props = defineProps<{
  show: boolean
  /** 预填路径：有值时直接进入确认步骤 */
  initialPath?: string
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  (e: 'scan-complete'): void
}>()

// CPU信息和线程数设置
const cpuCores = ref(4)
const hasHyperThreading = ref(false)
const maxThreads = ref(4)
const threadCount = ref(4)

const step = ref<Step>('input')
const folderPath = ref('C:\\Users\\YourName\\Pictures')
const containerRef = ref<HTMLDivElement>()
const inputStepRef = ref<InstanceType<typeof ScanInputStep>>()

const result = ref<ScanResult>({
  added: 0,
  updated: 0,
  skippedFiles: 0,
  existingPhotos: 0,
  errors: 0,
  cleaned: 0
})

// 文件详情状态
const fileDetails = ref<FileDetails>({
  added: [],
  updated: [],
  existingPhotos: [],
  skippedFiles: [],
  errors: [],
  cleaned: []
})

// 文件记录框状态
const showFileRecordModal = ref(false)
const currentCategory = ref<CategoryType>('added')
const categoryConfigData = categoryConfig

// 当前显示的文件列表
const currentFileList = computed(() => fileDetails.value[currentCategory.value])

// 进度相关状态
const displayProgress = ref(0)
const currentFile = ref('')
let progressAdapter: ProgressAdapter | null = null
let progressTracker: ProgressTracker | null = null

// 输入错误状态
const inputError = ref('')
const isShaking = ref(false)

// 错误提示折叠控制
const showErrorCollapse = ref(false)
const errorContentHeight = ref(0)

const parseErrorMessage = async (res: Response, fallback: string) => {
  try {
    const data = await res.json() as any
    return (data?.message || data?.error || fallback) as string
  } catch {
    try {
      const text = await res.text()
      return text || fallback
    } catch {
      return fallback
    }
  }
}

// 当模态框显示时聚焦输入框
watch(() => props.show, (newShow) => {
  if (newShow) {
    if (props.initialPath) {
      folderPath.value = props.initialPath
      step.value = 'confirm'
    } else {
      step.value = 'input'
    }
    inputError.value = ''
    isShaking.value = false
    showErrorCollapse.value = false
    errorContentHeight.value = 0

    nextTick(() => {
      inputStepRef.value?.focus()
    })

    // 获取CPU信息
    fetchCPUInfo()
  }
})

const handleCancel = () => {
  if (step.value === 'scanning') return

  if (step.value === 'result') {
    handleReload()
    return
  }

  emit('update:show', false)
}

// 触发输入框震动
const triggerShake = () => {
  isShaking.value = true
  setTimeout(() => {
    isShaking.value = false
  }, 500)
}

// 显示错误信息
const showInputError = (message: string) => {
  inputError.value = message

  nextTick(() => {
    const wrap = inputStepRef.value?.errorWrapRef
    if (wrap) {
      const prevTransition = wrap.style.transition
      wrap.style.transition = 'none'
      const totalErrorAreaHeight = wrap.scrollHeight
      wrap.offsetHeight
      wrap.style.transition = prevTransition
      errorContentHeight.value = totalErrorAreaHeight
    }
    showErrorCollapse.value = true
  })
  triggerShake()
}

// 验证并确认路径
const handleConfirmPath = async () => {
  const trimmedPath = folderPath.value.trim()

  if (!trimmedPath) {
    showInputError('请输入文件夹路径')
    return
  }

  try {
    const response = await fetch('/api/scan/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderPath: trimmedPath })
    })

    if (!response.ok) {
      const message = await parseErrorMessage(response, '路径验证失败')
      showInputError(message)
      return
    }

    // 验证成功，清除错误状态
    inputError.value = ''
    showErrorCollapse.value = false
    errorContentHeight.value = 0
    step.value = 'confirm'
  } catch (error: any) {
    showInputError('无法连接到服务器，请检查服务器是否正常运行')
  }
}

// 获取CPU信息
const fetchCPUInfo = async () => {
  try {
    const response = await fetch('/api/scan/cpu-info')
    if (response.ok) {
      const data = await response.json()
      cpuCores.value = data.physicalCores || 4
      hasHyperThreading.value = data.hasHyperThreading || false
      maxThreads.value = hasHyperThreading.value ? cpuCores.value * 2 : cpuCores.value
      threadCount.value = cpuCores.value
    }
  } catch (error) {
    console.error('获取CPU信息失败:', error)
  }
}

const handleStartScan = async () => {
  step.value = 'scanning'
  displayProgress.value = 0
  currentFile.value = ''

  try {
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folderPath: folderPath.value.trim(),
        threadCount: threadCount.value
      })
    })

    if (!response.ok) {
      const message = await parseErrorMessage(response, '扫描失败')
      showInputError(message)
      return
    }

    const data = await response.json()
    const scanId = data.scanId

    if (!scanId) {
      throw new Error('服务器未返回扫描 ID')
    }

    progressTracker = new ProgressTracker({
      minSpeed: 0.001,
      onUpdate: (progress) => {
        displayProgress.value = progress
      }
    })
    progressTracker.start()

    progressAdapter = createProgressAdapter()

    progressAdapter.onProgress((progressData) => {
      if (progressData.currentFile) {
        currentFile.value = progressData.currentFile
      }

      if (progressData.total > 0) {
        const actualProgress = progressData.processed / progressData.total
        progressTracker?.setActualProgress(actualProgress)
      }

      if (progressData.stage === 'complete') {
        progressTracker?.complete()

        const finalResult = progressData.result
        if (finalResult) {
          result.value = {
            added: finalResult.added || 0,
            updated: finalResult.updated || 0,
            skippedFiles: finalResult.skippedFiles || 0,
            existingPhotos: finalResult.existingPhotos || 0,
            errors: finalResult.errors || 0,
            cleaned: finalResult.cleaned || 0
          }

          if (finalResult.fileDetails) {
            fileDetails.value = {
              added: finalResult.fileDetails.added || [],
              updated: finalResult.fileDetails.updated || [],
              existingPhotos: finalResult.fileDetails.existingPhotos || [],
              skippedFiles: finalResult.fileDetails.skippedFiles || [],
              errors: finalResult.fileDetails.errors || [],
              cleaned: finalResult.fileDetails.cleaned || []
            }
          }
        }

        setTimeout(() => {
          step.value = 'result'
          cleanupProgress()
        }, 1000)
      } else if (progressData.stage === 'error') {
        step.value = 'input'
        showInputError(progressData.error || '扫描过程中发生错误')
        cleanupProgress()
      }
    })

    progressAdapter.onError((error) => {
      step.value = 'input'
      showInputError('连接中断：' + (error?.message || '未知错误'))
      cleanupProgress()
    })

    await progressAdapter.connect(scanId)
  } catch (error: any) {
    step.value = 'input'
    showInputError(error.message || '无法连接到服务器，请检查服务器是否正常运行')
    cleanupProgress()
  }
}

const cleanupProgress = () => {
  if (progressTracker) {
    progressTracker.stop()
    progressTracker = null
  }
  if (progressAdapter) {
    progressAdapter.disconnect()
    progressAdapter = null
  }
}

const handleReload = () => {
  emit('scan-complete')
  window.location.reload()
}

const handleStatClick = (category: CategoryType) => {
  if (showFileRecordModal.value && currentCategory.value === category) {
    showFileRecordModal.value = false
    return
  }
  currentCategory.value = category
  showFileRecordModal.value = true
}

const handleRecordBeforeEnter = () => {
  const container = containerRef.value
  if (container) {
    container.classList.add('container-shifted')
  }
}

const handleRecordBeforeLeave = () => {
  const container = containerRef.value
  if (container) {
    container.classList.remove('container-shifted')
  }
}

// 全局键盘事件处理
const handleGlobalKeyup = (event: KeyboardEvent) => {
  if (!props.show) return
  switch (step.value) {
    case 'input':
      if (event.key === 'Enter') {
        handleConfirmPath()
      } else if (event.key === 'Escape') {
        handleCancel()
      }
      break
    case 'confirm':
      if (event.key === 'Enter') {
        handleStartScan()
      } else if (event.key === 'Escape') {
        step.value = 'input'
      }
      break
    case 'scanning':
      break
    case 'result':
      if (event.key === 'Enter' || event.key === 'Escape') {
        handleReload()
      }
      break
  }
}

// 步骤切换时的容器高度平滑过渡
const onBeforeStepLeave = () => {
  const container = containerRef.value
  if (container) {
    container.style.height = container.offsetHeight + 'px'
  }
}

const onStepEnter = () => {
  const container = containerRef.value
  if (container) {
    const prevHeight = container.style.height
    container.style.height = 'auto'
    const targetHeight = container.offsetHeight
    container.style.height = prevHeight

    // 强制重绘
    container.offsetHeight

    // 设置新尺寸，触发 transition
    requestAnimationFrame(() => {
      container.style.height = targetHeight + 'px'
    })
  }
}

const onAfterStepEnter = () => {
  const container = containerRef.value
  if (container) {
    container.style.height = ''
  }
}

onMounted(() => {
  window.addEventListener('keyup', handleGlobalKeyup)
})

onUnmounted(() => {
  window.removeEventListener('keyup', handleGlobalKeyup)
  cleanupProgress()
})
</script>

<style scoped>
/* 遮罩层 */
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 1000;
  backdrop-filter: blur(4px);
}

/* 磨砂玻璃容器 */
.modal-container {
  position: relative;
  width: 25%;
  height: auto;
  max-width: 500px;
  min-height: 35vh;
  background: rgba(255, 255, 255, 0.1);
  border-radius: 16px;
  display: flex;
  justify-content: center;
  align-items: center;
  backdrop-filter: blur(20px);
  box-shadow:
    0 25px 45px rgba(0, 0, 0, 0.2),
    0 0 0 1px rgba(255, 255, 255, 0.1) inset;
  border: 1px solid rgba(255, 255, 255, 0.2);
  font-family: var(--font-kaiti);
  overflow: hidden;
  overflow: hidden;
  transition: transform 0.3s cubic-bezier(0.25, 0.8, 0.25, 1), height 0.3s cubic-bezier(0.25, 0.8, 0.25, 1);
}

/* 扫描框左移状态 */
.modal-container.container-shifted {
  transform: translateX(-5vw);
}

@keyframes modalSlideIn {
  from {
    opacity: 0;
    transform: scale(0.9) translateY(-20px);
  }

  to {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

/* 过渡动画 */
.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 0.3s ease;
}

.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}

.modal-fade-enter-active .modal-container {
  animation: modalSlideIn 0.3s cubic-bezier(.22, 1, .56, 1);
}

.modal-fade-leave-active .modal-container {
  animation: modalSlideOut 0.2s ease-out;
}

@keyframes modalSlideOut {
  to {
    opacity: 0;
    transform: scale(0.95) translateY(10px);
  }
}

/* 步骤切换动画 */
.step-fade-enter-active,
.step-fade-leave-active {
  /* 这里的动画时间要比modal-container的动画时间稍短。否则会导致文字进入后，强制刷新模态框高度 */
  transition: opacity 0.25s ease, transform 0.25s ease;
}

.step-fade-enter-from {
  opacity: 0;
  transform: translateX(20px);
}

.step-fade-leave-to {
  opacity: 0;
  transform: translateX(-20px);
}

.step-fade-enter-to,
.step-fade-leave-from {
  opacity: 1;
  transform: translateX(0);
}
</style>
