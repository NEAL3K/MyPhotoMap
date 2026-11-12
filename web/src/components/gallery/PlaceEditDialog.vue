<template>
  <Teleport to="body">
    <Transition name="pe-fade">
      <div v-if="show" class="settings-dialog pe-overlay" @pointerdown="onOverlayDown" @click.self="onOverlayClick">
        <div class="pe-container" role="dialog" aria-modal="true" aria-label="修改地点">
          <header class="pe-top">
            <img v-if="snap?.thumbnailUrl" class="pe-top-thumb" :src="snap.thumbnailUrl" alt="" draggable="false" />
            <div class="pe-top-text">
              <h2 class="pe-top-title">修改地点</h2>
              <p class="pe-top-sub">{{ subtitle }}</p>
            </div>
            <button type="button" class="pe-close" aria-label="关闭" title="关闭（Esc）" :disabled="placeSaving"
              @click="tryClose">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div class="pe-main">
            <div class="pe-body">
              <!-- 左栏：选名字 -->
              <section class="pe-col pe-names">
                <h3 class="pe-col-title">选名字</h3>
                <input ref="inputRef" v-model="placeText" class="text-input pe-input" type="text" maxlength="100"
                  placeholder="输入地名" aria-label="地名" spellcheck="false" />

                <div class="pe-cands">
                  <p v-if="placeLoading" class="pe-hint">读取中…</p>
                  <template v-else-if="placeGroup">
                    <div v-for="sec in placeSections" :key="sec.title" class="pe-section">
                      <div class="pe-section-title">{{ sec.title }}</div>
                      <button v-for="(c, i) in sec.items" :key="i" type="button" class="pe-cand"
                        :class="{ on: c.name === placeText }" :aria-pressed="c.name === placeText"
                        @click="placeText = c.name">
                        <span class="pe-cand-name">{{ c.name }}<span v-if="c === autoCandidate"
                            class="pe-auto-tag">自动</span></span>
                        <span class="pe-cand-meta">{{ candidateMeta(c) }}</span>
                      </button>
                      <template v-if="sec.far">
                        <p v-if="farFetched && !sec.items.length" class="pe-hint">附近 3 公里内没有找到</p>
                        <p v-if="farError" class="pe-hint pe-err">{{ farError }}</p>
                        <button v-if="!farFetched" type="button" class="pe-link pe-far-btn" :disabled="farLoading"
                          @click="fetchFar">
                          {{ farLoading ? '查找中…' : '查找远处的知名景点' }}
                        </button>
                      </template>
                    </div>
                    <p v-if="!placeSections.length" class="pe-hint">暂无候选</p>
                  </template>
                </div>
              </section>

              <!-- 右栏：选范围 -->
              <section class="pe-col pe-scope">
                <div class="pe-col-head">
                  <h3 class="pe-col-title">选范围</h3>
                  <p class="pe-legend"><span class="pe-thumb-dot pe-legend-dot" aria-hidden="true"></span>
                    已单独改过地名的照片；选「整组」时不会修改它们</p>
                </div>
                <div class="seg pe-seg" role="radiogroup" aria-label="修改范围">
                  <button v-for="o in scopeOptions" :key="o.value" type="button" class="seg-btn" role="radio"
                    :class="{ active: placeScope === o.value }" :aria-checked="placeScope === o.value"
                    @click="placeScope = o.value">{{ o.label }}</button>
                </div>

                <div class="pe-count-row">
                  <span>将修改 {{ targetCount ?? '…' }} 张</span>
                  <span v-if="placeScope === 'photos'" class="pe-pickbar">
                    <button type="button" class="pe-link" @click="pickAll(true)">全选</button>
                    <span aria-hidden="true">·</span>
                    <button type="button" class="pe-link" @click="pickAll(false)">全不选</button>
                  </span>
                </div>

                <div class="pe-grid-wrap" @scroll.passive="hideTip">
                  <p v-if="placeLoading" class="pe-hint">读取中…</p>
                  <div v-else class="pe-grid" :class="{ pickable: placeScope === 'photos' }">
                    <button v-for="ph in groupPhotos" :key="ph.id" type="button" class="pe-thumb"
                      :class="{ on: isTarget(ph), dim: !isTarget(ph), current: ph.id === snap?.id }"
                      :aria-pressed="placeScope === 'photos' ? isTarget(ph) : undefined"
                      :aria-disabled="placeScope !== 'photos' ? 'true' : undefined"
                      :aria-label="thumbName(ph)" :tabindex="placeScope === 'photos' ? 0 : -1"
                      @mouseenter="showTip($event, ph)" @mouseleave="hideTip" @focus="showTip($event, ph)"
                      @blur="hideTip" @click="onThumbClick(ph)">
                      <img v-if="ph.thumbnailUrl" :src="ph.thumbnailUrl" alt="" draggable="false" />
                      <span v-if="isTarget(ph)" class="pe-thumb-check" aria-hidden="true">
                        <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor"
                          stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M3.5 8.5l3 3 6-6.5" />
                        </svg>
                      </span>
                      <span v-if="ph.placeOverride" class="pe-thumb-dot"></span>
                      <span v-if="ph.id === snap?.id" class="pe-thumb-cur">当前</span>
                    </button>
                  </div>
                </div>
              </section>
            </div>

            <p v-if="placeError" class="pe-error" role="alert">{{ placeError }}</p>

            <footer class="pe-foot">
              <div class="pe-foot-left">
                <span class="pe-auto" :title="placeGroup?.autoName || ''">自动：{{ placeGroup?.autoName || '—' }}</span>
                <button type="button" class="pe-link" :disabled="regeoLoading || placeLoading" @click="regeocode">
                  {{ regeoLoading ? '获取中…' : '重新获取候选' }}
                </button>
              </div>
              <div class="pe-foot-right">
                <button type="button" class="act-btn quiet" :disabled="placeSaving || noPick"
                  @click="savePlace(true)">恢复自动</button>
                <button type="button" class="act-btn quiet" :disabled="placeSaving" @click="tryClose">取消</button>
                <button type="button" class="act-btn primary" :disabled="placeSaving || noPick"
                  @click="savePlace(false)">保存</button>
              </div>
            </footer>
          </div>
        </div>
        <!-- 缩略图的地名提示：放在遮罩层上，不受网格滚动区域裁剪 -->
        <div v-if="tip" class="pe-tip" :class="{ below: tip.below }" :style="{ left: tip.x + 'px', top: tip.y + 'px' }"
          aria-hidden="true">{{ tip.text }}</div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { usePhotosStore } from '../../stores/photos'
