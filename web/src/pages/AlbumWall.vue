<template>
  <AlbumPageShell scroll>
    <main class="wall">
      <header class="head">
        <h1>相册</h1>
        <p v-if="loaded">{{ summary }}</p>
        <span class="head-spacer"></span>
        <!-- 自动建议的入口：有没看过的新建议时数字显示为琥珀色 -->
        <button type="button" class="suggest" :class="{ 'has-new': sug.hasNew }" aria-haspopup="dialog" :aria-expanded="sugOpen"
          v-tooltip.bottom="suggestTip" @click="sugOpen = true">
          <span>建议</span>
          <span v-if="sug.count" class="suggest-n">{{ sug.count }}</span>
        </button>
      </header>

      <p v-if="error" class="note is-error">{{ error }}</p>
      <p v-else-if="!loaded" class="note">读取中…</p>

      <template v-else>
        <!-- 还没有相册 -->
        <div v-if="!albums.length" class="intro">
          <p class="intro-title">还没有相册</p>
          <p class="intro-text">在画廊里点「选择」挑好照片，再用「加入相册…」里的「新建相册」创建。<br />想按日期、地点等条件自动收进照片，暂时用命令行创建，例如：</p>
          <code class="intro-code">photomap album create --name 名称 --from 2025-08-18 --to 2025-09-05</code>
          <p class="intro-text">建好后这里会自动出现，不用刷新。详细用法见 <code>photomap help album</code>。</p>
        </div>

        <div class="sections">
          <!-- 按年份：左边是年份，右边是这一年的相册 -->
          <section v-for="g in yearGroups" :key="g.key" class="sec">
            <div class="label">{{ g.label }}</div>
            <div class="row">
              <RouterLink v-for="a in g.albums" :key="a.id" :to="`/albums/${a.id}`" class="card">
                <AlbumStack :urls="thumbs(a.previewPhotoIds)" />
                <div class="txt">
                  <h2 class="name">{{ a.name }}</h2>
                  <p class="meta">{{ formatRange(a.dateFrom, a.dateTo) }}</p>
                  <p class="meta count">{{ formatCounts(a) }}</p>
                </div>
              </RouterLink>
            </div>
          </section>

          <!-- 没有任何照片的相册 -->
          <section v-if="emptyAlbums.length" class="sec">
            <div class="label minor">未有照片</div>
            <div class="row">
              <RouterLink v-for="a in emptyAlbums" :key="a.id" :to="`/albums/${a.id}`" class="card">
                <AlbumStack :urls="[]" empty />
                <div class="txt">
                  <h2 class="name">{{ a.name }}</h2>
                  <p class="meta count">0 张</p>
                </div>
              </RouterLink>
            </div>
          </section>

          <!-- 散页：自动判定的成片里不属于任何相册的 -->
          <section v-if="loose && loose.photoCount > 0" class="sec">
            <div class="label minor">散页</div>
            <div class="row">
              <RouterLink to="/albums/loose" class="card">
                <AlbumStack :urls="thumbs(loose.previewPhotoIds)" />
                <div class="txt">
                  <h2 class="name">散页</h2>
                  <p class="meta count">不属于任何相册的成片 · {{ loose.photoCount }} 张</p>
                </div>
              </RouterLink>
            </div>
          </section>
        </div>
      </template>

      <SuggestionsDrawer v-model:open="sugOpen" @summary="sug = $event" />
    </main>
  </AlbumPageShell>
</template>

<script setup lang="ts">
/**
 * 相册墙：导航里「相册」的入口。相册按最后一张照片所在的年份分段（新的年份在前，段内新的相册在前），
 * 每本相册画成叠在一起的三张相纸；没有照片的相册放在「未有照片」，不属于任何相册的成片放在最后的「散页」。
 */
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import AlbumPageShell from '../components/album/AlbumPageShell.vue'
import AlbumStack from '../components/album/AlbumStack.vue'
import SuggestionsDrawer from '../components/album/SuggestionsDrawer.vue'
import { useAppEvents } from '../composables/appEvents'
import { usePhotosStore } from '../stores/photos'
import { fetchAlbums, fetchLoose, formatCounts, formatRange, type AlbumSummary, type LooseSummary } from '../utils/albumsApi'

