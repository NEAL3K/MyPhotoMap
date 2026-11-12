<template>
  <Teleport to="body">
    <Transition name="lib-fade">
      <div v-if="show" class="settings-dialog lib-overlay" @click.self="close">
        <div class="lib-container" role="dialog" aria-modal="true" aria-label="图库">
          <header class="lib-top">
            <h2 class="lib-top-title">图库</h2>
            <button type="button" class="lib-close" aria-label="关闭图库" title="关闭" :disabled="running"
              @click="close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div class="lib-layout">
            <aside class="lib-side">
              <div class="lib-side-head">
                <button v-if="phase !== 'done'" type="button" class="act-btn quiet" :disabled="!canUpdateAll || geoRunning"
                  @click="updateAll">全部更新</button>
                <button v-else type="button" class="act-btn quiet" @click="finish">完成</button>
              </div>

              <nav class="lib-list" aria-label="图库列表">
                <button v-for="l in libs" :key="keyOf(l)" type="button" class="lib-item"
                  :class="{ active: keyOf(l) === selKey }" :aria-current="keyOf(l) === selKey ? 'true' : undefined"
                  @click="selKey = keyOf(l)">
                  <span class="lib-thumb">
                    <img v-if="l.covers[0]" :src="l.covers[0].thumbnailUrl" alt="" loading="lazy" />
                  </span>
                  <span class="lib-item-text">
                    <span class="lib-item-name">{{ nameOf(l) }}</span>
                    <span class="lib-item-sub">
                      <template v-if="statusText(l)">{{ statusText(l) }}</template>
                      <template v-else>
                        {{ l.photoCount }} 张 · {{ formatSize(l.totalSize) }}
                        <span v-if="l.root !== null && !l.online" class="lib-warn"> 离线</span>
                      </template>
                    </span>
                  </span>
                </button>
              </nav>

              <button type="button" class="act-btn lib-add" :disabled="running || geoRunning"@click="openScan('')">添加图库</button>
            </aside>

            <section class="lib-main">
              <div class="lib-scroll">
                <p v-if="loading" class="lib-hint">加载中…</p>
                <div v-else-if="error" class="lib-state">
                  <p class="lib-hint">{{ error }}</p>
                  <button type="button" class="act-btn" @click="load">重试</button>
                </div>
                <div v-else-if="!libs.length" class="lib-state">
                  <p v-if="removedMsg" class="lib-banner">{{ removedMsg }}</p>
                  <p class="lib-state-title">还没有图库</p>
                  <button type="button" class="act-btn" @click="openScan('')">添加图库</button>
                </div>

                <template v-else-if="cur">
                  <p v-if="removedMsg" class="lib-banner">{{ removedMsg }}</p>
                  <div class="lib-head">
                    <div class="lib-collage" aria-hidden="true">
                      <div v-for="i in 4" :key="i" class="lib-cell">
                        <img v-if="cur.covers[i - 1]" :src="cur.covers[i - 1].thumbnailUrl" alt="" />
                      </div>
                    </div>
                    <div class="lib-info">
                      <h3 class="lib-name">{{ nameOf(cur) }}</h3>
                      <p v-if="cur.root !== null" class="lib-path">{{ cur.root }}</p>
                      <p v-else class="lib-note">扫描时未记录所属文件夹的旧照片，重新扫描它们所在的文件夹后会归入对应图库</p>
                      <p class="lib-span">{{ spanText(cur) }}</p>
                      <div class="lib-btns">
                        <button type="button" class="act-btn lib-update" :disabled="updateDisabled(cur) || geoRunning"
                          :title="updateTitle(cur)" @click="openScan(cur.root ?? '')">更新</button>
                        <button type="button" class="act-btn lib-update" :disabled="openDisabled(cur)"
                          :title="openTitle(cur)" @click="openFolder(cur)">打开文件夹</button>
                      </div>
                      <p v-if="openError" class="lib-err">{{ openError }}</p>
                    </div>
                  </div>

                  <div class="lib-stats">
                    <div class="lib-stat">
                      <span class="lib-stat-label">照片</span>
                      <span class="lib-stat-num">{{ cur.photoCount }}</span>
                    </div>
                    <div class="lib-stat">
                      <span class="lib-stat-label">空间</span>
                      <span class="lib-stat-num">{{ formatSize(cur.totalSize) }}</span>
                    </div>
                    <div class="lib-stat">
                      <span class="lib-stat-label">带 GPS</span>
                      <span class="lib-stat-num">{{ gpsPercent(cur) }}%</span>
                    </div>
                    <div class="lib-stat">
                      <span class="lib-stat-label">成片</span>
                      <span class="lib-stat-num">{{ cur.editedCount }}</span>
                    </div>
                  </div>

                  <div class="lib-row">
                    <div class="lib-row-text">
                      <span class="lib-row-title">地名</span>
                      <span class="lib-row-desc">已有地名 {{ cur.namedCount }} / {{ cur.gpsCount }} 张</span>
                    </div>
                    <div class="lib-row-btns">
                      <button type="button" class="act-btn" :disabled="geoDisabled(cur)" :title="geoTitleAttr(cur)"
                        @click="askGeocode('fill')">{{ estimating === 'fill' ? '估算中…' : '补全地名' }}</button>
                      <button type="button" class="act-btn" :disabled="geoDisabled(cur)" :title="geoTitleAttr(cur)"
                        @click="askGeocode('refresh')">{{ estimating === 'refresh' ? '估算中…' : '重新请求地名' }}</button>
                    </div>
                  </div>
                  <div v-if="geoShown(cur)" class="lib-geo">
                    <template v-if="job && job.running && job.root === cur.root">
                      <div class="lib-geo-bar" role="progressbar" :aria-valuenow="job.index ?? 0"
                        :aria-valuemax="job.total ?? 0">
                        <div class="lib-geo-fill" :style="{ width: geoPct + '%' }"></div>
                      </div>
                      <p class="lib-geo-text">{{ job.mode === 'refresh' ? '正在重新请求地名…' : '正在补全地名…' }} {{ job.index ?? 0 }} / {{ job.total ?? 0 }}</p>
                    </template>
                    <p v-else-if="job && job.running" class="lib-geo-text">另一个图库正在更新地名</p>
                    <p v-else-if="geoError" class="lib-err">{{ geoError }}</p>
                    <p v-else-if="geoMsg" class="lib-geo-text">{{ geoMsg }}</p>
                  </div>

                  <div class="lib-row">
                    <div class="lib-row-text">
                      <span class="lib-row-title">移除图库</span>
                      <span class="lib-row-desc">只删除照片记录、缩略图和预览图，不会动原图文件。</span>
                    </div>
                    <div class="lib-row-btns">
                      <button type="button" class="act-btn danger" :disabled="removeDisabled"
                        @click="askRemove">移除</button>
                    </div>
                  </div>
                </template>
              </div>
            </section>
          </div>

          <LibraryConfirm :show="confirmKind === 'geocode'" :title="geoTitle" confirm-text="开始"
            @confirm="startGeocode" @cancel="confirmKind = null">
            <template v-if="estimate">
              <p>{{ geoBody }}</p>
              <p>手动填写的地名不受影响。</p>
              <p v-if="estimate.sharedGroups > 0">其中 {{ estimate.sharedGroups }} 个地点也包含其他图库的照片，它们的地名会一起更新。</p>
              <div v-if="estimate.calls.length" class="lib-usage">
                <p v-for="c in estimate.calls" :key="c.provider + c.sku" :class="{ 'is-warn': c.calls > c.remaining }">
                  {{ providerName(c.provider) }} {{ skuName(c.sku) }} {{ c.calls }} 次 · 剩余 {{ c.remaining }}<template
                    v-if="c.calls > c.remaining">，额度不足，用完会中途停止</template>
                </p>
              </div>
            </template>
          </LibraryConfirm>

          <LibraryConfirm :show="confirmKind === 'remove'" title="移除图库" confirm-text="移除" danger :busy="removing"
            :error="removeError" @confirm="doRemove" @cancel="confirmKind = null">
            <p v-if="cur">将移除「{{ nameOf(cur) }}」的 {{ cur.photoCount }} 张照片记录及其缩略图、预览图。原图文件不会被删除，之后重新添加这个文件夹可以恢复，但手动填写的地名、作品集挑选等需要重做。</p>
          </LibraryConfirm>
        </div>
      </div>
    </Transition>
  </Teleport>

  <ScanModal v-model:show="scanOpen" :initial-path="scanPath" @scan-complete="onScanComplete" />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ScanModal from '../ScanModal.vue'
