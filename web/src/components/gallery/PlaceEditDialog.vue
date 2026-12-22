<template>
  <Teleport to="body">
    <Transition name="pe-fade">
      <div v-if="show" class="settings-dialog pe-overlay" @pointerdown="onOverlayDown" @click.self="onOverlayClick">
        <div ref="containerRef" class="pe-container" role="dialog" aria-modal="true" aria-label="地点" tabindex="-1">
          <header class="pe-top" :inert="confirmOpen">
            <img v-if="snap?.thumbnailUrl" class="pe-top-thumb" :src="snap.thumbnailUrl" alt="" draggable="false" />
            <div class="pe-top-text">
              <h2 class="pe-top-title">地点</h2>
              <p class="pe-top-sub">{{ subtitle }}</p>
            </div>
            <button type="button" class="pe-close" aria-label="关闭" :disabled="placeSaving"
              @click="tryClose">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div class="pe-main" :inert="confirmOpen">
            <div class="pe-body">
              <!-- 左栏：地点组列表（窄屏折叠成顶部的下拉选择） -->
              <aside class="pe-side">
                <select class="pe-select" :value="selectedId ?? ''" aria-label="地点组" :disabled="placeSaving"
                  @change="onSelectChange">
                  <option v-if="selectedId === null" value="" disabled>
                    {{ groupsLoading ? '读取中…' : '没有地点组' }}
                  </option>
                  <optgroup v-for="sec in sectionsAll" :key="sec.key" :label="sec.title">
                    <option v-for="g in sec.items" :key="g.id" :value="g.id">{{ groupName(g) }} · {{ g.photoCount }} 张
                    </option>
                  </optgroup>
                </select>

                <div class="pe-side-wide">
                  <div class="pe-search">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
                      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <circle cx="11" cy="11" r="7" />
                      <path d="M20 20l-3.5-3.5" />
                    </svg>
                    <input v-model="search" type="text" placeholder="搜索地名或城市" spellcheck="false"
                      aria-label="搜索地点组" />
                  </div>
                  <SegmentedControl v-model="filter" class="pe-filter" aria-label="筛选" :options="filterOptions" />

                  <nav ref="listRef" class="pe-list" aria-label="地点组列表">
                    <p v-if="groupsLoading" class="pe-side-hint">读取中…</p>
                    <p v-else-if="groupsError" class="pe-side-hint pe-err">{{ groupsError }}</p>
                    <p v-else-if="!groups.length" class="pe-side-hint">还没有地点组</p>
                    <p v-else-if="!sectionsFiltered.length" class="pe-side-hint">没有符合条件的地点组</p>
                    <template v-else>
                      <div v-for="sec in sectionsFiltered" :key="sec.key" class="pe-gsec">
                        <div class="pe-gsec-title">{{ sec.title }}</div>
                        <button v-for="g in sec.items" :key="g.id" type="button" class="pe-gitem"
                          :class="{ active: g.id === selectedId }" :data-gid="g.id"
                          :aria-current="g.id === selectedId ? 'true' : undefined" @click="requestSelect(g.id)">
                          <span class="pe-gthumb">
                            <img v-if="g.coverThumbnailUrl" :src="g.coverThumbnailUrl" alt="" loading="lazy"
                              draggable="false" />
                          </span>
                          <span class="pe-gtext">
                            <span class="pe-gname">{{ groupName(g) }}</span>
                            <span class="pe-gsub">
                              <span>{{ g.photoCount }} 张</span>
                              <span v-if="g.overrideName" class="pe-gtag">整组</span>
                              <span v-if="g.overrideCount" class="pe-gtag">含单张 {{ g.overrideCount }}</span>
                            </span>
                          </span>
                        </button>
                      </div>
                    </template>
                  </nav>
                </div>
              </aside>

              <!-- 中栏：地名 -->
              <section class="pe-col pe-names">
                <h3 class="pe-col-title">地名</h3>
                <input ref="inputRef" v-model="placeText" class="text-input pe-input" type="text" maxlength="100"
                  placeholder="输入地名" aria-label="地名" spellcheck="false" :disabled="noGroup" />

                <div class="pe-cands">
                  <p v-if="placeLoading" class="pe-hint">读取中…</p>
                  <p v-else-if="noGroup" class="pe-hint">没有选中的地点组</p>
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

              <!-- 右栏：应用范围 -->
              <section class="pe-col pe-scope">
                <div class="pe-col-head">
                  <h3 class="pe-col-title">应用范围</h3>
                  <p class="pe-legend"><span class="pe-thumb-dot pe-legend-dot" aria-hidden="true"></span>
                    已单独改过地名的照片；选「整组」时不会修改它们</p>
                </div>
                <SegmentedControl v-model="placeScope" class="pe-seg" aria-label="修改范围" :options="scopeOptions" />

                <div class="pe-count-row">
                  <span>将修改 {{ targetCount ?? '…' }} 张</span>
                  <span v-if="placeScope === 'photos'" class="pe-pickbar">
                    <button type="button" class="pe-link" @click="pickAll(true)">全选</button>
                    <span aria-hidden="true">·</span>
                    <button type="button" class="pe-link" @click="pickAll(false)">全不选</button>
                  </span>
                </div>

                <div ref="gridWrapRef" class="pe-grid-wrap">
                  <p v-if="placeLoading" class="pe-hint">读取中…</p>
                  <div v-else class="pe-grid" :class="{ pickable: placeScope === 'photos' }">
                    <button v-for="ph in groupPhotos" :key="ph.id" type="button" class="pe-thumb"
                      :class="{ on: isTarget(ph), dim: !isTarget(ph), current: ph.id === snap?.id }"
                      :aria-pressed="placeScope === 'photos' ? isTarget(ph) : undefined"
                      :aria-disabled="placeScope !== 'photos' ? 'true' : undefined"
                      :aria-label="thumbName(ph)" :tabindex="placeScope === 'photos' ? 0 : -1"
                      v-tooltip.bottom="thumbName(ph)" @click="onThumbClick(ph)">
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
                <span class="pe-auto" v-tooltip.overflow="placeGroup?.autoName ? `自动：${placeGroup.autoName}` : ''">自动：{{ placeGroup?.autoName || '—' }}</span>
                <button type="button" class="pe-link" :disabled="regeoLoading || placeLoading || noGroup"
                  @click="regeocode">
                  {{ regeoLoading ? '获取中…' : '重新获取候选' }}
                </button>
                <span v-if="savedTip" class="pe-saved" role="status">
                  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M3.5 8.5l3 3 6-6.5" />
                  </svg>
                  已保存
                </span>
              </div>
              <div class="pe-foot-right">
                <button type="button" class="act-btn quiet" :disabled="placeSaving || noPick || noGroup"
                  @click="savePlace(true)">恢复自动</button>
                <button type="button" class="act-btn quiet" :disabled="placeSaving" @click="tryClose">取消</button>
                <button v-tooltip="saveTip" type="button" class="act-btn primary"
                  :disabled="placeSaving || noGroup" :aria-disabled="saveTip ? 'true' : undefined"
                  :aria-description="saveTip || undefined" @click="savePlace(false)">保存</button>
              </div>
            </footer>
          </div>

          <!-- 切换地点组时的未保存修改确认 -->
          <Transition name="pe-fade">
            <div v-if="confirmOpen" class="pe-confirm" @click.self="keepEditing">
              <div class="pe-confirm-panel" role="alertdialog" aria-modal="true" aria-label="有未保存的修改">
                <h3 class="pe-confirm-title">有未保存的修改</h3>
                <p class="pe-confirm-body">当前地点组的名称或范围尚未保存，切换后将丢失这些修改。</p>
                <div class="pe-confirm-actions">
                  <button type="button" class="act-btn quiet" @click="discardAndSwitch">放弃修改</button>
                  <button ref="keepBtnRef" type="button" class="act-btn primary" @click="keepEditing">继续编辑</button>
                </div>
              </div>
            </div>
          </Transition>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { usePhotosStore } from '../../stores/photos'
