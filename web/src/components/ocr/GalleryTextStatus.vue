<template>
  <span v-if="busy && !found" role="status">{{ ui('查找中…') }}</span>
  <template v-else-if="error">
    <span role="alert">{{ error }}</span>
    <button type="button" class="pill" @click="text.retry">{{ ui('重试') }}</button>
  </template>
  <template v-else-if="albums && !albums.length">
    <span>{{ ui('尚未选择文字搜索范围') }}</span>
    <button type="button" class="pill" @click="settings">{{ ui('选择相册') }}</button>
  </template>
  <template v-else-if="found">
    <span>{{ ui('照片文字') }} · {{ albums?.map(a => a.name).join(' · ') }}</span>
    <span role="status">{{ ui('已识别 {0} / {1} 张', found.coverage.searchable, found.coverage.total - found.coverage.outside) }}</span>
    <span v-if="found.switching">{{ ui('切换模型中，当前查找使用 {0}', found.active ?? '') }}</span>
    <button type="button" class="pill" @click="settings">{{ ui('识别设置') }}</button>
  </template>
</template>

<script setup lang="ts">
/** 画廊里照片文字结果的状态：查了哪些相册、识别到多少张，以及去设置的入口 */
import { useRouter } from 'vue-router'
import { ui } from '../../composables/uiText'
import { manage } from './api'
import type { GalleryTextSearch } from './useGalleryText'

const props = defineProps<{ text: GalleryTextSearch }>()
const { albums, found, busy, error } = props.text
const router = useRouter()
function settings() {
  if (manage()) void router.push('/albums')
}
</script>

<style scoped src="../gallery/galleryPills.css"></style>