import LibraryConfirm from './LibraryConfirm.vue'
import { usePhotosStore } from '../../stores/photos'
import { runScan, type RunScanResult } from './runScan'
import '../settings/settings.css'

type LibraryInfo = {
  root: string | null
  name: string | null
  online: boolean
  photoCount: number
  totalSize: number
  dateFrom: string | null
  dateTo: string | null
  gpsCount: number
  namedCount: number
  editedCount: number
  covers: { id: string; thumbnailUrl: string }[]
}

type ItemStatus =
  | { kind: 'wait' }
  | { kind: 'run'; p: number }
  | { kind: 'done'; r: RunScanResult }
  | { kind: 'fail' }
  | { kind: 'skip' }

const props = defineProps<{ show: boolean; initialRoot?: string }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

const photos = usePhotosStore()

const libs = ref<LibraryInfo[]>([])
const loading = ref(false)
const error = ref('')
// null = 还没选；'' 是「未归属」的键
const selKey = ref<string | null>(null)

const scanOpen = ref(false)
const scanPath = ref('')

// 全部更新：idle 未开始，running 进行中，done 已结束待刷新
const phase = ref<'idle' | 'running' | 'done'>('idle')
const statuses = ref<Record<string, ItemStatus>>({})
const running = computed(() => phase.value === 'running')

