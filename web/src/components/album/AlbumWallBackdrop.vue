<template>
  <!-- 相册墙背景：几列缩略图慢速上下错向流动，上半部 UI 区渐隐消失，顶部一盏暖金射灯 -->
  <div v-if="columns.length" class="backdrop" aria-hidden="true">
    <div class="flow">
      <div v-for="(col, ci) in columns" :key="ci" class="col" :style="col.style">
        <!-- 同一组排两遍，向上移动半个高度正好接上，循环无缝 -->
        <div class="track">
          <template v-for="rep in 2" :key="rep">
            <img v-for="(t, ti) in col.tiles" :key="`${rep}-${ti}`" class="tile" :src="t.url"
              :style="{ aspectRatio: t.ratio }" alt="" decoding="async" draggable="false" />
          </template>
        </div>
      </div>
    </div>
    <div class="spot"></div>
    <div class="edges"></div>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册墙（L1）的背景走马灯。只用缩略图，绝不读原图；照片库没有照片时不渲染。
 * 取样：先从各本相册的预览照片里轮流各取一张（每本相册机会均等），不够再从全部成片里按时间均匀补，
 * 还不够用其余照片补，凑满 TOTAL 张。动画全部是 CSS（transform），没有 JS 循环；低动效时静止。
 */
import { computed, onMounted, ref } from 'vue'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { fetchAlbums } from '../../utils/albumsApi'
import { inPortfolio } from '../../utils/portfolio'

const TOTAL = 24
const COLS = 5
// 每列一圈的时长（秒）与起始错位：相邻列方向相反、速度不同
const DURATIONS = [56, 47, 63, 51, 59]
const OFFSETS = [-12, -31, -5, -44, -22] // 动画起点（负延迟，秒），让各列一开始就错开

const store = usePhotosStore()
const albumPicks = ref<string[][]>([]) // 每本相册的预览照片 id（第一张是封面）

onMounted(async () => {
  try {
    const albums = await fetchAlbums()
    albumPicks.value = albums.filter((a) => a.photoCount > 0).map((a) => a.previewPhotoIds)
  } catch {
    // 读不到相册就只从照片库取样
  }
})

// 从列表里按间隔均匀取 n 个
function spread<T>(list: T[], n: number): T[] {
  if (n <= 0 || !list.length) return []
  if (list.length <= n) return list.slice()
  const out: T[] = []
  for (let i = 0; i < n; i++) out.push(list[Math.floor(((i + 0.5) * list.length) / n)])
  return out
}

const picks = computed<Photo[]>(() => {
  const withThumb = store.items.filter((p) => p.thumbnailUrl)
  if (!withThumb.length) return []
  const byId = new Map(withThumb.map((p) => [p.id, p]))
  const chosen: Photo[] = []
  const seen = new Set<string>()
  const take = (p?: Photo) => {
    if (!p || seen.has(p.id) || chosen.length >= TOTAL) return
    seen.add(p.id)
    chosen.push(p)
  }

  // 1. 各相册轮流取：第一轮每本取封面，第二轮取第二张……
  const lists = albumPicks.value.map((ids) => ids.map((id) => byId.get(id)).filter((p): p is Photo => !!p))
  for (let round = 0; chosen.length < TOTAL && lists.some((l) => l.length > round); round++) {
    for (const l of lists) take(l[round])
  }
  // 2. 成片按时间均匀补；3. 其余照片补
  const byTime = (a: Photo, b: Photo) => (a.dateTaken ?? '').localeCompare(b.dateTaken ?? '')
  const edited = withThumb.filter((p) => inPortfolio(p) && !seen.has(p.id)).sort(byTime)
  spread(edited, TOTAL - chosen.length).forEach(take)
  const rest = withThumb.filter((p) => !seen.has(p.id)).sort(byTime)
  spread(rest, TOTAL - chosen.length).forEach(take)
  return chosen
})

// 照片太宽太窄都截到一个范围，列里高低错落但不至于出现细条
function ratioOf(p: Photo): number {
  const r = p.aspectRatio || (p.width && p.height ? p.width / p.height : 1.5)
  return Math.min(1.6, Math.max(0.68, r))
}

