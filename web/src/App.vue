<template>
  <RouterView />
  <!-- 站内切换到画廊时的闭合光圈，位于路由视图之外，切换路由后仍保留，直到画廊自己的光圈接手 -->
  <ApertureIntro v-if="closing" mode="close" />
  <!-- 全局设置中心：位于路由视图之外，所有页面可用 -->
  <SettingsCenter />
</template>

<script setup lang="ts">
import { RouterView } from 'vue-router'
import SettingsCenter from './components/SettingsCenter.vue'
import ApertureIntro from './components/gallery/ApertureIntro.vue'
import { useIrisTransition } from './composables/irisTransition'

const { closing } = useIrisTransition()
</script>

<style>
:root { color-scheme: light; }
/* 跟随应用自身的日夜模式，而非系统偏好 */
:root.dark { color-scheme: dark; }
* { box-sizing: border-box; }
html, body, #app { height: 100%; margin: 0; padding: 0; }
</style>
