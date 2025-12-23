<template>
  <div class="page">
    <header class="topbar">
      <h1>MyPhotoMap</h1>
      <nav class="nav">
        <RouterLink to="/home2">首页</RouterLink>
        <RouterLink to="/gallery">画廊</RouterLink>
        <RouterLink to="/map">地图</RouterLink>
        <RouterLink to="/celestial">星图</RouterLink>
      </nav>
      <button class="btn" @click="toggle()">{{ currentMode === 'dark' ? '夜间' : '日间' }}</button>
      <button class="btn" @click="refresh" :disabled="loading">{{ loading ? '加载中…' : '刷新' }}</button>
    </header>
    <main>
      <div v-if="error" class="error">{{ error }}</div>
      <MasonryWall :items="photos" :ssr-columns="1" :column-width="250" :gap="12">
        <template #default="{ item: p }">
          <a class="card" :href="p.originalUrl" target="_blank" rel="noreferrer" :title="p.title">
            <img :src="p.thumbnailUrl" :alt="p.title" />
            <div class="meta">
              <div class="title">{{ p.title }}</div>
              <div class="date">{{ formatDate(p.dateTaken) }}</div>
            </div>
          </a>
        </template>
      </MasonryWall>
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, computed } from 'vue'
import { RouterLink } from 'vue-router'
import MasonryWall from '@yeger/vue-masonry-wall'
import { usePhotosStore } from '../stores/photos'
import { useColorMode } from '../composables/colorMode'

const store = usePhotosStore()
const photos = computed(() => store.items)
const loading = computed(() => store.loading)
const error = computed(() => store.error)
const { value: currentMode, toggle } = useColorMode()

function refresh() {
  store.fetchAll()
}

function formatDate(d?: string) {
  if (!d) return ''
  try {
    const date = new Date(d)
    return date.toLocaleString()
  } catch {
    return d
  }
}

onMounted(() => {
  refresh()
})
</script>

<style scoped>
.page {
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

.topbar {
  position: sticky;
  top: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in oklab, var(--ui-bg), transparent 10%);
  backdrop-filter: blur(6px);
  z-index: 10;
}

.topbar h1 {
  font-size: 18px;
  margin: 0;
}

.nav {
  display: flex;
  gap: 10px;
  margin-left: auto;
  margin-right: 8px;
}

.nav a {
  text-decoration: none;
  color: inherit;
  opacity: .9;
}

.btn {
  border: 1px solid var(--ui-border);
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text);
}

main {
  padding: 16px;
}

.card {
  display: flex;
  flex-direction: column;
  text-decoration: none;
  color: inherit;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--ui-bg-elevated);
}

.card img {
  width: 100%;
  height: auto;
  display: block;
  background: #111;
}

.meta {
  padding: 8px 10px;
}

.title {
  font-weight: 600;
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.date {
  opacity: .7;
  font-size: 12px;
}

.error {
  color: #c00;
  margin-bottom: 12px;
}
</style>