type GeocodeMode = 'fill' | 'refresh'
type Estimate = {
  totalGroups: number
  pendingGroups: number
  targetGroups: number
  sharedGroups: number
  calls: { provider: string; sku: string; calls: number; remaining: number; limit: number }[]
}
type GeoJob = {
  running: boolean
  root?: string | null
  mode?: GeocodeMode
  index?: number
  total?: number
  done?: number
  failed?: number
  quotaExceeded?: boolean
  error?: string
}

// 打开文件夹
const openError = ref('')
let openErrTimer: ReturnType<typeof setTimeout> | null = null

// 地名任务
const job = ref<GeoJob | null>(null)
const estimating = ref<GeocodeMode | null>(null)
const estimate = ref<Estimate | null>(null)
const geoMode = ref<GeocodeMode>('fill')
const geoError = ref('')
const geoMsg = ref('')
// 当前地名提示属于哪个图库（'' 为未归属）
const geoKey = ref<string | null>(null)
let pollTimer: ReturnType<typeof setInterval> | null = null

// 确认框与移除
const confirmKind = ref<'geocode' | 'remove' | null>(null)
const removing = ref(false)
const removeError = ref('')
const removedMsg = ref('')

// 地名任务完成或移除成功后置位，关闭对话框时刷新页面
const dirty = ref(false)

const geoRunning = computed(() => !!job.value?.running)
const busyAny = computed(() => running.value || geoRunning.value)
const removeDisabled = computed(() => busyAny.value || removing.value)
const geoPct = computed(() => {
  const j = job.value
  return j && j.total ? Math.min(100, Math.round(((j.index ?? 0) / j.total) * 100)) : 0
})
const geoTitle = computed(() => (geoMode.value === 'fill' ? '补全地名' : '重新请求地名'))
const geoBody = computed(() => {
  const n = estimate.value?.targetGroups ?? 0
  return geoMode.value === 'fill'
    ? `将为 ${n} 个还没有地名的地点请求地名。`
    : `将为这个图库的全部 ${n} 个地点重新请求地名，已有的自动地名会被新结果替换。`
})
const PROVIDERS: Record<string, string> = { amap: '高德', mapbox: 'Mapbox', google: 'Google' }
const SKUS: Record<string, string> = { regeo: '逆地理', geocode: '地理编码', nearby_pro: '周边地点' }
const providerName = (p: string) => PROVIDERS[p] ?? p
const skuName = (s: string) => SKUS[s] ?? s
const emptyMsg = (mode: GeocodeMode) => (mode === 'fill' ? '没有需要补全的地点' : '这个图库没有地点可以请求')

