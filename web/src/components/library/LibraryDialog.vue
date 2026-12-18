<template>
  <Teleport to="body">
    <Transition name="lib-fade">
      <div v-if="show" class="settings-dialog lib-overlay" @click.self="close">
        <div class="lib-container" role="dialog" aria-modal="true" aria-label="图库">
          <header class="lib-top">
            <h2 class="lib-top-title">图库</h2>
            <button type="button" class="lib-close" aria-label="关闭图库" :disabled="running"
              @click="close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div class="lib-layout">
            <aside class="lib-side">
              <div class="lib-side-head" :class="{ selecting }">
                <button v-if="phase === 'done'" type="button" class="act-btn quiet" @click="finish">完成</button>
                <template v-else-if="selecting">
                  <!-- 全选：全部勾选 / 部分勾选（横线）/ 未勾选 -->
                  <button type="button" class="lib-check-all" role="checkbox"
                    :aria-checked="allPicked ? 'true' : somePicked ? 'mixed' : 'false'" @click="toggleAll">
                    <span class="lib-box" :class="{ on: allPicked || somePicked }" aria-hidden="true">
                      <svg v-if="allPicked" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
                        stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
                      <svg v-else-if="somePicked" viewBox="0 0 16 16" width="12" height="12" fill="none"
                        stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h8" /></svg>
                    </span>
                    全选
                  </button>
                  <div class="lib-batch-btns">
                    <button type="button" class="act-btn quiet" @click="exitSelect">取消</button>
                    <button type="button" class="act-btn primary" :disabled="!picked.size"
                      @click="startBatch">扫描 {{ picked.size }} 个</button>
                  </div>
                </template>
                <button v-else type="button" class="act-btn quiet" :disabled="!canUpdateAll || geoRunning"
                  @click="enterSelect">批量重新扫描</button>
              </div>

              <nav class="lib-list" aria-label="图库列表">
                <button v-for="l in libs" :key="keyOf(l)" type="button" class="lib-item"
                  :class="{ active: keyOf(l) === selKey, 'is-off': selecting && !updatable(l) }"
                  :aria-current="!selecting && keyOf(l) === selKey ? 'true' : undefined"
                  :role="selecting ? 'checkbox' : undefined"
                  :aria-checked="selecting ? (picked.has(keyOf(l)) ? 'true' : 'false') : undefined"
                  :aria-disabled="selecting && !updatable(l) ? 'true' : undefined"
                  v-tooltip="selecting ? updateTitle(l) : ''" @click="onItemClick(l)">
                  <span v-if="selecting" class="lib-box" :class="{ on: picked.has(keyOf(l)) }" aria-hidden="true">
                    <svg v-if="picked.has(keyOf(l))" viewBox="0 0 16 16" width="12" height="12" fill="none"
                      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path
                        d="M3.5 8.5l3 3 6-6.5" /></svg>
                  </span>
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
                <button v-if="libs.length && !selecting" type="button" class="lib-add" :disabled="running || geoRunning"
                  aria-label="添加图库" @click="openScan('')">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                    stroke-linecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              </nav>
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
                      <p v-else class="lib-path">来源文件夹未记录<HelpTip
                          :text="['这些是较早扫描的照片，当时还没有记录来源文件夹', '重新扫描它们所在的文件夹后，会自动归入对应图库']" /></p>
                      <p class="lib-span">{{ spanText(cur) }}</p>
                      <div class="lib-btns">
                        <!-- 不能点的按钮收不到悬停事件，原因提示挂在外面一层 span 上 -->
                        <span class="tip-host" v-tooltip="updateTitle(cur)">
                          <button type="button" class="act-btn lib-update" :disabled="updateDisabled(cur) || geoRunning"
                            @click="openScan(cur.root ?? '')">重新扫描</button>
                        </span>
                        <span class="tip-host" v-tooltip="openTitle(cur)">
                          <button type="button" class="act-btn lib-update" :disabled="openDisabled(cur)"
                            @click="openFolder(cur)">打开文件夹</button>
                        </span>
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
                      <WaterStat tone="water" :ratio="cur.photoCount ? cur.gpsCount / cur.photoCount : 0"
                        :replay-key="selKey" />
                      <span class="lib-stat-label">带 GPS</span>
                      <span class="lib-stat-num">{{ gpsPercent(cur) }}%</span>
                    </div>
                    <div class="lib-stat">
                      <WaterStat tone="amber" :ratio="cur.photoCount ? cur.editedCount / cur.photoCount : 0"
                        :replay-key="selKey" />
                      <span class="lib-stat-label">成片</span>
                      <span class="lib-stat-num">{{ cur.editedCount }}</span>
                    </div>
                  </div>

                  <div class="lib-row">
                    <div class="lib-row-text">
                      <span class="lib-row-title">地理编码<HelpTip
                          :text="['按照片的 GPS 坐标向地图服务查询地名', '补全缺失：只查询还没有地名的地点', '全部重新请求：重新查询所有地点，手动填写的地名不受影响']" /></span>
                      <span v-if="cur.gpsCount === 0" class="lib-row-desc">没有带 GPS 的照片</span>
                      <span v-else-if="cur.pendingGroups === 0" class="lib-row-desc lib-state-line">
                        <svg class="lib-ico ok" viewBox="0 0 24 24" width="14" height="14" fill="none"
                          stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
                          aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                        {{ cur.placeGroups }} 个地点都已有地名
                      </span>
                      <span v-else class="lib-row-desc lib-state-line">
                        <span class="lib-dot" aria-hidden="true"></span>
                        {{ cur.placeGroups }} 个地点，{{ cur.pendingGroups }} 个还没有地名
                      </span>
                    </div>
                    <div class="lib-row-btns">
                      <span class="tip-host" v-tooltip="fillTitle(cur)">
                        <button type="button" class="act-btn" :disabled="fillDisabled(cur)"
                          @click="askGeocode('fill')">{{ estimating === 'fill' ? '估算中…' : '补全缺失' }}</button>
                      </span>
                      <span class="tip-host" v-tooltip="refreshTitle(cur)">
                        <button type="button" class="act-btn" :disabled="refreshDisabled(cur)"
                          @click="askGeocode('refresh')">{{ estimating === 'refresh' ? '估算中…' : '全部重新请求' }}</button>
                      </span>
                    </div>
                  </div>
                  <div v-if="geoShown(cur)" class="lib-geo" :class="{ 'is-error': !!geoError && !(job && job.running) }">
                    <div class="lib-geo-main">
                      <span v-if="geoBar.icon === 'spin'" class="lib-spin" aria-hidden="true"></span>
                      <svg v-else-if="geoBar.icon === 'ok'" class="lib-ico ok" viewBox="0 0 24 24" width="16"
                        height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"
                        stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      <svg v-else-if="geoBar.icon === 'warn'" class="lib-ico warn" viewBox="0 0 24 24" width="16"
                        height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
                        stroke-linejoin="round" aria-hidden="true"><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" /></svg>
                      <svg v-else class="lib-ico" viewBox="0 0 24 24" width="16" height="16" fill="none"
                        stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.5" /></svg>
                      <span class="lib-geo-text">{{ geoBar.text }}</span>
                      <span v-if="geoBar.count" class="lib-geo-count">{{ geoBar.count }}</span>
                      <button v-if="geoBar.closable" type="button" class="lib-geo-x" aria-label="关闭提示"
                        @click="dismissGeo">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor"
                          stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                      </button>
                    </div>
                    <div v-if="geoBar.icon === 'spin'" class="lib-geo-bar" role="progressbar"
                      :aria-valuenow="job?.index ?? 0" :aria-valuemax="job?.total ?? 0">
                      <div class="lib-geo-fill" :style="{ width: geoPct + '%' }"></div>
                    </div>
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

          <LibraryConfirm :show="confirmKind === 'geocode'" :title="geoTitle" confirm-text="开始查询"
            @confirm="startGeocode" @cancel="confirmKind = null">
            <template v-if="estimate">
              <div class="lc-main">
                <p class="lc-big"><span class="lc-num">{{ estimate.targetGroups }}</span> 个地点</p>
                <p class="lc-desc">{{ geoBody }}</p>
              </div>
              <div v-if="estimate.calls.length" class="lc-usage">
                <p class="lc-usage-title">预计用量</p>
                <div v-for="c in estimate.calls" :key="c.provider + c.sku" class="lc-usage-row">
                  <span>{{ providerName(c.provider) }} · {{ skuName(c.sku) }}</span>
                  <span class="lc-r">{{ c.calls.toLocaleString() }} 次</span>
                  <span v-if="c.calls > c.remaining" class="lc-r lc-warn">额度不足</span>
                  <span v-else class="lc-r lc-muted">剩余 {{ c.remaining.toLocaleString() }}</span>
                </div>
                <p v-if="estimate.calls.some((c) => c.calls > c.remaining)" class="lc-warn-note">额度不足的服务用完后会中途停止，已查询的结果会保留。</p>
              </div>
              <ul class="lc-notes">
                <li>手动填写的地名不受影响</li>
                <li v-if="estimate.sharedGroups > 0">其中 {{ estimate.sharedGroups }} 个地点与其他图库共用，会一起更新</li>
              </ul>
            </template>
          </LibraryConfirm>

          <LibraryConfirm :show="confirmKind === 'remove'" title="移除图库" confirm-text="移除" danger :busy="removing"
            :error="removeError" @confirm="doRemove" @cancel="confirmKind = null">
            <template v-if="cur">
              <p>将移除「{{ nameOf(cur) }}」的 {{ cur.photoCount }} 张照片记录，以及它们的缩略图和预览图。</p>
              <p class="lc-sub">原图文件不会被删除。之后重新添加这个文件夹可以恢复照片，但手动填写的地名和成片标记需要重做。</p>
            </template>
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
import HelpTip from '../settings/HelpTip.vue'
import WaterStat from './WaterStat.vue'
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
  placeGroups: number
  pendingGroups: number
  covers: { id: string; thumbnailUrl: string }[]
}

