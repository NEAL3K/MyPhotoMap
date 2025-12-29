<template>
  <!-- 遮罩层 -->
  <Teleport to="body">
    <Transition name="modal-fade">
      <div v-if="show" class="modal-overlay" @click.self="handleCancel">
        <!-- 磨砂玻璃容器 -->
        <div class="modal-container" ref="containerRef">
          <Transition name="step-fade" mode="out-in" @before-leave="beforeLeave" @before-enter="beforeEnter"
            @enter="enter">
            <!-- 输入路径阶段 -->
            <div v-if="step === 'input'" key="input" class="modal-content">
              <h2 class="modal-title">扫描照片文件夹</h2>
              <p class="modal-description">
                请输入要扫描的文件夹完整路径
              </p>

              <div class="path-examples">
                <div class="example-title">支持的路径示例：</div>
                <div class="example-item">• C:\Users\YourName\Pictures</div>
                <div class="example-item">• D:\Photos\2023</div>
                <div class="example-item">• E:\Backup\Family</div>
              </div>

              <input ref="inputRef" v-model="folderPath" type="text" class="path-input"
                :class="{ 'shake': isShaking, 'error': inputError }" placeholder="C:\Users\YourName\Pictures"
                @input="clearError" />

              <!-- 错误提示（可折叠区域，随底边展开/收起） -->
              <div ref="errorWrapRef" class="error-collapse" :class="{ expanded: showErrorCollapse }"
                :style="{ ['--error-height' as any]: errorContentHeight + 'px' }">
                <div ref="errorContentRef" class="input-error-message">
                  {{ inputError }}
                </div>
              </div>

              <div class="modal-actions">
                <button class="modal-btn modal-btn-secondary" @click="handleCancel">
                  取消
                </button>
                <button class="modal-btn modal-btn-secondary" @click="handleConfirmPath" :disabled="!folderPath.trim()">
                  下一步
                </button>
              </div>
            </div>

            <!-- 确认扫描阶段 -->
            <div v-else-if="step === 'confirm'" key="confirm" class="modal-content">
              <h2 class="modal-title">确认扫描</h2>
              <div class="confirm-path">
                <div class="confirm-label">文件夹路径：</div>
                <div class="confirm-value">{{ folderPath }}</div>
              </div>

              <div class="scan-info">
                <div class="info-title">扫描将执行以下操作：</div>
                <div class="info-item">✓ 读取其中的图片文件</div>
                <div class="info-item">✓ 提取EXIF信息和地理位置</div>
                <div class="info-item">✓ 生成缩略图</div>
                <div class="info-item">✓ 保存到数据库（不复制原图）</div>
              </div>

              <!-- 线程数设置 -->
              <div class="thread-settings">
                <div class="thread-label">扫描线程数:</div>
                <div class="thread-controls">
                  <div class="slider-container">
                    <input type="range" v-model.number="threadCount" :min="1" :max="maxThreads" class="thread-slider"
                      :style="{
                        '--slider-progress': ((threadCount - 1) / (maxThreads - 1) * 100) + '%',
                        '--core-position': ((cpuCores - 1) / (maxThreads - 1) * 100) + '%'
                      }" />
                    <div class="slider-labels">
                      <span>1</span>
                      <span class="core-marker" :style="{ left: ((cpuCores - 1) / (maxThreads - 1) * 100) + '%' }">
                        {{ cpuCores }} (核心数)
                      </span>
                      <span>{{ maxThreads }}</span>
                    </div>
                  </div>
                  <input type="number" v-model.number="threadCount" :min="1" class="thread-input" placeholder="线程数" />
                </div>
                <div class="thread-hint">
                  {{ hasHyperThreading ? '检测到超线程支持' : '未检测到超线程' }} · 当前CPU: {{ cpuCores }} 核心
                </div>
              </div>

              <div class="modal-actions">
                <button class="modal-btn modal-btn-secondary" @click="step = 'input'">
                  返回
                </button>
                <button class="modal-btn modal-btn-secondary" @click="handleStartScan">
                  开始扫描
                </button>
              </div>
            </div>

            <!-- 扫描中阶段 -->
            <div v-else-if="step === 'scanning'" key="scanning" class="modal-content">
              <h2 class="modal-title">扫描中...</h2>
              <ScanProgressBar :display-progress="displayProgress" :current-file="currentFile" />
              <p class="scanning-text">正在处理照片，请稍候</p>
            </div>

            <!-- 结果显示阶段 -->
            <div v-else-if="step === 'result'" key="result" class="modal-content">
              <h2 class="modal-title">扫描完成！</h2>

              <div class="result-stats">
                <div class="stat-item stat-item--clickable"
                  :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'added' }"
                  @click="handleStatClick('added')">
                  <div class="stat-label">新增照片</div>
                  <div class="stat-value">{{ result.added }}</div>
                </div>
                <div class="stat-item stat-item--clickable"
                  :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'updated' }"
                  @click="handleStatClick('updated')">
                  <div class="stat-label">更新照片</div>
                  <div class="stat-value">{{ result.updated }}</div>
                </div>
                <div class="stat-item stat-item--clickable"
                  :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'existingPhotos' }"
                  @click="handleStatClick('existingPhotos')">
                  <div class="stat-label">已存在照片</div>
                  <div class="stat-value existing">{{ result.existingPhotos }}</div>
                </div>
                <div class="stat-item stat-item--clickable"
                  :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'skippedFiles' }"
                  @click="handleStatClick('skippedFiles')">
                  <div class="stat-label">跳过文件</div>
                  <div class="stat-value skipped">{{ result.skippedFiles }}</div>
                </div>
                <div v-if="result.errors > 0" class="stat-item stat-item--clickable"
                  :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'errors' }"
                  @click="handleStatClick('errors')">
                  <div class="stat-label">错误文件</div>
                  <div class="stat-value error">{{ result.errors }}</div>
                </div>
                <div v-if="result.cleaned > 0" class="stat-item stat-item--clickable"
                  :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'cleaned' }"
                  @click="handleStatClick('cleaned')">
                  <div class="stat-label">清理失效图片</div>
                  <div class="stat-value cleaned">{{ result.cleaned }}</div>
                </div>
              </div>

              <!-- <p class="reload-hint">页面即将刷新以显示新照片...</p> -->

              <div class="modal-actions">
                <button class="modal-btn modal-btn-secondary" @click="handleReload">
                  确定
                </button>
              </div>
            </div>
          </Transition>
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- 文件记录框 (独立组件) -->
  <FileRecordModal v-model:show="showFileRecordModal" :category="currentCategory" :files="currentFileList"
    :category-config="categoryConfig" @before-enter="handleRecordBeforeEnter" @before-leave="handleRecordBeforeLeave" />
