<template>
  <!-- 相册墙背景：细密的缩略图胶片墙，各列慢速上下错向流动；默认严格居中对称，支持右下角实时调参 -->
  <div v-if="columns.length" class="backdrop" :style="backdropStyle" aria-hidden="true">
    <div class="fade-y">
      <div class="stage">
        <div ref="flowEl" class="flow">
          <div v-for="(col, ci) in columns" :key="ci" class="col" :style="col.style">
            <!-- 同一组排两遍，向上移动半个高度正好接上，循环无缝 -->
            <div class="track">
              <template v-for="rep in 2" :key="rep">
                <img v-for="(t, ti) in col.tiles" :key="`${rep}-${ti}`" class="tile" :src="t.url"
                  :style="{ '--r': t.ratio }" alt="" decoding="async" draggable="false"
                  @load="onTileLoad" @error="onTileLoad" />
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="spot"></div>
  </div>

  <!-- 实时背景参数配置条：位于 .backdrop 外层，可正常点击交互，继承相册外壳配色 -->
  <div v-if="columns.length" class="tuner" :class="{ open: panelOpen }">
    <div v-if="panelOpen" id="backdrop-tuner-panel" class="tuner-panel" role="region" :aria-label="ui('背景走马灯参数配置')">
      <div class="tuner-head">
        <span class="tuner-title">{{ ui('背景走马灯 · {0}', modeLabel) }}</span>
        <span v-if="dirty" class="tuner-dirty">{{ ui('未保存') }}</span>
        <button type="button" class="tuner-close" :aria-label="ui('收起背景参数面板')" @click="panelOpen = false">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>

      <div class="tuner-body">
        <label class="tuner-row">
          <span class="tuner-label">{{ ui('水平位置') }}</span>
          <input v-model.number="tuning.offsetX" class="tuner-range" type="range"
            :min="BOUNDS.offsetX.min" :max="BOUNDS.offsetX.max" :step="BOUNDS.offsetX.step" :aria-label="ui('水平位置')" />
          <span class="tuner-val">{{ tuning.offsetX > 0 ? `+${tuning.offsetX}` : tuning.offsetX }}%</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('显示宽度') }}</span>
          <input v-model.number="tuning.areaWidth" class="tuner-range" type="range"
            :min="BOUNDS.areaWidth.min" :max="BOUNDS.areaWidth.max" :step="BOUNDS.areaWidth.step" :aria-label="ui('显示宽度')" />
          <span class="tuner-val">{{ tuning.areaWidth }}%</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('列数') }}</span>
          <input v-model.number="tuning.cols" class="tuner-range" type="range"
            :min="BOUNDS.cols.min" :max="BOUNDS.cols.max" :step="BOUNDS.cols.step" :aria-label="ui('列数')" />
          <span class="tuner-val">{{ tuning.cols }}</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('每列宽度') }}</span>
          <input v-model.number="tuning.colWidth" class="tuner-range" type="range"
            :min="BOUNDS.colWidth.min" :max="BOUNDS.colWidth.max" :step="BOUNDS.colWidth.step" :aria-label="ui('每列宽度')" />
          <span class="tuner-val">{{ tuning.colWidth }}px</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('图片高度') }}</span>
          <input v-model.number="tuning.heightScale" class="tuner-range" type="range"
            :min="BOUNDS.heightScale.min" :max="BOUNDS.heightScale.max" :step="BOUNDS.heightScale.step" :aria-label="ui('图片高度')" />
          <span class="tuner-val">{{ tuning.heightScale.toFixed(2) }}x</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('背景模糊') }}</span>
          <input v-model.number="tuning.blur" class="tuner-range" type="range"
            :min="BOUNDS.blur.min" :max="BOUNDS.blur.max" :step="BOUNDS.blur.step" :aria-label="ui('背景模糊')" />
          <span class="tuner-val">{{ tuning.blur }}px</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('不透明度') }}</span>
          <input v-model.number="tuning.opacity" class="tuner-range" type="range"
            :min="BOUNDS.opacity.min" :max="BOUNDS.opacity.max" :step="BOUNDS.opacity.step" :aria-label="ui('不透明度')" />
          <span class="tuner-val">{{ tuning.opacity.toFixed(2) }}</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('亮度') }}</span>
          <input v-model.number="tuning.brightness" class="tuner-range" type="range"
            :min="BOUNDS.brightness.min" :max="BOUNDS.brightness.max" :step="BOUNDS.brightness.step" :aria-label="ui('亮度')" />
          <span class="tuner-val">{{ tuning.brightness.toFixed(2) }}x</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('中间浓度') }}</span>
          <input v-model.number="tuning.midDensity" class="tuner-range" type="range"
            :min="BOUNDS.midDensity.min" :max="BOUNDS.midDensity.max" :step="BOUNDS.midDensity.step" :aria-label="ui('中间浓度')" />
          <span class="tuner-val">{{ tuning.midDensity.toFixed(2) }}</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('顶部渐隐高度') }}</span>
          <input v-model.number="tuning.topFade" class="tuner-range" type="range"
            :min="BOUNDS.topFade.min" :max="BOUNDS.topFade.max" :step="BOUNDS.topFade.step" :aria-label="ui('顶部渐隐高度')" />
          <span class="tuner-val">{{ tuning.topFade }}%</span>
        </label>

        <label class="tuner-row">
          <span class="tuner-label">{{ ui('四周渐隐') }}</span>
          <input v-model.number="tuning.edgeFade" class="tuner-range" type="range"
            :min="BOUNDS.edgeFade.min" :max="BOUNDS.edgeFade.max" :step="BOUNDS.edgeFade.step" :aria-label="ui('四周渐隐')" />
          <span class="tuner-val">{{ tuning.edgeFade.toFixed(2) }}</span>
        </label>
      </div>

      <p v-if="saveError" class="tuner-error" role="alert">{{ saveError }}</p>

      <div class="tuner-foot">
        <button type="button" class="tuner-btn" :class="{ primary: dirty }" :disabled="!dirty || saving"
          :aria-label="ui('保存{0}背景参数', modeLabel)"
          v-tooltip="dirty ? ui('保存{0}参数：所有浏览器和设备都会使用这套', modeLabel) : ''"
          @click="saveParams">
          {{ saving ? ui('保存中…') : dirty ? ui('保存') : ui('已保存') }}
        </button>
        <button type="button" class="tuner-btn" :disabled="!dirty || saving" v-tooltip="dirty ? ui('撤销未保存的改动，回到{0}上次保存的值', modeLabel) : ''"
          @click="resetTuning">{{ ui('重置') }}</button>
      </div>
    </div>

    <button type="button" class="tuner-trigger" :aria-expanded="panelOpen" aria-controls="backdrop-tuner-panel"
      :aria-label="ui('调整背景走马灯参数')" @click="panelOpen = !panelOpen">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M3 6h14M3 10h14M3 14h14" />
        <circle cx="7" cy="6" r="1.8" />
        <circle cx="13" cy="10" r="1.8" />
        <circle cx="9" cy="14" r="1.8" />
      </svg>
      <span>{{ ui('背景调参') }}</span>
    </button>
  </div>
