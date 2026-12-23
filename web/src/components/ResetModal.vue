<template>
  <!-- 遮罩层 -->
  <Teleport to="body">
    <Transition name="modal-fade">
      <div v-if="show" class="modal-overlay" v-on="overlay">
        <!-- 磨砂玻璃容器 -->
        <div class="modal-container">
          <Transition name="step-fade" mode="out-in">
            <!-- 确认阶段 -->
            <div v-if="step === 'confirm'" key="confirm" class="modal-content">
              <h2 class="modal-title warning">⚠️ 重置数据库</h2>
              <p class="modal-description warning">
                此操作将删除所有照片记录和缩略图，无法恢复！
              </p>

              <div class="warning-box">
                <div class="warning-title">将执行以下操作：</div>
                <div class="warning-item">❌ 删除数据库文件（所有照片记录）</div>
                <div class="warning-item">❌ 删除所有缩略图</div>
                <div class="warning-item">❌ 清除 EXIF 缓存</div>
                <div class="warning-item safe">✓ 原始照片不受影响</div>
              </div>

              <div class="confirmation-check">
                <label class="checkbox-label">
                  <input
                    type="checkbox"
                    v-model="confirmed"
                    class="checkbox-input"
                  />
                  <span class="checkbox-text">我了解此操作不可恢复</span>
                </label>
              </div>

              <div class="modal-actions">
                <button class="modal-btn modal-btn-secondary" @click="handleCancel">
                  取消
                </button>
                <button
                  class="modal-btn modal-btn-danger"
                  @click="handleReset"
                  :disabled="!confirmed"
                >
                  确认重置
                </button>
              </div>
            </div>

            <!-- 重置中阶段 -->
            <div v-else-if="step === 'resetting'" key="resetting" class="modal-content">
              <h2 class="modal-title">重置中...</h2>
              <div class="loading-spinner"></div>
              <p class="resetting-text">正在清理数据库和缩略图，请稍候</p>
            </div>

            <!-- 结果显示阶段 -->
            <div v-else-if="step === 'result'" key="result" class="modal-content">
              <h2 class="modal-title" :class="{ 'success': resetSuccess, 'error': !resetSuccess }">
                {{ resetSuccess ? '✓ 重置完成！' : '❌ 重置失败' }}
              </h2>

              <div v-if="resetSuccess" class="result-stats">
                <div class="stat-item">
                  <div class="stat-label">删除数据库文件</div>
                  <div class="stat-value">{{ result.dbFilesDeleted }}</div>
                </div>
                <div class="stat-item">
                  <div class="stat-label">清理缩略图</div>
                  <div class="stat-value">{{ result.thumbnailsDeleted }}</div>
                </div>
              </div>

              <div v-else class="error-message">
                {{ errorMessage }}
              </div>

              <p v-if="resetSuccess" class="reload-hint">页面将自动刷新...</p>

              <div class="modal-actions">
                <button class="modal-btn modal-btn-secondary" @click="handleClose">
                  {{ resetSuccess ? '确定' : '关闭' }}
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
import { ref, watch } from 'vue'
import { useOverlayDismiss } from '../composables/overlayDismiss'

const props = defineProps<{
  show: boolean
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
}>()

type Step = 'confirm' | 'resetting' | 'result'

const step = ref<Step>('confirm')
const confirmed = ref(false)
const resetSuccess = ref(false)
const errorMessage = ref('')
const result = ref({
  dbFilesDeleted: 0,
  thumbnailsDeleted: 0,
  exifCacheDeleted: false
})

// 当模态框显示时重置状态
watch(() => props.show, (newShow) => {
  if (newShow) {
    step.value = 'confirm'
    confirmed.value = false
    resetSuccess.value = false
    errorMessage.value = ''
    result.value = {
      dbFilesDeleted: 0,
      thumbnailsDeleted: 0,
      exifCacheDeleted: false
    }
  }
})

const handleCancel = () => {
  if (step.value === 'resetting') return // 重置中不允许取消
  emit('update:show', false)
}
const overlay = useOverlayDismiss(handleCancel)