import type { Photo, PlaceGroup, PlaceGroupPhoto, PlaceCandidate } from '../../stores/photos'
import '../settings/settings.css'

const props = defineProps<{
  show: boolean
  // 正在编辑的照片（查看器里当前这张）
  photo: Photo | null
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
  // 地点组读取 / 更新后通知查看器（侧栏来源标签依赖它）
  (e: 'group', group: PlaceGroup): void
}>()

const store = usePhotosStore()

// 只改一张时用“选择照片”（默认只勾当前这张）
type Scope = 'group' | 'photos'
const scopeOptions: Array<{ value: Scope; label: string }> = [
  { value: 'group', label: '整组' },
  { value: 'photos', label: '选择照片' },
]

// 打开时记下照片的关键信息：关闭过渡期间 photo 可能已变化或为空
const snap = ref<{ id: string; groupId: number; thumbnailUrl?: string; city?: string | null } | null>(null)

const placeGroup = ref<PlaceGroup | null>(null)
const placeLoading = ref(false)
const placeError = ref('')
const placeText = ref('')
const placeScope = ref<Scope>('group')
// “选择照片”范围下勾选的照片 id
const pickedIds = ref<string[]>([])
const farLoading = ref(false)
const farError = ref('')
const placeSaving = ref(false)
const regeoLoading = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)
// 关闭 / 切换照片后丢弃迟到的响应
let placeToken = 0

watch(placeGroup, (g) => {
  if (g) emit('group', g)
})

// ---- 打开 / 关闭 ----
watch(() => props.show, (open) => {
  if (open) {
    window.addEventListener('keydown', onWindowKeydown, true)
    void openEditor()
  } else {
    window.removeEventListener('keydown', onWindowKeydown, true)
    resetPending()
    hideTip()
  }
})

