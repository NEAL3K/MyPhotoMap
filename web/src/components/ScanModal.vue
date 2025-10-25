<template>
  <!-- 遮罩层 -->
  <Teleport to="body">
    <Transition name="modal-fade">
      <div v-if="show" class="modal-overlay" @click.self="handleCancel">
        <!-- 磨砂玻璃容器 -->
        <div class="modal-container" ref="containerRef">
          <Transition
            name="step-fade"
            mode="out-in"
            @before-leave="beforeLeave"
            @before-enter="beforeEnter"
            @enter="enter"
          >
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

              <input
                ref="inputRef"
                v-model="folderPath"
                type="text"
                class="path-input"
                placeholder="C:\Users\YourName\Pictures"
              />

              <div class="modal-actions">
                <button
                  class="modal-btn modal-btn-secondary"
                  @click="handleCancel">
                  取消
                </button>
                <button
                  class="modal-btn modal-btn-secondary"
                  @click="handleConfirmPath"
                  :disabled="!folderPath.trim()"
                >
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
              <div class="scanning-animation">
                <div class="spinner"></div>
              </div>
              <p class="scanning-text">正在处理照片，请稍候</p>
            </div>

            <!-- 结果显示阶段 -->
            <div v-else-if="step === 'result'" key="result" class="modal-content">
              <h2 class="modal-title">扫描完成！</h2>

              <div class="result-stats">
                <div class="stat-item">
                  <div class="stat-label">新增照片</div>
                  <div class="stat-value">{{ result.added }}</div>
                </div>
                <div class="stat-item">
                  <div class="stat-label">更新照片</div>
                  <div class="stat-value">{{ result.updated }}</div>
                </div>
                <div class="stat-item">
                  <div class="stat-label">已存在照片</div>
                  <div class="stat-value existing">{{ result.existingPhotos }}</div>
                </div>
                <div class="stat-item">
                  <div class="stat-label">跳过文件</div>
                  <div class="stat-value skipped">{{ result.skippedFiles }}</div>
                </div>
                <div class="stat-item" v-if="result.errors > 0">
                  <div class="stat-label">错误文件</div>
                  <div class="stat-value error">{{ result.errors }}</div>
                </div>
                <div class="stat-item" v-if="result.cleaned > 0">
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
</template>

<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onUnmounted } from 'vue'

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  (e: 'scan-complete'): void
}>()

type Step = 'input' | 'confirm' | 'scanning' | 'result'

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

// 当模态框显示时聚焦输入框
watch(() => props.show, (newShow) => {
  if (newShow) {
    step.value = 'input'
    nextTick(() => {
      inputRef.value?.focus()
      inputRef.value?.select()
    })
  }
})

const handleCancel = () => {
  if (step.value === 'scanning') return // 扫描中不允许取消
  emit('update:show', false)
}

const handleConfirmPath = () => {
  if (!folderPath.value.trim()) return
  step.value = 'confirm'
}

const handleStartScan = async () => {
  step.value = 'scanning'

  try {
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        folderPath: folderPath.value.trim()
      })
    })

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(errorText || '扫描失败')
    }

    const data = await response.json()
    console.log('扫描结果:', data)

    result.value = {
      added: data.result?.added || 0,
      updated: data.result?.updated || 0,
      skippedFiles: data.result?.skippedFiles || 0,
      existingPhotos: data.result?.existingPhotos || 0,
      errors: data.result?.errors || 0,
      cleaned: data.result?.cleaned || 0
    }

    step.value = 'result'

    // 3秒后自动刷新
    // setTimeout(() => {
    //   handleReload()
    // }, 3000)

  } catch (error: any) {
    console.error('扫描错误:', error)
    alert('扫描失败: ' + (error.message || error))
    emit('update:show', false)
  }
}

const handleReload = () => {
  emit('scan-complete')
  window.location.reload()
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

// 组件卸载时解绑全局键盘监听
onUnmounted(() => {
  window.removeEventListener('keyup', handleGlobalKeyup)
})

// 模态框容器的最小高度，与CSS中的 .modal-container 保持一致
const MIN_MODAL_CONTAINER_HEIGHT = 400; 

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

  // 确保在进入前，如果还没锁定尺寸，则锁定
  // 这对于模态框首次打开时很重要，因为此时没有 beforeLeave 锁定尺寸
  if (!container.style.height || !container.style.width) {
    const currentHeight = container.offsetHeight;
    const currentWidth = container.offsetWidth;
    container.style.height = currentHeight + 'px';
    container.style.width = currentWidth + 'px';
  }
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
  margin-bottom: 24px;
  transition: all 0.3s ease;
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

/* 扫描动画 */
.scanning-animation {
  display: flex;
  justify-content: center;
  margin: 40px 0;
}

.spinner {
  width: 60px;
  height: 60px;
  border: 4px solid rgba(255, 255, 255, 0.1);
  border-top-color: rgba(255, 255, 255, 0.8);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.scanning-text {
  text-align: center;
  color: rgba(255, 255, 255, 0.8);
  font-size: 14px;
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
  flex: 0 0 calc(33.333% - 11px); /* 3列布局，减去gap的影响 */
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  padding: 16px;
  text-align: center;
  border: 1px solid rgba(255, 255, 255, 0.1);
  min-width: 120px;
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
  background: #fff; /* 使用最亮眼的白色背景 */
  color: #111827;    /* 文字变为深色以保证对比度 */
  transform: translateY(-2px); /* 保留上浮效果 */
  box-shadow: 0 6px 20px rgba(255, 255, 255, 0.3); /* 保留阴影效果 */
  border-color: transparent; /* 悬停时可以隐藏边框 */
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
  animation: modalSlideIn 0.3s cubic-bezier(.22,1,.56,1);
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
