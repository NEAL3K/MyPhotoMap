<template>
    <div class="modal-content">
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
        <!-- 在这个组件中，滑块的取值范围是 1 到 maxThreads，而不是从 0 开始。所以不能直接用 threadCount / maxThreads 来计算百分比。
             必须先减去偏移量（即减去 1），这就好比是把数轴的起点从 1 挪到了 0。 -->
        <div class="thread-settings">
            <div class="thread-label">扫描线程数:</div>
            <div class="thread-controls">
                <div class="slider-container">
                    <input type="range" :value="threadCount"
                        @input="$emit('update:threadCount', Number(($event.target as HTMLInputElement).value))" :min="1"
                        :max="maxThreads" class="thread-slider" :style="{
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
                <input type="number" :value="threadCount"
                    @input="$emit('update:threadCount', Number(($event.target as HTMLInputElement).value))" :min="1"
                    class="thread-input" placeholder="线程数" />
            </div>
            <div class="thread-hint">
                {{ hasHyperThreading ? '检测到超线程支持' : '未检测到超线程' }} · 当前CPU: {{ cpuCores }} 核心
            </div>
        </div>

        <div class="modal-actions">
            <button class="modal-btn modal-btn-secondary" @click="$emit('back')">
                返回
            </button>
            <button class="modal-btn modal-btn-secondary" @click="$emit('start-scan')">
                开始扫描
            </button>
        </div>
    </div>
</template>

<script setup lang="ts">
import './scan-steps.css'

defineProps<{
    folderPath: string
    cpuCores: number
    hasHyperThreading: boolean
    maxThreads: number
    threadCount: number
}>()

defineEmits<{
    (e: 'update:threadCount', value: number): void
    (e: 'start-scan'): void
    (e: 'back'): void
}>()
</script>

<style scoped>
@import './scan-steps.css';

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

.thread-hint {
    margin-top: 8px;
    font-size: 12px;
    color: rgba(255, 255, 255, 0.5);
    text-align: center;
}
</style>
