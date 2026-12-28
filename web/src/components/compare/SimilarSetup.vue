<template>
  <div class="setup">
    <p>{{ message }}</p>
    <p v-if="state === 'off'">{{ ui('把模型文件夹和运行组件文件夹分别写进环境变量 {0} 和 {1}，再重新启动 MyPhotoMap。', MODEL, RUNTIME) }}</p>
  </div>
</template>

<script setup lang="ts">
/** 画面相似不能用时，说明缺什么、怎么启用 */
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import type { CompareView } from '../../utils/compareApi'

const MODEL = 'PHOTOMAP_SIMILAR_MODEL_DIR'
const RUNTIME = 'PHOTOMAP_SIMILAR_RUNTIME_DIR'
const props = defineProps<{ state: Exclude<CompareView['similar'], 'ready'> }>()
const message = computed(() =>
  props.state === 'off' ? ui('画面相似需要本机的 {0} 模型，目前没有启用。', 'EmbeddingGemma 2 q8')
    : props.state === 'model' ? ui('画面相似不能用：模型文件不完整或版本不符。请检查 {0} 指向的文件夹。', MODEL)
      : ui('画面相似不能用：缺少运行组件。请检查 {0} 指向的文件夹。', RUNTIME))
</script>

<style scoped>
.setup { max-width: 640px; margin-top: 12px; color: var(--p-muted); font-size: 15px; line-height: 1.7; }
.setup p { margin: 0; overflow-wrap: anywhere; }
</style>
