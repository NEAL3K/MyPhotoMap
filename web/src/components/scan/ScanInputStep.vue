<template>
    <div class="modal-content">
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

        <div class="path-row">
            <input ref="inputRef" :value="folderPath" type="text" class="path-input"
                :class="{ 'shake': isShaking, 'error': inputError }" placeholder="C:\Users\YourName\Pictures"
                @input="$emit('update:folderPath', ($event.target as HTMLInputElement).value)" />
            <button type="button" class="modal-btn modal-btn-secondary browse-btn" @click="$emit('browse')">
                浏览…
            </button>
        </div>

        <!-- 错误提示（可折叠区域，随底边展开/收起） -->
        <div ref="errorWrapRef" class="error-collapse" :class="{ expanded: showErrorCollapse }"
            :style="{ '--error-height': errorContentHeight + 'px' }">
            <div ref="errorContentRef" class="input-error-message">
                {{ inputError }}
            </div>
        </div>

        <div class="modal-actions">
            <button class="modal-btn modal-btn-secondary" @click="$emit('cancel')">
                取消
            </button>
            <button class="modal-btn modal-btn-secondary" @click="$emit('confirm')" :disabled="!folderPath.trim()">
                下一步
            </button>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import './scan-steps.css'

defineProps<{
    folderPath: string
    inputError: string
    isShaking: boolean
    showErrorCollapse: boolean
    errorContentHeight: number
}>()

defineEmits<{
    (e: 'update:folderPath', value: string): void
    (e: 'confirm'): void
    (e: 'cancel'): void
    (e: 'browse'): void
}>()

const inputRef = ref<HTMLInputElement>()
const errorWrapRef = ref<HTMLDivElement>()
const errorContentRef = ref<HTMLDivElement>()

// 暴露 focus 方法供父组件调用
const focus = () => {
    inputRef.value?.focus()
    inputRef.value?.select()
}

// 暴露 errorWrapRef 供父组件测量高度
defineExpose({
    focus,
    errorWrapRef,
    errorContentRef
})

onMounted(() => {
    focus()
})
</script>

<style scoped>
@import './scan-steps.css';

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

/* 输入框 + 浏览按钮同一行：输入框占满剩余宽度，按钮靠 stretch 与输入框等高 */
.path-row {
    display: flex;
    align-items: stretch;
    gap: 8px;
    margin-bottom: 12px;
}

.browse-btn {
    flex-shrink: 0;
    padding: 0 16px;
    font-size: 14px;
    white-space: nowrap;
}

/* 输入框 */
.path-input {
    flex: 1 1 auto;
    min-width: 0;
    padding: 12px 16px;
    background: rgba(255, 255, 255, 0.1);
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 8px;
    color: #fff;
    font-size: 14px;
    font-family: 'Consolas', 'Monaco', monospace;
    transition: background 0.5s ease, border-color 0.5s ease, box-shadow 0.5s ease;
    box-sizing: border-box;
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

/* 错误提示折叠容器 */
.error-collapse {
    overflow: hidden;
    max-height: 0;
    /* 决定了错误框展开动画时间 */
    transition: max-height 0.25s cubic-bezier(0.22, 0.8, 0.56, 1);
}

.error-collapse .input-error-message {
    opacity: 0;
    transition: opacity 0.25s ease
}

.error-collapse.expanded {
    max-height: var(--error-height, 120px);
}

.error-collapse.expanded .input-error-message {
    opacity: 1;
}
</style>
