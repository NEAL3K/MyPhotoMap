<template>
  <button type="button" class="mls" :class="{ night }" :aria-label="label" @click="lang = lang === 'zh' ? 'en' : 'zh'">
    <span lang="zh" :class="{ off: lang !== 'zh' }">中</span>
    <span class="sep">/</span>
    <span lang="en" :class="{ off: lang !== 'en' }">En</span>
  </button>
</template>

<script setup lang="ts">
/** 足迹页右上角切换地图标注语言的按钮 */
import { computed } from 'vue'
import { isEnglish } from '../../composables/uiText'
import { useColorMode } from '../../composables/colorMode'

const lang = defineModel<'zh' | 'en'>({ required: true })

const label = computed(() => isEnglish.value
  ? lang.value === 'zh' ? 'Map labels in Chinese. Switch to English' : 'Map labels in English. Switch to Chinese'
  : lang.value === 'zh' ? '地图标注为中文，切换为英文' : '地图标注为英文，切换为中文')

const colorMode = useColorMode()
const night = computed(() => colorMode.value.value === 'dark')
</script>

<style scoped>
.mls {
  /* 与左下角图层切换器同一套配色 */
  --bg: #f3f0ea;
  --text: #1a1814;
  --line: rgba(26, 24, 20, 0.2);

  position: fixed;
  top: calc(var(--bar-h) + 16px);
  right: 16px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
  color: var(--text);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.mls.night {
  --bg: #0e1626;
  --text: #e6eaf2;
  --line: rgba(230, 234, 242, 0.24);
}

.mls:hover {
  border-color: color-mix(in srgb, var(--text) 45%, transparent);
}

.mls:focus-visible {
  outline: 2px solid var(--text);
  outline-offset: 2px;
}

.sep,
.off {
  opacity: 0.5;
}
</style>
