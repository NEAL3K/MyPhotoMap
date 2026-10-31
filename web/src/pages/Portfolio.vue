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
        <!-- 照片：画框按当前照片比例缩放（居中），框内新旧两层交叉淡入；照片区本身与展签位置固定 -->
        <div ref="boxEl" class="photo-box" title="下一幅（→）" @click="go(1)">
          <div class="frame" :class="{ morph }" :style="frameStyle">
            <TransitionGroup name="xf">
              <img v-for="l in layers" :key="l.key" class="img" :src="l.url" :alt="shown?.title || ''"
                draggable="false" />
            </TransitionGroup>
          </div>
        </div>

        <!-- 展签 -->
        <aside class="label">
          <Transition name="lbl" mode="out-in">
            <div v-if="shown" :key="shown.photo.id" class="label-text">
              <p class="catno">{{ shown.catNo }}</p>
              <h2 class="work-title">{{ shown.title }}</h2>
              <p v-if="shown.meta" class="work-meta">{{ shown.meta }}</p>

              <template v-if="shown.params.length">
                <hr class="rule" />
                <p v-for="(line, i) in shown.params" :key="i" class="param">{{ line }}</p>
              </template>

              <div v-if="shown.palette.length" class="palette" aria-hidden="true">
                <span v-for="(c, i) in shown.palette" :key="i" :style="{ flex: c.weight, background: c.hex }"></span>
              </div>
            </div>
          </Transition>

          <div class="label-foot">
            <div class="nav-row">
              <span class="counter">{{ pad(index + 1, 2) }} / {{ pad(works.length, 2) }}</span>
              <button class="text-btn" :disabled="works.length < 2" @click="go(-1)">← 上一幅</button>
              <button class="text-btn" :disabled="works.length < 2" @click="go(1)">下一幅 →</button>
            </div>
            <button class="text-btn quiet" @click="removeCurrent">移出作品集</button>
            <p class="readout">{{ readout }}</p>
          </div>
        </aside>
      </template>
    </main>

    <!-- 占位：之后放“光的年轮” -->
    <section class="ribbon">
      <p class="ribbon-title">光的年轮 · 建设中</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import PageTopBar from '../components/PageTopBar.vue'
import { useColorMode } from '../composables/colorMode'
import { useMotion } from '../composables/motion'
import { usePhotosStore, type Photo } from '../stores/photos'
import { inPortfolio } from '../utils/portfolio'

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

const pad = (n: number, len: number) => String(n).padStart(len, '0')

// 有拍摄时区（如 "+08:00"）时按照片当地时间取日期，否则按本机时区
function formatDate(d?: string, offset?: string) {
  if (!d) return ''
  const date = new Date(d)
  if (isNaN(date.getTime())) return ''
  const m = offset?.match(/^([+-])(\d{2}):?(\d{2})$/)
  if (m) {
    const minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
    const t = new Date(date.getTime() + minutes * 60_000)
    return `${t.getUTCFullYear()}.${pad(t.getUTCMonth() + 1, 2)}.${pad(t.getUTCDate(), 2)}`
  }
  return `${date.getFullYear()}.${pad(date.getMonth() + 1, 2)}.${pad(date.getDate(), 2)}`
}

function formatShutter(v?: number | string) {
  if (v == null || v === '') return ''
  if (typeof v === 'string') return `${v}s`
  return v >= 1 ? `${v}s` : `1/${Math.round(1 / v)}s`
}

// 把一张照片整理成展签所需的文字
function describe(photo: Photo, catNo: string) {
  const exif = photo.exif
  const title = photo.locationName || photo.city || '无题'
  const place = photo.locationName ? photo.city : null
  const date = formatDate(photo.dateTaken, exif?.OffsetTimeOriginal || exif?.OffsetTime)
  const meta = [place, date].filter(Boolean).join(' · ')

  // 拍摄参数：缺失的字段直接跳过
  const params: string[] = []
  if (exif) {
    const focal = parseFloat(String(exif.FocalLength ?? ''))
    const line1 = [
      Number.isFinite(focal) ? `${Math.round(focal)}mm` : '',
      exif.FNumber ? `f/${exif.FNumber}` : '',
      formatShutter(exif.ExposureTime),
      exif.ISO ? `ISO ${exif.ISO}` : '',
    ].filter(Boolean).join(' · ')
    if (line1) params.push(line1)
    if (exif.Model) params.push(exif.Model)
    const lens = exif.LensModel || exif.LensMake
    if (lens) params.push(lens)
  }

  let palette: { hex: string; weight: number }[] = []
  if (photo.palette) {
    try {
      const arr = JSON.parse(photo.palette)
      if (Array.isArray(arr)) palette = arr.filter((c) => c && c.hex && c.weight > 0)
    } catch { /* 忽略损坏的调色板 */ }
  }
  return { photo, catNo, title, meta, params, palette }
}

