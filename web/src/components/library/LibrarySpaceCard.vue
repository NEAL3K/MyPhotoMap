<template>
  <!-- 「空间」卡片：正面展示原图与缓存总量；点击翻面显示 B 方案「相纸叠层」缩小版。
       鼠标移到某张相纸上时抽出一点，并联动高亮下方「空间与维护」里对应的行。翻面只作点缀，不承担操作。 -->
  <button type="button" class="lib-stat lib-flip" :class="{ flipped }"
    :disabled="!ready" :aria-expanded="ready ? flipped : undefined" :aria-label="ariaLabel"
    @click="emit('toggle')">
    <span class="lib-flip-inner">
      <span class="lib-flip-face lib-flip-front" :aria-hidden="flipped">
        <span class="lib-stat-label">空间</span>
        <span class="lib-stat-num">{{ originalText }}</span>
        <span class="lib-stat-sub">
          <template v-if="ready">另有缓存 {{ cacheText }}
            <svg class="lib-chev" viewBox="0 0 24 24" width="11" height="11" fill="none"
              stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"
              aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
          </template>
          <template v-else>{{ waitText }}</template>
        </span>
      </span>

      <span class="lib-flip-face lib-flip-back" :aria-hidden="!flipped" @mouseleave="emit('hover', null)">
        <span class="lib-stat-label lib-flip-title">
          <svg class="lib-chev" viewBox="0 0 24 24" width="11" height="11" fill="none"
            stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"
            aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          相纸叠层
        </span>
        <span class="paper-stack" aria-hidden="true">
          <span v-for="(s, idx) in sheets" :key="s.key" class="paper-sheet"
            :class="[s.tone, { on: activeKey === s.key, dim: activeKey !== null && activeKey !== s.key }]"
            :style="sheetStyle(idx, s.tilt)"
            @mouseenter="emit('hover', s.key)">
            <span class="paper-name">{{ s.label }}</span>
            <span class="paper-val">{{ s.value }}</span>
          </span>
        </span>
      </span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SpaceKey } from './types'

export type PaperSheetItem = {
  key: SpaceKey
  label: string
  value: string
  tone: string
  tilt: number
}

const props = defineProps<{
  flipped: boolean
  ready: boolean
  originalText: string
  cacheText: string
  waitText: string
  sheets: PaperSheetItem[]
  activeKey: SpaceKey | null
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'hover', key: SpaceKey | null): void
}>()

const ariaLabel = computed(() => {
  if (!props.ready) return `空间 ${props.originalText}，${props.waitText}`
  return props.flipped
    ? `相纸叠层：${props.sheets.map((s) => `${s.label} ${s.value}`).join('，')}。点击返回`
    : `空间 ${props.originalText}，另有缓存 ${props.cacheText}，点击翻面查看相纸叠层`
})

function sheetStyle(idx: number, tilt: number) {
  return {
    top: `${idx * 19}px`,
    '--tilt': `${tilt}deg`,
  }
}
</script>

<style scoped>
.lib-stat {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--sd-r-card);
  background: var(--ui-bg-accented);
}

.lib-stat-label {
  position: relative;
  z-index: 1;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-stat-num {
  position: relative;
  z-index: 1;
  font-size: var(--sd-fs-section);
  color: var(--ui-text-highlighted);
}

.lib-stat-sub {
  position: relative;
  z-index: 1;
  min-height: 1.5em;
  font-size: var(--sd-fs-cap);
  line-height: 1.5;
  color: var(--ui-text-muted);
}

.lib-chev {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: -1px;
  margin-left: 2px;
}

.lib-flip {
  display: block;
  width: 100%;
  border: 0;
  font: inherit;
  text-align: left;
  color: inherit;
  perspective: 700px;
  cursor: pointer;
  transition: background-color 0.2s ease;
  /* 允许背面相纸抽出时不被裁切 */
  overflow: visible;
}

.lib-flip:disabled {
  cursor: default;
}

.lib-flip:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-bg-accented) 55%, var(--ui-bg));
}

html.dark .lib-flip:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-bg-accented) 88%, #fff);
}

.lib-flip:hover:not(:disabled) .lib-chev {
  color: var(--ui-text-highlighted);
}

.lib-flip:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 2px;
}

.lib-flip-inner {
  display: grid;
  transform-style: preserve-3d;
  transition: transform 0.4s ease;
}

.lib-flip.flipped .lib-flip-inner {
  transform: rotateY(180deg);
}

.lib-flip-face {
  display: flex;
  flex-direction: column;
  gap: 4px;
  grid-area: 1 / 1;
  backface-visibility: hidden;
}

.lib-flip-back {
  gap: 2px;
  transform: rotateY(180deg);
}

.lib-flip-title {
  margin-bottom: 2px;
}

/* B 方案：缩小版相纸叠层 */
.paper-stack {
  position: relative;
  display: block;
  height: 116px;
  width: 100%;
}

.paper-sheet {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 6px 2px 8px;
  border-radius: 5px;
  border: 1px solid var(--ui-border-accented);
  background: var(--ui-bg);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.14);
  font-size: 11px;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  transform: rotate(var(--tilt, 0deg));
  transition: transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.15s ease, box-shadow 0.18s ease;
}

html.dark .paper-sheet {
  background: #28282c;
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.4);
}

.paper-sheet::before {
  content: '';
  position: absolute;
  left: 0;
  top: 3px;
  bottom: 3px;
  width: 3px;
  border-radius: 2px;
  background: var(--sc, #888);
}

.paper-sheet.on {
  transform: translate(12px, -4px) rotate(-1deg);
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.26);
  z-index: 10;
}

html.dark .paper-sheet.on {
  box-shadow: 0 8px 18px rgba(0, 0, 0, 0.55);
}

.paper-sheet.dim {
  opacity: 0.42;
}

.paper-name {
  color: var(--ui-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.paper-sheet.on .paper-name {
  color: var(--ui-text-highlighted);
}

.paper-val {
  color: var(--ui-text-highlighted);
  white-space: nowrap;
  flex-shrink: 0;
}

/* 类别色（日夜均可辨认） */
.sc-orig { --sc: #71717a; }
.sc-thumb { --sc: #4f8ef7; }
.sc-mini { --sc: #8b76e8; }
.sc-hash { --sc: #2fb3a3; }
.sc-heic { --sc: #d96ea6; }
.sc-preview { --sc: #e59a24; }

html[data-motion='low'] .lib-flip-inner,
html[data-motion='low'] .lib-flip.flipped .lib-flip-inner {
  transform: none;
  transition: none;
}

html[data-motion='low'] .lib-flip-face {
  backface-visibility: visible;
  transition: opacity 0.2s ease;
}

html[data-motion='low'] .lib-flip-back {
  transform: none;
  opacity: 0;
}

html[data-motion='low'] .lib-flip.flipped .lib-flip-back {
  opacity: 1;
}

html[data-motion='low'] .lib-flip.flipped .lib-flip-front {
  opacity: 0;
}

html[data-motion='low'] .paper-sheet {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .lib-flip-inner,
  .lib-flip.flipped .lib-flip-inner {
    transform: none;
    transition: none;
  }

  .lib-flip-face {
    backface-visibility: visible;
    transition: opacity 0.2s ease;
  }

  .lib-flip-back {
    transform: none;
    opacity: 0;
  }

  .lib-flip.flipped .lib-flip-back {
    opacity: 1;
  }

  .lib-flip.flipped .lib-flip-front {
    opacity: 0;
  }

  .paper-sheet {
    transition: none;
  }
}
</style>
