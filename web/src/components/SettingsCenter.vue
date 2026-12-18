<template>
  <div ref="rootRef" class="settings" :class="{ 'on-map': onMap }">
    <button class="gear" :class="{ 'is-open': menuOpen }" type="button" aria-label="设置、图库与地点" v-tooltip.bottom="'设置、图库与地点'"
      aria-haspopup="menu" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>

    <Transition name="menu-pop">
      <div v-if="menuOpen" class="menu" role="menu" aria-label="设置与图库">
        <button type="button" class="menu-item" role="menuitem" @click="pick('settings')">设置</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('library')">图库</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('places')">地点</button>
      </div>
    </Transition>

    <SettingsDialog v-model:show="open" />
    <LibraryDialog v-model:show="libraryOpen" :initial-root="libraryRoot" />
    <PlaceEditDialog v-model:show="placesOpen" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import SettingsDialog from './settings/SettingsDialog.vue'
import LibraryDialog from './library/LibraryDialog.vue'
import PlaceEditDialog from './gallery/PlaceEditDialog.vue'

const route = useRoute()
const open = ref(false)
const libraryOpen = ref(false)
const placesOpen = ref(false)
const libraryRoot = ref<string | undefined>(undefined)
const menuOpen = ref(false)
const rootRef = ref<HTMLElement>()

function pick(which: 'settings' | 'library' | 'places') {
  menuOpen.value = false
  if (which === 'settings') open.value = true
  else if (which === 'places') placesOpen.value = true
  else {
    libraryRoot.value = undefined
    libraryOpen.value = true
  }
}

// 点菜单外或按 Esc 关闭菜单
function onDocPointer(e: PointerEvent) {
  if (menuOpen.value && !rootRef.value?.contains(e.target as Node)) menuOpen.value = false
}
function onDocKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && menuOpen.value) menuOpen.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey)
  // 图库里扫描 / 全部更新后页面会刷新，这里自动回到图库对话框
  try {
    const v = sessionStorage.getItem('mpm:reopenLibrary')
    if (v !== null) {
      sessionStorage.removeItem('mpm:reopenLibrary')
      libraryRoot.value = v
      libraryOpen.value = true
    }
  } catch { /* 存储不可用时忽略 */ }
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointer)
  document.removeEventListener('keydown', onDocKey)
})

// 地图页左下角被 Mapbox 标志占用，设置按钮需要上移
const onMap = computed(() => route.path === '/map' || route.path === '/celestial')
</script>

<style scoped>
.settings {
  position: fixed;
  left: 16px;
  bottom: 16px;
  /* 高于页面内容（时间轴 100），低于模态框（1000） */
  z-index: 500;
}

/* 地图页：避开左下角 Mapbox 标志 */
.settings.on-map {
  bottom: 44px;
}

.gear {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.72);
  color: var(--ui-text-toned);
  cursor: pointer;
  opacity: 0.6;
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  transition: opacity 0.25s ease, background-color 0.25s ease, color 0.25s ease;
}

.gear:hover,
.gear.is-open,
.gear:focus-visible {
  opacity: 1;
  background: rgb(from var(--ui-bg) r g b / 0.92);
  color: var(--ui-text-highlighted);
}

.gear svg {
  transition: transform 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.gear:hover svg {
  transform: rotate(60deg);
}

.menu {
  position: absolute;
  left: 0;
  bottom: 46px;
  min-width: 112px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.92);
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}

.menu-item {
  display: block;
  width: 100%;
  padding: 7px 12px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-text-toned);
  font-family: var(--font-kaiti);
  font-size: 16px;
  text-align: left;
  cursor: pointer;
}

.menu-item:hover,
.menu-item:focus-visible {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
  outline: none;
}

.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

:global(html[data-motion='low'] .settings .menu-pop-enter-active),
:global(html[data-motion='low'] .settings .menu-pop-leave-active) {
  transition: none;
}

:global(html[data-motion='low'] .settings .menu) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--ui-bg);
}

/* 低动效：无任何动画 */
:global(html[data-motion='low'] .settings .gear),
:global(html[data-motion='low'] .settings .gear svg) {
  transition: none;
}

:global(html[data-motion='low'] .settings .gear:hover svg) {
  transform: none;
}

/* 低动效下关闭毛玻璃，改用更不透明的背景 */
:global(html[data-motion='low'] .settings .gear) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--ui-bg);
}
</style>
