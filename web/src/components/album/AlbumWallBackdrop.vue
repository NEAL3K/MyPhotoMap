<template>
  <!-- 相册墙背景：细密的缩略图胶片墙，各列慢速上下错向流动；上半部 UI 区与中间卡片区渐隐，两侧略显 -->
  <div v-if="columns.length" class="backdrop" aria-hidden="true">
    <div class="fade-y">
      <div ref="flowEl" class="flow">
        <div v-for="(col, ci) in columns" :key="ci" class="col" :style="col.style">
          <!-- 同一组排两遍，向上移动半个高度正好接上，循环无缝 -->
          <div class="track">
            <template v-for="rep in 2" :key="rep">
              <img v-for="(t, ti) in col.tiles" :key="`${rep}-${ti}`" class="tile" :src="t.url"
                :style="{ aspectRatio: t.ratio }" alt="" decoding="async" draggable="false"
                @load="onTileLoad" @error="onTileLoad" />
            </template>
          </div>
        </div>
      </div>
    </div>
    <div class="spot"></div>
  </div>
</template>

<script lang="ts">
// 模块级缓存：同一组相册再次进入相册墙时直接复用上次的排布，不重新抽样
interface Tile { url: string; ratio: number }
let cache: { sig: string; cols: Tile[][] } | null = null
</script>

