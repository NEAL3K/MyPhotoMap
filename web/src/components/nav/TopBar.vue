<template>
  <header class="top-bar">
    <div class="start"><slot name="start" /></div>
    <slot name="search" />
    <div class="tools" role="toolbar" :aria-label="ui('工具')"><slot /></div>
  </header>
</template>

<script setup lang="ts">
/**
 * 画廊的顶部固定栏：左边日期，搜索框在正中间，右边工具。高度是 styles.css 的 --bar-h，照片区按它让出上边。
 * 查找时工具里少一个排序按钮，那一格按固定宽度留着，窗口不宽时搜索框也不移动。
 */
import { ui } from '../../composables/uiText'
</script>

<style scoped>
.top-bar {
  --tools-w: 480px;

  position: fixed;
  top: 0;
  left: var(--nav-w);
  /* 按整个窗口的宽度排，有滚动条的页面和没有的一样宽 */
  right: calc(100% - 100vw);
  z-index: 30;
  height: var(--bar-h);
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, clamp(480px, calc(100vw - 1010px), 960px)) minmax(max-content, 1fr);
  align-items: center;
  gap: 20px;
  padding: 0 var(--edge) 0 var(--inset);
  background: color-mix(in srgb, var(--gray-bg) 97%, var(--gray-text));
  border-bottom: 1px solid color-mix(in srgb, var(--gray-text) 6%, transparent);
  color: var(--gray-text);
  font-family: var(--font-kaiti);
  transition: background-color 0.4s ease;
}

.top-bar:lang(en) {
  --tools-w: 530px;
}

.start {
  min-width: 0;
}

.tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  box-sizing: border-box;
  min-width: var(--tools-w);
  /* 伸到时间轴上面，离窗口右边 14px */
  margin-right: calc(14px - var(--edge));
}

.tools :slotted(button),
.tools :slotted(a) {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-width: 36px;
  height: 36px;
  padding: 0 9px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--gray-text);
  font-family: inherit;
  font-size: 15px;
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.2s, color 0.2s;
}

.tools :slotted(.only) {
  padding: 0;
}

.tools :slotted(button:hover:not(:disabled)),
.tools :slotted(a:hover) {
  background: color-mix(in srgb, var(--gray-text) 8%, transparent);
}

.tools :slotted(button[aria-pressed='true']) {
  background: var(--gold-soft);
  color: var(--gold);
}

.tools :slotted(button:disabled) {
  opacity: 0.45;
  cursor: not-allowed;
}

.tools :slotted(button:focus-visible),
.tools :slotted(a:focus-visible) {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

@media (max-width: 1420px) {
  .top-bar,
  .top-bar:lang(en) {
    --tools-w: 330px;
  }

  .tools :slotted(button),
  .tools :slotted(a) {
    padding: 0;
  }
}

/* 日期挪到下面那一行 */
@media (max-width: 1180px) {
  .top-bar {
    grid-template-columns: minmax(0, 1fr) max-content;
    gap: 12px;
    padding: 0 14px 0 12px;
  }

  .start {
    display: none;
  }

  .tools {
    margin-right: 0;
  }
}

/* 两行：工具在上，搜索框在下 */
@media (max-width: 800px) {
  .top-bar {
    grid-template-columns: 100%;
    grid-template-rows: 36px 42px;
    align-content: center;
    gap: 4px;
    padding: 0 8px;
  }

  .tools {
    grid-row: 1;
    min-width: 0;
  }

  .tools :slotted(button),
  .tools :slotted(a) {
    min-width: 34px;
  }
}

html[data-motion='low'] .top-bar {
  transition: none;
}
</style>