</template>

<script lang="ts">
// 模块级缓存：同一组相册与列数再次进入相册墙时直接复用基础分列，不重新抽样
interface Tile { url: string; ratio: number }
let cache: { sig: string; baseCols: Tile[][] } | null = null
</script>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { takenMs } from '../../utils/localDay'
/**
 * 相册墙（L1）的背景。只用缩略图，绝不读原图；照片库没有照片时不渲染。
 *
 * 排布在进入相册墙、拿到相册和照片库后一次算定，之后固定不变：
 * - 从各本相册（含散页）的成员里均匀取样，成片优先，每本相册分到的张数尽量相同；不够再从全部照片里补；
 * - 取样和分列只依赖照片 id、拍摄时间与列数，结果确定；照片库后续更新不会引起重排；
 * - 同一张缩略图只出现在一列里；各列以 flex 严格居中排布，调列宽/高度/模糊/位置/透明度只改 CSS 变量不换图。
 * 动画全部是 CSS（transform），没有 JS 循环；低动效时静止。
 */
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { useColorMode } from '../../composables/colorMode'
import {
  fetchAlbums, fetchBackdropTuning, fetchLoose, fetchMemberIds, saveBackdropTuning,
  type BackdropMode as Mode, type BackdropTuning as Tuning,
} from '../../utils/albumsApi'

