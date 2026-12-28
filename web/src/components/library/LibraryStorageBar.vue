<template>
  <!-- 空间条：只画缓存，各段按真实字节比例占满整条，左上方写缓存总大小。列表视图和关系图视图共用；
       点了哪一段、悬停哪一段只通知外层，由外层决定做什么、哪一段提亮。
       首次统计完成前各类大小不全，不画分段，只显示等待文字。 -->
  <div class="lsb" :class="{ slim }">
    <div class="lsb-tot">{{ ui('缓存') }} <b>{{ cacheReady ? formatBytes(totalBytes) : '—' }}</b></div>
    <div class="lsb-bar">
      <template v-if="cacheReady && segments.length">
        <button v-for="s in segments" :key="s.key" type="button" class="lsb-seg"
          :class="[s.tone, segClass(s.key), { run: s.running }]"
          :style="{ flex: `${s.weight} 0 6px` }"
          :aria-pressed="selectedKey === s.key"
          :aria-label="s.text"
          v-tooltip="s.text"
          @mouseenter="emit('hover', s.key)" @mouseleave="emit('hover', null)"
          @click.stop="emit('select', s.key)">
        </button>
      </template>
      <div v-else class="lsb-empty">{{ cacheReady ? ui('暂无缓存') : waitText }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed } from 'vue'
import { formatBytes, type CacheSpaceKey } from './types'

export type StorageBarItem = { key: CacheSpaceKey; label: string; tone: string; bytes: number; running: boolean }

const props = defineProps<{
  items: StorageBarItem[]
  totalBytes: number
  cacheReady: boolean
  waitText: string
  /** 点击选中的段 */
  selectedKey: CacheSpaceKey | null
  /** 要提亮的段，其他段压暗；为空时都不变 */
  litKey: CacheSpaceKey | null
  /** 矮条 */
  slim?: boolean
}>()

const emit = defineEmits<{ select: [key: CacheSpaceKey]; hover: [key: CacheSpaceKey | null] }>()

const segments = computed(() =>
  props.items
    .filter((s) => s.bytes > 0 || s.running)
    .map((s) => ({
      ...s,
      // 按字节比例；极小项（如占位图）靠最小权重和 6px 起始宽度保证可见
      weight: Math.max(s.bytes, s.running ? 64 * 1024 : 1),
      text: ui('{0}：{1}{2}', s.label, formatBytes(s.bytes), s.running ? ui('（生成中）') : ''),
    })),
)

function segClass(k: CacheSpaceKey) {
  if (props.litKey === null) return ''
  return props.litKey === k ? 'on' : 'dim'
}
</script>

<style scoped src="./spaceTones.css"></style>
<style scoped>
.lsb-tot {
  margin-bottom: 6px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lsb-tot b {
  font-weight: 600;
  color: var(--ui-text-highlighted);
}

.lsb-bar {
  display: flex;
  align-items: stretch;
  height: 24px;
  gap: 3px;
}

.lsb-empty {
  display: grid;
  flex: 1;
  place-items: center;
  border-radius: 5px;
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.slim .lsb-bar {
  height: 12px;
}

.slim .lsb-empty {
  font-size: 10px;
  line-height: 1;
}

.lsb-seg {
  position: relative;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: var(--sc, #888);
  transition: transform 0.18s ease, opacity 0.15s ease, filter 0.15s ease, flex-grow 0.35s ease;
  cursor: pointer;
}

.lsb-seg:hover {
  filter: brightness(1.09);
}

html.dark .lsb-seg:hover {
  filter: brightness(1.14);
}

.lsb-seg:focus-visible {
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: 2px;
  z-index: 3;
}

.lsb-seg.on {
  opacity: 1;
  transform: scaleY(1.22);
  z-index: 2;
}

.lsb-seg.dim {
  opacity: 0.28;
}

/* 运行中的色块：斜纹流动 */
.lsb-seg.run {
  background-image: repeating-linear-gradient(
    135deg,
    var(--sc, #888) 0 6px,
    color-mix(in srgb, var(--sc, #888) 62%, #000) 6px 12px
  );
  background-size: 17px 17px;
  animation: lsb-stripe 1s linear infinite;
}

@keyframes lsb-stripe {
  to {
    background-position: 17px 0;
  }
}

html[data-motion='low'] .lsb-seg {
  transition: none;
}

html[data-motion='low'] .lsb-seg.run {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  .lsb-seg {
    transition: none;
  }
  .lsb-seg.run {
    animation: none;
  }
}
</style>
