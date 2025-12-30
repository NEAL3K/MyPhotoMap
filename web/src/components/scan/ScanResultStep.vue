<template>
    <div class="modal-content">
        <h2 class="modal-title">扫描完成！</h2>

        <div class="result-stats">
            <div class="stat-item stat-item--clickable"
                :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'added' }"
                @click="$emit('stat-click', 'added')">
                <div class="stat-label">新增照片</div>
                <div class="stat-value">{{ result.added }}</div>
            </div>
            <div class="stat-item stat-item--clickable"
                :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'updated' }"
                @click="$emit('stat-click', 'updated')">
                <div class="stat-label">更新照片</div>
                <div class="stat-value">{{ result.updated }}</div>
            </div>
            <div class="stat-item stat-item--clickable"
                :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'existingPhotos' }"
                @click="$emit('stat-click', 'existingPhotos')">
                <div class="stat-label">已存在照片</div>
                <div class="stat-value existing">{{ result.existingPhotos }}</div>
            </div>
            <div class="stat-item stat-item--clickable"
                :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'skippedFiles' }"
                @click="$emit('stat-click', 'skippedFiles')">
                <div class="stat-label">跳过文件</div>
                <div class="stat-value skipped">{{ result.skippedFiles }}</div>
            </div>
            <div v-if="result.errors > 0" class="stat-item stat-item--clickable"
                :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'errors' }"
                @click="$emit('stat-click', 'errors')">
                <div class="stat-label">错误文件</div>
                <div class="stat-value error">{{ result.errors }}</div>
            </div>
            <div v-if="result.cleaned > 0" class="stat-item stat-item--clickable"
                :class="{ 'stat-item--active': showFileRecordModal && currentCategory === 'cleaned' }"
                @click="$emit('stat-click', 'cleaned')">
                <div class="stat-label">清理失效图片</div>
                <div class="stat-value cleaned">{{ result.cleaned }}</div>
            </div>
        </div>

        <div class="modal-actions">
            <button class="modal-btn modal-btn-secondary" @click="$emit('confirm')">
                确定
            </button>
        </div>
    </div>
</template>

<script setup lang="ts">
import type { ScanResult, CategoryType } from './types'
import './scan-steps.css'

defineProps<{
    result: ScanResult
    showFileRecordModal: boolean
    currentCategory: CategoryType
}>()

defineEmits<{
    (e: 'stat-click', category: CategoryType): void
    (e: 'confirm'): void
}>()
</script>

<style scoped>
@import './scan-steps.css';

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
</style>