<script setup lang="ts">
/**
 * 相册墙（L1）的背景。只用缩略图，绝不读原图；照片库没有照片时不渲染。
 *
 * 排布在进入相册墙、拿到相册和照片库后一次算定，之后固定不变：
 * - 从各本相册（含散页）的成员里均匀取样，成片优先，每本相册分到的张数尽量相同；不够再从全部照片里补；
 * - 取样和分列都只依赖照片 id 与拍摄时间，结果是确定的；照片库后续更新（扫描进度、新照片）不会引起重排；
 * - 同一张缩略图只出现在一列里；照片少时一列内部循环补足高度。
 * 只有相册集合（本数或张数）变化时，下次进入才会重新抽样。
 * 动画全部是 CSS（transform），没有 JS 循环；低动效时静止。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { fetchAlbums, fetchLoose, fetchMemberIds } from '../../utils/albumsApi'
import { inPortfolio } from '../../utils/portfolio'

const COLS = 18
const PER_COL = 9 // 每列不重复的张数（合计约 162 张缩略图）
const MIN_COL_H = 1600 // 一份内容至少这么高（含负偏移，1080p/1440p 循环时都不露底）
const COL_W = 92
const TILE_GAP = 10
const MAX_ALBUMS = 30 // 相册很多时只读前这么多本的成员

const store = usePhotosStore()
const cols = ref<Tile[][]>(cache?.cols ?? [])
const flowEl = ref<HTMLElement | null>(null)

// ---- 确定性的伪随机：同样的输入总得到同样的顺序 ----
function hash(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 从列表里按间隔均匀取 n 个
function spread<T>(list: T[], n: number): T[] {
  if (n <= 0 || !list.length) return []
  if (list.length <= n) return list.slice()
  const out: T[] = []
  for (let i = 0; i < n; i++) out.push(list[Math.floor(((i + 0.5) * list.length) / n)])
  return out
}

const byTime = (a: Photo, b: Photo) =>
  (a.dateTaken ?? '').localeCompare(b.dateTaken ?? '') || a.id.localeCompare(b.id)

// 一组照片里取 n 张：成片按时间均匀取，成片不够再用直出补
function pickFrom(list: Photo[], n: number): Photo[] {
  const edited = list.filter(inPortfolio).sort(byTime)
  if (edited.length >= n) return spread(edited, n)
  const rest = list.filter((p) => !inPortfolio(p)).sort(byTime)
  return [...edited, ...spread(rest, n - edited.length)]
}

function ratioOf(p: Photo): number {
  const r = p.aspectRatio || (p.width && p.height ? p.width / p.height : 1.5)
  return Math.min(1.6, Math.max(0.7, r))
}

function build(buckets: string[][], sig: string): Tile[][] {
  const byId = new Map(store.items.filter((p) => p.thumbnailUrl).map((p) => [p.id, p]))
  if (!byId.size) return []
  const total = COLS * PER_COL
  const lists = buckets.map((ids) => ids.map((id) => byId.get(id)).filter((p): p is Photo => !!p))

  // 每本相册分到的张数：轮流加一，张数不够的相册分完为止
  const quota = lists.map(() => 0)
  for (let given = 0, progressed = true; given < total && progressed;) {
    progressed = false
    for (let i = 0; i < lists.length && given < total; i++) {
      if (quota[i] < lists[i].length) {
        quota[i]++
        given++
        progressed = true
      }
    }
  }

  const chosen: Photo[] = []
  const seen = new Set<string>()
  const take = (p: Photo) => {
    if (seen.has(p.id) || chosen.length >= total) return
    seen.add(p.id)
    chosen.push(p)
  }
  lists.forEach((l, i) => pickFrom(l, quota[i]).forEach(take))
  // 相册不够（或照片同属几本相册被去重）：从全部照片里补
  if (chosen.length < total) {
    pickFrom([...byId.values()].filter((p) => !seen.has(p.id)), total - chosen.length).forEach(take)
  }

  // 确定性洗牌后依次发到各列，相邻的连拍不会扎堆在同一列
  const rand = rng(hash(sig))
  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[chosen[i], chosen[j]] = [chosen[j], chosen[i]]
  }
  const out: Tile[][] = Array.from({ length: COLS }, () => [])
  chosen.forEach((p, i) => out[i % COLS].push({ url: p.thumbnailUrl!, ratio: ratioOf(p) }))

  // 列内循环补足高度（只在本列内部重复，不和别的列重复）
  return out.filter((c) => c.length).map((c) => {
    const tiles = c.slice()
    let h = tiles.reduce((s, t) => s + COL_W / t.ratio + TILE_GAP, 0)
    for (let k = 0; h < MIN_COL_H; k++) {
      const t = c[k % c.length]
      tiles.push(t)
      h += COL_W / t.ratio + TILE_GAP
    }
    return tiles
  })
}

let alive = true
let stopWatch: (() => void) | null = null
onUnmounted(() => {
  alive = false
  stopWatch?.()
  stopWatch = null
})

onMounted(async () => {
  // 相册集合：有照片的相册 id 与张数，加上散页张数
  let albums: { id: number; photoCount: number }[] = []
  let looseCount = 0
  try {
    const [a, l] = await Promise.all([fetchAlbums(), fetchLoose()])
    albums = a.filter((x) => x.photoCount > 0).sort((x, y) => x.id - y.id)
    looseCount = l.photoCount
  } catch {
    // 读不到相册就只从照片库取样
  }
  if (!alive) return
  const sig = albums.map((a) => `${a.id}:${a.photoCount}`).join(',') + `|loose:${looseCount}`
  if (cache?.sig === sig) {
    cols.value = cache.cols
    return
  }

  const targets: (number | 'loose')[] = albums.slice(0, MAX_ALBUMS).map((a) => a.id)
  if (looseCount > 0) targets.push('loose')
  const buckets = await Promise.all(targets.map((t) => fetchMemberIds(t).catch(() => [] as string[])))
  if (!alive) return

  // 照片库还没读到时等第一次读完，只算这一次
  const compute = () => {
    const built = build(buckets, sig)
    if (!built.length) return false
    cache = { sig, cols: built }
    cols.value = built
    return true
  }
  if (!compute()) {
    stopWatch = watch(() => store.items.length, () => {
      if (!alive || compute()) {
        stopWatch?.()
        stopWatch = null
      }
    })
  }
})

// 每列一圈的时长（秒）与起始错位：相邻列方向相反、速度不同，都由列号确定
const columns = computed(() => cols.value.map((tiles, ci) => {
  const r = rng(ci * 7919 + 17)
  return {
    tiles,
    style: {
      animationDuration: `${Math.round(70 + r() * 40)}s`,
      animationDelay: `${-Math.round(r() * 60)}s`,
      animationDirection: ci % 2 ? 'reverse' : 'normal',
      marginTop: `${-Math.round(r() * 160)}px`,
    },
  }
}))

// 缩略图解码完成再淡入，不出现灰块或半张图
function revealTile(img: HTMLImageElement) {
  if (img.classList.contains('ready')) return
  const show = () => img.classList.add('ready')
  if (img.decode) img.decode().then(show, show)
  else show()
}
function onTileLoad(e: Event) {
  revealTile(e.target as HTMLImageElement)
}
// 兜底：复用缓存回到相册墙时，已就绪的缓存图确保淡入显示
watch(columns, () => {
  const el = flowEl.value
  if (!el) return
  for (const img of el.querySelectorAll<HTMLImageElement>('img.tile')) {
    if (img.complete) revealTile(img)
  }
}, { flush: 'post', immediate: true })
</script>

<style scoped>
.backdrop {
  /* 夜间：低浓度，偏暗、去饱和，和暖色射灯和谐不抢眼 */
  --bd-opacity: 0.14;
  --bd-filter: blur(1px) saturate(0.65) brightness(0.8) contrast(0.88);
  --bd-spot: rgba(214, 162, 84, 0.065);

  position: fixed;
  inset: 0;
  z-index: -1; /* 外壳是独立层叠上下文：画在外壳底色之上、页面内容之下 */
  overflow: hidden;
  pointer-events: none;
  animation: bd-in 1.2s ease-out both;
}

