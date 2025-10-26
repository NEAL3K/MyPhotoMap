<template>
  <Teleport to="body">
    <Transition
      name="slide-in-right"
      @before-enter="handleBeforeEnter"
      @before-leave="handleBeforeLeave"
      @after-leave="handleAfterLeave"
    >
      <div v-if="show" class="file-record-modal" ref="modalRef">
        <!-- 头部 -->
        <div class="record-header">
          <h3 class="record-title" :style="{ color: currentColor }">
            {{ currentLabel }}
          </h3>
          <span class="record-count">({{ files.length }})</span>
          <button class="record-close" @click="handleClose">×</button>
        </div>

        <!-- 文件列表 -->
        <div class="record-body">
          <div v-if="files.length === 0" class="empty-state">
            暂无文件
          </div>
          <div v-else class="file-list">
            <div
              v-for="(file, index) in files"
              :key="index"
              class="file-item"
            >
              <span class="file-index">{{ index + 1 }}.</span>
              <span class="file-name" :title="file">{{ truncateFileName(file) }}</span>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'

type CategoryType = 'added' | 'updated' | 'existingPhotos' | 'skippedFiles' | 'errors' | 'cleaned'

interface CategoryConfig {
  label: string
  color: string
}

const props = defineProps<{
  show: boolean
  category: CategoryType
  files: string[]
  categoryConfig: Record<CategoryType, CategoryConfig>
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  (e: 'before-enter'): void
  (e: 'before-leave'): void
  (e: 'after-leave'): void
}>()

const modalRef = ref<HTMLElement>()

// 当前类别的配置
const currentLabel = computed(() => props.categoryConfig[props.category]?.label || '')
const currentColor = computed(() => props.categoryConfig[props.category]?.color || '#fff')

// 文件名截断逻辑
const truncateFileName = (fileName: string, maxLength = 50): string => {
  if (fileName.length <= maxLength) return fileName

  // 提取扩展名
  const lastDotIndex = fileName.lastIndexOf('.')
  const ext = lastDotIndex !== -1 ? fileName.slice(lastDotIndex) : ''
  const baseName = lastDotIndex !== -1 ? fileName.slice(0, lastDotIndex) : fileName

  const extLength = ext.length
  const availableLength = maxLength - extLength - 3 // 3 是省略号长度

  if (availableLength <= 0) return fileName.slice(0, maxLength - 3) + '...'

  const keepStart = Math.floor(availableLength * 0.6)
  const keepEnd = Math.floor(availableLength * 0.4)

  return `${baseName.slice(0, keepStart)}...${baseName.slice(-keepEnd)}${ext}`
}

// 动态调整高度
const updateHeight = () => {
  nextTick(() => {
    const modal = modalRef.value
    if (!modal) return

    const fileCount = props.files.length
    const itemHeight = 40
    const headerHeight = 60
    const padding = 32

    const contentHeight = fileCount * itemHeight + headerHeight + padding
    const minHeight = window.innerHeight * 0.25
    const maxHeight = window.innerHeight * 0.67

    const targetHeight = Math.min(Math.max(contentHeight, minHeight), maxHeight)
    modal.style.height = targetHeight + 'px'
  })
}

// 监听文件列表变化,调整高度
watch(() => props.files, () => {
  if (props.show) {
    updateHeight()
  }
}, { immediate: true })

// 监听显示状态变化
watch(() => props.show, (newShow) => {
  if (newShow) {
    updateHeight()
  }
})

// 过渡钩子
const handleBeforeEnter = () => {
  emit('before-enter')
}

const handleBeforeLeave = () => {
  emit('before-leave')
}

const handleAfterLeave = () => {
  emit('after-leave')
}

const handleClose = () => {
  emit('update:show', false)
}
</script>

<style scoped>
.file-record-modal {
  position: fixed;
  top: 50%;
  right: 17%;
  transform: translateY(-50%);
  width: min(400px, 35vw);
  min-height: 25vh;
  max-height: 67vh;
  background: rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(20px);
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  box-shadow:
    0 25px 45px rgba(0, 0, 0, 0.2),
    0 0 0 1px rgba(255, 255, 255, 0.1) inset;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  z-index: 1001;
  transition: height 0.3s cubic-bezier(0.22, 0.8, 0.56, 1);
  font-family: var(--font-kaiti);
}

/* 头部 */
.record-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 20px 24px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  flex-shrink: 0;
}

.record-title {
  font-size: 24px;
  font-weight: 600;
  margin: 0;
  background: linear-gradient(135deg, currentColor 0%, rgba(255, 255, 255, 0.7) 100%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.record-count {
  font-size: 16px;
  color: rgba(255, 255, 255, 0.6);
  margin-left: auto;
}

.record-close {
  width: 32px;
  height: 32px;
  border: none;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 24px;
  border-radius: 50%;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
  flex-shrink: 0;
  padding: 0;
  line-height: 1;
}

.record-close:hover {
  background: rgba(255, 255, 255, 0.2);
  transform: scale(1.1);
}

.record-close:active {
  transform: scale(0.95);
}

/* 主体内容 */
.record-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 24px;
}

/* 空状态 */
.empty-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: rgba(255, 255, 255, 0.5);
  font-size: 16px;
}

/* 文件列表 */
.file-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.file-item {
  display: flex;
  gap: 8px;
  padding: 8px 12px;
  background: rgba(0, 0, 0, 0.2);
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.05);
  transition: all 0.15s ease;
}

.file-item:hover {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.1);
}

.file-index {
  color: rgba(255, 255, 255, 0.5);
  font-size: 13px;
  font-family: 'Consolas', 'Monaco', monospace;
  flex-shrink: 0;
  min-width: 32px;
}

.file-name {
  color: rgba(255, 255, 255, 0.9);
  font-size: 13px;
  font-family: 'Consolas', 'Monaco', monospace;
  word-break: break-all;
  line-height: 1.4;
}

/* 滚动条样式 */
.record-body::-webkit-scrollbar {
  width: 8px;
}

.record-body::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.1);
  border-radius: 4px;
}

.record-body::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  border-radius: 4px;
}

.record-body::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.3);
}

/* 滑入动画 */
.slide-in-right-enter-active,
.slide-in-right-leave-active {
  transition: all 0.3s cubic-bezier(0.22, 0.8, 0.56, 1);
}

.slide-in-right-enter-from {
  transform: translateY(-50%) translateX(100%);
  opacity: 0;
}

.slide-in-right-leave-to {
  transform: translateY(-50%) translateX(100%);
  opacity: 0;
}
</style>
