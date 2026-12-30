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
    <span class="albums" v-tooltip.bottom="names">{{ names }}</span>
    <button v-if="unsearched.size" type="button" class="pill" :class="{ active: showUnsearched }" :aria-pressed="showUnsearched"
      v-tooltip.bottom="showUnsearched ? ui('返回搜索结果') : ui('查看尚未识别的照片')" @click="emit('toggle')">{{ progress }}</button>
    <span v-else role="status">{{ progress }}</span>
    <span v-if="found.switching">{{ ui('切换模型中，当前查找使用 {0}', found.active ?? '') }}</span>
    <button type="button" class="pill" @click="settings">{{ ui('识别设置') }}</button>
  </template>
</template>

<script setup lang="ts">
/** 画廊里照片文字结果的状态：查了哪些相册、识别到多少张（点它看还没识别的），以及去设置的入口 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { ui } from '../../composables/uiText'
import { manage } from './api'
import type { GalleryTextSearch } from './useGalleryText'

const props = defineProps<{ text: GalleryTextSearch }>()
const emit = defineEmits<{ toggle: [] }>()
const { albums, found, busy, error, unsearched, showUnsearched } = props.text
const names = computed(() => albums.value?.map(a => a.name).join(' · ') ?? '')
const progress = computed(() => found.value
  ? ui('已识别 {0} / {1} 张', found.value.coverage.searchable, found.value.coverage.total - found.value.coverage.outside) : '')
const router = useRouter()
function settings() {
  if (manage()) void router.push('/albums')
}
</script>

<style scoped src="../gallery/galleryPills.css"></style>
<style scoped>
/* 选了很多相册时不把后面的按钮挤出去，全部名字在提示里 */
.albums {
  max-width: 360px;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