type ItemStatus =
  | { kind: 'wait' }
  | { kind: 'run'; p: number }
  | { kind: 'done'; r: RunScanResult }
  | { kind: 'fail' }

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

// 批量扫描：idle 未开始，running 进行中，done 已结束待刷新
const phase = ref<'idle' | 'running' | 'done'>('idle')
const statuses = ref<Record<string, ItemStatus>>({})
const running = computed(() => phase.value === 'running')

// 批量扫描的勾选模式：列表项显示复选框，picked 为已勾选图库的键
const selecting = ref(false)
const picked = ref<Set<string>>(new Set())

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
// 完成结果（供提示条显示）
const geoDone = ref<GeoJob | null>(null)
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
const removeDisabled = computed(() => busyAny.value || removing.value || selecting.value)
const geoPct = computed(() => {
  const j = job.value
  return j && j.total ? Math.min(100, Math.round(((j.index ?? 0) / j.total) * 100)) : 0
})
const geoTitle = computed(() => (geoMode.value === 'fill' ? '补全缺失的地名' : '全部重新请求地名'))
const geoBody = computed(() =>
  geoMode.value === 'fill'
    ? '还没有地名，将逐个向地图服务查询。'
    : '将全部重新查询，已有的自动地名会被新结果替换。',
)
const PROVIDERS: Record<string, string> = { amap: '高德', mapbox: 'Mapbox', google: 'Google' }
const SKUS: Record<string, string> = { regeo: '逆地理', geocode: '地理编码', nearby_pro: '周边地点' }
const providerName = (p: string) => PROVIDERS[p] ?? p
const skuName = (s: string) => SKUS[s] ?? s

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
const updatableKeys = computed(() => libs.value.filter(updatable).map(keyOf))
const allPicked = computed(() => updatableKeys.value.length > 0 && picked.value.size === updatableKeys.value.length)
const somePicked = computed(() => picked.value.size > 0 && !allPicked.value)

