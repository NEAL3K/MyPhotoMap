<template>
  <Transition name="album-toast">
    <div v-if="notice" :key="notice.id" class="album-toast" :class="[`v-${variant}`, { error: notice.error }]"
      role="status" aria-live="polite">
      <span class="toast-text">{{ notice.text }}</span>
      <!-- 淡出的按钮保留原来的回调，不读取已经清空或替换的 notice。 -->
      <button v-if="notice.action" type="button" class="toast-act" v-on="{ click: notice.action.run }">{{ notice.action.label }}</button>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import type { Notice } from '../../composables/useNotice'

// variant：gallery 用画廊页的主题变量（日 / 夜），viewer 固定深色，album 用相册页的主题变量
defineProps<{ notice: Notice | null; variant: 'gallery' | 'viewer' | 'album' }>()
</script>

<style scoped>
.album-toast {
  position: fixed;
  left: 50%;
  bottom: 88px;
  z-index: 1200;
  /* 窗口放得下就只占一行。放不下时文字折行，按钮留在右边 */
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: max-content;
  max-width: calc(100vw - 32px);
  padding: 9px 18px;
  border-radius: 999px;
  /* 挂在页面内的提示不继承画廊字体之外的设置，显式指定楷体 */
  font-family: var(--font-kaiti);
  font-size: 15px;
  line-height: 1.4;
  text-align: center;
  transform: translateX(-50%);
  pointer-events: none;
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.28);
}

.toast-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.toast-act {
  flex: none;
  white-space: nowrap;
  margin: -4px -8px -4px 8px;
  padding: 4px 8px;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
  pointer-events: auto;
}

.toast-act:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
  border-radius: 6px;
}

.v-gallery {
  background: var(--g-float-bg, #fffdf8);
  backdrop-filter: blur(16px) saturate(1.2);
  color: var(--g-text, #3a3225);
  border: 1px solid var(--g-accent, #a8812a);
}

.v-album {
  background: color-mix(in srgb, var(--p-bg) 94%, transparent);
  backdrop-filter: blur(14px);
  color: var(--p-text);
  border: 1px solid var(--p-text);
}

.v-album.error {
  color: #b4472c;
  border-color: #b4472c;
}

html.dark .v-album.error,
body:has(.viewer) .operation-results .v-album.error {
  color: #ff9a9d;
  border-color: #ff9a9d;
}

/* 查看器内的通知和全局操作结果都要给胶片条留出位置。 */
:global(body:has(.viewer)) {
  --viewer-toast-bottom: 190px;
}

.v-viewer {
  background: rgba(24, 24, 30, 0.94);
  color: #f2f2f2;
  border: 1px solid rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(12px);
  bottom: var(--viewer-toast-bottom, 88px);
}

.album-toast.error {
  border-color: #e5484d;
  color: #c2383d;
}

.v-viewer.error {
  color: #ff9a9d;
}

.dark .v-gallery.error {
  color: #ff9a9d;
}

.album-toast-enter-active,
.album-toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.album-toast-enter-from,
.album-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