// 错误信息优先取响应 JSON 里的 error 字段
async function errOf(res: Response): Promise<string> {
  try {
    const d = await res.json()
    if (d?.error) return String(d.error)
  } catch { /* 无 JSON */ }
  return `请求失败（${res.status}）`
}

async function postJson(url: string, body: unknown, method = 'POST') {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(await errOf(res))
  return res.json()
}

const keyOf = (l: LibraryInfo) => l.root ?? ''
const nameOf = (l: LibraryInfo) => (l.root === null ? '未归属' : l.name || l.root)
const cur = computed(() => libs.value.find((l) => keyOf(l) === selKey.value) ?? null)
const updatable = (l: LibraryInfo) => l.root !== null && l.online
const canUpdateAll = computed(() => phase.value === 'idle' && libs.value.some(updatable))

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await fetch('/api/libraries')
    if (!res.ok) throw new Error(`请求失败（${res.status}）`)
    const data = (await res.json()) as { libraries: LibraryInfo[] }
    libs.value = data.libraries ?? []
    if (!libs.value.some((l) => keyOf(l) === selKey.value)) {
      const want = props.initialRoot
      const hit = want !== undefined ? libs.value.find((l) => keyOf(l) === want) : undefined
      selKey.value = hit ? keyOf(hit) : libs.value[0] ? keyOf(libs.value[0]) : null
    }
  } catch (e: any) {
    error.value = e?.message || '加载图库失败'
  } finally {
    loading.value = false
  }
}

