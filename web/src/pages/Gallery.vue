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
      <button class="btn" @click="toggleSortOrder" :title="sortAscending ? '当前：按时间正序（点击切换为倒序）' : '当前：按时间倒序（点击切换为正序）'">
        {{ sortAscending ? '时间正序 ↑' : '时间倒序 ↓' }}
      </button>
      <button class="btn" @click="refresh" :disabled="loading">{{ loading ? '加载中…' : '刷新' }}</button>
    </header>

    <main>
      <div v-if="error" class="error">{{ error }}</div>

      <!-- 按日期分组展示 -->
      <div class="gallery-content">
        <template v-for="yearGroup in groupedPhotos" :key="yearGroup.year">
          <!-- 年份标题 -->
          <DateGroupHeader :id="`year-${yearGroup.year}`" :label="yearGroup.label" :count="yearGroup.photoCount"
            level="year" :collapsed="isCollapsed(`year-${yearGroup.year}`)"
            @toggle="toggleCollapse(`year-${yearGroup.year}`)" />

          <template v-if="!isCollapsed(`year-${yearGroup.year}`)">
            <template v-for="monthGroup in yearGroup.months" :key="monthGroup.fullMonth">
              <!-- 月份标题 -->
              <DateGroupHeader :id="`month-${monthGroup.fullMonth}`" :label="monthGroup.label"
                :count="monthGroup.photoCount" level="month" :collapsed="isCollapsed(`month-${monthGroup.fullMonth}`)"
                @toggle="toggleCollapse(`month-${monthGroup.fullMonth}`)" />

              <template v-if="!isCollapsed(`month-${monthGroup.fullMonth}`)">
                <template v-for="dayGroup in monthGroup.days" :key="dayGroup.fullDate">
                  <!-- 日期标题 -->
                  <DateGroupHeader :id="`day-${dayGroup.fullDate}`" :label="`${dayGroup.date}日`"
                    :count="dayGroup.photos.length" level="day" :collapsed="isCollapsed(`day-${dayGroup.fullDate}`)"
                    @toggle="toggleCollapse(`day-${dayGroup.fullDate}`)" />

                  <!-- 照片分组容器 -->
                  <PhotoGroup :photos="dayGroup.photos" :collapsed="isCollapsed(`day-${dayGroup.fullDate}`)" />
                </template>
              </template>
            </template>
          </template>
        </template>
      </div>
    </main>

    <!-- 右侧时间轴定位条 -->
    <TimelineNav :groups="groupedPhotos" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { usePhotosStore } from '../stores/photos'
import { useColorMode } from '../composables/colorMode'
import { groupPhotosByDate } from '../utils/groupPhotosByDate'
import DateGroupHeader from '../components/gallery/DateGroupHeader.vue'
import PhotoGroup from '../components/gallery/PhotoGroup.vue'
import TimelineNav from '../components/gallery/TimelineNav.vue'

const store = usePhotosStore()
const photos = computed(() => store.items)
const loading = computed(() => store.loading)
const error = computed(() => store.error)
const { value: currentMode, toggle } = useColorMode()

// 排序方向状态（false = 倒序，true = 正序）
const sortAscending = ref(false)

function toggleSortOrder() {
  sortAscending.value = !sortAscending.value
}

// 将照片按日期分组
const groupedPhotos = computed(() => groupPhotosByDate(photos.value, sortAscending.value))

// 折叠状态管理
const collapsedIds = ref(new Set<string>())

function isCollapsed(id: string): boolean {
  return collapsedIds.value.has(id)
}

function toggleCollapse(id: string) {
  const newSet = new Set(collapsedIds.value)
  if (newSet.has(id)) {
    newSet.delete(id)
  } else {
    newSet.add(id)
  }
  collapsedIds.value = newSet
}

function refresh() {
  store.fetchAll()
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
  opacity: 0.9;
}

.btn {
  border: 1px solid var(--ui-border);
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text);
  cursor: pointer;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

main {
  flex: 1;
  padding: 16px;
  padding-right: 60px;
  /* 为时间轴定位条留出空间 */
}

.gallery-content {
  max-width: 1400px;
  margin: 0 auto;
}

.error {
  color: #c00;
  margin-bottom: 12px;
}
</style>