// 浏览器里旧版本存过的参数：数据库里还没有保存值时作为面板初始值载入，保存成功后删除
const LOCAL_KEY_V2 = 'album-backdrop-tuning-v2'
const LOCAL_KEY_LEGACY = 'album-backdrop-tuning' // 更早的不分日夜的单套参数
const PER_COL = 8 // 每列不重复的张数
const TILE_GAP = 10
const MAX_ALBUMS = 30 // 相册很多时只读前这么多本的成员

// 滑块范围与持久化校验共用同一份常量，保证边界一致
const BOUNDS = {
  offsetX: { min: -80, max: 80, step: 1 },
  areaWidth: { min: 15, max: 160, step: 1 },
  cols: { min: 2, max: 48, step: 1 },
  colWidth: { min: 28, max: 420, step: 2 },
  heightScale: { min: 0.3, max: 3.5, step: 0.05 },
  blur: { min: 0, max: 30, step: 0.5 },
  opacity: { min: 0, max: 1, step: 0.02 },
  brightness: { min: 0.4, max: 1.8, step: 0.05 },
  midDensity: { min: 0, max: 1, step: 0.02 },
  topFade: { min: 0, max: 60, step: 1 },
  edgeFade: { min: 0, max: 1, step: 0.02 },
} as const

type TuningSet = Record<Mode, Tuning>

// 日夜各一套完整的出厂默认值；数据库里保存过参数时以保存的为准
const DEFAULTS: TuningSet = {
  dark: {
    offsetX: 0,
    areaWidth: 100,
    cols: 18,
    colWidth: 124,
    heightScale: 1,
    blur: 3,
    opacity: 0.2,
    brightness: 1,
    midDensity: 0.7,
    topFade: 20,
    edgeFade: 0,
  },
  light: {
    offsetX: 0,
    areaWidth: 100,
    cols: 18,
    colWidth: 124,
    heightScale: 1,
    blur: 3,
    opacity: 0.3,
    brightness: 1,
    midDensity: 0.7,
    topFade: 20,
    edgeFade: 0,
  },
}

const TUNING_FIELDS = Object.keys(DEFAULTS.dark) as (keyof Tuning)[]

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const numOr = (v: unknown, fallback: number, b: { min: number; max: number }) =>
  typeof v === 'number' && Number.isFinite(v) ? clamp(v, b.min, b.max) : fallback

// 校验一套参数：缺失或非法的字段用该模式的默认值（旧版的 opacity: null 也走这里）
function parseTuning(raw: unknown, mode: Mode): Tuning {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Tuning, unknown>>
  const d = DEFAULTS[mode]
  return {
    offsetX: numOr(p.offsetX, d.offsetX, BOUNDS.offsetX),
    areaWidth: numOr(p.areaWidth, d.areaWidth, BOUNDS.areaWidth),
    cols: Math.round(numOr(p.cols, d.cols, BOUNDS.cols)),
    colWidth: numOr(p.colWidth, d.colWidth, BOUNDS.colWidth),
    heightScale: numOr(p.heightScale, d.heightScale, BOUNDS.heightScale),
    blur: numOr(p.blur, d.blur, BOUNDS.blur),
    opacity: numOr(p.opacity, d.opacity, BOUNDS.opacity),
    brightness: numOr(p.brightness, d.brightness, BOUNDS.brightness),
    midDensity: numOr(p.midDensity, d.midDensity, BOUNDS.midDensity),
    topFade: numOr(p.topFade, d.topFade, BOUNDS.topFade),
    edgeFade: numOr(p.edgeFade, d.edgeFade, BOUNDS.edgeFade),
  }
}