// 切换到其他照片时自动关闭
watch(() => props.photo?.id, () => {
  if (props.show) emit('update:show', false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
})

function resetPending() {
  placeToken++
  placeLoading.value = false
  regeoLoading.value = false
  farLoading.value = false
  placeSaving.value = false
}

async function openEditor() {
  const p = props.photo
  if (!p?.placeGroupId) {
    emit('update:show', false)
    return
  }
  const token = ++placeToken
  snap.value = { id: p.id, groupId: p.placeGroupId, thumbnailUrl: p.thumbnailUrl, city: p.city }
  placeGroup.value = null
  placeText.value = p.locationName || ''
  placeScope.value = p.placeOverride ? 'photos' : 'group'
  pickedIds.value = [p.id]
  farError.value = ''
  placeError.value = ''
  placeLoading.value = true
  nextTick(() => {
    inputRef.value?.focus()
    inputRef.value?.select()
  })
  try {
    const g = await store.fetchPlaceGroup(p.placeGroupId)
    if (token === placeToken) placeGroup.value = g
  } catch (e: any) {
    if (token === placeToken) placeError.value = e?.message || String(e)
  } finally {
    if (token === placeToken) placeLoading.value = false
  }
}

// 保存中不允许关闭，避免结果无处显示
function tryClose() {
  if (placeSaving.value) return
  emit('update:show', false)
}

// 只有按下和松开都落在遮罩上才关闭，避免在输入框里拖选文字、松开在框外时误关
let downOnOverlay = false
function onOverlayDown(e: PointerEvent) {
  downOnOverlay = e.target === e.currentTarget
}
function onOverlayClick() {
  if (downOnOverlay) tryClose()
  downOnOverlay = false
}

// 对话框打开期间，所有按键都在捕获阶段拦下，不传给查看器：
// Esc 只关对话框，Enter 只在输入框里保存。浏览器的默认行为（输入、按钮的空格 / 回车触发）不受影响
function onWindowKeydown(e: KeyboardEvent) {
  if (!props.show) return
  e.stopPropagation()
  if (e.key === 'Escape') {
    e.preventDefault()
    tryClose()
  } else if (e.key === 'Enter' && !e.isComposing && e.target === inputRef.value) {
    e.preventDefault()
    void savePlace(false)
  }
}

// ---- 保存 ----
// 选择照片范围下没勾任何照片时禁用保存
const noPick = computed(() => placeScope.value === 'photos' && !pickedIds.value.length)

async function savePlace(restoreAuto: boolean) {
  const s = snap.value
  if (!s || placeSaving.value || noPick.value) return
  const name = restoreAuto ? null : placeText.value.trim() || null
  const token = placeToken
  placeSaving.value = true
  placeError.value = ''
  try {
    const g = await store.setPlace(s.id, placeScope.value, name,
      placeScope.value === 'photos' ? [...pickedIds.value] : undefined)
    if (token !== placeToken) return
    placeGroup.value = g
    placeSaving.value = false
    emit('update:show', false)
  } catch (e: any) {
    if (token === placeToken) {
      placeError.value = e?.message || String(e)
      placeSaving.value = false
    }
  }
}

// ---- 范围与照片网格 ----
const groupPhotos = computed(() => placeGroup.value?.photos ?? [])
const pickedSet = computed(() => new Set(pickedIds.value))

// 当前范围下这张照片是否会被修改：
// 整组是没有单张地名的全部照片；选择照片是勾选的
function isTarget(ph: PlaceGroupPhoto) {
  if (placeScope.value === 'group') return !ph.placeOverride
  return pickedSet.value.has(ph.id)
}

// ---- 缩略图的地名提示 ----
// 悬停或聚焦时在缩略图下方显示完整地名；靠近视口底部时改到上方
const tip = ref<{ text: string; x: number; y: number; below: boolean } | null>(null)

function thumbName(ph: PlaceGroupPhoto) {
  return (ph.locationName || '—') + (ph.placeOverride ? '（单张）' : '')
}

function showTip(e: Event, ph: PlaceGroupPhoto) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const below = r.bottom < window.innerHeight - 48
  // 水平方向留出边距，避免提示伸出视口
  const x = Math.min(Math.max(r.left + r.width / 2, 120), window.innerWidth - 120)
  tip.value = { text: thumbName(ph), x, y: below ? r.bottom + 6 : r.top - 6, below }
}

