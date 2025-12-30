<template>
    <div class="modal-content">
        <h2 class="modal-title">扫描中...</h2>
        <ScanProgressBar :display-progress="displayProgress" :current-file="currentFile" />
        <p class="scanning-text">正在处理照片，请稍候</p>
    </div>
</template>

<script setup lang="ts">
import ScanProgressBar from '../ScanProgressBar.vue'
import './scan-steps.css'

defineProps<{
    displayProgress: number
    currentFile: string
}>()
</script>

<style scoped>
@import './scan-steps.css';

.scanning-text {
    text-align: center;
    color: rgba(255, 255, 255, 0.8);
    font-size: 14px;
    margin-top: 16px;
}
</style>