const sameTuning = (a: Tuning, b: Tuning) => TUNING_FIELDS.every((k) => a[k] === b[k])

/** 浏览器里旧版本存过的参数（只读，不写不删）；两个键都没有返回 null */
function readLocalTuning(): TuningSet | null {
  try {
    const v2 = localStorage.getItem(LOCAL_KEY_V2)
    if (v2) {
      const p = JSON.parse(v2) as Partial<Record<Mode, unknown>> | null
      return { dark: parseTuning(p?.dark, 'dark'), light: parseTuning(p?.light, 'light') }
    }
    const legacy = localStorage.getItem(LOCAL_KEY_LEGACY)
    if (legacy) {
      // 更早的版本只有一套：日夜都沿用它
      const old = JSON.parse(legacy) as unknown
      return { dark: parseTuning(old, 'dark'), light: parseTuning(old, 'light') }
    }
  } catch { /* 本地存储不可用或内容损坏就当没有 */ }
  return null
}

function clearLocalTuning() {
  try {
    localStorage.removeItem(LOCAL_KEY_V2)
    localStorage.removeItem(LOCAL_KEY_LEGACY)
  } catch { /* 忽略 */ }
}

const store = usePhotosStore()
const { value: colorMode } = useColorMode()
// tunings：面板正在编辑的值（拖动即实时预览）；saved：数据库里保存的值，没保存过的模式为 null
const tunings = reactive<TuningSet>({ dark: { ...DEFAULTS.dark }, light: { ...DEFAULTS.light } })
const saved = reactive<Record<Mode, Tuning | null>>({ dark: null, light: null })
// 面板与背景只作用于当前日夜模式的那一套
const tuning = computed(() => tunings[colorMode.value])
const modeLabel = computed(() => (colorMode.value === 'dark' ? ui('夜间') : ui('日间')))
// 重置与"是否有改动"的基准：上次保存的值，没保存过就是出厂默认值
const baseline = computed(() => saved[colorMode.value] ?? DEFAULTS[colorMode.value])
const dirty = computed(() => !sameTuning(tuning.value, baseline.value))
const panelOpen = ref(false)
const saving = ref(false)
const saveError = ref('')

// 改动后清掉上一次的保存失败提示
watch(tunings, () => { saveError.value = '' }, { deep: true })

/** 启动时读数据库里保存的参数；读不到（接口失败、没保存过）就用出厂默认值，不打断页面 */
async function loadSavedTuning() {
  let remote: Awaited<ReturnType<typeof fetchBackdropTuning>> = null
  try {
    remote = await fetchBackdropTuning()
  } catch { /* 接口不可用：用出厂默认值 */ }
  const local = readLocalTuning()
  for (const mode of ['dark', 'light'] as const) {
    const r = remote?.[mode] ? parseTuning(remote[mode], mode) : null
    saved[mode] = r
    // 数据库没有这个模式的值时，用浏览器里旧版本存的作为初始值（算未保存，不自动写库）
    const initial = r ?? local?.[mode]
    if (initial && sameTuning(tunings[mode], DEFAULTS[mode])) Object.assign(tunings[mode], initial)
  }
}