</template>

<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted, computed } from 'vue'
import ScanProgressBar from './ScanProgressBar.vue'
import FileRecordModal from './FileRecordModal.vue'
import { createProgressAdapter, type ProgressAdapter } from '../utils/progressAdapter'
import { ProgressTracker } from '../utils/progressTracker'

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  (e: 'scan-complete'): void
}>()

type Step = 'input' | 'confirm' | 'scanning' | 'result'
type CategoryType = 'added' | 'updated' | 'existingPhotos' | 'skippedFiles' | 'errors' | 'cleaned'

interface CategoryConfig {
  label: string
  color: string
}

// CPU信息和线程数设置
const cpuCores = ref(4) // 物理核心数,默认4
const hasHyperThreading = ref(false)
const maxThreads = ref(4) // 滑块最大值
const threadCount = ref(4) // 当前线程数

const step = ref<Step>('input')
const folderPath = ref('C:\\Users\\YourName\\Pictures')
const inputRef = ref<HTMLInputElement>()
const containerRef = ref<HTMLDivElement>()
const result = ref({
  added: 0,
  updated: 0,
  skippedFiles: 0,
  existingPhotos: 0,
  errors: 0,
  cleaned: 0
})

// 文件详情状态
const fileDetails = ref<{
  added: string[]
  updated: string[]
  existingPhotos: string[]
  skippedFiles: string[]
  errors: string[]
  cleaned: string[]
}>({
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

// 类别配置
const categoryConfig: Record<CategoryType, CategoryConfig> = {
  added: { label: '新增照片', color: '#4ade80' },
  updated: { label: '更新照片', color: '#4ade80' },
  existingPhotos: { label: '已存在照片', color: '#60a5fa' },
  skippedFiles: { label: '跳过文件', color: '#9ca3af' },
  errors: { label: '错误文件', color: '#fb7185' },
  cleaned: { label: '清理失效图片', color: '#fbbf24' }
}

// 当前显示的文件列表
const currentFileList = computed(() => fileDetails.value[currentCategory.value])

// 进度相关状态
const displayProgress = ref(0)  // 显示进度 (0-1)
const currentFile = ref('')     // 当前处理的文件名
let progressAdapter: ProgressAdapter | null = null
let progressTracker: ProgressTracker | null = null

// 输入错误状态
const inputError = ref('')
const isShaking = ref(false)

// 错误提示折叠控制与测量
const showErrorCollapse = ref(false)
const errorContentRef = ref<HTMLDivElement>()
const errorWrapRef = ref<HTMLDivElement>()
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
// 模态框容器的最小高度，与CSS中的 .modal-container 保持一致
const MIN_MODAL_CONTAINER_HEIGHT = 400;

// 当模态框显示时聚焦输入框
watch(() => props.show, (newShow) => {
  if (newShow) {
    step.value = 'input'
    inputError.value = ''
    isShaking.value = false
    showErrorCollapse.value = false
    errorContentHeight.value = 0

    // 重置容器样式
    nextTick(() => {
      const container = containerRef.value
      if (container) {
        container.style.height = ''
        container.style.width = ''
        container.style.transition = ''
        container.style.overflow = ''
      }
      inputRef.value?.focus()
      inputRef.value?.select()
    })

    // 获取CPU信息
    fetchCPUInfo()
  }
})

const handleCancel = () => {
  if (step.value === 'scanning') return // 扫描中不允许取消

  // 如果在结果页面关闭，需要触发刷新
  if (step.value === 'result') {
    handleReload()
    return
  }

  emit('update:show', false)
}

// 清除错误提示
const clearError = () => {
  // 优先收起折叠区域，动画结束后再清空文本
  if (showErrorCollapse.value) {
    const container = containerRef.value

    // 同步收缩容器高度
    if (container && errorContentHeight.value > 0) {
      const currentHeight = container.offsetHeight
      const targetHeight = currentHeight - errorContentHeight.value

      // 确保不小于最小高度
      const finalHeight = Math.max(targetHeight, MIN_MODAL_CONTAINER_HEIGHT)

      // 添加平滑过渡
      container.style.transition = 'height 0.35s cubic-bezier(0.22, 0.8, 0.56, 1)'
      container.style.height = finalHeight + 'px'
    }

    showErrorCollapse.value = false
    // 等待折叠动画完成后清空，确保视觉连贯
    setTimeout(() => {
      inputError.value = ''
      errorContentHeight.value = 0
    }, 300)
  } else {
    inputError.value = ''
  }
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

  // 先展开，再测量高度，确保底边随内容自然展开
  nextTick(() => {
    // 测量目标为 errorWrapRef
    const wrap = errorWrapRef.value
    const container = containerRef.value

    if (wrap && container) {
      let totalErrorAreaHeight = 0
      // 临时移除过渡来获取最终高度
      const prevTransition = wrap.style.transition
      wrap.style.transition = 'none'
      // 测量 wrap 元素的 scrollHeight
      totalErrorAreaHeight = wrap.scrollHeight
      // 强制浏览器重绘，确保获取到的是更新后的高度
      wrap.offsetHeight
      // 恢复过渡
      wrap.style.transition = prevTransition
      // 将测量到的完整高度存起来，供 clearError 函数使用
      errorContentHeight.value = totalErrorAreaHeight
      // 动态调整容器高度以容纳错误栏
      if (totalErrorAreaHeight > 0) {
        const currentHeight = container.offsetHeight
        const targetHeight = currentHeight + totalErrorAreaHeight
        // 添加平滑过渡
        container.style.transition = 'height 0.35s cubic-bezier(0.22, 0.8, 0.56, 1)'
        container.style.height = targetHeight + 'px'
      }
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

  // 调用后端验证路径（静默验证）
  try {
    const response = await fetch('/api/scan/validate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        folderPath: trimmedPath
      })
    })

    if (!response.ok) {
      const message = await parseErrorMessage(response, '路径验证失败')
      showInputError(message)
      return
    }

    // 验证成功，进入确认页面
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
      threadCount.value = cpuCores.value // 默认使用物理核心数
      console.log('[CPU Info]', data)
    }
  } catch (error) {
    console.error('获取CPU信息失败:', error)
    // 使用默认值
  }
}

const handleStartScan = async () => {
  step.value = 'scanning'

  // 重置进度状态
  displayProgress.value = 0
  currentFile.value = ''

  try {
    // 1. 发起扫描请求，获取 scanId
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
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

    console.log('[Scan] Scan started with ID:', scanId)

    // 2. 初始化进度追踪器
    progressTracker = new ProgressTracker({
      minSpeed: 0.001, // 每秒至少移动 0.1%
      onUpdate: (progress) => {
        displayProgress.value = progress
      }
    })
    progressTracker.start()

    // 3. 连接 WebSocket 并监听进度
    progressAdapter = createProgressAdapter()

    progressAdapter.onProgress((progressData) => {
      console.log('[Progress]', progressData)

      // 更新当前文件名
      if (progressData.currentFile) {
        currentFile.value = progressData.currentFile
      }

      // 更新实际进度
      if (progressData.total > 0) {
        const actualProgress = progressData.processed / progressData.total
        progressTracker?.setActualProgress(actualProgress)
      }

      // 处理完成或错误
      if (progressData.stage === 'complete') {
        // 确保进度达到 100%
        progressTracker?.complete()

        // 提取最终结果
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

          // 提取文件详情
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

        // 延迟一点显示结果，让用户看到 100%。同时，太快会导致模态框transition动画不连贯。
        setTimeout(() => {
          step.value = 'result'
          console.log('[Scan] Scan completed:', result.value)
          cleanupProgress()
        }, 1000)
      } else if (progressData.stage === 'error') {
        console.error('[Scan] Error:', progressData.error)
        step.value = 'input'
        showInputError(progressData.error || '扫描过程中发生错误')
        cleanupProgress()
      }
    })

    progressAdapter.onError((error) => {
      console.error('[WebSocket] Error:', error)
      step.value = 'input'
      showInputError('连接中断：' + (error?.message || '未知错误'))
      cleanupProgress()
    })

    // 连接到 WebSocket
    await progressAdapter.connect(scanId)

  } catch (error: any) {
    console.error('扫描错误:', error)
    // 回到输入页面并显示错误
    step.value = 'input'
    showInputError(error.message || '无法连接到服务器，请检查服务器是否正常运行')
    cleanupProgress()
  }
}

// 清理进度追踪资源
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

// 处理统计卡片点击
const handleStatClick = (category: CategoryType) => {
  // 如果点击的是当前已显示的类别,则关闭记录框
  if (showFileRecordModal.value && currentCategory.value === category) {
    showFileRecordModal.value = false
    return
  }

  // 切换类别并显示记录框
  currentCategory.value = category
  showFileRecordModal.value = true
}

// 处理文件记录框的动画钩子
const handleRecordBeforeEnter = () => {
  // 扫描框开始左移
  const container = containerRef.value
  if (container) {
    container.classList.add('container-shifted')
  }
}

const handleRecordBeforeLeave = () => {
  // 记录框开始离开时,扫描框立即开始右移
  const container = containerRef.value
  if (container) {
    container.classList.remove('container-shifted')
  }
}

// 全局键盘事件处理
const handleGlobalKeyup = (event: KeyboardEvent) => {
  // 只在模态框显示时处理
  if (!props.show) return

  // 根据当前步骤处理不同的键盘事件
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
      // 扫描中不允许任何键盘操作
      break

    case 'result':
      if (event.key === 'Enter' || event.key === 'Escape') {
        handleReload()
      }
      break
  }
}