function hideTip() {
  tip.value = null
}

const targetCount = computed<number | null>(() => {
  if (placeScope.value === 'photos') return pickedIds.value.length
  return placeGroup.value ? groupPhotos.value.filter((p) => !p.placeOverride).length : null
})

function onThumbClick(ph: PlaceGroupPhoto) {
  if (placeScope.value !== 'photos') return
  pickedIds.value = pickedSet.value.has(ph.id)
    ? pickedIds.value.filter((id) => id !== ph.id)
    : [...pickedIds.value, ph.id]
}

function pickAll(all: boolean) {
  pickedIds.value = all ? groupPhotos.value.map((x) => x.id) : []
}

// ---- 远处景点与重新获取 ----
const farFetched = computed(() => !!placeGroup.value?.farFetchedAt)

// 按需查找远处知名景点；关闭 / 切换照片后丢弃迟到的响应
async function fetchFar() {
  const id = snap.value?.groupId
  if (!id || farLoading.value) return
  const token = placeToken
  farLoading.value = true
  farError.value = ''
  try {
    const g = await store.fetchFarCandidates(id)
    if (token === placeToken) placeGroup.value = g
  } catch (e: any) {
    if (token === placeToken) farError.value = e?.message || String(e)
  } finally {
    if (token === placeToken) farLoading.value = false
  }
}

async function regeocode() {
  const id = snap.value?.groupId
  if (!id || regeoLoading.value) return
  const token = placeToken
  regeoLoading.value = true
  placeError.value = ''
  try {
    const g = await store.regeocodePlaceGroup(id)
    if (token === placeToken) placeGroup.value = g
  } catch (e: any) {
    if (token === placeToken) placeError.value = e?.message || String(e)
  } finally {
    if (token === placeToken) regeoLoading.value = false
  }
}