async function saveParams() {
  if (!dirty.value || saving.value) return
  const mode = colorMode.value
  const sent = { ...tunings[mode] }
  saving.value = true
  saveError.value = ''
  try {
    const all = await saveBackdropTuning(mode, sent)
    saved[mode] = all[mode] ? parseTuning(all[mode], mode) : sent
    clearLocalTuning()
  } catch (e) {
    saveError.value = ui('保存失败：{0}。改动未丢失，可重新保存。', e instanceof Error ? e.message : ui('未知错误'))
  } finally {
    saving.value = false
  }
}

function resetTuning() {
  Object.assign(tuning.value, baseline.value)
}

// ---- 走马灯基础分列：只依赖相册集合签名与列数 ----
const flowEl = ref<HTMLElement | null>(null)
const baseCols = ref<Tile[][]>([])
const viewportH = ref(typeof window !== 'undefined' ? window.innerHeight : 1080)

let loadedAlbumSig = ''
let loadedBuckets: string[][] = []
let dataReady = false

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
  (takenMs(a) ?? -Infinity) - (takenMs(b) ?? -Infinity) || a.id.localeCompare(b.id)

// 一组照片里取 n 张：成片按时间均匀取，成片不够再用直出补
function pickFrom(list: Photo[], n: number): Photo[] {
  const edited = list.filter((p) => p.isFinal === 1).sort(byTime)
  if (edited.length >= n) return spread(edited, n)
  const rest = list.filter((p) => p.isFinal !== 1).sort(byTime)
  return [...edited, ...spread(rest, n - edited.length)]
}

function ratioOf(p: Photo): number {
  const r = p.aspectRatio || (p.width && p.height ? p.width / p.height : 1.5)
  return Math.min(1.6, Math.max(0.7, r))
}

function buildBase(buckets: string[][], sig: string, colCount: number): Tile[][] {
  const byId = new Map(store.items.filter((p) => p.thumbnailUrl).map((p) => [p.id, p]))
  if (!byId.size) return []
  const total = colCount * PER_COL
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
  const out: Tile[][] = Array.from({ length: colCount }, () => [])
  chosen.forEach((p, i) => out[i % colCount].push({ url: p.thumbnailUrl!, ratio: ratioOf(p) }))
  return out.filter((c) => c.length)
}

function cacheKeyFor(albumSig: string, colCount: number): string {
  return `v2|cols:${colCount}|${albumSig}`
}

function recomputeCols(colCount: number): boolean {
  const key = cacheKeyFor(loadedAlbumSig, colCount)
  if (cache?.sig === key) {
    baseCols.value = cache.baseCols
    return true
  }
  const built = buildBase(loadedBuckets, key, colCount)
  if (!built.length) return false
  cache = { sig: key, baseCols: built }
  baseCols.value = built
  return true
}

// 背景里有照片库已经没有的照片（图库被移除、数据库重置）：重新排，免得留下读不出的图
function dropStale() {
  const urls = new Set(store.items.map((p) => p.thumbnailUrl))
  if (baseCols.value.every((col) => col.every((t) => urls.has(t.url)))) return
  cache = null
  if (!recomputeCols(tuning.value.cols)) baseCols.value = []
}

watch(() => store.version, () => {
  if (dataReady) dropStale()
})

// 仅在用户主动调整列数时重新按确定性算法分列
watch(() => tuning.value.cols, (n) => {
  if (!dataReady) return
  recomputeCols(n)
})

let alive = true
let stopWatch: (() => void) | null = null
const onResize = () => { viewportH.value = window.innerHeight }

onUnmounted(() => {
  alive = false
  stopWatch?.()
  stopWatch = null
  window.removeEventListener('resize', onResize)
})