function formatSize(bytes: number) {
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(1)} MB`
}

const ym = (iso: string) => iso.slice(0, 7)

function spanText(l: LibraryInfo) {
  if (!l.dateFrom && !l.dateTo) return '无拍摄时间'
  const a = ym((l.dateFrom || l.dateTo)!)
  const b = ym((l.dateTo || l.dateFrom)!)
  return a === b ? a : `${a} 至 ${b}`
}

const gpsPercent = (l: LibraryInfo) => (l.photoCount ? Math.round((l.gpsCount / l.photoCount) * 100) : 0)

function updateDisabled(l: LibraryInfo) {
  return running.value || !updatable(l)
}

function updateTitle(l: LibraryInfo) {
  if (l.root === null) return '未归属的照片没有可更新的文件夹'
  if (!l.online) return '文件夹当前无法访问'
  return ''
}

function openDisabled(l: LibraryInfo) {
  return running.value || !updatable(l)
}

function openTitle(l: LibraryInfo) {
  if (l.root === null) return '未归属的照片没有对应的文件夹'
  if (!l.online) return '文件夹当前无法访问'
  return ''
}

async function openFolder(l: LibraryInfo) {
  if (l.root === null) return
  if (openErrTimer) clearTimeout(openErrTimer)
  openError.value = ''
  try {
    await postJson('/api/libraries/open', { root: l.root })
  } catch (e: any) {
    openError.value = e?.message || '打开文件夹失败'
    openErrTimer = setTimeout(() => (openError.value = ''), 5000)
  }
}

// 地名按钮：离线或没有 GPS 照片时禁用
function geoDisabled(l: LibraryInfo) {
  return busyAny.value || estimating.value !== null || (l.root !== null && !l.online) || l.gpsCount === 0
}

function geoTitleAttr(l: LibraryInfo) {
  if (l.root !== null && !l.online) return '文件夹当前无法访问'
  if (l.gpsCount === 0) return '这个图库没有带 GPS 的照片'
  return ''
}

// 「地名」行下方是否有内容
function geoShown(l: LibraryInfo) {
  if (job.value?.running) return true
  return !!(geoError.value || geoMsg.value) && keyOf(l) === geoKey.value
}

async function askGeocode(mode: GeocodeMode) {
  const l = cur.value
  if (!l) return
  geoKey.value = keyOf(l)
  geoError.value = ''
  geoMsg.value = ''
  geoMode.value = mode
  estimating.value = mode
  try {
    const est = (await postJson('/api/libraries/geocode/estimate', { root: l.root, mode })) as Estimate
    if (est.targetGroups === 0) {
      geoMsg.value = emptyMsg(mode)
      return
    }
    estimate.value = est
    confirmKind.value = 'geocode'
  } catch (e: any) {
    geoError.value = e?.message || '估算失败'
  } finally {
    estimating.value = null
  }
}

async function startGeocode() {
  const l = cur.value
  confirmKind.value = null
  if (!l) return
  const mode = geoMode.value
  geoKey.value = keyOf(l)
  geoError.value = ''
  geoMsg.value = ''
  try {
    const d = (await postJson('/api/libraries/geocode', { root: l.root, mode })) as { started: boolean; total: number }
    if (!d.started) {
      geoMsg.value = emptyMsg(mode)
      return
    }
    job.value = { running: true, root: l.root, mode, index: 0, total: d.total, done: 0, failed: 0 }
    startPolling()
  } catch (e: any) {
    geoError.value = e?.message || '启动失败'
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function startPolling() {
  stopPolling()
  pollTimer = setInterval(pollStatus, 1000)
}

async function fetchStatus(): Promise<GeoJob | null> {
  try {
    const res = await fetch('/api/libraries/geocode/status')
    return res.ok ? ((await res.json()) as GeoJob) : null
  } catch {
    return null
  }
}

async function pollStatus() {
  const s = await fetchStatus()
  if (!s) return
  if (s.running) {
    job.value = s
    return
  }
  stopPolling()
  job.value = null
  if (s.root !== undefined) geoKey.value = s.root ?? ''
  let msg = `已完成：成功 ${s.done ?? 0}，失败 ${s.failed ?? 0}`
  if (s.quotaExceeded) msg += '，额度用完，已中途停止'
  if (s.error) msg += `。出错：${s.error}`
  geoMsg.value = msg
  geoError.value = ''
  dirty.value = true
  // 刷新统计，保持当前选中项
  try {
    const res = await fetch('/api/libraries')
    if (res.ok) libs.value = ((await res.json()) as { libraries: LibraryInfo[] }).libraries ?? []
  } catch { /* 保持旧数据 */ }
}

// 打开对话框后查一次，任务可能已在后端运行
async function resumeStatus() {
  const s = await fetchStatus()
  if (s?.running) {
    job.value = s
    if (s.root !== undefined) geoKey.value = s.root ?? ''
    startPolling()
  }
}

function askRemove() {
  removeError.value = ''
  confirmKind.value = 'remove'
}

async function doRemove() {
  const l = cur.value
  if (!l) return
  removing.value = true
  removeError.value = ''
  try {
    const d = (await postJson('/api/libraries', { root: l.root }, 'DELETE')) as { removedPhotos: number }
    confirmKind.value = null
    dirty.value = true
    geoMsg.value = ''
    geoError.value = ''
    selKey.value = null
    await load()
    removedMsg.value = `已移除 ${d.removedPhotos} 张照片记录`
  } catch (e: any) {
    removeError.value = e?.message || '移除失败'
  } finally {
    removing.value = false
  }
}

function statusText(l: LibraryInfo) {
  const s = statuses.value[keyOf(l)]
  if (!s) return ''
  switch (s.kind) {
    case 'wait': return '等待中'
    case 'run': return `更新中 ${Math.round(s.p * 100)}%`
    case 'done': return `新增 ${s.r.added} · 更新 ${s.r.updated} · 清理 ${s.r.cleaned}`
    case 'fail': return '失败'
    case 'skip': return '已跳过'
  }
}

function openScan(path: string) {
  scanPath.value = path
  scanOpen.value = true
}

function remember() {
  try {
    sessionStorage.setItem('mpm:reopenLibrary', selKey.value ?? '')
  } catch { /* 存储不可用时忽略 */ }
}

// ScanModal 扫描完成后会刷新页面，先记下当前选中项，刷新后回到图库
function onScanComplete() {
  photos.markScanned()
  remember()
}

async function updateAll() {
  const targets = libs.value.filter(updatable)
  if (!targets.length) return
  phase.value = 'running'
  const st: Record<string, ItemStatus> = {}
  for (const l of libs.value) st[keyOf(l)] = updatable(l) ? { kind: 'wait' } : { kind: 'skip' }
  statuses.value = st

  let threads = 4
  try {
    const r = await fetch('/api/scan/cpu-info')
    if (r.ok) threads = (await r.json()).physicalCores || 4
  } catch { /* 取不到用默认值 */ }

  for (const l of targets) {
    const k = keyOf(l)
    statuses.value[k] = { kind: 'run', p: 0 }
    try {
      const r = await runScan(l.root!, threads, (p) => {
        statuses.value[k] = { kind: 'run', p }
      })
      statuses.value[k] = { kind: 'done', r }
    } catch {
      statuses.value[k] = { kind: 'fail' }
    }
  }
  phase.value = 'done'
}

// 结束后刷新页面，让地图和相册拿到最新数据；刷新后自动回到图库
function finish() {
  remember()
  photos.markScanned()
  window.location.reload()
}

function close() {
  if (running.value) return
  if (phase.value === 'done') {
    finish()
    return
  }
  stopPolling()
  if (dirty.value) {
    // 主动关闭：刷新页面，不记 reopenLibrary
    photos.markScanned()
    window.location.reload()
    return
  }
  emit('update:show', false)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.show && !scanOpen.value && !running.value && !confirmKind.value) close()
}

watch(
  () => props.show,
  (v) => {
    if (!v) return
    phase.value = 'idle'
    statuses.value = {}
    selKey.value = null
    dirty.value = false
    confirmKind.value = null
    removedMsg.value = ''
    geoMsg.value = ''
    geoError.value = ''
    openError.value = ''
    job.value = null
    stopPolling()
    load().then(resumeStatus)
  },
  { immediate: true },
)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  stopPolling()
  if (openErrTimer) clearTimeout(openErrTimer)
})
</script>

<style scoped>
.lib-overlay {
  position: fixed;
  inset: 0;
  /* 高于设置按钮（500），低于扫描模态框（1000） */
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
}

/* 配色与设置对话框一致 */
.lib-container {
  position: relative;
  --sd-base: #f1eee6;
  --sd-chrome-tint: transparent;
  --sd-chrome-line: #e2ddd1;
  --sd-chrome-text: var(--ui-text-muted);
  --sd-chrome-strong: var(--ui-text-highlighted);
  --sd-chrome-hover: #e4dfd3;
  --sd-chrome-field: #faf8f3;
  --sd-content: #faf8f3;

  display: flex;
  flex-direction: column;
  width: min(960px, 94vw);
  height: min(720px, 92vh);
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid #d6d0c3;
  background: var(--sd-base);
  color: var(--ui-text);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

:global(html.dark .lib-container) {
  --sd-base: #18181a;
  --sd-chrome-tint: transparent;
  --sd-chrome-line: rgba(255, 255, 255, 0.08);
  --sd-chrome-text: #a1a1a8;
  --sd-chrome-strong: #f4f4f5;
  --sd-chrome-hover: rgba(255, 255, 255, 0.1);
  --sd-chrome-field: rgba(255, 255, 255, 0.07);
  --sd-content: #1f1f22;
  border-color: var(--sd-chrome-line);
}

.lib-main {
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
}

:global(html.dark .lib-main) {
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
}

.lib-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  padding: 12px 14px 12px 24px;
  border-bottom: 1px solid var(--sd-chrome-line);
  background: var(--sd-chrome-tint);
}

.lib-top-title {
  margin: 0;
  font-family: var(--font-kaiti);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--sd-chrome-strong);
}

.lib-close {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.lib-close:hover:not(:disabled) {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-close:disabled {
  opacity: 0.4;
  cursor: default;
}

.lib-close:focus-visible,
.lib-item:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.lib-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.lib-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 224px;
  flex-shrink: 0;
  padding: 12px;
  border-right: 1px solid var(--sd-chrome-line);
  box-sizing: border-box;
}

.lib-side-head {
  display: flex;
  justify-content: flex-end;
  flex-shrink: 0;
}

.lib-side .act-btn:disabled,
.lib-main .act-btn:disabled {
  opacity: 0.45;
  cursor: default;
  pointer-events: none;
}

.lib-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
}

.lib-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.lib-item:hover {
  color: var(--sd-chrome-strong);
}

.lib-item.active {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-thumb {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 8px;
  background: var(--sd-chrome-hover);
}

.lib-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lib-item-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.lib-item-name {
  overflow: hidden;
  font-family: var(--font-kaiti);
  font-size: var(--sd-fs-name);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lib-item-sub {
  overflow: hidden;
  font-size: var(--sd-fs-cap);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lib-warn {
  color: var(--sd-warn);
}

.lib-add {
  flex-shrink: 0;
  width: 100%;
}

.lib-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--sd-content);
}

.lib-scroll {
  height: 100%;
  overflow-y: auto;
  padding: 22px 36px 32px;
  box-sizing: border-box;
}

.lib-hint {
  margin: 0;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}

.lib-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding-top: 80px;
}

.lib-state-title {
  margin: 0;
  font-family: var(--font-kaiti);
  font-size: var(--sd-fs-section);
  color: var(--ui-text-highlighted);
}

.lib-head {
  display: flex;
  gap: 20px;
  align-items: flex-start;
}

.lib-collage {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr;
  gap: 3px;
  width: 132px;
  height: 132px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 8px;
}

.lib-cell {
  overflow: hidden;
  background: var(--ui-bg-accented);
}

.lib-cell img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lib-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.lib-name {
  margin: 0;
  font-family: var(--font-kaiti);
  font-size: var(--sd-fs-title);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.lib-path {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  word-break: break-all;
}

.lib-note,
.lib-span {
  margin: 0;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}

.lib-update {
  margin-top: 4px;
}

.lib-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  margin-top: 22px;
}

.lib-stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--sd-r-card);
  background: var(--ui-bg-accented);
}

.lib-stat-label {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-stat-num {
  font-size: var(--sd-fs-section);
  color: var(--ui-text-highlighted);
}

.lib-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 22px;
  padding-top: 16px;
  border-top: 1px solid var(--ui-border);
}

.lib-row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lib-row-title {
  font-family: var(--font-kaiti);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
}

.lib-row-desc {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-btns,
.lib-row-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.lib-err {
  margin: 0;
  font-size: var(--sd-fs-cap);
  color: var(--sd-warn);
}

.lib-banner {
  margin: 0 0 14px;
  padding: 8px 12px;
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
}

.lib-geo {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 10px;
}

.lib-geo-bar {
  height: 6px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--ui-bg-accented);
}

.lib-geo-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--sd-chrome-strong);
  transition: width 0.4s ease;
}

.lib-geo-text {
  margin: 0;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

/* 确认框里的预计用量 */
.lib-usage {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-cap);
}

.lib-usage :deep(p),
.lib-usage p {
  margin: 0;
}

.lib-usage .is-warn {
  color: var(--sd-warn);
}

/* 进出场 */
.lib-fade-enter-active,
.lib-fade-leave-active {
  transition: opacity 0.2s ease;
}

.lib-fade-enter-active .lib-container,
.lib-fade-leave-active .lib-container {
  transition: transform 0.2s ease;
}

.lib-fade-enter-from,
.lib-fade-leave-to {
  opacity: 0;
}

.lib-fade-enter-from .lib-container,
.lib-fade-leave-to .lib-container {
  transform: scale(0.96) translateY(8px);
}

/* 窄屏：侧栏变为顶部 */
@media (max-width: 640px) {
  .lib-top {
    padding: 8px 10px 8px 16px;
  }

  .lib-layout {
    flex-direction: column;
  }

  .lib-side {
    width: auto;
    max-height: 40%;
    border-right: 0;
    border-bottom: 1px solid var(--sd-chrome-line);
  }

  .lib-scroll {
    padding: 16px 16px 20px;
  }

  .lib-head {
    flex-direction: column;
  }

  .lib-stats {
    grid-template-columns: 1fr 1fr;
  }

  .lib-row {
    flex-wrap: wrap;
  }
}

/* 低动效：无动画 */
:global(html[data-motion='low'] .lib-fade-enter-active),
:global(html[data-motion='low'] .lib-fade-leave-active),
:global(html[data-motion='low'] .lib-fade-enter-active .lib-container),
:global(html[data-motion='low'] .lib-fade-leave-active .lib-container),
:global(html[data-motion='low'] .lib-item),
:global(html[data-motion='low'] .lib-close),
:global(html[data-motion='low'] .lib-geo-fill) {
  transition: none;
}
</style>