function enterSelect() {
  picked.value = new Set(updatableKeys.value)
  selecting.value = true
}

function exitSelect() {
  selecting.value = false
  picked.value = new Set()
}

function toggleAll() {
  picked.value = allPicked.value ? new Set() : new Set(updatableKeys.value)
}

// 勾选模式下点击列表项是切换勾选（不可扫描的忽略），否则是切换详情
function onItemClick(l: LibraryInfo) {
  if (!selecting.value) {
    selKey.value = keyOf(l)
    return
  }
  if (!updatable(l)) return
  const next = new Set(picked.value)
  const k = keyOf(l)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  picked.value = next
}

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

// 保留一位小数并向下取：只有全部带 GPS 才显示 100%，有但不足 0.1% 时显示 <0.1；末尾的 .0 去掉
function gpsPercent(l: LibraryInfo) {
  if (!l.photoCount || !l.gpsCount) return '0'
  // 先乘后除，避免 0.29 * 1000 = 289.99… 这类浮点误差被向下取成少 0.1
  const v = Math.floor((l.gpsCount * 1000) / l.photoCount) / 10
  return v === 0 ? '<0.1' : String(v)
}

function updateDisabled(l: LibraryInfo) {
  return running.value || selecting.value || !updatable(l)
}

function updateTitle(l: LibraryInfo) {
  if (l.root === null) return '未归属的照片没有可扫描的文件夹'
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

// 地理编码按钮：离线或没有 GPS 照片时禁用
function geoBase(l: LibraryInfo) {
  return busyAny.value || estimating.value !== null || (l.root !== null && !l.online) || l.gpsCount === 0
}

function geoBaseTitle(l: LibraryInfo) {
  if (l.root !== null && !l.online) return '文件夹当前无法访问'
  if (l.gpsCount === 0) return '这个图库没有带 GPS 的照片'
  return ''
}

const fillDisabled = (l: LibraryInfo) => geoBase(l) || l.pendingGroups === 0
const fillTitle = (l: LibraryInfo) => geoBaseTitle(l) || (l.pendingGroups === 0 ? '没有缺失的地名' : '')
const refreshDisabled = (l: LibraryInfo) => geoBase(l) || l.placeGroups === 0
const refreshTitle = (l: LibraryInfo) => geoBaseTitle(l) || (l.placeGroups === 0 ? '这个图库没有地点' : '')

// 「地理编码」行下方是否有反馈条
function geoShown(l: LibraryInfo) {
  if (job.value?.running) return true
  return !!(geoError.value || geoDone.value) && keyOf(l) === geoKey.value
}

// 反馈条内容
const geoBar = computed(() => {
  const j = job.value
  if (j?.running) {
    if (j.root === cur.value?.root) {
      return { icon: 'spin', text: '正在查询地名', count: `${j.index ?? 0} / ${j.total ?? 0}`, closable: false }
    }
    return { icon: 'info', text: '另一个图库正在查询地名', count: '', closable: false }
  }
  if (geoError.value) return { icon: 'warn', text: geoError.value, count: '', closable: true }
  const d = geoDone.value
  if (!d) return { icon: 'info', text: '', count: '', closable: false }
  if (d.error) return { icon: 'warn', text: `查询出错：${d.error}`, count: '', closable: true }
  let t = `已查询 ${d.done ?? 0} 个地点`
  if ((d.failed ?? 0) > 0) t += `，${d.failed} 个失败`
  if (d.quotaExceeded) t += '。额度用完，剩余的地点没有查询'
  return { icon: (d.failed ?? 0) > 0 ? 'warn' : 'ok', text: t, count: '', closable: true }
})

function dismissGeo() {
  geoError.value = ''
  geoDone.value = null
}

async function askGeocode(mode: GeocodeMode) {
  const l = cur.value
  if (!l) return
  geoKey.value = keyOf(l)
  geoError.value = ''
  geoDone.value = null
  geoMode.value = mode
  estimating.value = mode
  try {
    const est = (await postJson('/api/libraries/geocode/estimate', { root: l.root, mode })) as Estimate
    if (est.targetGroups === 0) {
      // 兜底：列表数据过期，重新加载
      await reloadList()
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
  geoDone.value = null
  try {
    const d = (await postJson('/api/libraries/geocode', { root: l.root, mode })) as { started: boolean; total: number }
    if (!d.started) {
      await reloadList()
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
  geoDone.value = s
  geoError.value = ''
  dirty.value = true
  // 刷新统计，保持当前选中项
  await reloadList()
}

// 只刷新列表数据，保持选中项
async function reloadList() {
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
    geoDone.value = null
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
    case 'run': return `扫描中 ${Math.round(s.p * 100)}%`
    case 'done': return `新增 ${s.r.added} · 更新 ${s.r.updated} · 清理 ${s.r.cleaned}`
    case 'fail': return '失败'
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

// 按列表顺序依次扫描已勾选的图库；未勾选的不显示状态
async function startBatch() {
  const chosen = picked.value
  const targets = libs.value.filter((l) => updatable(l) && chosen.has(keyOf(l)))
  if (!targets.length) return
  exitSelect()
  phase.value = 'running'
  const st: Record<string, ItemStatus> = {}
  for (const l of targets) st[keyOf(l)] = { kind: 'wait' }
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
  exitSelect()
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
  if (e.key !== 'Escape' || !props.show || scanOpen.value || running.value || confirmKind.value) return
  // 勾选模式下 Esc 只退出勾选，不关闭对话框
  if (selecting.value) exitSelect()
  else close()
}

watch(
  () => props.show,
  (v) => {
    if (!v) return
    phase.value = 'idle'
    statuses.value = {}
    exitSelect()
    selKey.value = null
    dirty.value = false
    confirmKind.value = null
    removedMsg.value = ''
    geoDone.value = null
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
  width: min(1120px, 94vw);
  height: min(800px, 92vh);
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
  font-family: var(--sd-font);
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
  width: 272px;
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

/* 勾选模式：同一行，左「全选」右按钮；窄屏放不下时按钮折到下一行并靠右 */
.lib-side-head.selecting {
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 4px;
}

.lib-check-all,
.lib-batch-btns .act-btn {
  white-space: nowrap;
}

.lib-batch-btns {
  display: flex;
  gap: 2px;
  margin-left: auto;
}

.lib-batch-btns .act-btn {
  padding: 0 10px;
}

/* 实心主按钮（与确认框一致） */
.lib-side .act-btn.primary {
  border: 0;
  background: var(--sd-chrome-strong);
  color: var(--sd-base);
}

.lib-side .act-btn.primary:hover:not(:disabled) {
  background: var(--sd-chrome-strong);
  color: var(--sd-base);
  opacity: 0.88;
}

.lib-check-all {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: var(--sd-ctl-h);
  padding: 0 6px;
  border: 0;
  border-radius: var(--sd-r-ctl);
  background: transparent;
  color: var(--sd-chrome-text);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.lib-check-all:hover {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-check-all:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

/* 复选框：未选为描边方框，选中填色并画对勾 / 横线 */
.lib-box {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1.5px solid var(--sd-chrome-text);
  border-radius: 4px;
  color: var(--sd-base);
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.lib-box.on {
  border-color: var(--sd-chrome-strong);
  background: var(--sd-chrome-strong);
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

/* 勾选模式下不可勾选的图库（未归属 / 离线） */
.lib-item.is-off {
  opacity: 0.45;
  cursor: default;
}

.lib-item.is-off:hover {
  color: var(--sd-chrome-text);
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
  font-family: var(--sd-font);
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

/* 列表末尾的虚线「添加图库」格 */
.lib-add {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  height: 52px;
  margin-top: 4px;
  padding: 0;
  border: 1px dashed color-mix(in srgb, var(--sd-chrome-text) 50%, transparent);
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: border-color 0.2s ease, color 0.2s ease;
}

.lib-add:hover:not(:disabled) {
  border-color: var(--sd-chrome-strong);
  color: var(--sd-chrome-strong);
}

.lib-add:disabled {
  opacity: 0.45;
  cursor: default;
}

.lib-add:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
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
  font-family: var(--sd-font);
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
  font-family: var(--sd-font);
  font-size: var(--sd-fs-title);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.lib-path {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  word-break: break-all;
}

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
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--sd-r-card);
  background: var(--ui-bg-accented);
}

/* 文字压在水位底纹之上 */
.lib-stat-label {
  position: relative;
  z-index: 1;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-stat-num {
  position: relative;
  z-index: 1;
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
  font-family: var(--sd-font);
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

.lib-state-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lib-ico {
  flex-shrink: 0;
  color: var(--ui-text-muted);
}

.lib-ico.ok {
  color: var(--sd-ok);
}

.lib-ico.warn {
  color: var(--sd-warn);
}

.lib-dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--sd-warn);
}

/* 反馈条：进度 / 结果 / 错误 */
.lib-geo {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--ui-bg-accented);
}

.lib-geo-main {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lib-geo-text {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--sd-fs-body);
  color: var(--ui-text);
}

.lib-geo.is-error .lib-geo-text {
  color: var(--ui-error, #e5484d);
}

.lib-geo-count {
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lib-geo-x {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.lib-geo-x:hover {
  color: var(--ui-text-highlighted);
}

.lib-spin {
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  flex-shrink: 0;
  margin: 1px;
  border: 2px solid var(--ui-border-accented);
  border-top-color: var(--ui-text-highlighted);
  border-radius: 50%;
  animation: lib-spin 0.8s linear infinite;
}

@keyframes lib-spin {
  to { transform: rotate(360deg); }
}

.lib-geo-bar {
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--ui-border-accented);
}

.lib-geo-fill {
  height: 100%;
  border-radius: 2px;
  background: var(--sd-ok);
  transition: width 0.4s ease;
}

/* 确认框内容（插槽内容，需 :deep） */
.lib-container :deep(.lc-main) {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lib-container :deep(.lc-big) {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
}

.lib-container :deep(.lc-num) {
  font-size: 28px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
}

.lib-container :deep(.lc-usage-title) {
  margin-bottom: 4px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-container :deep(.lc-usage-row) {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: 16px;
  padding: 7px 0;
  border-top: 1px solid var(--ui-border);
  font-size: var(--sd-fs-body);
  color: var(--ui-text);
}

.lib-container :deep(.lc-usage-row:last-of-type) {
  border-bottom: 1px solid var(--ui-border);
}

.lib-container :deep(.lc-r) {
  min-width: 72px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.lib-container :deep(.lc-muted) {
  color: var(--ui-text-muted);
}

.lib-container :deep(.lc-warn),
.lib-container :deep(.lc-warn-note) {
  color: var(--sd-warn);
}

.lib-container :deep(.lc-warn-note) {
  margin-top: 6px;
  font-size: var(--sd-fs-cap);
}

.lib-container :deep(.lc-notes) {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--sd-fs-cap);
  line-height: 1.7;
  color: var(--ui-text-muted);
}

.lib-container :deep(.lc-notes li) {
  position: relative;
  padding-left: 12px;
}

.lib-container :deep(.lc-notes li)::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0.8em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}

.lib-container :deep(.lc-sub) {
  font-size: var(--sd-fs-cap);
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
:global(html[data-motion='low'] .lib-box),
:global(html[data-motion='low'] .lib-check-all),
:global(html[data-motion='low'] .lib-close),
:global(html[data-motion='low'] .lib-add),
:global(html[data-motion='low'] .lib-geo-fill) {
  transition: none;
}
:global(html[data-motion='low'] .lib-spin) {
  animation: none;
}
</style>
