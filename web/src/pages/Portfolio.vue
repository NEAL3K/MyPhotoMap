<template>
  <div class="portfolio-page" :class="{ 'is-in': !isLow }">
    <PageTopBar title="作品集" :map-theme="mapTheme" :lang="lang" :show-lang="false" variant="page"
      @scan-complete="load" />

    <main class="shell">
      <h1 class="title">作品集</h1>
      <p class="subtitle">PORTFOLIO · 建设中</p>

      <dl class="readout">
        <template v-if="error">
          <dt>状态</dt>
          <dd class="is-error">读取失败：{{ error }}</dd>
        </template>
        <template v-else-if="loading">
          <dt>状态</dt>
          <dd>读取中…</dd>
        </template>
        <template v-else>
          <dt>照片</dt>
          <dd>{{ total }}</dd>
          <dt>修过</dt>
          <dd>{{ edited }}</dd>
          <dt>天数</dt>
          <dd>{{ dayCount }}</dd>
          <dt>跨度</dt>
          <dd>{{ span }}</dd>
        </template>
      </dl>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import PageTopBar from '../components/PageTopBar.vue'
import { useColorMode } from '../composables/colorMode'
import { useMotion } from '../composables/motion'
import { usePhotosStore } from '../stores/photos'

const { value: currentMode } = useColorMode()
const { isLow } = useMotion()
const mapTheme = computed<'day' | 'night'>(() => (currentMode.value === 'dark' ? 'night' : 'day'))
const lang = ref<'zh' | 'en'>('zh')

const store = usePhotosStore()
const days = ref<{ date: string }[]>([])
const daysError = ref('')
const daysLoading = ref(false)

const loading = computed(() => store.loading || daysLoading.value)
const error = computed(() => store.error || daysError.value)

const total = computed(() => store.items.length)
// 服务端返回的行里带 isEdited（0/1），Photo 类型尚未声明
const edited = computed(() => store.items.filter((p) => (p as any).isEdited).length)
const dayCount = computed(() => days.value.length)
const span = computed(() => {
  if (!days.value.length) return '—'
  const dates = days.value.map((d) => d.date).sort()
  const a = dates[0].slice(0, 4)
  const b = dates[dates.length - 1].slice(0, 4)
  return a === b ? a : `${a} – ${b}`
})

async function loadDays() {
  daysLoading.value = true
  daysError.value = ''
  try {
    const res = await fetch('/api/photos/days')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    days.value = await res.json()
  } catch (e: any) {
    daysError.value = e?.message || String(e)
  } finally {
    daysLoading.value = false
  }
}

function load() {
  store.fetchAll()
  loadDays()
}

onMounted(load)
</script>

<style scoped>
.portfolio-page {
  /* 日间：暖纸色 */
  --p-bg: #f3f0ea;
  --p-text: #1a1814;
  --p-muted: #7a7366;
  --p-line: rgba(26, 24, 20, 0.16);
  /* 顶栏（page 变体）读取的变量 */
  --g-bar-bg: rgba(243, 240, 234, 0.8);
  --g-bar-bg-solid: rgba(243, 240, 234, 0.97);
  --g-border: rgba(26, 24, 20, 0.1);

  min-height: 100vh;
  background: var(--p-bg);
  color: var(--p-text);
  transition: background-color 0.4s ease, color 0.4s ease;
}

/* 夜间：暖炭黑 */
:global(.dark .portfolio-page) {
  --p-bg: #0e0e0d;
  --p-text: #ece8df;
  --p-muted: #8f897c;
  --p-line: rgba(236, 232, 223, 0.18);
  --g-bar-bg: rgba(14, 14, 13, 0.7);
  --g-bar-bg-solid: rgba(14, 14, 13, 0.97);
  --g-border: rgba(236, 232, 223, 0.08);
}

.shell {
  box-sizing: border-box;
  min-height: 100vh;
  padding: 120px 8vw 80px;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

/* 入场淡入（低动效下不加 is-in） */
.is-in .shell {
  animation: fade-in 0.8s ease both;
}

@keyframes fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.title {
  margin: 0;
  font-family: 'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', serif;
  font-size: clamp(56px, 12vw, 144px);
  font-weight: 600;
  letter-spacing: 0.04em;
  line-height: 1.05;
}

.subtitle {
  margin: 16px 0 0;
  font-family: var(--font-mono);
  font-size: 13px;
  letter-spacing: 0.18em;
  color: var(--p-muted);
}

.readout {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 6px 24px;
  margin: 48px 0 0;
  padding-top: 20px;
  border-top: 1px solid var(--p-line);
  max-width: 360px;
  font-family: var(--font-mono);
  font-size: 13px;
}

.readout dt {
  color: var(--p-muted);
}

.readout dd {
  margin: 0;
}

.readout .is-error {
  color: var(--ui-error, #e5484d);
}
</style>