type Work = ReturnType<typeof describe>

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

const work = computed<Work | null>(() => works.value[index.value] ?? null)

// ---- 照片切换 ----
// shown：画面和展签实际展示的作品，落后于 work——新图解码完成后才追上，文字与画面同步切换
const shown = ref<Work | null>(null)
const layers = ref<{ key: number; url: string }[]>([])
const morph = ref(false) // 画框尺寸是否带过渡（首次出现、低动效下不带）
const boxEl = ref<HTMLElement | null>(null)
const boxSize = reactive({ w: 0, h: 0 })
// 解码后得到的真实宽高比（已含 EXIF 旋转），优先于数据库里的宽高
const ratios = reactive(new Map<string, number>())

watch(boxEl, (el, _old, onCleanup) => {
  if (!el) return
  const ro = new ResizeObserver(() => {
    boxSize.w = el.clientWidth
    boxSize.h = el.clientHeight
  })
  ro.observe(el)
  onCleanup(() => ro.disconnect())
})

// 画框 = 当前照片比例按 contain 放进照片区的大小
const frameStyle = computed(() => {
  const p = shown.value?.photo
  const r = p ? ratios.get(p.id) || (p.width && p.height ? p.width / p.height : 0) : 0
  const { w, h } = boxSize
  if (!r || !w || !h) return { width: '100%', height: '100%' }
  const fw = w / h > r ? h * r : w
  const fh = w / h > r ? h : w / r
  // 尺寸对齐到设备像素，避免画框边缘落在半像素上留下残影
  const snap = (v: number) => {
    const d = window.devicePixelRatio || 1
    return Math.round(v * d) / d
  }
  return { width: `${snap(fw)}px`, height: `${snap(fh)}px` }
})

let layerSeq = 0
let showToken = 0 // 每次切换自增，过期的加载直接丢弃

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function loadDecoded(url: string) {
  const img = new Image()
  img.src = url
  return img.decode().then(() => img).catch(() => null)
}

function setLayer(w: Work, url: string, img: HTMLImageElement | null, animate: boolean) {
  if (img && img.naturalWidth && img.naturalHeight) ratios.set(w.photo.id, img.naturalWidth / img.naturalHeight)
  morph.value = animate && !isLow.value && shown.value !== null
  shown.value = w
  layers.value = [{ key: ++layerSeq, url }]
}

// 先让新图解码完成，再同时开始画框缩放、新旧交叉淡入和展签切换；旧图在此之前一直完整显示
async function show(w: Work | null) {
  const token = ++showToken
  if (!w) {
    shown.value = null
    layers.value = []
    return
  }
  // 同一幅作品（数据刷新）：只更新文字，不重新加载
  if (shown.value?.photo.id === w.photo.id) {
    shown.value = w
    return
  }
  const { originalUrl, thumbnailUrl } = w.photo
  const animate = shown.value !== null
  if (originalUrl) {
    const pending = loadDecoded(originalUrl)
    // 首次进入页面时缩略图通常已在缓存里，只给原图很短的时间，尽快让页面有内容可淡入
    let img = await Promise.race([pending, sleep(animate ? 250 : 80).then(() => undefined)])
    if (token !== showToken) return
    if (img === undefined && thumbnailUrl) {
      // 原图 250ms 内没好：先用缩略图顶上，原图好了再原位换上
      const thumb = await loadDecoded(thumbnailUrl)
      if (token !== showToken) return
      setLayer(w, thumbnailUrl, thumb, animate)
      img = await pending
      if (token !== showToken) return
      if (img) setLayer(w, originalUrl, img, false)
      return
    }
    if (img === undefined) {
      img = await pending
      if (token !== showToken) return
    }
    setLayer(w, originalUrl, img, animate)
  } else if (thumbnailUrl) {
    const thumb = await loadDecoded(thumbnailUrl)
    if (token !== showToken) return
    setLayer(w, thumbnailUrl, thumb, animate)
  } else {
    shown.value = w
    layers.value = []
  }
}