import type { Photo, PlaceGroup, PlaceGroupPhoto, PlaceGroupSummary, PlaceCandidate } from '../../stores/photos'
import '../settings/settings.css'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import { defaultScopeState, saveBlockedReason, PLACE_SCOPE_OPTIONS as scopeOptions } from './placeScope'
import type { PlaceScope } from './placeScope'

const props = defineProps<{
  show: boolean
  // 从 PhotoViewer 打开时传入当前照片：默认选中它所在的组；从菜单打开时不传
  photo?: Photo | null
}>()

const emit = defineEmits<{
  (e: 'update:show', value: boolean): void
}>()

const store = usePhotosStore()

// 打开时记下照片的关键信息（仅从查看器打开时有）：关闭过渡期间 photo 可能已变化或为空
const snap = ref<{
  id: string
  groupId: number
  thumbnailUrl?: string
  city?: string | null
  locationName?: string | null
  placeOverride?: string | null
} | null>(null)

// ---- 左栏：地点组列表 ----
const groups = ref<PlaceGroupSummary[]>([])
const groupsLoading = ref(false)
const groupsError = ref('')
const selectedId = ref<number | null>(null)
const search = ref('')
type Filter = 'all' | 'edited' | 'pending'
const filter = ref<Filter>('all')
// “未完成”只在存在未完成组时出现，并带数量
const incompleteCount = computed(() => groups.value.filter((g) => g.incomplete).length)
const filterOptions = computed<Array<{ value: Filter; label: string }>>(() => {
  const opts: Array<{ value: Filter; label: string }> = [
    { value: 'all', label: '全部' },
    { value: 'edited', label: '手动命名' },
  ]
  if (incompleteCount.value > 0) opts.push({ value: 'pending', label: `未完成 ${incompleteCount.value}` })
  return opts
})
// 未完成组清零后（如重新获取候选成功），选中的“未完成”筛选回到“全部”
watch(incompleteCount, (n) => {
  if (n === 0 && filter.value === 'pending') filter.value = 'all'
})
const listRef = ref<HTMLElement | null>(null)
const gridWrapRef = ref<HTMLElement | null>(null)