const handleReset = async () => {
  if (!confirmed.value) return

  step.value = 'resetting'

  try {
    const response = await fetch('/api/reset', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      }
    })

    const data = await response.json()

    if (response.ok && data.ok) {
      resetSuccess.value = true
      result.value = {
        dbFilesDeleted: data.result.dbFilesDeleted || 0,
        thumbnailsDeleted: data.result.thumbnailsDeleted || 0,
        exifCacheDeleted: data.result.exifCacheDeleted || false
      }

      // 延迟显示结果，然后自动刷新页面
      setTimeout(() => {
        step.value = 'result'
        // 再延迟2秒后刷新页面
        setTimeout(() => {
          window.location.reload()
        }, 2000)
      }, 1000)
    } else {
      resetSuccess.value = false
      errorMessage.value = data.message || data.error || '重置失败'
      step.value = 'result'
    }
  } catch (error: any) {
    resetSuccess.value = false
    errorMessage.value = error.message || '无法连接到服务器'
    step.value = 'result'
  }
}

const handleClose = () => {
  if (resetSuccess.value) {
    window.location.reload()
  } else {
    emit('update:show', false)
  }
}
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
  /* 高于设置对话框（1050），低于地点 / 取消确认框（1100） */
  z-index: 1080;
  backdrop-filter: blur(4px);
}

/* 磨砂玻璃容器 */
.modal-container {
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
  overflow: hidden;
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

.modal-title.warning {
  background: linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.modal-title.success {
  background: linear-gradient(135deg, #4ade80 0%, #22c55e 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.modal-title.error {
  background: linear-gradient(135deg, #fb7185 0%, #f43f5e 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.modal-description {
  text-align: center;
  color: rgba(255, 255, 255, 0.8);
  margin: 0 0 24px 0;
  font-size: 18px;
}

.modal-description.warning {
  color: #fbbf24;
  font-weight: 600;
}

/* 警告框 */
.warning-box {
  background: rgba(239, 68, 68, 0.1);
  border: 2px solid rgba(239, 68, 68, 0.3);
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 24px;
}

.warning-title {
  color: rgba(255, 255, 255, 0.9);
  font-size: 16px;
  margin-bottom: 12px;
  font-weight: 600;
}

.warning-item {
  color: #fb7185;
  font-size: 14px;
  margin: 8px 0;
  padding-left: 8px;
}

.warning-item.safe {
  color: #4ade80;
}

/* 确认复选框 */
.confirmation-check {
  margin-bottom: 24px;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 12px;
  cursor: pointer;
  user-select: none;
  justify-content: center;
}

.checkbox-input {
  width: 20px;
  height: 20px;
  cursor: pointer;
  accent-color: #ef4444;
}

.checkbox-text {
  color: rgba(255, 255, 255, 0.9);
  font-size: 16px;
}

/* 加载动画 */
.loading-spinner {
  width: 50px;
  height: 50px;
  margin: 30px auto;
  border: 4px solid rgba(255, 255, 255, 0.2);
  border-top-color: #fff;
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.resetting-text {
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
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  padding: 16px;
  text-align: center;
  border: 1px solid rgba(255, 255, 255, 0.1);
  min-width: 120px;
}

.stat-label {
  color: rgba(255, 255, 255, 0.7);
  font-size: 14px;
  margin-bottom: 8px;
}

.stat-value {
  color: #4ade80;
  font-size: 24px;
  font-weight: 700;
}

/* 错误消息 */
.error-message {
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.4);
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 24px;
  color: rgba(255, 255, 255, 0.95);
  font-size: 14px;
  text-align: center;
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
  transform: translateY(-2px);
  box-shadow: 0 6px 20px rgba(255, 255, 255, 0.3);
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

.modal-btn-secondary:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.15);
  border-color: rgba(255, 255, 255, 0.3);
}

.modal-btn-danger {
  background: rgba(239, 68, 68, 0.8);
  color: white;
  border: 1px solid rgba(239, 68, 68, 1);
}

.modal-btn-danger:hover:not(:disabled) {
  background: rgba(239, 68, 68, 1);
  box-shadow: 0 6px 20px rgba(239, 68, 68, 0.5);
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