onMounted(async () => {
  window.addEventListener('resize', onResize, { passive: true })

  // 已保存的背景参数与相册集合一起读：排布依赖列数，等参数读完再算，避免先按出厂默认值排一遍
  const tuningLoaded = loadSavedTuning()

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
  await tuningLoaded
  if (!alive) return
  loadedAlbumSig = albums.map((a) => `${a.id}:${a.photoCount}`).join(',') + `|loose:${looseCount}`

  // 先尝试命中同一相册集合且列数一致的缓存，避免不必要的成员接口请求
  const initKey = cacheKeyFor(loadedAlbumSig, tuning.value.cols)
  if (cache?.sig === initKey) {
    baseCols.value = cache.baseCols
  }

  const targets: (number | 'loose')[] = albums.slice(0, MAX_ALBUMS).map((a) => a.id)
  if (looseCount > 0) targets.push('loose')
  loadedBuckets = await Promise.all(targets.map((t) => fetchMemberIds(t).catch(() => [] as string[])))
  if (!alive) return
  dataReady = true
  if (store.version) dropStale() // 用了上次缓存的排布时，照片可能已经变了

  // 照片库还没读到时等第一次读完，只算这一次
  if (!recomputeCols(tuning.value.cols)) {
    stopWatch = watch(() => store.items.length, () => {
      if (!alive || recomputeCols(tuning.value.cols)) {
        stopWatch?.()
        stopWatch = null
      }
    })
  }
})

// 列动画样式只由列号确定，缓存起来避免调参时触发样式对象变更
const colStyleCache = new Map<number, Record<string, string>>()
function styleForCol(ci: number): Record<string, string> {
  let s = colStyleCache.get(ci)
  if (!s) {
    const r = rng(ci * 7919 + 17)
    s = {
      animationDuration: `${Math.round(70 + r() * 40)}s`,
      animationDelay: `${-Math.round(r() * 60)}s`,
      animationDirection: ci % 2 ? 'reverse' : 'normal',
      marginTop: `${-Math.round(r() * 100)}px`,
    }
    colStyleCache.set(ci, s)
  }
  return s
}

// 每列按当前列宽与高度缩放，自动在本列内部循环补足高度，保证极矮/极窄（如 28px × 0.3x）时循环也不露底；
// 同时按视口可见高度精准计算并设安全上限，避免高列数与极矮图叠加产生过多 DOM 节点造成卡顿
const MAX_REPS = 14
const MAX_TOTAL_HALF_TILES = 3800
const columns = computed(() => {
  const minH = Math.max(viewportH.value, 900) + 140 // 含最大负 marginTop(100px) 余量
  const colW = tuning.value.colWidth
  const hScale = tuning.value.heightScale
  const colCount = Math.max(1, baseCols.value.length)
  const capPerCol = Math.max(16, Math.floor(MAX_TOTAL_HALF_TILES / colCount))
  return baseCols.value.map((c, ci) => {
    const oneH = c.reduce((s, t) => s + (colW * hScale) / t.ratio + TILE_GAP, 0)
    const needReps = Math.max(1, Math.ceil(minH / Math.max(1, oneH)))
    const maxRepsByBudget = Math.max(1, Math.floor(capPerCol / Math.max(1, c.length)))
    const reps = Math.min(MAX_REPS, needReps, Math.max(1, maxRepsByBudget))
    const tiles: Tile[] = []
    for (let k = 0; k < reps; k++) tiles.push(...c)
    return { tiles, style: styleForCol(ci) }
  })
})

