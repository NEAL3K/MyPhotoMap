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
              :error-content-height="errorContentHeight" @confirm="handleConfirmPath" @cancel="handleCancel"
              @browse="step = 'browse'" />

            <!-- 浏览文件夹阶段 -->
            <ScanBrowseStep v-else-if="step === 'browse'" key="browse" ref="browseStepRef" :start-path="folderPath"
              @select="handleBrowseSelect" @back="backToInput" />

            <!-- 确认扫描阶段 -->
            <ScanConfirmStep v-else-if="step === 'confirm'" key="confirm" :folder-path="folderPath"
              :cpu-cores="cpuCores" :has-hyper-threading="hasHyperThreading" :max-threads="maxThreads"
              v-model:thread-count="threadCount" @start-scan="handleStartScan" @back="step = 'input'" />

          </Transition>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted } from 'vue'
import ScanInputStep from './scan/ScanInputStep.vue'
import ScanBrowseStep from './scan/ScanBrowseStep.vue'
import ScanConfirmStep from './scan/ScanConfirmStep.vue'
import { adoptTask, type TaskInfo } from '../composables/tasks'
import type { Step } from './scan/types'


const props = defineProps<{
  show: boolean
  /** 预填路径：有值时直接进入确认步骤 */
  initialPath?: string
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  /** 扫描任务已登记，在后台运行；对话框随即关闭 */
  (e: 'started', task: TaskInfo): void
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
const browseStepRef = ref<InstanceType<typeof ScanBrowseStep>>()

// 正在向服务器登记扫描，防止重复提交
const starting = ref(false)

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

// 从浏览步骤返回输入步骤（输入框在重新挂载时会自动聚焦，Enter 可直接继续）
const backToInput = () => {
  step.value = 'input'
  nextTick(() => {
    inputStepRef.value?.focus()
  })
}

// 浏览步骤选定文件夹：只回填路径，不自动进入确认步骤，仍由「下一步」触发校验
const handleBrowseSelect = (selected: string) => {
  folderPath.value = selected
  inputError.value = ''
  isShaking.value = false
  showErrorCollapse.value = false
  errorContentHeight.value = 0
  backToInput()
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

// 开始扫描：登记成后台任务就关闭对话框，进度在设置按钮和图库管理里看
const handleStartScan = async () => {
  if (starting.value) return
  starting.value = true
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
      step.value = 'input'
      showInputError(message)
      return
    }

    const data = await response.json()
    if (data.task) {
      adoptTask(data.task as TaskInfo)
      emit('started', data.task as TaskInfo)
    }
    emit('update:show', false)
  } catch (error: any) {
    step.value = 'input'
    showInputError(error.message || '无法连接到服务器，请检查服务器是否正常运行')
  } finally {
    starting.value = false
  }
}

// 记录每个按键 keydown 时所处的步骤。
// 步骤切换由 keydown（按钮的 click）触发，之后同一次按键的 keyup 才到达全局处理器；
// 如果不校验，在「浏览…」上按 Enter 进入浏览步骤后，keyup 会被当成浏览步骤的 Enter，
// 在「选择此文件夹」上按 Enter 返回输入步骤后，keyup 又会被当成输入步骤的 Enter 去校验路径。
// 只响应 keydown 与 keyup 发生在同一步骤的按键，即可统一杜绝这类连锁触发。
const keydownSteps = new Map<string, Step>()

const handleGlobalKeydown = (event: KeyboardEvent) => {
  // 弹窗未显示时不记录；长按产生的重复 keydown 忽略，保留第一次按下时的步骤
  if (!props.show || event.repeat) return
  keydownSteps.set(event.key, step.value)
}

// 全局键盘事件处理
const handleGlobalKeyup = (event: KeyboardEvent) => {
  const downStep = keydownSteps.get(event.key)
  keydownSteps.delete(event.key)
  if (!props.show) return
  if (downStep !== step.value) return
  switch (step.value) {
    case 'input':
      if (event.key === 'Enter') {
        handleConfirmPath()
      } else if (event.key === 'Escape') {
        handleCancel()
      }
      break
    case 'browse':
      if (event.key === 'Escape') {
        backToInput()
      } else if (event.key === 'Enter') {
        // 焦点在按钮（上一级、某个文件夹行等）上时，Enter 已由按钮自己处理，这里不再重复
        const target = event.target as HTMLElement | null
        if (target?.closest('button')) return
        browseStepRef.value?.selectCurrent()
      }
      break
    case 'confirm':
      if (event.key === 'Enter') {
        handleStartScan()
      } else if (event.key === 'Escape') {
        step.value = 'input'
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
  window.addEventListener('keydown', handleGlobalKeydown, true)
  window.addEventListener('keyup', handleGlobalKeyup)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeydown, true)
  window.removeEventListener('keyup', handleGlobalKeyup)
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