// ---- 当前选中组的编辑状态 ----
const placeGroup = ref<PlaceGroup | null>(null)
const placeLoading = ref(false)
const placeError = ref('')
const placeText = ref('')
const placeScope = ref<PlaceScope>('photos')
// “选择照片”范围下勾选的照片 id
const pickedIds = ref<string[]>([])
const farLoading = ref(false)
const farError = ref('')
const placeSaving = ref(false)
const regeoLoading = ref(false)
const savedTip = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)
// 打开该组时的默认值：用来判断是否有未保存的修改
const baseline = ref<{ text: string; scope: PlaceScope; picked: string[] }>({ text: '', scope: 'photos', picked: [] })
// 关闭 / 切换组后丢弃迟到的响应：openToken 管整个对话框，placeToken 管当前选中的组
let openToken = 0
let placeToken = 0
let savedTimer: ReturnType<typeof setTimeout> | undefined

const noGroup = computed(() => selectedId.value === null)

// 把最新数据同步到左栏对应项
watch(placeGroup, (g) => {
  if (!g) return
  applyGroupToList(g)
})

// ---- 打开 / 关闭（含背景滚动锁定） ----
const containerRef = ref<HTMLElement>()
let unlockScroll: (() => void) | null = null
let lastFocus: HTMLElement | null = null
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'])

function guardScrollKeys(e: KeyboardEvent) {
  if (!SCROLL_KEYS.has(e.key) || e.defaultPrevented) return
  const t = e.target
  if (t instanceof HTMLElement) {
    if (containerRef.value?.contains(t) || t.closest('[role="dialog"]')) return
    if (t.isContentEditable || t.closest('input, textarea, select, button, a[href]')) return
  }
  e.preventDefault()
}

function lockScroll() {
  if (unlockScroll) return
  unlockScroll = lockPageScroll()
  document.addEventListener('keydown', guardScrollKeys, true)
  lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  nextTick(() => containerRef.value?.focus({ preventScroll: true }))
}

function unlockScrollNow() {
  if (!unlockScroll) return
  unlockScroll()
  unlockScroll = null
  document.removeEventListener('keydown', guardScrollKeys, true)
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true })
  lastFocus = null
}

watch(() => props.show, (open, prev) => {
  if (open) {
    lockScroll()
    window.addEventListener('keydown', onWindowKeydown, true)
    void openEditor()
  } else {
    unlockScrollNow()
    window.removeEventListener('keydown', onWindowKeydown, true)
    if (prev) resetPending()
  }
}, { immediate: true })