// 组件挂载时绑定全局键盘监听
onMounted(() => {
  window.addEventListener('keyup', handleGlobalKeyup)
})

// 组件卸载时解绑全局键盘监听和清理资源
onUnmounted(() => {
  window.removeEventListener('keyup', handleGlobalKeyup)
  cleanupProgress()
})

// 过渡钩子：在旧内容离开前，锁定容器尺寸
const beforeLeave = () => {
  const container = containerRef.value;
  if (!container) return;

  const currentHeight = container.offsetHeight;
  const currentWidth = container.offsetWidth; // 捕获当前渲染的宽度

  container.style.height = currentHeight + 'px';
  container.style.width = currentWidth + 'px'; // 锁定宽度
  container.style.overflow = 'hidden'; // 确保在过渡期间内容不会溢出
};

// 过渡钩子：在新内容进入前，保持容器尺寸锁定
const beforeEnter = () => {
  const container = containerRef.value;
  if (!container) return;

  // 始终锁定当前容器的实际渲染尺寸
  // 这确保了即使之前设置过 style.height（如错误提示），也会使用最新的实际尺寸
  const currentHeight = container.offsetHeight;
  const currentWidth = container.offsetWidth;
  container.style.height = currentHeight + 'px';
  container.style.width = currentWidth + 'px';
  container.style.overflow = 'hidden'; // 确保在过渡期间内容不会溢出
};

