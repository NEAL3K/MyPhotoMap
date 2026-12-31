<template>
  <span class="progress-text">
    <span ref="space" class="count" v-tooltip="compact ? text : ''">
      <span ref="full" class="full" :class="{ compact }">{{ text }}</span>
      <span v-if="compact" class="short" aria-hidden="true">{{ short }}</span>
    </span>
    <span v-if="eta" class="eta">{{ eta }}</span>
  </span>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

defineProps<{ text: string; short: string; eta?: string }>()
const space = ref<HTMLElement>()
const full = ref<HTMLElement>()
const compact = ref(false)
// 张数、语言和时间长度都可能变。仅在整句放不下时省去状态词，保留两边的数字。
const observer = new ResizeObserver(() => {
  if (space.value && full.value) compact.value = full.value.offsetWidth > space.value.clientWidth
})
onMounted(() => {
  observer.observe(space.value!)
  observer.observe(full.value!)
})
onBeforeUnmount(() => observer.disconnect())
</script>

<style scoped>
.progress-text {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.count {
  position: relative;
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.full {
  display: inline-block;
}

.compact {
  opacity: 0;
}

.short {
  position: absolute;
  inset: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.eta {
  flex: none;
  color: var(--ui-text);
}
</style>
