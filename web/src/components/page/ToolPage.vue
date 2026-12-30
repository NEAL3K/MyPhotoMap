<template>
  <main class="tool-page settings-dialog page-text btn-scope" :aria-label="label">
    <header class="page-bar">
      <div class="start"><slot name="start" /></div>
      <div class="center"><slot name="center" /></div>
      <div class="end"><slot name="end" /></div>
    </header>
    <div class="page-body"><slot /></div>
  </main>
</template>

<script setup lang="ts">
/**
 * 人物、选片夹、地点、图库四页共用的框架：左侧导航右边占满，顶上一条和画廊的顶部栏同高同色，
 * 正中间放这一页的切换，右边放这一页的操作。不写页面标题，label 只给读屏用。
 */
import { providePageText } from './pageText'
import '../settings/settings.css'
import '../library/library-buttons.css'
import './pageText.css'

defineProps<{ label: string }>()
providePageText(true)
</script>

<style scoped>
.tool-page.settings-dialog {
  /* 左边列表的底色，比照片区稍亮一点 */
  --page-side: color-mix(in srgb, var(--gray-bg) 98.4%, var(--gray-text));
  --page-line: color-mix(in srgb, var(--gray-text) 8%, transparent);

  /* 里面的组件原来在设置窗口的暖色里，这里换成和画廊一样的中性灰 */
  --sd-base: var(--page-side);
  --sd-content: var(--gray-bg);
  --sd-chrome-line: var(--page-line);
  --sd-chrome-text: var(--gray-muted);
  --sd-chrome-strong: var(--gray-text);
  --sd-chrome-hover: var(--gray-hover);
  --ui-bg: var(--gray-bg);
  --ui-bg-accented: #e6e6e6;
  --ui-border: #dcdcdc;
  --ui-border-accented: #cbcbcb;
  --p-bg: var(--gray-panel);
  --p-text: var(--gray-text);

  position: relative;
  display: grid;
  grid-template-rows: var(--bar-h) minmax(0, 1fr);
  box-sizing: border-box;
  height: 100dvh;
  margin-left: var(--nav-w);
  overflow: hidden;
  background: var(--gray-bg);
  color: var(--ui-text);
}

html.dark .tool-page.settings-dialog {
  --sd-chrome-hover: #333;
  --ui-bg-accented: #2b2b2b;
  --ui-border: #323232;
  --ui-border-accented: #404040;
}

.page-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  box-sizing: border-box;
  padding: 0 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--gray-text) 6%, transparent);
  background: color-mix(in srgb, var(--gray-bg) 97%, var(--gray-text));
  color: var(--gray-text);
}

.start,
.end {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.end {
  justify-content: flex-end;
}

.page-body {
  position: relative;
  min-width: 0;
  min-height: 0;
}

/* 两行，和画廊的顶部栏一样高：切换在下 */
@media (max-width: 800px) {
  .page-bar {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: 40px 40px;
    align-content: center;
    gap: 2px 8px;
    padding: 0 8px;
  }

  .center {
    grid-area: 2 / 1 / 3 / 3;
    justify-self: center;
  }
}
</style>
