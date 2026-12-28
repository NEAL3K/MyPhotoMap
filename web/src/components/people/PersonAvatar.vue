<template>
  <span class="avatar" aria-hidden="true">
    <img v-if="cover && !failed" :src="cropUrl(cover)" alt="" loading="lazy" decoding="async" @error="failed = true" />
    <template v-else>{{ [...(name ?? '')][0] ?? '?' }}</template>
  </span>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { cropUrl } from '../../utils/peopleApi'

/** 人物头像：这个人的一张脸；没有时用名字的第一个字。大小由 --avatar 决定 */
const props = defineProps<{ cover: string | null; name: string | null }>()
const failed = ref(false)
watch(() => props.cover, () => { failed.value = false })
</script>

<style scoped>
.avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--avatar, 44px);
  height: var(--avatar, 44px);
  overflow: hidden;
  border-radius: 50%;
  background: color-mix(in srgb, currentColor 10%, transparent);
  font-family: var(--font-kaiti);
  font-size: calc(var(--avatar, 44px) * 0.42);
}

.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