const backdropStyle = computed(() => {
  const t = tuning.value
  return {
    '--bd-offset-x': `${t.offsetX}vw`,
    '--bd-area-w': `${t.areaWidth}%`,
    '--bd-col-w': `${t.colWidth}px`,
    '--bd-h-scale': String(t.heightScale),
    '--bd-blur': `${t.blur}px`,
    '--bd-opacity': String(t.opacity),
    '--bd-brightness': String(t.brightness),
    '--bd-mid': String(t.midDensity),
    '--bd-mid-edge': String(Math.min(1, t.midDensity + 0.06)), // 22%/78% 处比正中略浓一点
    '--bd-top-fade': `${t.topFade}%`,
    '--bd-edge-end': String(Number((0.85 * (1 - t.edgeFade)).toFixed(4))), // 左右两端 0% / 100% 处的透明度
    '--bd-bottom-end': String(Number((1 - 0.5 * t.edgeFade).toFixed(4))), // 底部最末端的透明度
  }
})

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
// 兜底：复用缓存或补足副本时，已就绪的缓存图确保淡入显示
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
  /* 夜间：低浓度，偏暗、去饱和，和暖色射灯和谐不抢眼；不透明度、亮度等数值由组件按当前日夜参数写入变量 */
  --bd-blur: 1px;
  --bd-tone: saturate(0.65) brightness(var(--bd-brightness, 0.8)) contrast(0.88);
  --bd-spot: rgba(214, 162, 84, 0.065);

  position: fixed;
  inset: var(--bar-h) 0 0 var(--nav-w);
  z-index: -1; /* 外壳是独立层叠上下文：画在外壳底色之上、页面内容之下 */
  overflow: hidden;
  pointer-events: none;
  animation: bd-in 1.2s ease-out both;
}

html:not(.dark) .backdrop {
  --bd-tone: saturate(0.72) brightness(var(--bd-brightness, 1)) contrast(0.86);
  --bd-spot: rgba(214, 170, 96, 0.09);
}

@keyframes bd-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

/* 纵向：标题区（上部约四分之一）完全隐去，往下渐显，最底部再收一点 */
.fade-y {
  position: absolute;
  inset: 0;
  opacity: var(--bd-opacity, 0.14);
  /* 顶部渐隐高度 T：0 → 0.35T 全透明，0.65T 处 0.4，T 处完全显示；T 为 0 时顶部不渐隐；底部末端的收边强弱随「四周渐隐」 */
  -webkit-mask-image: linear-gradient(to bottom, transparent 0%, transparent calc(var(--bd-top-fade, 34%) * 0.35), rgba(0, 0, 0, 0.4) calc(var(--bd-top-fade, 34%) * 0.65), #000 var(--bd-top-fade, 34%), #000 82%, rgba(0, 0, 0, var(--bd-bottom-end, 0.5)) 100%);
  mask-image: linear-gradient(to bottom, transparent 0%, transparent calc(var(--bd-top-fade, 34%) * 0.35), rgba(0, 0, 0, 0.4) calc(var(--bd-top-fade, 34%) * 0.65), #000 var(--bd-top-fade, 34%), #000 82%, rgba(0, 0, 0, var(--bd-bottom-end, 0.5)) 100%);
}

/* 横向舞台：默认严格居中且铺满导航右边的宽度，支持水平位置偏移与显示宽度调节；横向渐隐左右严格对称，中间浓度可调 */
.stage {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: var(--bd-area-w, 100%);
  transform: translate3d(calc(-50% + var(--bd-offset-x, 0vw)), 0, 0);
  overflow: hidden;
  -webkit-mask-image: linear-gradient(to right, rgba(0, 0, 0, var(--bd-edge-end, 0)) 0%, rgba(0, 0, 0, 0.85) 8%, rgba(0, 0, 0, var(--bd-mid-edge, 0.28)) 22%, rgba(0, 0, 0, var(--bd-mid, 0.22)) 50%, rgba(0, 0, 0, var(--bd-mid-edge, 0.28)) 78%, rgba(0, 0, 0, 0.85) 92%, rgba(0, 0, 0, var(--bd-edge-end, 0)) 100%);
  mask-image: linear-gradient(to right, rgba(0, 0, 0, var(--bd-edge-end, 0)) 0%, rgba(0, 0, 0, 0.85) 8%, rgba(0, 0, 0, var(--bd-mid-edge, 0.28)) 22%, rgba(0, 0, 0, var(--bd-mid, 0.22)) 50%, rgba(0, 0, 0, var(--bd-mid-edge, 0.28)) 78%, rgba(0, 0, 0, 0.85) 92%, rgba(0, 0, 0, var(--bd-edge-end, 0)) 100%);
}

/* 列组：flex 严格居中，任意列数与屏幕宽度下左右对称、不偏心 */
.flow {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  justify-content: center;
  align-items: flex-start;
  gap: 10px;
}

.col {
  flex: 0 0 var(--bd-col-w, 92px);
  width: var(--bd-col-w, 92px);
  min-width: 0;
  /* 滤镜放在移动的这一层上，由合成器直接处理，不会每帧重绘 */
  filter: blur(var(--bd-blur)) var(--bd-tone);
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
  aspect-ratio: calc(var(--r, 1.33) / var(--bd-h-scale, 1));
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

/* ---- 右下角可折叠实时调参条 ---- */
.tuner {
  position: fixed;
  right: calc(20px + var(--scrollbar-w, 0px));
  bottom: 20px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: auto;
}

.tuner-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--p-line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--p-bg) 82%, transparent);
  backdrop-filter: blur(10px);
  color: var(--p-muted);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.2s ease, border-color 0.2s ease, background-color 0.2s ease;
}