// 过渡钩子：新内容进入时，平滑过渡到新尺寸
const enter = (el: Element, done: () => void) => {
  const container = containerRef.value;
  if (!container) {
    done();
    return;
  }

  // 1. 获取容器的当前（已锁定）高度
  const currentHeight = container.offsetHeight;

  // --- 确保 el 在测量时处于“自然”状态，不受自身 step-fade 动画影响 ---
  const elHtml = el as HTMLElement;
  const originalElTransition = elHtml.style.transition;
  const originalElTransform = elHtml.style.transform;
  const originalElOpacity = elHtml.style.opacity;

  // 临时移除el自身的动画样式，强制浏览器以其最终布局状态进行测量
  elHtml.style.transition = 'none';
  elHtml.style.transform = 'none';
  elHtml.style.opacity = '1';
  // 强制重绘el，确保样式更新生效，以便获取准确的 scrollHeight
  elHtml.offsetHeight;

  // 2. 测量新内容的自然尺寸
  let newHeight = elHtml.scrollHeight;

  // 3. 恢复el的原始样式，让Vue的step-fade动画接管
  // 注意：这里恢复样式后，el会开始自身的 step-fade 动画
  elHtml.style.transition = originalElTransition;
  elHtml.style.transform = originalElTransform;
  elHtml.style.opacity = originalElOpacity;
  // --- el测量结束 ---

  // 4. 保证不要小于容器的 min-height，避免最后一帧被回弹
  // 这里的 minH 直接使用常量，确保和CSS一致
  if (newHeight < MIN_MODAL_CONTAINER_HEIGHT) {
    newHeight = MIN_MODAL_CONTAINER_HEIGHT;
  }

  // 5. 计算变化幅度
  const heightDiff = Math.abs(newHeight - currentHeight);

  // 6. 根据变化幅度动态计算动画时长
  const baseTime = 200; // 最小时长 200ms
  const speed = 0.2; // 每毫秒变化的像素数（越大越快）
  // 调整最大时长，600ms 通常更适合这类 UI 动画
  const duration = Math.min(Math.max(baseTime, heightDiff / speed), 600);

  // 7. 强制重绘容器，确保样式更新生效（在应用新高度和过渡之前）
  container.offsetHeight;

  // 8. 添加过渡效果和目标尺寸
  const durationInSeconds = (duration / 1000).toFixed(2);
  container.style.transition = `height ${durationInSeconds}s cubic-bezier(0.22,0.8,0.56,1)`;
  container.style.height = newHeight + 'px';

  // 9. 等待过渡完成（监听容器的 height 过渡）
  let called = false;
  const onEnd = (e: TransitionEvent) => {
    // 确保事件来源于当前容器，并且是height属性的过渡完成
    if (e.target !== container || e.propertyName !== 'height') return;

    container.removeEventListener('transitionend', onEnd);
    if (!called) {
      called = true;
      // 清理所有 inline 样式，包括之前锁定的宽度和overflow
      container.style.height = '';
      container.style.width = ''; // <--- 关键：清理宽度！
      container.style.transition = '';
      container.style.overflow = ''; // <--- 清理 overflow
      done();
    }
  };
  container.addEventListener('transitionend', onEnd);

  // 10. 兜底：若未触发 transitionend，超时后清理（确保 done() 被调用）
  setTimeout(() => {
    if (called) return;
    container.removeEventListener('transitionend', onEnd);
    called = true;
    // 确保清理所有样式
    container.style.height = '';
    container.style.width = ''; // <--- 关键：清理宽度！
    container.style.transition = '';
    container.style.overflow = ''; // <--- 清理 overflow
    done();
  }, duration + 100); // 增加缓冲时间，确保 transitionend 有足够时间触发
};

