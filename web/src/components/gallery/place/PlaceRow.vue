<template>
  <button type="button" class="pe-gitem" :class="{ active }" :aria-current="active ? 'true' : undefined">
    <span class="pe-gthumb"><img v-if="thumb" :src="thumb" alt="" loading="lazy" draggable="false" /></span>
    <span class="pe-gtext">
      <span class="pe-gname" v-tooltip="tip">{{ name }}</span>
      <span class="pe-gmeta">
        <span class="pe-gtime">{{ time.start }}<span class="pe-gend">{{ time.end }}</span></span>
        <span class="pe-gcount">{{ count }} 张</span>
      </span>
    </span>
  </button>
</template>

<script setup lang="ts">
/** 左侧列表里的一组照片 */
import { computed } from 'vue'
import { timeSpan } from './placeText'

const props = defineProps<{
  thumb: string | null | undefined
  name: string
  tip?: string
  /** 最早、最晚的拍摄时间（照片里记录的钟点） */
  start: string | null
  end: string | null
  count: number
  active: boolean
}>()
const time = computed(() => timeSpan(props.start, props.end))
</script>
