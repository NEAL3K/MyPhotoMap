<template>
  <div class="page">
    <header class="topbar">
      <h1>分组浏览</h1>
      <nav class="nav">
        <RouterLink to="/">画廊</RouterLink>
        <RouterLink to="/map">Globe</RouterLink>
        <RouterLink to="/celestial">Celestial</RouterLink>
      </nav>
    </header>
    <main>
      <div class="grid">
        <a v-for="p in photos" :key="p.id" class="card" :href="p.originalUrl" target="_blank" rel="noreferrer">
          <img :src="p.thumbnailUrl" :alt="p.title" />
          <div class="meta">
            <div class="title">{{ p.title }}</div>
            <div class="date">{{ formatDate(p) }}</div>
          </div>
        </a>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { exifOffset, localWallTime } from '@/utils/localDay'
import { useAppEvents } from '@/composables/appEvents'
import { isFullChange } from '@/utils/photoSync'

const route = useRoute()
const photos = ref<any[]>([])

// 按拍摄地时间显示
function formatDate(p: any) {
  if (!p.dateTaken) return ''
  return localWallTime(p.dateTaken, exifOffset(p.exif))?.toLocaleString(undefined, { timeZone: 'UTC' }) ?? p.dateTaken
}

async function load() {
  const ids = (route.query.ids as string | undefined) || ''
  if (!ids) return
  const res = await fetch(`/api/photos?ids=${encodeURIComponent(ids)}`)
  if (res.ok) photos.value = await res.json()
}

onMounted(load)
useAppEvents((e) => {
  if (isFullChange(e)) void load()
})
</script>

<style scoped>
.page { min-height: 100%; display: flex; flex-direction: column; }
.topbar { position: sticky; top: 0; display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--ui-border); background: color-mix(in oklab, var(--ui-bg), transparent 10%); backdrop-filter: blur(6px); }
.topbar h1 { font-size: 18px; margin: 0; }
.nav { display: flex; gap: 10px; margin-left: auto; margin-right: 8px; }
.nav a { text-decoration: none; color: inherit; opacity: .9; }
main { padding: 16px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
.card { display: flex; flex-direction: column; text-decoration: none; color: inherit; border: 1px solid var(--ui-border); border-radius: 8px; overflow: hidden; background: var(--ui-bg-elevated); }
.card img { width: 100%; height: 160px; object-fit: cover; display: block; background: #111; }
.meta { padding: 8px 10px; }
.title { font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.date { opacity: .7; font-size: 12px; }
</style>

