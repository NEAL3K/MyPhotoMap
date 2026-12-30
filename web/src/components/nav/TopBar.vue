<template>
  <header class="top-bar">
    <slot name="search">
      <SearchBox v-model="text" @submit="go" @image="send({ kind: 'image', file: $event })" @filter="send({ kind: 'filter' })" />
    </slot>
    <div class="tools" role="toolbar" :aria-label="ui('工具')"><slot /></div>
  </header>
</template>

<script setup lang="ts">
/**
 * 画廊、相册、足迹共用的顶部固定栏：左边搜索框，右边工具。高度是 styles.css 的 --bar-h，各页自己按它让出上边。
 * 右端留给齿轮（SettingsCenter，全局只有一个）。画廊自己接管搜索框，其他页面提交后跳到画廊。
 */
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ui } from '../../composables/uiText'
import SearchBox from './SearchBox.vue'
import { searchInGallery, searchKind, type GallerySearch } from './searchBox'

const router = useRouter()
const text = ref('')

function go(value: string) {
  if (value) send({ kind: searchKind.value, text: value })
}
function send(search: GallerySearch) {
  void searchInGallery(router, search)
}
</script>

<style scoped>
.top-bar {
  position: fixed;
  top: 0;
  left: var(--nav-w);
  right: 0;
  z-index: 30;
  height: var(--bar-h);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  /* 右边让出齿轮。查看器锁定滚动期间再让出滚动条的宽度，见 useScrollLock */
  padding: 0 calc(62px + var(--scroll-lock-w, 0px)) 0 clamp(18px, 2.3vw, 48px);
  background: color-mix(in srgb, var(--gray-bg) 97%, var(--gray-text));
  border-bottom: 1px solid color-mix(in srgb, var(--gray-text) 6%, transparent);
  color: var(--gray-text);
  font-family: var(--font-kaiti);
  transition: background-color 0.4s ease;
}

.tools {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
}

.tools :slotted(button),
.tools :slotted(a) {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 36px;
  height: 36px;
  padding: 0 8px;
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

.tools :slotted(button:hover:not(:disabled)),
.tools :slotted(a:hover) {
  background: color-mix(in srgb, var(--gray-text) 8%, transparent);
}

.tools :slotted(button[aria-pressed='true']) {
  background: var(--sg-accent-soft);
  color: var(--sg-accent);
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

@media (max-width: 1240px) {
  .tools :slotted(button),
  .tools :slotted(a) {
    width: 36px;
    padding: 0;
  }
}

/* 两行：工具在上，搜索框在下 */
@media (max-width: 800px) {
  .top-bar {
    flex-direction: column-reverse;
    align-items: flex-end;
    justify-content: flex-start;
    gap: 0;
    padding: 0 calc(10px + var(--scroll-lock-w, 0px)) 8px 10px;
  }

  .tools {
    height: var(--bar-row);
    gap: 0;
    padding-right: 40px;
  }
}

html[data-motion='low'] .top-bar {
  transition: none;
}
</style>
