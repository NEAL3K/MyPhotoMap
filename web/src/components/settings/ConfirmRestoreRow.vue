<template>
  <div v-if="anySkipped" class="row">
    <div class="row-text">
      <span class="row-label">{{ ui('确认弹窗') }}</span>
    </div>
    <button type="button" class="act-btn quiet" @click="restoreConfirms">{{ ui('全部恢复') }}</button>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/** 重新打开所有勾过「以后不再显示」的确认弹窗。独立成一行组件，放进哪个设置分类都行 */
import { anySkipped, restoreConfirms } from '../../composables/confirmSkip'
</script>