html:not(.dark) .backdrop {
  --bd-opacity: 0.12;
  --bd-filter: blur(1px) saturate(0.72) contrast(0.86);
  --bd-spot: rgba(214, 170, 96, 0.09);
}

@keyframes bd-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

/* 纵向：导航与标题区（上部约四分之一）完全隐去，往下渐显，最底部再收一点 */
.fade-y {
  position: absolute;
  inset: 0;
  opacity: var(--bd-opacity);
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, transparent 12%, rgba(0, 0, 0, 0.4) 22%, #000 34%, #000 82%, rgba(0, 0, 0, 0.5) 100%);
  mask-image: linear-gradient(to bottom, transparent 0%, transparent 12%, rgba(0, 0, 0, 0.4) 22%, #000 34%, #000 82%, rgba(0, 0, 0, 0.5) 100%);
}

/* 横向：两侧留白带柔和隐现，中间卡片与文字所在区域压到很淡，相纸卡片才是视觉主角 */
.flow {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: calc(18 * 92px + 17 * 10px);
  margin-left: calc((18 * 92px + 17 * 10px) / -2);
  display: grid;
  grid-template-columns: repeat(18, 92px);
  gap: 10px;
  -webkit-mask-image: linear-gradient(to right, transparent 0%, rgba(0, 0, 0, 0.85) 8%, rgba(0, 0, 0, 0.28) 22%, rgba(0, 0, 0, 0.22) 50%, rgba(0, 0, 0, 0.28) 78%, rgba(0, 0, 0, 0.85) 92%, transparent 100%);
  mask-image: linear-gradient(to right, transparent 0%, rgba(0, 0, 0, 0.85) 8%, rgba(0, 0, 0, 0.28) 22%, rgba(0, 0, 0, 0.22) 50%, rgba(0, 0, 0, 0.28) 78%, rgba(0, 0, 0, 0.85) 92%, transparent 100%);
}

.col {
  min-width: 0;
  /* 滤镜放在移动的这一层上，由合成器直接处理，不会每帧重绘 */
  filter: var(--bd-filter);
  animation-name: bd-flow;
  animation-timing-function: linear;
  animation-iteration-count: infinite;
  will-change: transform;
}

@keyframes bd-flow {
  from { transform: translate3d(0, 0, 0); }
  to { transform: translate3d(0, -50%, 0); }
}

.track {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tile {
  display: block;
  width: 100%;
  object-fit: cover;
  border-radius: 2px;
  user-select: none;
  opacity: 0;
  transition: opacity 0.8s ease;
}

.tile.ready {
  opacity: 1;
}

/* 画廊顶射灯：顶部中央一束很淡的暖光，落在标题区上方 */
.spot {
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse 48% 38% at 50% -6%, var(--bd-spot), transparent 75%);
}

/* 低动效：静止的渐隐背景 */
html[data-motion='low'] .backdrop,
html[data-motion='low'] .col {
  animation: none;
}

html[data-motion='low'] .tile {
  transition: none;
}
</style>