const columns = computed(() => {
  const list = picks.value
  if (!list.length) return []
  const cols: { url: string; ratio: number }[][] = Array.from({ length: COLS }, () => [])
  // 照片少时循环使用，保证每列至少 6 张，一圈的高度超过一屏
  const need = Math.max(list.length, COLS * 6)
  for (let i = 0; i < need; i++) {
    const p = list[i % list.length]
    cols[i % COLS].push({ url: p.thumbnailUrl!, ratio: ratioOf(p) })
  }
  return cols.map((tiles, ci) => ({
    tiles,
    style: {
      animationDuration: `${DURATIONS[ci]}s`,
      animationDelay: `${OFFSETS[ci]}s`,
      animationDirection: ci % 2 ? 'reverse' : 'normal',
    },
  }))
})
</script>

<style scoped>
.backdrop {
  /* 夜间浓度 */
  --bd-opacity: 0.29;
  --bd-spot: rgba(232, 178, 82, 0.2);
  --bd-spot-core: rgba(255, 214, 140, 0.1);

  position: fixed;
  inset: 0;
  z-index: -1; /* 外壳是独立层叠上下文：画在外壳底色之上、页面内容之下 */
  overflow: hidden;
  pointer-events: none;
  animation: bd-in 1.2s ease-out both;
}

/* 日间更淡 */
html:not(.dark) .backdrop {
  --bd-opacity: 0.21;
  --bd-spot: rgba(214, 160, 70, 0.16);
  --bd-spot-core: rgba(255, 236, 200, 0.35);
}

@keyframes bd-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

/* 走马灯本体：上半部 UI 区（导航 + 标题行）平滑渐隐，最下沿也收一点 */
.flow {
  position: absolute;
  inset: 0 -2vw;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 18px;
  opacity: var(--bd-opacity);
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, transparent 9%, rgba(0, 0, 0, 0.35) 17%, #000 26%, #000 84%, rgba(0, 0, 0, 0.45) 100%);
  mask-image: linear-gradient(to bottom, transparent 0%, transparent 9%, rgba(0, 0, 0, 0.35) 17%, #000 26%, #000 84%, rgba(0, 0, 0, 0.45) 100%);
}

.col {
  min-width: 0;
  /* 滤镜放在移动的这一层上，由合成器直接处理，不会每帧重绘 */
  filter: blur(1.5px) saturate(0.85);
  animation-name: bd-flow;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
  will-change: transform;
}

/* 各列起点高低错开 */
.col:nth-child(2) { margin-top: -120px; }
.col:nth-child(3) { margin-top: -40px; }
.col:nth-child(4) { margin-top: -180px; }
.col:nth-child(5) { margin-top: -80px; }

@keyframes bd-flow {
  from { transform: translate3d(0, 0, 0); }
  to { transform: translate3d(0, -50%, 0); }
}

.track {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.tile {
  display: block;
  width: 100%;
  object-fit: cover;
  border-radius: 2px;
  user-select: none;
}

/* 画廊顶射灯：顶部中央一束暖金光晕 */
.spot {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(ellipse 34% 26% at 50% 0%, var(--bd-spot-core), transparent 70%),
    radial-gradient(ellipse 62% 58% at 50% -8%, var(--bd-spot), transparent 72%);
}

/* 上下压边：顶部压回底色保证导航与标题清晰，底部轻轻收暗 */
.edges {
  position: absolute;
  inset: 0;
  background: linear-gradient(to bottom,
      color-mix(in srgb, var(--p-bg) 70%, transparent) 0%,
      transparent 24%,
      transparent 78%,
      color-mix(in srgb, var(--p-bg) 75%, transparent) 100%);
}

/* 窄屏少几列 */
@media (max-width: 1100px) {
  .flow { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .col:nth-child(5) { display: none; }
}

@media (max-width: 700px) {
  .flow { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .col:nth-child(4) { display: none; }
}

/* 低动效：静止的渐隐背景 */
html[data-motion='low'] .backdrop,
html[data-motion='low'] .col {
  animation: none;
}
</style>
