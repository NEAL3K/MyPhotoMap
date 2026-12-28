<template>
  <button type="button" class="pe-gitem" :class="{ active }" :aria-current="active ? 'true' : undefined">
    <span class="pe-gthumb">
      <img v-if="thumb" :src="thumb" alt="" loading="lazy" draggable="false" />
      <svg v-else-if="!time" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0Z" /><circle cx="12" cy="10" r="3" />
      </svg>
    </span>
    <span class="pe-gtext">
      <span class="pe-gname-line"><span class="pe-gname" v-tooltip="tip">{{ name }}</span><span v-if="change" class="pe-change">{{ change }}</span></span>
      <span class="pe-gmeta">
        <span v-if="time" class="pe-gtime">{{ time.start }}<span class="pe-gend">{{ time.end }}</span></span>
        <span class="pe-gcount">{{ isEnglish ? photoCountText(count) : `${count} 张` }}</span>
      </span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { isEnglish, photoCountText } from '../../../composables/uiText'
/** 左侧列表里的一组照片 */
import { computed } from 'vue'
import { timeSpan } from './placeText'

const props = defineProps<{
  thumb: string | null | undefined
  name: string
  tip?: string
  change?: string
  /** 最早、最晚的拍摄时间（照片里记录的钟点） */
  start?: string | null
  end?: string | null
  count: number
  active: boolean
}>()
const time = computed(() => props.start === undefined ? null : timeSpan(props.start, props.end ?? null))
</script>
