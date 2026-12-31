<template>
  <div class="row">
    <span class="row-label">{{ ui('删除照片') }}</span>
    <SegmentedControl :model-value="trash.defaultFiles" :options="options" :aria-label="ui('删除照片')" @update:model-value="chooseFiles" />
  </div>
</template>

<script setup lang="ts">
/** 放进垃圾桶时用的选项，和大图、画廊多选里换的是同一份 */
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { chooseFiles } from './chooseFiles'
import { useTrashStore } from '../../stores/trash'
import { FILE_CHOICES, filesLabel } from '../../utils/trashFiles'

const trash = useTrashStore()
const options = computed(() => FILE_CHOICES.map((value) => ({ value, label: filesLabel(value) })))
</script>
