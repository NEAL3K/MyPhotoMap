<template>
  <Transition name="album-toast">
    <div v-if="notice" :key="notice.id" class="album-toast" :class="[`v-${variant}`, { error: notice.error, actionable: notice.action }]"
      role="status" aria-live="polite">
      {{ notice.text }}
      <button v-if="notice.action" type="button" class="album-toast-btn" @click="notice.action.run()">{{ notice.action.label }}</button>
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
  max-width: min(520px, calc(100vw - 32px));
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

.album-toast.actionable {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 8px 3px 18px;
  pointer-events: auto;
}

.album-toast-btn {
  min-height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.album-toast-btn:hover {
  background: color-mix(in srgb, currentColor 12%, transparent);
}

.album-toast-btn:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -2px;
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

html.dark .v-album.error {
  color: #ff9a9d;
  border-color: #ff9a9d;
}

.v-viewer {
  background: rgba(24, 24, 30, 0.94);
  color: #f2f2f2;
  border: 1px solid rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(12px);
  /* 查看器里提示放在胶片条上方 */
  bottom: 190px;
}

.album-toast.error {
  border-color: #e5484d;
  color: #c2383d;
}

.v-viewer.error {
  color: #ff9a9d;
}

html.dark .v-gallery.error {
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
