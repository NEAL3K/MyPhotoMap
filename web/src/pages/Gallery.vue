<template>
  <div class="gallery-page">
    <PageTopBar title="时光画廊" :map-theme="mapTheme" :lang="lang" :show-lang="false" variant="page"
      @scan-complete="refresh" />

    <main>
      <!-- 工具栏：左侧摘要，右侧排序与刷新 -->
      <div class="toolbar">
        <div class="summary">共 {{ photos.length }} 张</div>
        <div class="actions">
          <button class="pill" @click="toggleSortOrder"
            :title="sortAscending ? '当前：按时间正序（点击切换为倒序）' : '当前：按时间倒序（点击切换为正序）'">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
              stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path v-if="sortAscending" d="M12 19V5M5 12l7-7 7 7" />
              <path v-else d="M12 5v14M19 12l-7 7-7-7" />
            </svg>
            {{ sortAscending ? '时间正序' : '时间倒序' }}
          </button>
          <button class="pill" @click="refresh" :disabled="loading">
            <svg class="refresh-icon" :class="{ spinning: loading }" viewBox="0 0 24 24" width="14" height="14"
              fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
              aria-hidden="true">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
            {{ loading ? '加载中…' : '刷新' }}
          </button>
        </div>
      </div>

      <div v-if="error" class="error">{{ error }}</div>

      <!-- 空状态 -->
      <div v-if="!loading && !error && photos.length === 0" class="empty">
        <div class="empty-title">这里还没有照片</div>
        <div class="empty-hint">点击顶栏的「扫描」导入你的相册吧</div>
      </div>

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
import { usePhotosStore } from '../stores/photos'
import { useColorMode } from '../composables/colorMode'
import { groupPhotosByDate } from '../utils/groupPhotosByDate'
import PageTopBar from '../components/PageTopBar.vue'
import DateGroupHeader from '../components/gallery/DateGroupHeader.vue'
import PhotoGroup from '../components/gallery/PhotoGroup.vue'
import TimelineNav from '../components/gallery/TimelineNav.vue'

const store = usePhotosStore()
const photos = computed(() => store.items)
const loading = computed(() => store.loading)
const error = computed(() => store.error)
const { value: currentMode } = useColorMode()

// 顶栏所需的主题与语言：主题跟随全局日夜模式，语言在画廊无意义（隐藏按钮）
const mapTheme = computed<'day' | 'night'>(() => (currentMode.value === 'dark' ? 'night' : 'day'))
const lang = ref<'zh' | 'en'>('zh')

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
/* 画廊主题变量（日间默认，夜间在下方覆盖），子组件通过继承使用 */
.gallery-page {
  --g-bg: #faf7f0;
  --g-bg-image: radial-gradient(ellipse at 15% 0%, rgba(168, 129, 42, 0.08), transparent 55%),
    radial-gradient(ellipse at 90% 100%, rgba(168, 129, 42, 0.06), transparent 50%);
  --g-surface: rgba(120, 95, 40, 0.07);
  --g-panel: rgba(255, 252, 245, 0.78);
  --g-panel-solid: #fffdf8;
  --g-bar-bg: rgba(250, 247, 240, 0.78);
  --g-bar-bg-solid: rgba(250, 247, 240, 0.97);
  --g-text: #3a3225;
  --g-text-muted: #8a7d66;
  --g-accent: #a8812a;
  --g-month: #4f6680;
  --g-border: rgba(120, 95, 40, 0.16);
  --g-shadow: 0 2px 10px rgba(90, 70, 30, 0.14);
  --g-shadow-hover: 0 12px 28px rgba(90, 70, 30, 0.28);
  --g-dot-glow: none;
  --g-stars-opacity: 0;
  --g-nebula-opacity: 0;

  position: relative;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  background-color: var(--g-bg);
  background-image: var(--g-bg-image);
  color: var(--g-text);
  transition: background-color 0.4s ease, color 0.4s ease;
}