const store = usePhotosStore()

const albums = ref<AlbumSummary[]>([])
const loose = ref<LooseSummary | null>(null)
const loaded = ref(false)
const error = ref('')

let seq = 0
async function load() {
  const mine = ++seq
  try {
    const [a, l] = await Promise.all([fetchAlbums(), fetchLoose()])
    if (mine !== seq) return // 有更新的一次读取在进行，丢弃这次的结果
    albums.value = a
    loose.value = l
    error.value = ''
    loaded.value = true
  } catch (e: any) {
    if (mine !== seq) return
    error.value = e?.message || String(e)
  }
}

onMounted(() => {
  load()
  if (store.items.length === 0 && !store.loading) store.fetchAll()
})

// 相册在别处（命令行、其他窗口）被改动后自动刷新
useAppEvents(() => load())

// 缩略图：从照片库里按 id 取；库还没读到时先留空相纸
const thumbById = computed(() => {
  const m = new Map<string, string>()
  for (const p of store.items) if (p.thumbnailUrl) m.set(p.id, p.thumbnailUrl)
  return m
})
const thumbs = (ids: string[]) => ids.map((id) => thumbById.value.get(id) ?? null)

// 排序：最后一天新的在前，其次开始日新的在前；不使用相册自己的手动排序位置
function newestFirst(a: AlbumSummary, b: AlbumSummary): number {
  const c = (x: string | null, y: string | null) => (x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? 1 : -1)
  return c(a.dateTo, b.dateTo) || c(a.dateFrom, b.dateFrom) || b.id - a.id
}

const withPhotos = computed(() => albums.value.filter((a) => a.photoCount > 0))
const emptyAlbums = computed(() => albums.value.filter((a) => a.photoCount === 0).sort((a, b) => b.id - a.id))

const yearGroups = computed(() => {
  const by = new Map<string, AlbumSummary[]>()
  for (const a of withPhotos.value) {
    const key = a.dateTo?.slice(0, 4) ?? ''
    const list = by.get(key)
    if (list) list.push(a)
    else by.set(key, [a])
  }
  return [...by.entries()]
    .sort(([x], [y]) => (x === y ? 0 : x === '' ? 1 : y === '' ? -1 : x < y ? 1 : -1)) // 年份新的在前，没有日期的最后
    .map(([key, list]) => ({ key, label: key || '未知日期', albums: [...list].sort(newestFirst) }))
})

// 「建议」面板与入口上的条数
const sugOpen = ref(false)
const sug = ref({ count: 0, hasNew: false, loaded: false })
const suggestTip = computed(() => {
  if (!sug.value.loaded) return '自动找到的经历'
  if (!sug.value.count) return '暂时没有新的经历'
  return `发现 ${sug.value.count} 次经历${sug.value.hasNew ? '，有新的' : ''}`
})

const summary = computed(() => {
  const parts = [albums.value.length ? `${albums.value.length} 本相册` : '还没有相册']
  if (loose.value && loose.value.photoCount > 0) parts.push(`散页 ${loose.value.photoCount} 张`)
  return parts.join(' · ')
})
</script>

<style scoped>
.wall {
  --card-paper: #fbf9f5;
  --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.06), 0 8px 24px rgba(0, 0, 0, 0.08);

  box-sizing: border-box;
  max-width: var(--page-max); /* 和相册内页抬头共用同一套容器宽度，见 styles.css */
  margin: 0 auto;
  /* 顶部让出固定的导航条 */
  padding: 92px var(--page-pad) 80px;
}

:global(.dark .wall) {
  --card-paper: #181816;
  --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.5);
}

.head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 18px;
  padding: 0 0 12px;
}

.head h1 {
  margin: 0;
  font-weight: 600;
  font-size: 30px;
  color: var(--p-text);
}

.head p {
  margin: 0;
  font-size: 13px;
  color: var(--p-muted);
}