// 从查看器打开时，切换到其他照片自动关闭；从菜单打开时不适用
watch(() => props.photo?.id, () => {
  if (props.show && snap.value) emit('update:show', false)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  unlockScrollNow()
  clearTimeout(savedTimer)
})

function resetPending() {
  openToken++
  placeToken++
  placeLoading.value = false
  regeoLoading.value = false
  farLoading.value = false
  placeSaving.value = false
  groupsLoading.value = false
  confirmOpen.value = false
  pendingId.value = null
  clearTimeout(savedTimer)
  savedTip.value = false
}

async function openEditor() {
  const p = props.photo
  if (p && !p.placeGroupId) {
    emit('update:show', false)
    return
  }
  const token = ++openToken
  snap.value = p
    ? {
        id: p.id,
        groupId: p.placeGroupId as number,
        thumbnailUrl: p.thumbnailUrl,
        city: p.city,
        locationName: p.locationName,
        placeOverride: p.placeOverride,
      }
    : null
  search.value = ''
  filter.value = 'all'
  groups.value = []
  groupsError.value = ''
  selectedId.value = null
  placeGroup.value = null
  placeError.value = ''
  farError.value = ''
  confirmOpen.value = false
  pendingId.value = null
  savedTip.value = false

  if (snap.value) {
    // 查看器：先选中照片所在的组，列表并行读取
    applySelect(snap.value.groupId)
    nextTick(() => {
      inputRef.value?.focus()
      inputRef.value?.select()
    })
    void loadGroups(token)
  } else {
    // 菜单：等列表读完，选中第一组
    placeLoading.value = true
    await loadGroups(token)
    if (token !== openToken) return
    placeLoading.value = false
    const first = sectionsAll.value[0]?.items[0]
    if (first) {
      applySelect(first.id)
      nextTick(() => {
        inputRef.value?.focus()
        inputRef.value?.select()
      })
    }
  }
}

