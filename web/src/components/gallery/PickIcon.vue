<template>
  <!-- 选片夹：加号是还没加入，勾是已加入 -->
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path class="pick-face" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path v-if="added" class="on-fill" d="M8.5 13.2l2.4 2.4 4.6-4.8" />
    <path v-else d="M12 10v6M9 13h6" />
  </svg>
</template>
<script setup lang="ts">
defineProps<{ added?: boolean }>()
</script>
