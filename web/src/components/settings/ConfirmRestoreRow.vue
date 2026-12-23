<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">确认弹窗</span>
    </div>
    <button type="button" class="act-btn quiet" :disabled="!anySkipped" @click="restoreConfirms">全部恢复</button>
  </div>
</template>

<script setup lang="ts">
/** 重新打开所有勾过「以后不再显示」的确认弹窗。独立成一行组件，放进哪个设置分类都行 */
import { anySkipped, restoreConfirms } from '../../composables/confirmSkip'
</script>

<style scoped>
/* 没有关掉的弹窗时不可点，鼠标停在上面也不变亮 */
.settings-dialog .row .act-btn:disabled {
  opacity: 0.4;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: not-allowed;
}
</style>