async function loadGroups(token: number) {
  groupsLoading.value = true
  groupsError.value = ''
  try {
    const list = await store.fetchPlaceGroups()
    if (token !== openToken) return
    groups.value = list
    scrollSelectedIntoView()
  } catch (e: any) {
    if (token === openToken) groupsError.value = e?.message || String(e)
  } finally {
    if (token === openToken) groupsLoading.value = false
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
  if (downOnOverlay) {
    if (confirmOpen.value) keepEditing()
    else tryClose()
  }
  downOnOverlay = false
}

// 对话框打开期间，所有按键都在捕获阶段拦下，不传给查看器：
// Esc 只关对话框（确认层打开时只收起确认层），Enter 只在输入框里保存。浏览器的默认行为（输入、按钮的空格 / 回车触发）不受影响
function onWindowKeydown(e: KeyboardEvent) {
  if (!props.show) return
  e.stopPropagation()
  if (e.key === 'Escape') {
    e.preventDefault()
    if (confirmOpen.value) keepEditing()
    else tryClose()
  } else if (e.key === 'Enter' && !e.isComposing && e.target === inputRef.value) {
    e.preventDefault()
    void savePlace(false)
  }
}

// ---- 列表的名称、分段、筛选 ----
// 最终地名：整组手动名 → 自动名 → 城市名 → 未命名
function groupName(g: Pick<PlaceGroupSummary, 'overrideName' | 'autoName' | 'city'>) {
  return g.overrideName || g.autoName || g.city || '未命名'
}

// 组的最终地名（不含“未命名”兜底），用作输入框预填
function finalName(g: Pick<PlaceGroupSummary, 'overrideName' | 'autoName' | 'city'>) {
  return g.overrideName || g.autoName || g.city || ''
}

interface GroupSection {
  key: string
  title: string
  items: PlaceGroupSummary[]
}

function timeOf(g: PlaceGroupSummary) {
  const t = g.startTime ? Date.parse(g.startTime) : NaN
  return Number.isNaN(t) ? null : t
}

// 按拍摄时间从新到旧排序，同一“年月 · 城市”归一段；无时间的组排最后
function buildSections(list: PlaceGroupSummary[]): GroupSection[] {
  const sorted = [...list].sort((a, b) => {
    const ta = timeOf(a)
    const tb = timeOf(b)
    if (ta === null && tb === null) return b.id - a.id
    if (ta === null) return 1
    if (tb === null) return -1
    return tb - ta || b.id - a.id
  })
  const map = new Map<string, GroupSection>()
  for (const g of sorted) {
    // 年月按拍摄地当地日期（后端给出），不按本机时区
    const month = g.startDay?.slice(0, 7)
    const timeLabel = month ? `${Number(month.slice(0, 4))} 年 ${Number(month.slice(5))} 月` : '未知时间'
    const key = `${month ?? 'none'}|${g.city || ''}`
    let sec = map.get(key)
    if (!sec) {
      // 有时间没城市时只写年月；没时间有城市写“未知时间 · 城市”；两者都没有只写“未知时间”
      sec = { key, title: g.city ? `${timeLabel} · ${g.city}` : timeLabel, items: [] }
      map.set(key, sec)
    }
    sec.items.push(g)
  }
  return [...map.values()]
}

const sectionsAll = computed(() => buildSections(groups.value))

const sectionsFiltered = computed(() => {
  const q = search.value.trim().toLowerCase()
  const f = filter.value
  if (!q && f === 'all') return sectionsAll.value
  const keep = (g: PlaceGroupSummary) => {
    if (f === 'edited' && !(g.overrideName || g.overrideCount > 0)) return false
    if (f === 'pending' && !g.incomplete) return false
    if (q && !groupName(g).toLowerCase().includes(q) && !(g.city || '').toLowerCase().includes(q)) return false
    return true
  }
  return sectionsAll.value
    .map((s) => ({ ...s, items: s.items.filter(keep) }))
    .filter((s) => s.items.length)
})

// 把服务端返回的最新组数据同步到左栏对应项（封面和第一张照片不变）
function applyGroupToList(g: PlaceGroup) {
  const i = groups.value.findIndex((x) => x.id === g.id)
  if (i < 0) return
  const old = groups.value[i]
  groups.value[i] = {
    ...old,
    overrideName: g.overrideName,
    autoName: g.autoName,
    city: g.city,
    country: g.country,
    district: g.district,
    startTime: g.startTime,
    startDay: g.startDay,
    endTime: g.endTime,
    photoCount: g.photoCount,
    overrideCount: g.photos ? g.photos.filter((p) => p.placeOverride).length : old.overrideCount,
    incomplete: !g.geocodedAt || !!g.geocodeError,
  }
}

function scrollSelectedIntoView() {
  nextTick(() => {
    const id = selectedId.value
    if (id === null) return
    listRef.value?.querySelector<HTMLElement>(`[data-gid="${id}"]`)?.scrollIntoView({ block: 'nearest' })
  })
}

// ---- 选中一个组 ----
// 选中组并读取详情；输入框、范围、勾选都重置为该组的默认值（也是“未保存修改”的比较基准）
function applySelect(id: number) {
  const token = ++placeToken
  selectedId.value = id
  placeGroup.value = null
  placeError.value = ''
  farError.value = ''
  farLoading.value = false
  regeoLoading.value = false
  clearTimeout(savedTimer)
  savedTip.value = false

  const s = snap.value
  if (s && s.groupId === id) {
    // 照片所在的组：照片的当前地名
    placeText.value = s.locationName || ''
  } else {
    const sum = groups.value.find((g) => g.id === id)
    placeText.value = sum ? finalName(sum) : ''
  }
  resetScope(id)
  baseline.value = { text: placeText.value, scope: placeScope.value, picked: [...pickedIds.value] }

  placeLoading.value = true
  scrollSelectedIntoView()
  void (async () => {
    try {
      const g = await store.fetchPlaceGroup(id)
      if (token === placeToken) placeGroup.value = g
    } catch (e: any) {
      if (token === placeToken) placeError.value = e?.message || String(e)
    } finally {
      if (token === placeToken) {
        placeLoading.value = false
        nextTick(scrollCurrentThumbIntoView)
      }
    }
  })()
}

// 应用范围和勾选回到默认值（换组、保存后都走这里）
function resetScope(groupId: number) {
  const d = defaultScopeState(snap.value, groupId)
  placeScope.value = d.scope
  pickedIds.value = d.picked
}

// 当前照片排在后面时，把照片列表滚到能看见它的位置；只滚列表本身，不带动对话框
function scrollCurrentThumbIntoView() {
  const wrap = gridWrapRef.value
  const thumb = wrap?.querySelector<HTMLElement>('.pe-thumb.current')
  if (!wrap || !thumb) return
  const top = thumb.offsetTop - wrap.offsetTop
  if (top >= wrap.scrollTop && top + thumb.offsetHeight <= wrap.scrollTop + wrap.clientHeight) return
  wrap.scrollTop = top - (wrap.clientHeight - thumb.offsetHeight) / 2
}

// ---- 切换组时的未保存修改 ----
const confirmOpen = ref(false)
const pendingId = ref<number | null>(null)
const keepBtnRef = ref<HTMLButtonElement | null>(null)

// 输入框文字、范围、（选择照片范围下的）勾选与打开该组时的默认值不同
const isDirty = computed(() => {
  if (selectedId.value === null) return false
  const b = baseline.value
  if (placeText.value !== b.text || placeScope.value !== b.scope) return true
  if (placeScope.value === 'photos') {
    if (pickedIds.value.length !== b.picked.length) return true
    const set = new Set(b.picked)
    return pickedIds.value.some((id) => !set.has(id))
  }
  return false
})

function requestSelect(id: number) {
  if (id === selectedId.value || placeSaving.value) return
  if (isDirty.value) {
    pendingId.value = id
    confirmOpen.value = true
    nextTick(() => keepBtnRef.value?.focus())
    return
  }
  applySelect(id)
}

// 窄屏的下拉选择：确认前先把控件还原成当前组，实际切换后再由 selectedId 驱动
function onSelectChange(e: Event) {
  const el = e.target as HTMLSelectElement
  const id = Number(el.value)
  el.value = selectedId.value === null ? '' : String(selectedId.value)
  if (Number.isFinite(id)) requestSelect(id)
}

function discardAndSwitch() {
  const id = pendingId.value
  confirmOpen.value = false
  pendingId.value = null
  if (id !== null) applySelect(id)
}

function keepEditing() {
  confirmOpen.value = false
  pendingId.value = null
}

// ---- 保存 ----
// 选择照片范围下没勾任何照片时不能保存
const blockedReason = computed(() => saveBlockedReason(placeScope.value, pickedIds.value))
const noPick = computed(() => !!blockedReason.value)
// 「保存」只因没勾照片而不可用时不用 disabled：按钮要能悬浮、能用 Tab 聚焦，才看得到、读得到原因
// （点击和回车由 savePlace 里的 noPick 挡下）
const saveTip = computed(() => (!placeSaving.value && !noGroup.value ? blockedReason.value : ''))

async function savePlace(restoreAuto: boolean) {
  const gid = selectedId.value
  if (gid === null || placeSaving.value || noPick.value) return
  // 接口要一张照片来定位组：照片所在的组用当前照片，其他组用组内第一张
  const s = snap.value
  const photoId = s && s.groupId === gid
    ? s.id
    : placeGroup.value?.photos?.[0]?.id ?? groups.value.find((g) => g.id === gid)?.firstPhotoId
  if (!photoId) return
  const name = restoreAuto ? null : placeText.value.trim() || null
  const token = placeToken
  placeSaving.value = true
  placeError.value = ''
  try {
    const g = await store.setPlace(photoId, placeScope.value, name,
      placeScope.value === 'photos' ? [...pickedIds.value] : undefined)
    if (token !== placeToken) return
    placeGroup.value = g
    placeSaving.value = false
    if (snap.value) {
      emit('update:show', false)
    } else {
      // 菜单：留在当前组，输入框和范围回到该组的默认值，并给出短暂的“已保存”提示
      placeText.value = finalName(g)
      resetScope(gid)
      baseline.value = { text: placeText.value, scope: placeScope.value, picked: [...pickedIds.value] }
      savedTip.value = true
      clearTimeout(savedTimer)
      savedTimer = setTimeout(() => { savedTip.value = false }, 2200)
    }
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

// 缩略图的地名提示由 v-tooltip 负责：悬停或键盘聚焦时显示完整地名
function thumbName(ph: PlaceGroupPhoto) {
  return (ph.locationName || '—') + (ph.placeOverride ? '（单张）' : '')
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

// 按需查找远处知名景点；关闭 / 切换组后丢弃迟到的响应
async function fetchFar() {
  const id = selectedId.value
  if (!id || farLoading.value) return
  const token = placeToken
  farLoading.value = true
  farError.value = ''
  try {
    const g = await store.fetchFarCandidates(id)
    if (token === placeToken) placeGroup.value = g
  } catch (e: any) {
    if (token === placeToken) farError.value = `查找失败：${e?.message || String(e)}`
  } finally {
    if (token === placeToken) farLoading.value = false
  }
}

async function regeocode() {
  const id = selectedId.value
  if (!id || regeoLoading.value) return
  const token = placeToken
  regeoLoading.value = true
  placeError.value = ''
  try {
    const g = await store.regeocodePlaceGroup(id)
    if (token === placeToken) placeGroup.value = g
  } catch (e: any) {
    if (token === placeToken) placeError.value = `获取失败：${e?.message || String(e)}`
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

// ---- 标题栏副标题：城市 · 这一组共 N 张（针对选中的组）----
const subtitle = computed(() => {
  if (selectedId.value === null) return groupsLoading.value ? '读取中…' : ''
  const sum = groups.value.find((g) => g.id === selectedId.value)
  const s = snap.value
  const parts: string[] = []
  const city = placeGroup.value?.city || sum?.city || (s && s.groupId === selectedId.value ? s.city : null)
  if (city) parts.push(city)
  const count = placeGroup.value?.photoCount ?? sum?.photoCount
  if (count !== undefined) parts.push(`这一组共 ${count} 张`)
  return parts.join(' · ') || (placeLoading.value ? '读取中…' : '')
})
</script>

<style scoped>
.pe-overlay {
  /* 弹窗挂在 body 下，继承不到画廊页的字体，这里同样默认楷体 */
  font-family: var(--font-kaiti);
  position: fixed;
  inset: 0;
  /* 盖在照片查看器（1000）之上 */
  z-index: 1100;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
  overscroll-behavior: contain;
}

.pe-container:focus {
  outline: none;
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

  position: relative;
  display: flex;
  flex-direction: column;
  width: min(1240px, 94vw);
  /* 固定高度（同设置对话框）：切换组、内容多少都不改变对话框大小 */
  height: min(760px, 90vh);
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

/* ---- 三栏主体 ---- */
.pe-body {
  display: flex;
  flex: 1 1 auto;
  min-height: min(340px, 45vh);
}

/* ---- 左栏：地点组列表（观感参照图库对话框的左侧列表） ---- */
.pe-side {
  display: flex;
  flex: none;
  flex-direction: column;
  width: 272px;
  min-height: 0;
  padding: 12px;
  box-sizing: border-box;
  border-right: 1px solid var(--sd-chrome-line);
  background: var(--sd-base);
}

.pe-side-wide {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
}

/* 窄屏才出现的下拉选择 */
.pe-select {
  display: none;
  box-sizing: border-box;
  width: 100%;
  height: var(--sd-ctl-h);
  padding: 0 8px;
  border: 1px solid var(--sd-chrome-line);
  border-radius: var(--sd-r-ctl);
  background: var(--sd-chrome-field);
  color: var(--sd-chrome-strong);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
}

.pe-select:disabled {
  opacity: 0.5;
}

.pe-search {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: var(--sd-ctl-h);
  padding: 0 9px;
  border: 1px solid var(--sd-chrome-line);
  border-radius: var(--sd-r-ctl);
  background: var(--sd-chrome-field);
  color: var(--sd-chrome-text);
}

.pe-search:focus-within {
  border-color: var(--sd-chrome-text);
}

.pe-search input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sd-chrome-strong);
  font-size: var(--sd-fs-body);
}

.pe-search input::placeholder {
  color: var(--sd-chrome-text);
}

/* 筛选：沿用分段按钮，换成侧栏的配色 */
.pe-filter {
  display: flex;
  width: 100%;
  background: var(--sd-chrome-hover);
}

.pe-filter :deep(.seg-btn) {
  flex: 1;
  min-width: 0;
  padding: 0 4px;
  color: var(--sd-chrome-text);
  font-size: var(--sd-fs-body);
}

.pe-filter :deep(.seg-btn:hover) {
  color: var(--sd-chrome-strong);
}

/* 选中滑块：日间露出所在栏的底色（阴影沿用公共样式）；夜间用公共样式里比底槽亮的滑块 */
.pe-filter :deep(.seg-thumb) {
  background: var(--sd-base);
}

.pe-filter :deep(.seg-btn.active) {
  color: var(--sd-chrome-strong);
}

.pe-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
}

.pe-side-hint {
  margin: 8px 4px;
  font-size: var(--sd-fs-cap);
  line-height: 1.5;
  color: var(--sd-chrome-text);
}

.pe-gsec + .pe-gsec {
  margin-top: 8px;
}

.pe-gsec-title {
  padding: 4px 8px 2px;
  font-size: var(--sd-fs-cap);
  color: var(--sd-chrome-text);
}

.pe-gitem {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.pe-gitem:hover {
  color: var(--sd-chrome-strong);
}

.pe-gitem.active {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.pe-gitem:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: -1px;
}

.pe-gthumb {
  flex: none;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: 8px;
  background: var(--sd-chrome-hover);
}

.pe-gthumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pe-gtext {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.pe-gname {
  overflow: hidden;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pe-gsub {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  font-size: var(--sd-fs-cap);
  white-space: nowrap;
}

.pe-gtag {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-text);
  font-size: 11px;
  line-height: 1.5;
}

.pe-gitem.active .pe-gtag {
  background: var(--sd-chrome-field);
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
}

/* 三栏的滚动区：细、半透明，并与内容留出间隙 */
.pe-list,
.pe-cands,
.pe-grid-wrap {
  padding-right: 6px;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--sd-chrome-text) 35%, transparent) transparent;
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

.pe-seg :deep(.seg-btn) {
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

/* 菜单打开时保存成功的短暂提示 */
.pe-saved {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  color: var(--sd-ok);
}

/* ---- 切换组时的未保存修改确认层 ---- */
.pe-confirm {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.4);
}

.pe-confirm-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 400px;
  max-width: 100%;
  padding: 22px 24px;
  box-sizing: border-box;
  border-radius: 12px;
  border: 1px solid var(--sd-chrome-line);
  background: var(--sd-content);
  color: var(--ui-text);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.3);
  /* 确认层不在 .pe-main 内，单独套一份日夜配色 */
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
}

:global(html.dark .pe-confirm-panel) {
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
}

.pe-confirm-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--sd-chrome-strong);
}

.pe-confirm-body {
  margin: 0;
  font-size: var(--sd-fs-body);
  line-height: 1.6;
  color: var(--ui-text-muted);
}

.pe-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.pe-confirm .act-btn.primary {
  border: 0;
  background: var(--ui-text-highlighted);
  color: var(--ui-bg);
}

.pe-confirm .act-btn.primary:hover {
  background: var(--ui-text-highlighted);
  color: var(--ui-bg);
  opacity: 0.88;
}

.pe-foot-right {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
}

.pe-main .act-btn:disabled,
.pe-main .act-btn[aria-disabled='true'] {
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

.pe-main .act-btn.primary:disabled:hover,
.pe-main .act-btn.primary[aria-disabled='true']:hover {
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

/* 中等宽度：三栏放不下时收窄左栏和各栏边距，右栏标题行允许折行 */
@media (min-width: 641px) and (max-width: 1000px) {
  .pe-side {
    width: 208px;
    padding: 10px;
  }

  .pe-col {
    padding: 12px 14px;
  }

  .pe-col-head {
    flex-wrap: wrap;
    gap: 2px 12px;
  }

  .pe-legend {
    text-align: left;
  }
}

/* 窄屏：地点组列表折叠成顶部的下拉选择；中、右栏上下堆叠，整个主体一起滚动，两个列表各自限高 */
@media (max-width: 640px) {
  .pe-top {
    padding: 10px 10px 10px 16px;
  }

  .pe-side {
    width: auto;
    padding: 10px 16px;
    border-right: 0;
    border-bottom: 1px solid var(--sd-chrome-line);
  }

  .pe-select {
    display: block;
  }

  .pe-side-wide {
    display: none;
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
:global(html[data-motion='low'] .pe-gitem),
:global(html[data-motion='low'] .pe-close),
:global(html[data-motion='low'] .pe-thumb img) {
  transition: none;
}
</style>