:global(.dark .gallery-page) {
  /* 深空：近黑深蓝底；星云/暗角在固定层 ::after 上（背景图在超长页面上会被拉伸而不可见） */
  --g-bg: #05070f;
  --g-bg-image: none;
  --g-surface: rgba(150, 170, 255, 0.05);
  --g-panel: rgba(10, 15, 34, 0.74);
  --g-panel-solid: #0c1226;
  --g-bar-bg: rgba(5, 7, 15, 0.62);
  --g-bar-bg-solid: rgba(5, 7, 15, 0.97);
  --g-text: #e6e9f5;
  --g-text-muted: #8d97b8;
  --g-accent: #f0e68c;
  --g-month: #b4c3ea;
  --g-border: rgba(150, 170, 255, 0.12);
  --g-shadow: 0 2px 12px rgba(0, 0, 0, 0.6);
  --g-shadow-hover: 0 12px 30px rgba(0, 0, 0, 0.8);
  --g-dot-glow: 0 0 8px rgba(240, 230, 140, 0.8);
  --g-stars-opacity: 1;
  --g-nebula-opacity: 1;
}

/* 夜间星云与暗角：固定在视口，位于星点和内容之下，不拦截指针 */
.gallery-page::after {
  content: '';
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  opacity: var(--g-nebula-opacity);
  transition: opacity 0.4s ease;
  background:
    radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0, 0, 0, 0.45) 100%),
    radial-gradient(ellipse at 15% 10%, rgba(48, 62, 140, 0.22), transparent 60%),
    radial-gradient(ellipse at 85% 90%, rgba(90, 50, 130, 0.14), transparent 55%),
    radial-gradient(ellipse at 50% 50%, rgba(240, 230, 140, 0.03), transparent 60%);
}

/* 纯 CSS 星点（仅夜间可见），固定在视口中 */
.gallery-page::before {
  content: '';
  position: fixed;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  opacity: var(--g-stars-opacity);
  transition: opacity 0.4s ease;
  background-image:
    radial-gradient(1px 1px at 12% 18%, rgba(255, 255, 255, 0.8), transparent),
    radial-gradient(1px 1px at 27% 64%, rgba(255, 255, 255, 0.6), transparent),
    radial-gradient(1.5px 1.5px at 41% 32%, rgba(255, 255, 255, 0.85), transparent),
    radial-gradient(1px 1px at 58% 78%, rgba(255, 255, 255, 0.55), transparent),
    radial-gradient(1px 1px at 66% 14%, rgba(255, 255, 255, 0.7), transparent),
    radial-gradient(1.5px 1.5px at 79% 52%, rgba(240, 230, 140, 0.8), transparent),
    radial-gradient(1px 1px at 91% 83%, rgba(255, 255, 255, 0.6), transparent),
    radial-gradient(1px 1px at 5% 88%, rgba(255, 255, 255, 0.5), transparent),
    radial-gradient(1px 1px at 35% 92%, rgba(255, 255, 255, 0.55), transparent),
    radial-gradient(1px 1px at 96% 30%, rgba(255, 255, 255, 0.65), transparent);
  background-size: 360px 360px;
}

/* 低动效：隐藏星点层以减少合成开销 */
:global(html[data-motion='low'] .gallery-page::before) {
  display: none;
}

main {
  position: relative;
  z-index: 1;
  flex: 1;
  /* 顶部为固定顶栏留出空间；右侧为时间轴留出空间 */
  padding: 92px 72px 48px 24px;
}

.toolbar {
  max-width: 1400px;
  margin: 0 auto 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--g-border);
  transition: border-color 0.4s;
}

.summary {
  font-family: var(--font-kaiti);
  font-size: 18px;
  color: var(--g-text-muted);
  transition: color 0.4s;
}

.actions {
  display: flex;
  gap: 8px;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--g-border);
  background: var(--g-surface);
  color: var(--g-text);
  font-size: 13px;
  cursor: pointer;
  transition: background-color 0.2s, border-color 0.2s, color 0.2s, transform 0.15s;
}

.pill:hover:not(:disabled) {
  border-color: var(--g-accent);
  color: var(--g-accent);
}

.pill:active:not(:disabled) {
  transform: scale(0.96);
}

.pill:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.refresh-icon.spinning {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.gallery-content {
  max-width: 1400px;
  margin: 0 auto;
}

.error {
  max-width: 1400px;
  margin: 12px auto;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid color-mix(in oklab, #e5484d, transparent 55%);
  background: color-mix(in oklab, #e5484d, transparent 90%);
  color: #c2383d;
  font-size: 14px;
}

:global(.dark .gallery-page .error) {
  color: #ff9a9d;
}

.empty {
  max-width: 1400px;
  margin: 96px auto;
  text-align: center;
}

.empty-title {
  font-family: var(--font-kaiti);
  font-size: 28px;
  color: var(--g-accent);
}

.empty-hint {
  margin-top: 8px;
  font-size: 14px;
  color: var(--g-text-muted);
}
</style>