// ---- 候选 ----
function formatDistance(d: number) {
  return d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`
}

function candidateMeta(c: PlaceCandidate) {
  const parts: string[] = []
  if (c.label) parts.push(c.label)
  if (c.source === 'osm-far' && c.sitelinks) parts.push(`${c.sitelinks} 种语言`)
  if (c.distance) parts.push(formatDistance(c.distance))
  return parts.join(' · ')
}

// 候选分段：所在地（包含或 50 m 内）/ 附近 / 远处知名 / 区域
const placeSections = computed(() => {
  const list = placeGroup.value?.candidates ?? []
  const here: PlaceCandidate[] = []
  const near: PlaceCandidate[] = []
  const far: PlaceCandidate[] = []
  const area: PlaceCandidate[] = []
  for (const c of list) {
    if (c.source.endsWith('-far')) far.push(c)
    else if (c.source === 'area') area.push(c)
    else if ((c.distance ?? 0) <= 50) here.push(c)
    else near.push(c)
  }
  // 附近按人气排名排序（Google 候选有 rank；没有 rank 的保持原顺序排在后面）
  near.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
  return [
    { title: '所在地', items: here, far: false },
    { title: '附近', items: near, far: false },
    // 远处知名段始终显示，用来放“查找”按钮
    { title: '远处知名', items: far, far: true },
    { title: '区域', items: area, far: false },
  ].filter((s) => s.far || s.items.length)
})

// 自动挑选结果对应的候选（打“自动”标记）
const autoCandidate = computed(() => {
  const g = placeGroup.value
  if (!g?.autoName) return null
  return g.candidates.find((c) => c.name === g.autoName && !c.source.endsWith('-far')) ?? null
})

// ---- 标题栏副标题：城市 · 这一组共 N 张 ----
const subtitle = computed(() => {
  const parts: string[] = []
  const city = snap.value?.city || placeGroup.value?.city
  if (city) parts.push(city)
  if (placeGroup.value) parts.push(`这一组共 ${placeGroup.value.photoCount} 张`)
  return parts.join(' · ') || (placeLoading.value ? '读取中…' : '')
})
</script>

<style scoped>
.pe-overlay {
  position: fixed;
  inset: 0;
  /* 盖在照片查看器（1000）之上 */
  z-index: 1100;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
}

/* 配色与设置对话框一致 */
.pe-container {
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
  max-height: min(760px, 90vh);
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid #d6d0c3;
  background: var(--sd-base);
  color: var(--ui-text);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

:global(html.dark .pe-container) {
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

/* 标题栏之外的内容区：底色与控件配色同设置页右侧 */
.pe-main {
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;

  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  background: var(--sd-content);
}

:global(html.dark .pe-main) {
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
}

/* ---- 标题栏 ---- */
.pe-top {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  padding: 12px 14px 12px 20px;
  border-bottom: 1px solid var(--sd-chrome-line);
  background: var(--sd-chrome-tint);
}

.pe-top-thumb {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 8px;
  object-fit: cover;
  background: var(--sd-chrome-hover);
}

.pe-top-text {
  flex: 1;
  min-width: 0;
}

.pe-top-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--sd-chrome-strong);
}

.pe-top-sub {
  margin: 2px 0 0;
  font-size: var(--sd-fs-cap);
  color: var(--sd-chrome-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pe-top-sub:empty {
  display: none;
}

.pe-close {
  display: grid;
  flex: none;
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

.pe-close:hover:not(:disabled) {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.pe-close:disabled {
  opacity: 0.4;
  cursor: default;
}

.pe-close:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

/* ---- 两栏主体 ---- */
.pe-body {
  display: flex;
  flex: 1 1 auto;
  min-height: min(340px, 45vh);
}

.pe-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
  padding: 16px 20px;
  box-sizing: border-box;
}

.pe-names {
  flex: 1 1 0;
  border-right: 1px solid var(--ui-border);
}

.pe-scope {
  flex: 1.2 1 0;
}

.pe-col-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.pe-input {
  flex: none;
}

.pe-cands,
.pe-grid-wrap {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
}

.pe-hint {
  margin: 6px 0 2px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.pe-err {
  color: var(--ui-error, #e5484d);
  word-break: break-all;
}

/* ---- 候选列表 ---- */
.pe-section + .pe-section {
  margin-top: 10px;
}

.pe-section-title {
  margin-bottom: 2px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.pe-cand {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  width: 100%;
  padding: 5px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text);
  font-size: var(--sd-fs-body);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.pe-cand:hover {
  background: color-mix(in srgb, var(--ui-bg-accented) 60%, transparent);
}

.pe-cand.on {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
  box-shadow: inset 2px 0 0 var(--sd-chrome-strong);
}

.pe-cand:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -1px;
}

.pe-cand-name {
  word-break: break-all;
}

.pe-cand-meta {
  flex: none;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

/* 候选里的“自动”小标记 */
.pe-auto-tag {
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--ui-bg-accented);
  color: var(--ui-text-muted);
  font-size: 11px;
}

.pe-cand.on .pe-auto-tag {
  background: var(--ui-bg);
}

.pe-far-btn {
  margin-top: 4px;
}

.pe-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-cap);
  text-decoration: underline;
  cursor: pointer;
}

.pe-link:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
}

.pe-link:disabled {
  opacity: 0.5;
  cursor: default;
}

/* ---- 右栏：范围 ---- */
.pe-seg {
  display: flex;
  width: 100%;
}

.pe-seg .seg-btn {
  flex: 1;
  min-width: 0;
  padding: 0 6px;
  font-size: var(--sd-fs-body);
}

.pe-count-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 18px;
  font-size: var(--sd-fs-body);
  color: var(--ui-text);
}

.pe-pickbar {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-text-muted);
}

.pe-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: 8px;
  padding: 2px;
}

.pe-thumb {
  position: relative;
  aspect-ratio: 1;
  padding: 0;
  border: 0;
  border-radius: 8px;
  overflow: hidden;
  background: var(--ui-bg-accented);
  cursor: default;
}

.pe-grid.pickable .pe-thumb {
  cursor: pointer;
}

.pe-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: opacity 0.15s ease;
}

/* 不会被修改的照片变暗 */
.pe-thumb.dim img {
  opacity: 0.32;
}

/* 会被修改的照片：描边 + 右上角的勾 */
.pe-thumb.on::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px solid var(--sd-chrome-strong);
  border-radius: 8px;
  pointer-events: none;
}

.pe-thumb:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.pe-thumb-check {
  position: absolute;
  top: 4px;
  right: 4px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--sd-chrome-strong);
  color: var(--sd-content);
}

/* 已单独改过地名的小圆点 */
.pe-thumb-dot {
  position: absolute;
  left: 5px;
  top: 5px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--sd-warn);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
}

.pe-thumb-cur {
  position: absolute;
  left: 4px;
  bottom: 4px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.62);
  color: #fff;
  font-size: 11px;
  line-height: 1.3;
}

/* 缩略图的地名提示：悬停时浮在缩略图下方，显示完整地名 */
.pe-tip {
  position: fixed;
  z-index: 1;
  max-width: 240px;
  padding: 4px 8px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.82);
  color: #fff;
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
  word-break: break-word;
  pointer-events: none;
  transform: translate(-50%, -100%);
}

.pe-tip.below {
  transform: translate(-50%, 0);
}

/* 右栏标题行：左边标题，右边图例 */
.pe-col-head {
  display: flex;
  flex: none;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.pe-col-head .pe-col-title {
  flex: none;
}

.pe-legend {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  min-width: 0;
  text-align: right;
  font-size: var(--sd-fs-cap);
  line-height: 1.4;
  color: var(--ui-text-muted);
}

.pe-legend-dot {
  position: static;
  flex: none;
}

/* ---- 错误与底栏 ---- */
.pe-error {
  flex: none;
  margin: 0;
  padding: 8px 20px;
  border-top: 1px solid var(--ui-border);
  background: color-mix(in srgb, var(--ui-error, #e5484d) 10%, transparent);
  color: var(--ui-error, #e5484d);
  font-size: var(--sd-fs-cap);
  line-height: 1.4;
  word-break: break-all;
}

.pe-foot {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 12px 20px;
  border-top: 1px solid var(--ui-border);
}

.pe-foot-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1 1 200px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.pe-auto {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pe-foot-left .pe-link {
  flex: none;
}

.pe-foot-right {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.pe-main .act-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.pe-main .act-btn:disabled:hover {
  background: transparent;
  color: var(--ui-text-muted);
}

/* 实心主按钮（与图库对话框一致） */
.pe-main .act-btn.primary {
  border: 0;
  background: var(--sd-chrome-strong);
  color: var(--sd-base);
}

.pe-main .act-btn.primary:hover:not(:disabled),
.pe-main .act-btn.primary:disabled:hover {
  background: var(--sd-chrome-strong);
  color: var(--sd-base);
  opacity: 0.88;
}

.pe-main .act-btn.primary:disabled:hover {
  opacity: 0.4;
}

/* ---- 进出场 ---- */
.pe-fade-enter-active,
.pe-fade-leave-active {
  transition: opacity 0.2s ease;
}

.pe-fade-enter-active .pe-container,
.pe-fade-leave-active .pe-container {
  transition: transform 0.2s ease;
}

.pe-fade-enter-from,
.pe-fade-leave-to {
  opacity: 0;
}

.pe-fade-enter-from .pe-container,
.pe-fade-leave-to .pe-container {
  transform: scale(0.96) translateY(8px);
}

/* 窄屏：两栏改为上下堆叠，整个主体一起滚动，两个列表各自限高 */
@media (max-width: 640px) {
  .pe-top {
    padding: 10px 10px 10px 16px;
  }

  .pe-body {
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
  }

  .pe-col {
    flex: none;
    padding: 14px 16px;
  }

  .pe-names {
    border-right: 0;
    border-bottom: 1px solid var(--ui-border);
  }

  .pe-cands {
    flex: none;
    max-height: 220px;
  }

  .pe-grid-wrap {
    flex: none;
    max-height: 200px;
  }

  .pe-error,
  .pe-foot {
    padding-left: 16px;
    padding-right: 16px;
  }
}

/* 低动效：无动画 */
:global(html[data-motion='low'] .pe-fade-enter-active),
:global(html[data-motion='low'] .pe-fade-leave-active),
:global(html[data-motion='low'] .pe-fade-enter-active .pe-container),
:global(html[data-motion='low'] .pe-fade-leave-active .pe-container),
:global(html[data-motion='low'] .pe-cand),
:global(html[data-motion='low'] .pe-close),
:global(html[data-motion='low'] .pe-thumb img) {
  transition: none;
}
</style>