watch(work, (w) => show(w), { immediate: true })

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

// 预加载前后两幅的大图
const preloaded = new Set<string>()
function preload(w?: Work) {
  const url = w?.photo.originalUrl
  if (!url || preloaded.has(url)) return
  preloaded.add(url)
  new Image().src = url
}
watch([works, index], () => {
  const n = works.value.length
  if (!n) return
  preload(works.value[(index.value + 1) % n])
  preload(works.value[(index.value - 1 + n) % n])
}, { immediate: true })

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

// 入场淡入等首幅画面（或空状态）就绪再开始，避免淡入播完后照片才突然出现；超时兜底
const timedOut = ref(false)
let readyTimer = 0
const ready = computed(() => timedOut.value || shown.value !== null || (!work.value && !loading.value) || !!error.value)

onMounted(() => {
  // 照片列表已由其他页面加载过时直接复用，只刷新天数
  if (store.items.length === 0 && !store.loading) store.fetchAll()
  loadDays()
  readyTimer = window.setTimeout(() => { timedOut.value = true }, 1500)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  showToken++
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

.hero {
  box-sizing: border-box;
  height: 100vh;
  min-height: 560px;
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

/* 照片区：位置和大小由网格决定，切换时保持不变 */
.photo-box {
  position: relative;
  min-height: 0;
  cursor: pointer;
  contain: paint; /* 画框缩放的重绘限制在照片区内，不在外面留残影 */
}

/* 画框：居中，尺寸 = 当前照片比例的 contain；静止时与图片比例一致，不裁切 */
.frame {
  position: absolute;
  inset: 0;
  margin: auto;
  overflow: hidden;
}

.frame.morph {
  transition: width 0.45s cubic-bezier(0.2, 0.7, 0.2, 1), height 0.45s cubic-bezier(0.2, 0.7, 0.2, 1);
}

/* 缩放途中比例略有差异，cover 的轻微裁切产生“画面缩放成下一幅”的观感 */
.img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  user-select: none;
}

/* 作品切换：不交叉淡入，新图在过渡开始时直接替换旧图，避免新旧叠影；动感完全交给画框缩放 */

/* ---- 展签 ---- */
.label {
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 32px;
}

.catno {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.12em;
  color: var(--p-muted);
}

.work-title {
  margin: 14px 0 0;
  font-family: 'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', serif;
  font-size: 30px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0.02em;
  overflow-wrap: anywhere;
}

.work-meta {
  margin: 10px 0 0;
  font-size: 14px;
  color: var(--p-muted);
}

.rule {
  margin: 24px 0 16px;
  border: none;
  border-top: 1px solid var(--p-line);
}

.param {
  margin: 0 0 4px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
  overflow-wrap: anywhere;
}

.palette {
  display: flex;
  gap: 2px;
  height: 3px;
  margin-top: 24px;
  opacity: 0.75;
}

.palette span {
  min-width: 2px;
}

.lbl-enter-active {
  transition: opacity 0.35s ease, transform 0.35s ease;
}

.lbl-leave-active {
  transition: opacity 0.15s ease;
}

.lbl-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.lbl-leave-to {
  opacity: 0;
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

/* ---- 光的年轮（占位）---- */
.ribbon {
  box-sizing: border-box;
  min-height: 60vh;
  padding: 48px 5vw;
  border-top: 1px solid var(--p-line);
}

.ribbon-title {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.18em;
  color: var(--p-muted);
}

/* 窄屏：展签叠在照片下方 */
@media (max-width: 900px) {
  .hero {
    height: auto;
    min-height: 0;
    padding: 72px 20px 32px;
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
  }

  .photo-box {
    height: 68vh;
  }
}

/* 低动效：切换即时 */
:global(html[data-motion='low'] .portfolio-page .xf-enter-active),
:global(html[data-motion='low'] .portfolio-page .xf-leave-active),
:global(html[data-motion='low'] .portfolio-page .lbl-enter-active),
:global(html[data-motion='low'] .portfolio-page .lbl-leave-active),
:global(html[data-motion='low'] .portfolio-page .frame) {
  transition: none;
}
</style>
