<template>
  <!-- 左侧导航在路由视图之外：切换页面时不重画 -->
  <SideNav v-if="showNav" />
  <RouterView />
  <!-- 全局设置中心：位于路由视图之外，所有页面可用 -->
  <SettingsCenter />
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import SideNav from './components/nav/SideNav.vue'
import SettingsCenter from './components/SettingsCenter.vue'
import { usePhotosStore } from './stores/photos'
import { useFirstPage } from './composables/firstPage'
import { refreshAi } from './composables/ai'

const route = useRoute()
const showNav = computed(() => route.matched.length > 0 && !route.meta.noNav)

// 照片数据的改动通知只在这里订阅一次
const photos = usePhotosStore()
photos.startSync()
// 首次路由尚未解析时先发画廊索引请求，避免排在全局状态统计之后。其他页面仍按需读取。
const router = useRouter()
const initial = router.resolve(router.options.history.location)
if (initial.matched.some(record => record.path === '/' || record.path === '/gallery')) void photos.fetchAll()
watch(() => route.path, path => {
  if (/^\/(people|compare)(\/|$)/.test(path)) void refreshAi()
}, { immediate: true })
useFirstPage(() => !!route.meta.noNav)
</script>

<style>
:root { color-scheme: light; }
/* 跟随应用自身的日夜模式，而非系统偏好 */
:root.dark { color-scheme: dark; }
* { box-sizing: border-box; }
html, body, #app { height: 100%; margin: 0; padding: 0; }
</style>