// afterEnter 不再需要，改为在 transitionend 中清理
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
  width: 90%;
  max-width: 500px;
  min-height: 400px;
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
  /* animation: modalSlideIn 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275); */
  overflow: hidden;
  transition: transform 0.3s cubic-bezier(0.22, 0.8, 0.56, 1);
}

/* 扫描框左移状态 (当文件记录框显示时) */
.modal-container.container-shifted {
  /* Viewport Width方便和FileRecordModal联动调适 */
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

.modal-content {
  width: 100%;
  padding: 40px 32px;
  color: #fff;
  box-sizing: border-box;
}

.modal-title {
  font-size: 32px;
  font-weight: 600;
  margin: 0 0 8px 0;
  text-align: center;
  background: linear-gradient(135deg, #fff 0%, rgba(255, 255, 255, 0.7) 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.modal-description {
  text-align: center;
  color: rgba(255, 255, 255, 0.8);
  margin: 0 0 16px 0;
  font-size: 18px;
}

/* 路径示例 */
.path-examples {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 20px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.example-title {
  color: rgba(255, 255, 255, 0.9);
  font-size: 16px;
  margin-bottom: 8px;
  font-weight: 600;
}

.example-item {
  color: rgba(255, 255, 255, 0.6);
  font-size: 13px;
  font-family: 'Consolas', 'Monaco', monospace;
  margin: 4px 0;
  padding-left: 8px;
}

/* 输入框 */
.path-input {
  width: 100%;
  padding: 12px 16px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 8px;
  color: #fff;
  font-size: 14px;
  font-family: 'Consolas', 'Monaco', monospace;
  margin-bottom: 12px;
  transition: background 0.3s ease, border-color 0.3s ease, box-shadow 0.3s ease;
}

.path-input:focus {
  outline: none;
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.4);
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.1);
}

.path-input::placeholder {
  color: rgba(255, 255, 255, 0.3);
}

/* 输入框错误状态 */
.path-input.error {
  border-color: rgba(239, 68, 68, 0.6);
  background: rgba(239, 68, 68, 0.1);
}

.path-input.error:focus {
  border-color: rgba(239, 68, 68, 0.8);
  box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.2);
}

