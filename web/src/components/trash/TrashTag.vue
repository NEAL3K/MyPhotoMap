<template>
  <span class="trash-tag" :class="{ named: name }" role="img" :aria-label="count != null ? ui('{0} 张在垃圾桶里', count) : [ui('在垃圾桶里'), name].filter(Boolean).join(' · ')">
    <TrashIcon width="14" height="14" /><template v-if="count != null">{{ count }}</template><span v-else-if="name" class="name">{{ name }}</span>
  </span>
</template>

<script setup lang="ts">
/** 照片右下角的垃圾桶标记，画廊的卡片和相册内页共用。不是整张删除的写明删哪个；一组连拍 / 包围只写其中有几张 */
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import { filesLabel, type TrashFiles } from '../../utils/trashFiles'
import TrashIcon from './TrashIcon.vue'

const props = defineProps<{ files?: TrashFiles; count?: number }>()
const name = computed(() => (props.files && props.files !== 'both' ? filesLabel(props.files) : ''))
</script>

<style scoped src="./trashMark.css"></style>
<style scoped>
.name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
