<template>
  <button type="button" class="pe-gitem" :class="{ active }" :aria-current="active ? 'true' : undefined">
    <span class="pe-gthumb">
      <img v-if="thumb" :src="thumb" alt="" loading="lazy" draggable="false" />
      <span class="pe-gcount"><span class="pe-sr">共 </span>{{ count }}<span class="pe-sr"> 张</span></span>
    </span>
    <span class="pe-gtext">
      <span class="pe-gtime">{{ time || '未知时间' }}</span>
      <span class="pe-gplace" v-tooltip="tip">{{ place }}</span>
    </span>
  </button>
</template>

<script setup lang="ts">
/** 左侧列表里的一组照片 */
defineProps<{ thumb: string | null | undefined; count: number; time: string; place: string; tip?: string; active: boolean }>()
</script>