/* 输入框震动动画 */
.path-input.shake {
  animation: shake 0.75s cubic-bezier(0.36, 0.07, 0.19, 0.97);
}

@keyframes shake {

  0%,
  100% {
    transform: translateX(0);
  }

  10%,
  30%,
  50%,
  70%,
  90% {
    transform: translateX(-5px);
  }

  20%,
  40%,
  60%,
  80% {
    transform: translateX(5px);
  }
}

/* 输入错误提示 */
.input-error-message {
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.4);
  border-radius: 6px;
  padding: 8px 12px;
  margin-bottom: 16px;
  color: rgba(255, 255, 255, 0.95);
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.input-error-message::before {
  content: '⚠️';
  font-size: 14px;
}

/* 错误提示折叠容器：高度随内容展开/收起，文本仅淡入淡出（不位移）*/
.error-collapse {
  overflow: hidden;
  max-height: 0;
  transition: max-height .35s cubic-bezier(0.22, 0.8, 0.56, 1);
}

.error-collapse .input-error-message {
  opacity: 0;
  transition: opacity .35s ease;
}

.error-collapse.expanded {
  max-height: var(--error-height, 120px);
}

.error-collapse.expanded .input-error-message {
  opacity: 1;
}

/* 确认页面 */
.confirm-path {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 20px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.confirm-label {
  color: rgba(255, 255, 255, 0.7);
  font-size: 16px;
  margin-bottom: 8px;
}

.confirm-value {
  color: #fff;
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 14px;
  word-break: break-all;
}

.scan-info {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 24px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.info-title {
  color: rgba(255, 255, 255, 0.9);
  font-size: 16px;
  margin-bottom: 12px;
  font-weight: 600;
}

.info-item {
  color: rgba(255, 255, 255, 0.7);
  font-size: 13px;
  margin: 6px 0;
  padding-left: 8px;
}

/* 线程数设置 */
.thread-settings {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 24px;
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.thread-label {
  color: rgba(255, 255, 255, 0.9);
  font-size: 16px;
  margin-bottom: 12px;
  font-weight: 600;
}

.thread-controls {
  display: flex;
  gap: 16px;
  align-items: center;
}

.slider-container {
  flex: 1;
  position: relative;
}

.thread-slider {
  width: 100%;
  height: 6px;
  border-radius: 3px;
  background: linear-gradient(to right,
      rgba(74, 222, 128, 0.3) 0%,
      rgba(74, 222, 128, 0.3) var(--slider-progress),
      rgba(255, 255, 255, 0.1) var(--slider-progress),
      rgba(255, 255, 255, 0.1) 100%);
  outline: none;
  -webkit-appearance: none;
  appearance: none;
  cursor: pointer;
  position: relative;
}

.thread-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #4ade80;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(74, 222, 128, 0.4);
  transition: all 0.2s ease;
}

.thread-slider::-webkit-slider-thumb:hover {
  transform: scale(1.2);
  box-shadow: 0 3px 12px rgba(74, 222, 128, 0.6);
}

.thread-slider::-moz-range-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #4ade80;
  cursor: pointer;
  border: none;
  box-shadow: 0 2px 8px rgba(74, 222, 128, 0.4);
  transition: all 0.2s ease;
}

.thread-slider::-moz-range-thumb:hover {
  transform: scale(1.2);
  box-shadow: 0 3px 12px rgba(74, 222, 128, 0.6);
}

/* 滑块轨道上的核心数标记 */
.thread-slider::before {
  content: '';
  position: absolute;
  left: var(--core-position);
  top: 50%;
  transform: translate(-50%, -50%);
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(96, 165, 250, 0.8);
  border: 2px solid rgba(255, 255, 255, 0.3);
  pointer-events: none;
  z-index: 1;
}

.slider-labels {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.6);
  position: relative;
}

