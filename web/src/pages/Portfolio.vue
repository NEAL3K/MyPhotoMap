<template>
  <div class="portfolio-page" :class="{ 'is-anim': !isLow, 'is-ready': ready }">
    <PageTopBar title="" :map-theme="mapTheme" :lang="lang" :show-lang="false" variant="page" />

    <main class="hero">
      <!-- 空状态 -->
      <div v-if="!work" class="empty">
        <template v-if="error">
          <p class="empty-title">读取失败</p>
          <p class="empty-sub is-error">{{ error }}</p>
        </template>
        <template v-else-if="loading">
          <p class="empty-sub">读取中…</p>
        </template>
        <template v-else>
          <p class="empty-title">作品集还是空的</p>
          <p class="empty-sub">
            修过的照片会被自动识别，也可以在画廊的查看器里手动加入；把成片放进设置中的“成片文件夹”也会被识别。
          </p>
        </template>
      </div>

      <template v-else>
        <!-- 大图与展签 -->
        <WorkStage :works="works" :index="index" @next="go(1)" @paint="firstPaint = true">
          <template #foot>
            <div class="label-foot">
              <div class="nav-row">
                <span class="counter">{{ pad(index + 1, 2) }} / {{ pad(works.length, 2) }}</span>
                <button class="text-btn" :disabled="works.length < 2" @click="go(-1)">← 上一幅</button>
                <button class="text-btn" :disabled="works.length < 2" @click="go(1)">下一幅 →</button>
              </div>
              <button class="text-btn quiet" @click="removeCurrent">移出作品集</button>
              <p class="readout">{{ readout }}</p>
            </div>
          </template>
        </WorkStage>
      </template>
    </main>

    <!-- 底部胶片进度条：点击画格跳转 -->
    <FilmReel v-if="works.length" :items="reelItems" :index="index" @select="index = $event" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import PageTopBar from '../components/PageTopBar.vue'
import FilmReel from '../components/portfolio/FilmReel.vue'
import WorkStage from '../components/portfolio/WorkStage.vue'
import { useColorMode } from '../composables/colorMode'
import { useMotion } from '../composables/motion'
import { usePhotosStore } from '../stores/photos'
import { inPortfolio } from '../utils/portfolio'
import { describe, pad, type Work } from '../utils/workLabel'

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

// ---- 作品列表 ----
// 目录编号 = 按拍摄时间升序的位置（缺日期的排最前），新作品追加在末尾，已有编号保持稳定；展示顺序为倒序（最新在前）
const works = computed<Work[]>(() => {
  const asc = store.items
    .filter(inPortfolio)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      const da = a.p.dateTaken || ''
      const db = b.p.dateTaken || ''
      return da === db ? a.i - b.i : da < db ? -1 : 1
    })
    .map(({ p }, i) => describe(p, `No. ${pad(i + 1, 4)}`))
  return asc.reverse()
})

// ---- 当前位置（会话内记住）----
const KEY = 'portfolio-index'
const index = ref(0)
try {
  index.value = Math.max(0, parseInt(sessionStorage.getItem(KEY) || '0', 10) || 0)
} catch { /* 无法读取时从头开始 */ }

// 胶片条只用缩略图
const reelItems = computed(() => works.value.map((w) => ({
  id: w.photo.id,
  thumb: w.photo.thumbnailUrl,
  label: `${w.catNo} ${w.title}`,
})))

const work = computed<Work | null>(() => works.value[index.value] ?? null)

// 首幅画面（缩略图或原图）已出现，用于入场淡入
const firstPaint = ref(false)

// 列表变化（加载完成、移出）后把位置收回有效范围
watch(works, (list) => {
  if (list.length && index.value >= list.length) index.value = list.length - 1
})

watch(index, (i) => {
  try { sessionStorage.setItem(KEY, String(i)) } catch { /* 忽略 */ }
})

function go(delta: number) {
  const n = works.value.length
  if (n < 2) return
  index.value = (index.value + delta + n) % n
}

// 移出后同一位置自然落到下一幅（已是末尾则收回到最后一幅）
async function removeCurrent() {
  const w = work.value
  if (!w) return
  try {
    await store.setPortfolioPick(w.photo.id, 'exclude')
  } catch (e) {
    console.error('移出作品集失败', e)
  }
}

function onKeydown(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  if (e.key === 'ArrowLeft') go(-1)
  else if (e.key === 'ArrowRight') go(1)
  else return
  e.preventDefault()
}

// ---- 汇总读数 ----
const readout = computed(() => {
  if (loading.value) return '读取中…'
  return `${store.items.length} 张照片 · ${works.value.length} 件作品 · ${days.value.length} 天`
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

// 扫描完成后刷新
watch(() => store.scanVersion, () => load())

// 入场淡入等首幅画面（缩略图或原图出现，或空状态）就绪再开始，避免淡入播完后照片才突然出现；超时兜底
const timedOut = ref(false)
let readyTimer = 0
const ready = computed(() => timedOut.value || firstPaint.value || (!work.value && !loading.value) || !!error.value)

onMounted(() => {
  // 照片列表已由其他页面加载过时直接复用，只刷新天数
  if (store.items.length === 0 && !store.loading) store.fetchAll()
  loadDays()
  readyTimer = window.setTimeout(() => { timedOut.value = true }, 1500)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  clearTimeout(readyTimer)
  window.removeEventListener('keydown', onKeydown)
})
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

  /* 一屏放下照片区与胶片条，页面本身不滚动 */
  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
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

.hero {
  box-sizing: border-box;
  flex: 1;
  min-height: 0; /* 占满胶片条以外的高度 */
  padding: 80px 5vw 32px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 56px;
}

/* 入场淡入：就绪前隐藏，就绪后再淡入（低动效下不加 is-anim） */
.is-anim .hero {
  opacity: 0;
}

.is-anim.is-ready .hero {
  animation: fade-in 0.8s ease both;
}

@keyframes fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.label-foot {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 14px;
}

.nav-row {
  display: flex;
  align-items: baseline;
  gap: 18px;
  flex-wrap: wrap;
}

.counter {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--p-muted);
}

.text-btn {
  padding: 0;
  border: none;
  background: none;
  color: var(--p-text);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.text-btn:hover {
  opacity: 0.6;
}

.text-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

.text-btn.quiet {
  color: var(--p-muted);
  font-size: 12px;
}

.readout {
  margin: 10px 0 0;
  padding-top: 14px;
  align-self: stretch;
  border-top: 1px solid var(--p-line);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.06em;
  color: var(--p-muted);
}

/* ---- 空状态 ---- */
.empty {
  grid-column: 1 / -1;
  align-self: center;
  max-width: 520px;
}

.empty-title {
  margin: 0;
  font-family: 'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', serif;
  font-size: 34px;
  font-weight: 600;
}

.empty-sub {
  margin: 16px 0 0;
  font-size: 14px;
  line-height: 1.8;
  color: var(--p-muted);
}

.empty-sub.is-error {
  color: var(--ui-error, #e5484d);
}

/* 窄屏：展签叠在照片下方 */
@media (max-width: 900px) {
  /* 窄屏照片与展签上下叠放，一屏放不下，恢复页面滚动 */
  .portfolio-page {
    height: auto;
    min-height: 100vh;
    overflow: visible;
  }

  .hero {
    flex: none;
    height: auto;
    min-height: 0;
    padding: 72px 20px 32px;
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
  }
}

</style>
