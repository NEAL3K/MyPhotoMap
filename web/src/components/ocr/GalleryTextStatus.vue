<template>
  <span v-if="busy && !found" role="status">{{ ui('查找中…') }}</span>
  <template v-else-if="error">
    <span role="alert">{{ error }}</span>
    <button type="button" class="pill" @click="text.retry">{{ ui('重试') }}</button>
  </template>
  <template v-else-if="found">
    <button v-if="unsearched.size" type="button" class="pill" :class="{ active: showUnsearched }" :aria-pressed="showUnsearched"
      v-tooltip.bottom="showUnsearched ? ui('返回搜索结果') : ui('查看尚未识别的照片')" @click="emit('toggle')">{{ progress }}</button>
    <span v-else role="status">{{ progress }}</span>
    <span v-if="found.switching">{{ ui('切换模型中，当前查找使用 {0}', found.active ?? '') }}</span>
    <button type="button" class="pill" @click="openRecognition('ocr')">{{ ui('识别设置') }}</button>
  </template>
</template>

<script setup lang="ts">
/** 画廊里照片文字结果的状态：识别了多少张（点它看还没识别的），以及去设置的入口 */
import { computed } from 'vue'
import { openRecognition } from '../../composables/settingsControl'
import { ui } from '../../composables/uiText'
import type { GalleryTextSearch } from './useGalleryText'

const props = defineProps<{ text: GalleryTextSearch }>()
const emit = defineEmits<{ toggle: [] }>()
const { found, busy, error, unsearched, showUnsearched } = props.text
const progress = computed(() => found.value
  ? ui('已识别 {0} / {1} 张', found.value.coverage.searchable, found.value.coverage.total - found.value.coverage.unavailable) : '')
</script>

<style scoped src="../gallery/galleryPills.css"></style>