.core-marker {
  position: absolute;
  transform: translateX(-50%);
  color: rgba(96, 165, 250, 0.9);
  font-weight: 600;
  white-space: nowrap;
  top: 0;
}

.thread-input {
  width: 80px;
  padding: 8px 12px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 6px;
  color: #fff;
  font-size: 14px;
  text-align: center;
  transition: all 0.3s ease;
}

.thread-input:focus {
  outline: none;
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(74, 222, 128, 0.4);
  box-shadow: 0 0 0 3px rgba(74, 222, 128, 0.1);
}

.thread-input::-webkit-inner-spin-button,
.thread-input::-webkit-outer-spin-button {
  opacity: 1;
}

.thread-hint {
  margin-top: 8px;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.5);
  text-align: center;
}

.scanning-text {
  text-align: center;
  color: rgba(255, 255, 255, 0.8);
  font-size: 14px;
  margin-top: 16px;
}

/* 结果统计 */
.result-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  margin-bottom: 24px;
  justify-content: center;
}

.stat-item {
  flex: 0 0 calc(33.333% - 11px);
  /* 3列布局，减去gap的影响 */
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  padding: 16px;
  text-align: center;
  border: 1px solid rgba(255, 255, 255, 0.1);
  min-width: 120px;
}

/* 可点击的统计卡片 */
.stat-item--clickable {
  cursor: pointer;
  transition: all 0.15s ease;
  user-select: none;
}