.head-spacer {
  flex: 1;
}

/* 「建议」入口：轻量文字按钮，条数是一枚小圆标，有新建议时为琥珀色 */
.suggest {
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 0 12px 0 14px;
  font-size: 15px;
  color: var(--p-text);
  background: transparent;
  border: 1px solid var(--p-line);
  border-radius: 999px;
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s;
}

.suggest:hover {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.suggest:focus-visible {
  outline: 2px solid var(--p-muted);
  outline-offset: 2px;
}

.suggest-n {
  min-width: 20px;
  padding: 0 6px;
  font-size: 12px;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
  background: color-mix(in srgb, var(--p-line) 60%, transparent);
  border-radius: 999px;
}

.suggest.has-new .suggest-n {
  color: #fffaf0;
  background: #b88a2c;
}

:global(.dark .suggest.has-new .suggest-n) {
  color: #1a1610;
  background: #d6ae62;
}

html[data-motion='low'] .suggest {
  transition: none;
}

.note {
  margin: 40px 0;
  font-size: 14px;
  color: var(--p-muted);
}

.note.is-error {
  color: var(--ui-error, #e5484d);
}

/* ---- 还没有相册 ---- */
.intro {
  margin: 28px 0 8px;
  padding: 28px 0 8px;
  border-top: 1px solid var(--p-line);
  max-width: 640px;
}

.intro-title {
  margin: 0 0 10px;
  font-size: 22px;
  font-weight: 600;
  color: var(--p-text);
}

.intro-text {
  margin: 8px 0;
  font-size: 13px;
  line-height: 1.8;
  color: var(--p-muted);
}

.intro-text code,
.intro-code {
  font-family: var(--font-mono);
  font-size: 12px;
}

.intro-code {
  display: block;
  margin: 10px 0;
  padding: 10px 14px;
  overflow-x: auto;
  white-space: nowrap;
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-line) 45%, transparent);
  border-radius: 4px;
}

/* ---- 年份分段 ---- */
.sec {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 0 40px;
}

.label {
  position: sticky;
  top: 92px; /* 吸附在导航条下面 */
  align-self: start;
  padding-top: 24px;
  font-size: 44px;
  font-weight: 600;
  color: var(--p-muted);
  opacity: 0.5;
}

.label.minor {
  font-size: 28px;
}

.row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 48px 40px;
  padding: 36px 0 40px;
  border-top: 1px solid var(--p-line);
}

/* ---- 相册卡片 ---- */
.card {
  display: block;
  color: inherit;
  text-decoration: none;
  cursor: pointer;
  outline: none;
}

/* 悬停 / 键盘聚焦：下面两张相纸散开，封面微微抬起 */
.card:hover :deep(.depth-2),
.card:focus-visible :deep(.depth-2) {
  transform: rotate(-9deg) translate(-26px, 6px);
}
.card:hover :deep(.depth-1),
.card:focus-visible :deep(.depth-1) {
  transform: rotate(8deg) translate(28px, -6px);
}
.card:hover :deep(.depth-0),
.card:focus-visible :deep(.depth-0) {
  transform: translateY(-6px);
}

.card:focus-visible .txt {
  outline: 2px solid var(--p-muted);
  outline-offset: 2px;
  border-radius: 2px;
}

.txt {
  padding: 6px 2px 0;
}

.name {
  margin: 0 0 2px;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--p-text);
}

.meta {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--p-muted);
}

.count {
  font-variant-numeric: tabular-nums;
}

/* ---- 窄屏：年份移到这一段上方，卡片列更窄 ---- */
@media (max-width: 720px) {
  .wall {
    padding-top: 84px;
    padding-bottom: 60px;
  }
  .sec {
    grid-template-columns: minmax(0, 1fr);
  }
  .label {
    position: static;
    padding: 28px 0 0;
    font-size: 34px;
    border-top: 1px solid var(--p-line);
  }
  .label.minor {
    font-size: 24px;
  }
  .row {
    grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
    gap: 36px 28px;
    padding: 12px 0 28px;
    border-top: none;
  }
}
</style>
