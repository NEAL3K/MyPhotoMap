<template>
  <RouterView />
  <!-- 全局设置中心：位于路由视图之外，所有页面可用 -->
  <SettingsCenter />
</template>

<script setup lang="ts">
import { RouterView } from 'vue-router'
import SettingsCenter from './components/SettingsCenter.vue'
import { usePhotosStore } from './stores/photos'
import { useTrashStore } from './stores/trash'

// 照片数据的改动通知只在这里订阅一次
usePhotosStore().startSync()
useTrashStore().startSync()
</script>

<style>
:root { color-scheme: light; }
/* 跟随应用自身的日夜模式，而非系统偏好 */
:root.dark { color-scheme: dark; }
* { box-sizing: border-box; }
html, body, #app { height: 100%; margin: 0; padding: 0; }
</style>
