<template>
  <div class="stack" :class="{ 'is-empty': empty }" aria-hidden="true">
    <!-- 数组第一张是封面，叠在最上面：倒着渲染，后渲染的压在上面 -->
    <div v-for="(p, i) in shown" :key="p.key" class="pr" :class="`depth-${p.depth}`">
      <img v-if="p.url" :src="p.url" alt="" loading="lazy" decoding="async" draggable="false" />
      <span v-else class="blank"></span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册墙上的“叠放相纸”：最多 3 张，第一张在最上；悬停时下面两张向两侧散开，
 * 由使用它的页面通过 .depth-N 写散开的样式（见 AlbumWall）。没有照片的相册画一张空白相纸。只用缩略图，不读原图。
 */
import { computed } from 'vue'

// urls：从上到下的缩略图地址；null 表示照片还没取到（占位）
const props = defineProps<{ urls: (string | null)[]; empty?: boolean }>()

const shown = computed(() => {
  const list = props.empty ? [null] : props.urls
  return list.map((url, depth) => ({ url, depth, key: depth })).reverse()
})
</script>

<style scoped>
.stack {
  position: relative;
  aspect-ratio: 4 / 3;
  margin: 14px 18px 18px 4px;
}

.pr {
  position: absolute;
  inset: 0;
  padding: 6px;
  background: var(--card-paper);
  box-shadow: var(--card-shadow);
  transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.pr img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.blank {
  display: block;
  width: 100%;
  height: 100%;
  background: color-mix(in srgb, var(--p-line) 55%, transparent);
}

.is-empty .blank {
  background: none;
  border: 1px dashed var(--p-line);
}

/* depth 0 = 最上面（封面），1 = 中间，2 = 最底下 */
.depth-2 {
  transform: rotate(-4deg) translate(-6px, 4px);
}
.depth-1 {
  transform: rotate(3deg) translate(8px, -2px);
}

:global(html[data-motion='low']) .pr {
  transition: none;
}
</style>