.tuner-trigger svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
}

.tuner-trigger svg circle {
  fill: var(--p-bg);
}

.tuner-trigger:hover,
.tuner.open .tuner-trigger {
  color: var(--p-text);
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.tuner-trigger:focus-visible,
.tuner-close:focus-visible,
.tuner-btn:focus-visible,
.tuner-range:focus-visible {
  outline: 2px solid var(--p-text);
  outline-offset: 2px;
}

.tuner-panel {
  width: 292px;
  padding: 12px 14px;
  border: 1px solid var(--p-line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--p-bg) 86%, transparent);
  backdrop-filter: blur(14px);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.14);
  color: var(--p-text);
}

html.dark .tuner-panel {
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
}

.tuner-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--p-line);
}

.tuner-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--p-text);
}

.tuner-dirty {
  margin-left: 8px;
  margin-right: auto;
  font-size: 11px;
  color: #d6a254;
}

.tuner-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  margin: -6px -8px -6px 0;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--p-muted);
  cursor: pointer;
  transition: color 0.2s ease, background-color 0.2s ease;
}

.tuner-close svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
}

.tuner-close:hover {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

.tuner-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  /* 小屏幕上滑块变多，面板内部滚动，不超出视口 */
  max-height: calc(100vh - 220px);
  overflow-y: auto;
}

.tuner-row {
  display: grid;
  grid-template-columns: 76px 1fr 44px;
  align-items: center;
  gap: 8px;
  min-height: 32px;
}

.tuner-label {
  font-size: 12px;
  color: var(--p-muted);
  white-space: nowrap;
}

.tuner-range {
  width: 100%;
  height: 18px;
  margin: 0;
  accent-color: #d6a254;
  cursor: pointer;
}

.tuner-val {
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
  color: var(--p-text);
  white-space: nowrap;
}

.tuner-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--p-line);
}

.tuner-btn {
  flex: 1;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--p-line);
  border-radius: 6px;
  background: transparent;
  color: var(--p-text);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.tuner-btn:hover {
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

.tuner-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.tuner-btn:disabled:hover {
  background: transparent;
}

.tuner-error {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #d9534f;
}

.tuner-btn.primary {
  border-color: color-mix(in srgb, #d6a254 55%, var(--p-line));
  background: color-mix(in srgb, #d6a254 16%, transparent);
}

.tuner-btn.primary:hover {
  background: color-mix(in srgb, #d6a254 26%, transparent);
}

/* 低动效：静止的渐隐背景，面板也取消过渡 */
html[data-motion='low'] .backdrop,
html[data-motion='low'] .col {
  animation: none;
}

html[data-motion='low'] .tile,
html[data-motion='low'] .tuner-trigger,
html[data-motion='low'] .tuner-close,
html[data-motion='low'] .tuner-btn {
  transition: none;
}
</style>
