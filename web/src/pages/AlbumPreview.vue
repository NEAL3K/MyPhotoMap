<template>
  <div class="album-page">
    <PageTopBar title="" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />

    <AlbumInterior v-if="photos.length" :photos="photos" :title="title" />

    <div v-else class="note">
      <p v-if="store.error" class="note-text is-error">{{ store.error }}</p>
      <p v-else-if="store.loading || !store.items.length" class="note-text">读取中…</p>
      <template v-else>
        <p class="note-title">这段日期里没有照片</p>
        <p class="note-text">在地址里给出起止日期，例如 <code>/album-preview?from=2025-08-20&amp;to=2025-09-01</code></p>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册内页的临时预览（不在导航里）：相册接口完成前，按地址里的起止日期从现有照片里取一段当作一本相册。
 * 日期按照片当地日期比较，两端都包含；缺一端表示不限。
 */
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import PageTopBar from '../components/PageTopBar.vue'
import AlbumInterior from '../components/album/AlbumInterior.vue'
import { useColorMode } from '../composables/colorMode'
import { usePhotosStore } from '../stores/photos'
import { photoDayKey } from '../utils/localDay'

const { value: currentMode } = useColorMode()
const mapTheme = computed<'day' | 'night'>(() => (currentMode.value === 'dark' ? 'night' : 'day'))

const store = usePhotosStore()
const route = useRoute()

// 接受 2025-08-20 或 2025.08.20，统一成 photoDayKey 的 'YYYY-MM-DD'
function norm(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  const m = s.match(/^(\d{4})[-.](\d{1,2})[-.](\d{1,2})$/)
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''
}
const from = computed(() => norm(route.query.from))
const to = computed(() => norm(route.query.to))

const photos = computed(() => {
  if (!from.value && !to.value) return []
  return store.items.filter((p) => {
    const d = photoDayKey(p)
    if (!d) return false
    return (!from.value || d >= from.value) && (!to.value || d <= to.value)
  })
})

const title = computed(() => {
  const f = from.value.replace(/-/g, '.')
  const t = to.value.replace(/-/g, '.')
  if (f && t) return f === t ? `预览 · ${f}` : `预览 · ${f} – ${t}`
  return `预览 · ${f || '…'} – ${t || '…'}`
})

onMounted(() => {
  if (store.items.length === 0 && !store.loading) store.fetchAll()
})
</script>

<style scoped>
.album-page {
  /* 与作品集页同一套配色：日间暖纸色 */
  --p-bg: #f3f0ea;
  --p-text: #1a1814;
  --p-muted: #7a7366;
  --p-line: rgba(26, 24, 20, 0.16);
  --g-bar-bg: rgba(243, 240, 234, 0.8);
  --g-bar-bg-solid: rgba(243, 240, 234, 0.97);
  --g-border: rgba(26, 24, 20, 0.1);

  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--p-bg);
  color: var(--p-text);
  transition: background-color 0.4s ease, color 0.4s ease;
}

/* 夜间：暖炭黑 */
:global(.dark .album-page) {
  --p-bg: #0e0e0d;
  --p-text: #ece8df;
  --p-muted: #8f897c;
  --p-line: rgba(236, 232, 223, 0.18);
  --g-bar-bg: rgba(14, 14, 13, 0.7);
  --g-bar-bg-solid: rgba(14, 14, 13, 0.97);
  --g-border: rgba(236, 232, 223, 0.08);
}

.note {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 0 20px;
  text-align: center;
}

.note-title {
  margin: 0;
  font-family: 'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', serif;
  font-size: 26px;
  font-weight: 600;
}

.note-text {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.8;
  color: var(--p-muted);
}

.note-text code {
  font-family: var(--font-mono);
  font-size: 12px;
}

.note-text.is-error {
  color: var(--ui-error, #e5484d);
}
</style>