.stat-item--clickable:hover {
  background: rgba(255, 255, 255, 0.05);
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  border-color: rgba(255, 255, 255, 0.2);
}

.stat-item--clickable:active {
  transform: translateY(0) scale(0.98);
}

/* 选中状态 */
.stat-item--active {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(255, 255, 255, 0.3);
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.15);
}

/* 当有4个项目时，使用2x2布局 */
.result-stats:has(.stat-item:nth-child(4):last-child) .stat-item {
  flex: 0 0 calc(50% - 8px);
}

.stat-label {
  color: rgba(255, 255, 255, 0.7);
  font-size: 16px;
  margin-bottom: 8px;
}

.stat-value {
  color: #4ade80;
  font-size: 28px;
  font-weight: 700;
}

.stat-value.existing {
  color: #60a5fa;
}

.stat-value.skipped {
  color: #9ca3af;
}

.stat-value.error {
  color: #fb7185;
}

.stat-value.cleaned {
  color: #fbbf24;
}

.reload-hint {
  text-align: center;
  color: rgba(255, 255, 255, 0.7);
  font-size: 14px;
  margin-bottom: 24px;
}

/* 按钮 */
.modal-actions {
  display: flex;
  gap: 12px;
  justify-content: center;
}

.modal-btn {
  padding: 10px 24px;
  border-radius: 8px;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  border: none;
}

.modal-btn:hover:not(:disabled) {
  background: #fff;
  /* 使用最亮眼的白色背景 */
  color: #111827;
  /* 文字变为深色以保证对比度 */
  transform: translateY(-2px);
  /* 保留上浮效果 */
  box-shadow: 0 6px 20px rgba(255, 255, 255, 0.3);
  /* 保留阴影效果 */
  border-color: transparent;
  /* 悬停时可以隐藏边框 */
}

.modal-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.modal-btn-secondary {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.modal-btn-secondary:hover {
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.3);
}

.modal-btn:active {
  transform: scale(0.95);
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
