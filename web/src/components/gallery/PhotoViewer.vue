<template>
    <Teleport to="body">
        <Transition name="viewer">
            <div v-if="photo" class="viewer" :class="{ 'info-open': infoOpen }" role="dialog" aria-modal="true"
                :aria-label="photo.title || '照片查看'" @click.capture="onViewerClickCapture">
                <!-- 背景：当前照片缩略图放大模糊 -->
                <div class="viewer-bg-wrap">
                    <Transition name="bg-fade">
                        <div :key="photo.id" class="viewer-bg" :style="{ backgroundImage: photo.thumbnailUrl ? `url(&quot;${photo.thumbnailUrl}&quot;)` : undefined }"></div>
                    </Transition>
                </div>

                <div class="main-view">
                    <div ref="stageRef" class="stage" :class="{ zoomed: isZoomed, dragging: isDragging }" @click.self="close">
                        <div class="stage-inner">
                            <!-- 先显示缩略图占位，原图加载完成后淡入覆盖 -->
                            <div ref="frameRef" class="frame" :class="{ 'has-ratio': frameStyle }" :style="frameStyle">
                                <div class="zoom-layer" :style="transformStyle" @dblclick="onImageDblclick">
                                    <img v-if="photo.thumbnailUrl" class="img thumb-img" :src="photo.thumbnailUrl" alt="" decoding="async" draggable="false" />
                                    <img v-if="photo.originalUrl && !originalFailed" :key="photo.id" class="img original-img"
                                        :class="{ loaded: originalLoaded }" :src="photo.originalUrl" :alt="photo.title || ''" decoding="async" draggable="false"
                                        @load="onOriginalLoad" @error="originalFailed = true" />
                                </div>
                            </div>
                        </div>

                        <div v-if="!originalLoaded && !originalFailed" class="status">原图加载中…</div>
                        <div v-else-if="originalFailed" class="status">原图无法显示，当前为缩略图</div>
                        <button v-if="isZoomed" class="status zoom-indicator" title="还原（Esc）" @click="resetZoom()">
                            {{ scalePercent }}% · 还原
                        </button>
                    </div>

                    <button v-if="hasPrev" class="nav-btn nav-prev" title="上一张（←）" @click="go(-1)">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M15 6l-6 6 6 6" />
                        </svg>
                    </button>
                    <button v-if="hasNext" class="nav-btn nav-next" title="下一张（→）" @click="go(1)">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M9 6l6 6-6 6" />
                        </svg>
                    </button>

                    <div class="top-actions">
                        <span class="counter">{{ index + 1 }} / {{ photos.length }}</span>
                        <button class="pill-btn" :class="{ active: inPf }" :title="inPf ? '从作品集中移出' : '加入作品集'"
                            @click="togglePortfolio">
                            {{ inPf ? '移出作品集' : '加入作品集' }}
                        </button>
                        <button v-if="focusPoint" class="icon-btn" :class="{ active: focusView }" title="放大到对焦点（F）"
                            @click="toggleFocusZoom">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
                                <path d="M12 9v6M9 12h6" />
                            </svg>
                        </button>
                        <button class="icon-btn" :class="{ active: infoOpen }" title="照片信息" @click="infoOpen = !infoOpen">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <circle cx="12" cy="12" r="9" />
                                <path d="M12 11v6M12 7.5v.01" />
                            </svg>
                        </button>
                        <button class="icon-btn shortcuts-btn" :class="{ active: shortcutsOpen }" title="快捷键"
                            @click="shortcutsOpen = !shortcutsOpen">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <rect x="2.5" y="6" width="19" height="12" rx="2" />
                                <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
                            </svg>
                        </button>
                        <button class="icon-btn" title="关闭（Esc）" @click="close">
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M6 6l12 12M18 6L6 18" />
                            </svg>
                        </button>
                    </div>

                    <!-- 快捷键面板 -->
                    <Transition name="fade">
                        <div v-if="shortcutsOpen" class="shortcuts-panel">
                            <h3 class="group-title">快捷键</h3>
                            <div class="shortcut-list">
                                <template v-for="s in shortcuts" :key="s.desc">
                                    <div class="shortcut-keys">
                                        <span v-if="s.mouse" class="shortcut-mouse">{{ s.keys[0] }}</span>
                                        <template v-else>
                                            <kbd v-for="k in s.keys" :key="k">{{ k }}</kbd>
                                        </template>
                                    </div>
                                    <div class="shortcut-desc">{{ s.desc }}</div>
                                </template>
                            </div>
                        </div>
                    </Transition>

                    <!-- 底部胶片条 -->
                    <div ref="filmstripRef" class="filmstrip">
                        <button v-for="(p, i) in photos" :key="p.id" class="film-thumb" :class="{ active: i === index }"
                            :data-active="i === index || undefined" :title="p.title" @click="select(p.id)">
                            <img :src="p.thumbnailUrl" alt="" loading="lazy" />
                        </button>
                    </div>
                </div>

                <!-- 右侧信息栏 -->
                <aside v-if="infoOpen" class="sidebar">
                    <h2 class="sidebar-title">{{ photo.title || fileName }}</h2>

                    <section class="info-group">
                        <h3 class="group-title">基本信息</h3>
                        <template v-for="row in basicRows" :key="row.label">
                            <!-- 地点行：可编辑 -->
                            <div v-if="row.label === '地点'" class="place-block">
                                <div class="info-row">
                                    <span class="info-label">{{ row.label }}</span>
                                    <span class="info-value place-value">
                                        <span class="place-badge">{{ placeBadge }}</span>
                                        <span>{{ row.value }}</span>
                                        <button v-if="photo.placeGroupId" class="place-edit-btn" :class="{ active: placeEditing }"
                                            title="修改地点" @click="togglePlaceEditor">
                                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                                                stroke-linecap="round" stroke-linejoin="round">
                                                <path d="M12 20h9" />
                                                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                                            </svg>
                                        </button>
                                    </span>
                                </div>

                                <div v-if="placeEditing" class="place-editor" @keydown.stop="onPlaceEditorKeydown">
                                    <input ref="placeInputRef" v-model="placeText" class="place-input" type="text"
                                        maxlength="100" placeholder="输入地名" />

                                    <div v-if="placeLoading" class="place-hint">读取中…</div>
                                    <div v-else-if="placeError" class="place-hint place-error">{{ placeError }}</div>
                                    <template v-else-if="placeGroup">
                                        <div v-for="sec in placeSections" :key="sec.title" class="place-section">
                                            <div class="place-section-title">{{ sec.title }}</div>
                                            <button v-for="(c, i) in sec.items" :key="i" class="place-cand" type="button"
                                                @click="placeText = c.name">
                                                <span class="place-cand-name">{{ c.name }}<span v-if="c === autoCandidate"
                                                        class="place-auto-tag">自动</span></span>
                                                <span class="place-cand-meta">{{ candidateMeta(c) }}</span>
                                            </button>
                                            <template v-if="sec.far">
                                                <div v-if="farFetched && !sec.items.length" class="place-hint">附近 3 公里内没有找到</div>
                                                <div v-if="farError" class="place-hint place-error">{{ farError }}</div>
                                                <button v-if="!farFetched" class="place-link place-far-btn" type="button"
                                                    :disabled="farLoading" @click="fetchFar">
                                                    {{ farLoading ? '查找中…' : '查找远处的知名景点' }}
                                                </button>
                                            </template>
                                        </div>
                                        <div v-if="!placeSections.length" class="place-hint">暂无候选</div>
                                    </template>

                                    <div class="place-scope">
                                        <label><input v-model="placeScope" type="radio" value="photo" />仅这张</label>
                                        <label><input v-model="placeScope" type="radio" value="group" />整组（{{
                                            placeGroup?.photoCount ?? '…' }} 张）</label>
                                        <label><input v-model="placeScope" type="radio" value="photos" />选择照片…</label>
                                    </div>

                                    <div v-if="placeScope === 'photos'" class="place-pick">
                                        <div class="place-pick-bar">
                                            <button class="place-link" type="button" @click="pickAll(true)">全选</button>
                                            <button class="place-link" type="button" @click="pickAll(false)">全不选</button>
                                        </div>
                                        <div class="place-grid">
                                            <label v-for="ph in placeGroup?.photos ?? []" :key="ph.id" class="place-thumb"
                                                :title="(ph.locationName || '—') + (ph.placeOverride ? '（单张）' : '')">
                                                <img v-if="ph.thumbnailUrl" :src="ph.thumbnailUrl" alt="" draggable="false" />
                                                <input v-model="pickedIds" type="checkbox" :value="ph.id" />
                                                <span v-if="ph.placeOverride" class="place-thumb-dot"></span>
                                                <span class="place-thumb-name">{{ ph.locationName || '—' }}</span>
                                            </label>
                                        </div>
                                        <div class="place-hint">已选 {{ pickedIds.length }} 张</div>
                                    </div>

                                    <div class="place-actions">
                                        <button class="place-btn primary" :disabled="placeSaving || noPick" @click="savePlace(false)">保存</button>
                                        <button class="place-btn" :disabled="placeSaving || noPick" @click="savePlace(true)">恢复自动</button>
                                        <button class="place-btn" :disabled="placeSaving" @click="closePlaceEditor">取消</button>
                                    </div>

                                    <div class="place-foot">
                                        <span>自动：{{ placeGroup?.autoName || '—' }}</span>
                                        <button class="place-link" :disabled="regeoLoading || placeLoading" @click="regeocode">
                                            {{ regeoLoading ? '获取中…' : '重新获取候选' }}
                                        </button>
                                    </div>
                                </div>
                            </div>
                            <div v-else class="info-row">
                                <span class="info-label">{{ row.label }}</span>
                                <span class="info-value">{{ row.value }}</span>
                            </div>
                        </template>
                    </section>

                    <section v-if="shootingRows.length" class="info-group">
                        <h3 class="group-title">拍摄参数</h3>
                        <template v-for="row in shootingRows" :key="row.label">
                            <div class="info-row">
                                <span class="info-label">{{ row.label }}</span>
                                <span class="info-value">{{ row.value }}</span>
                            </div>
                        </template>
                    </section>
                </aside>
            </div>
        </Transition>
    </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { usePanZoom } from './usePanZoom'
import type { Photo, PlaceGroup, PlaceCandidate } from '../../stores/photos'
import { useMotion } from '../../composables/motion'
import { usePhotosStore } from '../../stores/photos'
import { inPortfolio } from '../../utils/portfolio'

const props = defineProps<{
    // 查看器内切换的照片顺序（与画廊当前排序一致）
    photos: Photo[]
    // 当前查看的照片 id，为 null 时关闭
    photoId: string | null
}>()

const emit = defineEmits<{
    (e: 'update:photoId', id: string | null): void
}>()

const { isLow } = useMotion()

const index = computed(() => (props.photoId ? props.photos.findIndex((p) => p.id === props.photoId) : -1))
const photo = computed<Photo | null>(() => (index.value >= 0 ? props.photos[index.value] : null))
const hasPrev = computed(() => index.value > 0)
const hasNext = computed(() => index.value >= 0 && index.value < props.photos.length - 1)

// ---- 作品集：加入 / 移出（自动识别的修图默认已在作品集内）----
const store = usePhotosStore()
const inPf = computed(() => !!photo.value && inPortfolio(photo.value))

async function togglePortfolio() {
    const p = photo.value
    if (!p) return
    try {
        await store.setPortfolioPick(p.id, inPf.value ? 'exclude' : 'add')
    } catch (e) {
        console.error('更新作品集失败', e)
    }
}

// 宽屏默认展开信息栏，窄屏默认收起
const infoOpen = ref(window.innerWidth >= 900)

function select(id: string) {
    emit('update:photoId', id)
}

function go(delta: number) {
    const target = props.photos[index.value + delta]
    if (target) select(target.id)
}

function close() {
    emit('update:photoId', null)
}

// ---- 原图加载状态 ----
const originalLoaded = ref(false)
const originalFailed = ref(false)

// 原图 3000 万像素级：img 用 decoding="async"，并等 decode() 完成再标记已加载，
// 否则浏览器在绘制时同步解码约 0.4s，期间画面停住、其他动画卡死
function onOriginalLoad(e: Event) {
    const img = e.target as HTMLImageElement
    const id = photo.value?.id
    const done = () => {
        if (photo.value?.id !== id) return // 解码期间已切走，忽略
        originalLoaded.value = true
    }
    if (img.decode) img.decode().then(done, done)
    else done()
}

watch(() => photo.value?.id, () => {
    originalLoaded.value = false
    originalFailed.value = false
    resetZoom(false)
})

// ---- 缩放 / 平移 ----
// 放大区域边长占整图宽高的比例
const FOCUS_ZOOM_SIZE = 0.2
const focusPoint = computed(() => photo.value?.exif?.FocusPoint ?? null)

const stageRef = ref<HTMLElement | null>(null)
const frameRef = ref<HTMLElement | null>(null)

// 最大缩放（按原图像素）：400%
const MAX_PIXEL_ZOOM = 4

// 原图宽度（像素，按显示方向）：优先取已加载原图的实际尺寸，其次用数据库记录的宽度
function imagePixelWidth() {
    const img = stageRef.value?.querySelector<HTMLImageElement>('.original-img.loaded')
    return img?.naturalWidth || photo.value?.width || 0
}

// 显示为 100% 时的缩放比：原图 1 像素对应屏幕 1 个物理像素。
// 缩放比 k 以"适应画框"为 1，画框宽 W 个 CSS 像素 = W × devicePixelRatio 个物理像素
function oneToOneScale(frameWidth: number, ratio = window.devicePixelRatio) {
    const natural = imagePixelWidth()
    if (!natural || !frameWidth) return 0
    return natural / (frameWidth * ratio)
}

// 屏幕缩放比例（窗口移到另一块屏幕、浏览器缩放时会变，此时会触发 resize）
const dpr = ref(window.devicePixelRatio)
function onWindowResize() {
    dpr.value = window.devicePixelRatio
}

// 最大缩放：不小于 4 倍和对焦放大倍数，且原图可放大到 MAX_PIXEL_ZOOM
function maxScale(frameWidth: number) {
    return Math.max(4, 1 / FOCUS_ZOOM_SIZE, MAX_PIXEL_ZOOM * oneToOneScale(frameWidth))
}

const { transformStyle, isZoomed, isDragging, focusView, scale, frameWidth, zoomAt, zoomToRegion, reset } =
    usePanZoom({ stageRef, frameRef, isLow, maxScale })

// 按原图像素计算的显示百分比。缩放比 k 相对适应画框，窗口或信息栏改变画框宽度时 k 不变，
// 实际的像素倍率随之变化，因此这里依赖画框宽度、屏幕缩放比例和原图是否加载完成
const scalePercent = computed(() => {
    void originalLoaded.value
    const base = oneToOneScale(frameWidth.value, dpr.value)
    return base ? Math.round((scale.value / base) * 100) : Math.round(scale.value * 100)
})

function resetZoom(animated = true) {
    reset(animated)
}

// 双击：放大时还原；未放大时以双击位置为中心放大到 100%（原图比屏幕小时改为放大 2 倍）
function onImageDblclick(e: MouseEvent) {
    if (isZoomed.value) {
        reset(true)
        return
    }
    const base = oneToOneScale(frameRef.value?.offsetWidth ?? 0)
    zoomAt(base > 1.05 ? base : 2, e.clientX, e.clientY)
}

// 已在对焦视图则还原，否则放大到对焦点（以对焦点为中心并限制在图内）
function toggleFocusZoom() {
    const fp = focusPoint.value
    if (!fp) return
    if (focusView.value) {
        reset(true)
        return
    }
    const s = FOCUS_ZOOM_SIZE
    const clamp = (v: number) => Math.min(Math.max(v, s / 2), 1 - s / 2)
    zoomToRegion(clamp(fp.x) - s / 2, clamp(fp.y) - s / 2, s)
}

// 按照片比例确定画框，缩略图与原图叠放在同一画框内，切换时不跳动
const frameStyle = computed(() => {
    const p = photo.value
    const ratio = p?.aspectRatio || (p?.width && p?.height ? p.width / p.height : undefined)
    return ratio ? { '--ratio': String(ratio) } : undefined
})

// ---- 胶片条：当前项保持居中 ----
const filmstripRef = ref<HTMLElement | null>(null)

// 刚打开时直接定位到当前项，之后切换照片才平滑滚动
watch(index, async (i, prev) => {
    if (i < 0) return
    const opening = prev === undefined || prev < 0
    await nextTick()
    const el = filmstripRef.value?.querySelector<HTMLElement>('[data-active]')
    const smooth = !opening && !isLow.value
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: smooth ? 'smooth' : ('instant' as ScrollBehavior) })
}, { immediate: true })

// ---- 打开时锁定页面滚动 ----
watch(() => photo.value !== null, (open) => {
    document.documentElement.style.overflow = open ? 'hidden' : ''
}, { immediate: true })

// 查看的照片因刷新等原因不存在时自动关闭
watch(index, (i) => {
    if (props.photoId && i < 0) close()
})

// ---- 地点编辑 ----
const placeEditing = ref(false)
const placeGroup = ref<PlaceGroup | null>(null)
const placeLoading = ref(false)
const placeError = ref('')
const placeText = ref('')
const placeScope = ref<'photo' | 'group' | 'photos'>('group')
// “选择照片…”范围下勾选的照片 id
const pickedIds = ref<string[]>([])
const farLoading = ref(false)
const farError = ref('')
const placeSaving = ref(false)
const regeoLoading = ref(false)
// 输入框位于 v-for 的行模板内，Vue 会把这个 ref 收集成数组
const placeInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null)
// 切换照片后丢弃迟到的响应
let placeToken = 0

// 名字来源标记：单张覆盖 > 整组覆盖 > 自动
const placeBadge = computed(() => {
    const p = photo.value
    if (!p?.placeGroupId) return ''
    if (p.placeOverride) return '单张'
    if (placeGroup.value?.overrideName) return '整组'
    return '自动'
})

function closePlaceEditor() {
    placeEditing.value = false
    placeToken++
    placeLoading.value = false
    regeoLoading.value = false
    farLoading.value = false
    placeSaving.value = false
}

async function togglePlaceEditor() {
    if (placeEditing.value) return closePlaceEditor()
    const p = photo.value
    if (!p?.placeGroupId) return
    const token = ++placeToken
    placeEditing.value = true
    placeText.value = p.locationName || ''
    placeScope.value = p.placeOverride ? 'photo' : 'group'
    pickedIds.value = [p.id]
    farError.value = ''
    placeError.value = ''
    placeLoading.value = true
    nextTick(() => {
        const el = placeInputRef.value
        ;(Array.isArray(el) ? el[0] : el)?.focus()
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

async function savePlace(restoreAuto: boolean) {
    const p = photo.value
    if (!p || placeSaving.value) return
    const name = restoreAuto ? null : placeText.value.trim() || null
    const token = placeToken
    placeSaving.value = true
    placeError.value = ''
    try {
        const g = await store.setPlace(p.id, placeScope.value, name,
            placeScope.value === 'photos' ? [...pickedIds.value] : undefined)
        if (token !== placeToken) return
        placeGroup.value = g
        closePlaceEditor()
    } catch (e: any) {
        if (token === placeToken) {
            placeError.value = e?.message || String(e)
            placeSaving.value = false
        }
    }
}

// 选择照片范围下没勾任何照片时禁用保存
const noPick = computed(() => placeScope.value === 'photos' && !pickedIds.value.length)

function pickAll(all: boolean) {
    pickedIds.value = all ? (placeGroup.value?.photos ?? []).map((x) => x.id) : []
}

const farFetched = computed(() => !!placeGroup.value?.farFetchedAt)

// 按需查找远处知名景点；切换照片 / 关闭后丢弃迟到的响应
async function fetchFar() {
    const id = photo.value?.placeGroupId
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
    const id = photo.value?.placeGroupId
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

// 编辑区内的按键不冒泡到查看器：Enter 保存，Esc 只取消编辑
function onPlaceEditorKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
        e.preventDefault()
        closePlaceEditor()
    } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT'
        && (e.target as HTMLInputElement).type === 'text') {
        e.preventDefault()
        savePlace(false)
    }
}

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

// 切换照片时收起编辑区，并清掉上一张的组数据
watch(() => photo.value?.id, () => {
    closePlaceEditor()
    placeGroup.value = null
    pickedIds.value = []
})

// ---- 快捷键面板 ----
const shortcutsOpen = ref(false)

watch(photo, (p) => {
    if (!p) shortcutsOpen.value = false
})

// 面板打开时，点击面板以外的地方先收起面板（捕获阶段处理）。
// 点在图片或空白处只收起面板，不再触发退出放大、关闭查看器；
// 点在按钮上（翻页、胶片条、顶栏）照常生效。
function onViewerClickCapture(e: MouseEvent) {
    if (!shortcutsOpen.value) return
    const target = e.target as Element | null
    if (target?.closest('.shortcuts-panel, .shortcuts-btn')) return
    shortcutsOpen.value = false
    if (!target?.closest('button')) e.stopPropagation()
}

// 快捷键说明列表，修改 onKeydown 时需同步更新
const shortcuts: Array<{ keys: string[]; desc: string; mouse?: boolean }> = [
    { keys: ['←', '→'], desc: '上一张 / 下一张' },
    { keys: ['F'], desc: '放大到对焦点 / 还原（仅限有对焦点的照片）' },
    { keys: ['Esc'], desc: '依次关闭本面板、还原缩放、关闭查看器' },
    { keys: ['滚轮'], desc: '以指针为中心放大 / 缩小', mouse: true },
    { keys: ['拖动'], desc: '放大后平移查看', mouse: true },
    { keys: ['双击图片'], desc: '放大到 100%（原图像素）/ 还原', mouse: true },
]

// ---- 键盘操作 ----
function onKeydown(e: KeyboardEvent) {
    if (!photo.value) return
    // 输入框聚焦时不响应快捷键（编辑区自身已拦截，这里兜底）
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    if (e.key === 'Escape') {
        if (placeEditing.value) closePlaceEditor()
        else if (shortcutsOpen.value) shortcutsOpen.value = false
        else if (isZoomed.value) reset(true)
        else close()
    }
    else if (e.key === 'f' || e.key === 'F') {
        if (!focusPoint.value) return
        toggleFocusZoom()
    }
    else if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
    else return
    e.preventDefault()
}

onMounted(() => {
    window.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', onWindowResize)
})
onUnmounted(() => {
    window.removeEventListener('keydown', onKeydown)
    window.removeEventListener('resize', onWindowResize)
    document.documentElement.style.overflow = ''
})

// ---- 信息栏内容 ----
type InfoRow = { label: string; value: string }

const fileName = computed(() => {
    const key = photo.value?.storageKey
    return key ? key.split('/').pop() || key : photo.value?.title || ''
})

function formatBytes(bytes?: number) {
    if (!bytes) return ''
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

// 有拍摄时区（如 "+08:00"）时按照片当地时间显示，否则按本机时区显示
function formatDateTime(d?: string, offset?: string) {
    if (!d) return ''
    const date = new Date(d)
    if (isNaN(date.getTime())) return d
    const pad = (n: number) => String(n).padStart(2, '0')
    const m = offset?.match(/^([+-])(\d{2}):?(\d{2})$/)
    if (m) {
        const minutes = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
        const t = new Date(date.getTime() + minutes * 60_000)
        return `${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`
    }
    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// 十进制度数转为度分秒，如 31°28'26.61"N
function toDms(value: number, pos: string, neg: string) {
    const abs = Math.abs(value)
    const deg = Math.floor(abs)
    const minFloat = (abs - deg) * 60
    const min = Math.floor(minFloat)
    const sec = (minFloat - min) * 60
    return `${deg}°${min}'${sec.toFixed(2)}"${value >= 0 ? pos : neg}`
}

function formatShutter(v?: number | string) {
    if (v == null || v === '') return ''
    if (typeof v === 'string') return v
    return v >= 1 ? `${v}s` : `1/${Math.round(1 / v)}`
}

function formatFocal(v?: number | string) {
    if (v == null || v === '') return ''
    return typeof v === 'number' ? `${v} mm` : v
}

function compactRows(rows: Array<[string, string | number | undefined | null]>): InfoRow[] {
    return rows
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([label, v]) => ({ label, value: String(v) }))
}

const basicRows = computed<InfoRow[]>(() => {
    const p = photo.value
    if (!p) return []
    const exif = p.exif || {}
    const w = p.width || exif.ImageWidth
    const h = p.height || exif.ImageHeight
    const offset = exif.OffsetTimeOriginal || exif.OffsetTime
    const lat = p.latitude ?? exif.GPSLatitude
    const lng = p.longitude ?? exif.GPSLongitude
    return compactRows([
        ['文件名', fileName.value],
        ['文件大小', formatBytes(p.fileSize)],
        ['分辨率', w && h ? `${w} × ${h}` : ''],
        ['像素', w && h ? `${((w * h) / 1e6).toFixed(2)} MP` : ''],
        ['拍摄时间', formatDateTime(p.dateTaken, offset)],
        ['时区', offset ? `UTC${offset}` : ''],
        ['色彩空间', exif.ColorSpace],
        ['国家', p.country],
        ['城市', p.city],
        ['地点', p.locationName],
        ['坐标', lat != null && lng != null ? `${toDms(lat, 'N', 'S')} ${toDms(lng, 'E', 'W')}` : ''],
    ])
})

const shootingRows = computed<InfoRow[]>(() => {
    const exif = photo.value?.exif
    if (!exif) return []
    // 部分厂商的 Model 已包含品牌名，避免重复显示
    const camera = exif.Model && exif.Make && !exif.Model.toLowerCase().startsWith(exif.Make.toLowerCase())
        ? `${exif.Make} ${exif.Model}`
        : exif.Model || exif.Make
    return compactRows([
        ['相机', camera],
        ['镜头', exif.LensModel || exif.LensMake],
        ['焦距', formatFocal(exif.FocalLength)],
        ['光圈', exif.FNumber ? `f/${exif.FNumber}` : ''],
        ['快门', formatShutter(exif.ExposureTime)],
        ['ISO', exif.ISO],
    ])
})
</script>

<style scoped>
.viewer {
    --v-sidebar-w: 320px;
    --v-film-h: 84px;
    --v-text: #f2f2f2;
    --v-text-muted: rgba(255, 255, 255, 0.55);
    --v-panel: rgba(18, 18, 22, 0.72);
    --v-border: rgba(255, 255, 255, 0.1);
    --v-btn: rgba(255, 255, 255, 0.1);
    --v-btn-hover: rgba(255, 255, 255, 0.2);

    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    overflow: hidden;
    background: #000;
    color: var(--v-text);
}

.viewer-bg {
    position: absolute;
    inset: 0;
    background-size: cover;
    background-position: center;
    filter: blur(48px) brightness(0.4) saturate(1.2);
    transform: scale(1.15);
}

/* 背景容器：自成层叠上下文，保证内部 z-index 不会盖过 .main-view */
.viewer-bg-wrap {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
}

/* 背景交叉淡入：新层在上方淡入，旧层保持不透明直到淡入结束（避免变暗闪烁）。
   leave-active 的 0.4s 延迟只是让 Vue 等到新层淡入完成后再卸载旧层 */
.bg-fade-enter-active {
    z-index: 1;
    transition: opacity 0.3s ease;
}

.bg-fade-leave-active {
    transition: opacity 0s linear 0.3s;
}

.bg-fade-enter-from {
    opacity: 0;
}

.bg-fade-leave-to {
    opacity: 0;
}

/* ---- 左侧主视图 ---- */
.main-view {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
}

.stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 56px 80px 16px;
    overflow: hidden;
}

.stage.zoomed {
    cursor: grab;
    touch-action: none;
}

.stage.dragging {
    cursor: grabbing;
}

/* 画框区域作为尺寸容器，画框按照片比例以 contain 方式适配 */
.stage-inner {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    container-type: size;
    pointer-events: none;
}

.frame {
    position: relative;
    /* 未知比例时铺满，图片自身 contain */
    width: 100%;
    height: 100%;
    box-shadow: 0 0 40px rgba(0, 0, 0, 0.6);
    pointer-events: auto;
}

/* 缩放层：包裹缩略图与原图，变换由 usePanZoom 逐帧驱动（不加 will-change，避免放大后发糊） */
.zoom-layer {
    position: absolute;
    inset: 0;
}

.frame.has-ratio {
    width: min(100cqw, 100cqh * var(--ratio));
    height: auto;
    aspect-ratio: var(--ratio);
}

.img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    user-select: none;
}

.original-img {
    opacity: 0;
    transition: opacity 0.3s ease;
}

.original-img.loaded {
    opacity: 1;
}

.status {
    position: absolute;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    padding: 4px 12px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.5);
    color: var(--v-text-muted);
    font-size: 12px;
    pointer-events: none;
}

.zoom-indicator {
    bottom: 56px;
    border: none;
    cursor: pointer;
    pointer-events: auto;
    font-variant-numeric: tabular-nums;
}

.zoom-indicator:hover {
    background: rgba(0, 0, 0, 0.7);
    color: var(--v-text);
}

.nav-btn,
.icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 50%;
    background: var(--v-btn);
    color: var(--v-text);
    cursor: pointer;
    backdrop-filter: blur(8px);
    transition: background 0.2s ease;
}

.nav-btn:hover,
.icon-btn:hover,
.icon-btn.active {
    background: var(--v-btn-hover);
}

.nav-btn svg,
.icon-btn svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
}

.nav-btn {
    position: absolute;
    top: calc((100% - var(--v-film-h)) / 2);
    transform: translateY(-50%);
    width: 44px;
    height: 44px;
}

.nav-prev {
    left: 20px;
}

.nav-next {
    right: 20px;
}

.top-actions {
    position: absolute;
    top: 14px;
    right: 16px;
    display: flex;
    align-items: center;
    gap: 8px;
}

.counter {
    margin-right: 4px;
    color: var(--v-text-muted);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
}

.icon-btn {
    width: 36px;
    height: 36px;
}

/* 作品集开关：与图标按钮同高的小胶囊，低调文字 */
.pill-btn {
    height: 36px;
    padding: 0 14px;
    border: none;
    border-radius: 999px;
    background: var(--v-btn);
    color: var(--v-text-muted);
    font-size: 12px;
    cursor: pointer;
    backdrop-filter: blur(8px);
    transition: background 0.2s ease, color 0.2s ease;
}

.pill-btn:hover,
.pill-btn.active {
    background: var(--v-btn-hover);
    color: var(--v-text);
}

/* ---- 快捷键面板 ---- */
.shortcuts-panel {
    position: absolute;
    top: 58px;
    right: 16px;
    z-index: 3;
    min-width: 240px;
    padding: 12px 14px;
    border: 1px solid var(--v-border);
    border-radius: 10px;
    background: var(--v-panel);
    backdrop-filter: blur(20px);
    font-size: 13px;
}

.shortcuts-panel .group-title {
    margin-bottom: 8px;
}

.shortcut-list {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 8px 14px;
}

.shortcut-keys {
    display: flex;
    gap: 4px;
}

.shortcut-keys kbd {
    min-width: 22px;
    padding: 1px 6px;
    border: 1px solid var(--v-border);
    border-radius: 4px;
    background: var(--v-btn);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
    text-align: center;
}

.shortcut-mouse {
    color: var(--v-text-muted);
}

.shortcut-desc {
    color: var(--v-text);
}

.fade-enter-active,
.fade-leave-active {
    transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
    opacity: 0;
}

/* ---- 胶片条 ---- */
.filmstrip {
    position: relative;
    flex: none;
    height: var(--v-film-h);
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 0 12px;
    overflow-x: auto;
    overflow-y: hidden;
    background: rgba(0, 0, 0, 0.45);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.film-thumb {
    flex: none;
    width: 64px;
    height: 56px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 6px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.06);
    cursor: pointer;
    opacity: 0.55;
    transition: opacity 0.2s ease, border-color 0.2s ease;
}

.film-thumb:hover {
    opacity: 0.85;
}

.film-thumb.active {
    border-color: #fff;
    opacity: 1;
}

.film-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}

/* ---- 右侧信息栏 ---- */
.sidebar {
    position: relative;
    flex: none;
    width: var(--v-sidebar-w);
    overflow-y: auto;
    padding: 18px 20px 24px;
    background: var(--v-panel);
    border-left: 1px solid var(--v-border);
    backdrop-filter: blur(20px);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.sidebar-title {
    margin: 0 0 18px;
    font-size: 16px;
    font-weight: 600;
    word-break: break-all;
}

.info-group + .info-group {
    margin-top: 22px;
}

.group-title {
    margin: 0 0 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--v-text-muted);
}

.info-row {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    padding: 5px 0;
    font-size: 13px;
}

.info-label {
    flex: none;
    color: var(--v-text-muted);
}

.info-value {
    text-align: right;
    word-break: break-all;
}

/* ---- 地点编辑 ---- */
.place-value {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px;
}

.place-badge {
    padding: 0 6px;
    border: 1px solid var(--v-border);
    border-radius: 8px;
    font-size: 10px;
    line-height: 16px;
    color: var(--v-text-muted);
}

.place-edit-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--v-text-muted);
    cursor: pointer;
}

.place-edit-btn:hover,
.place-edit-btn.active {
    background: var(--v-btn-hover);
    color: var(--v-text);
}

.place-edit-btn svg {
    width: 13px;
    height: 13px;
}

.place-editor {
    margin: 4px 0 6px;
    padding: 10px;
    border: 1px solid var(--v-border);
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.04);
    font-size: 12px;
}

.place-input {
    box-sizing: border-box;
    width: 100%;
    padding: 6px 8px;
    border: 1px solid var(--v-border);
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.25);
    color: var(--v-text);
    font: inherit;
    font-size: 13px;
    outline: none;
}

.place-input:focus {
    border-color: rgba(255, 255, 255, 0.35);
}

.place-hint {
    margin: 8px 0 2px;
    color: var(--v-text-muted);
}

.place-error {
    color: #ff8a80;
    word-break: break-all;
}

.place-section {
    margin-top: 8px;
}

.place-section-title {
    margin-bottom: 2px;
    font-size: 11px;
    color: var(--v-text-muted);
}

.place-cand {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    padding: 4px 6px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--v-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
}

.place-cand:hover {
    background: var(--v-btn);
}

.place-cand-name {
    word-break: break-all;
}

.place-cand-meta {
    flex: none;
    color: var(--v-text-muted);
    font-size: 11px;
}

.place-scope {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    margin-top: 10px;
}

/* 三个选项放不下时整项换行，不在选项文字中间折断 */
.place-scope label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    cursor: pointer;
}

/* 候选里的“自动”小标记 */
.place-auto-tag {
    margin-left: 6px;
    padding: 0 4px;
    border-radius: 3px;
    background: var(--v-btn);
    color: var(--v-text-muted);
    font-size: 10px;
}

.place-far-btn {
    margin-top: 4px;
}

/* 选择照片：缩略图网格 */
.place-pick {
    margin-top: 8px;
}

.place-pick-bar {
    display: flex;
    gap: 12px;
    margin-bottom: 6px;
    font-size: 11px;
}

.place-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    max-height: 220px;
    overflow-y: auto;
}

.place-thumb {
    position: relative;
    width: 56px;
    height: 56px;
    border-radius: 4px;
    overflow: hidden;
    background: var(--v-btn);
    cursor: pointer;
}

.place-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
}

.place-thumb input {
    position: absolute;
    top: 2px;
    right: 2px;
    margin: 0;
    cursor: pointer;
}

/* 有单张地名覆盖的小圆点 */
.place-thumb-dot {
    position: absolute;
    left: 3px;
    top: 3px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #f5a623;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
}

/* 当前地名：悬停时显示在缩略图底部 */
.place-thumb-name {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 1px 3px;
    background: rgba(0, 0, 0, 0.6);
    color: #fff;
    font-size: 9px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    opacity: 0;
    transition: opacity 0.15s;
}

.place-thumb:hover .place-thumb-name {
    opacity: 1;
}

.place-actions {
    display: flex;
    gap: 6px;
    margin-top: 10px;
}

.place-btn {
    padding: 4px 10px;
    border: none;
    border-radius: 6px;
    background: var(--v-btn);
    color: var(--v-text);
    font: inherit;
    cursor: pointer;
}

.place-btn:hover:not(:disabled) {
    background: var(--v-btn-hover);
}

.place-btn.primary {
    background: rgba(255, 255, 255, 0.85);
    color: #111;
}

.place-btn.primary:hover:not(:disabled) {
    background: #fff;
}

.place-btn:disabled,
.place-link:disabled {
    opacity: 0.5;
    cursor: default;
}

.place-foot {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-top: 10px;
    color: var(--v-text-muted);
    font-size: 11px;
}

.place-link {
    padding: 0;
    border: none;
    background: none;
    color: var(--v-text-muted);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
}

.place-link:hover:not(:disabled) {
    color: var(--v-text);
}

/* 窄屏：信息栏覆盖在右侧，图片区留白减小 */
@media (max-width: 900px) {
    .stage {
        padding: 56px 12px 12px;
    }

    .sidebar {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        width: min(var(--v-sidebar-w), 86vw);
        z-index: 2;
    }

    .nav-btn {
        width: 38px;
        height: 38px;
    }

    .nav-prev {
        left: 8px;
    }

    .nav-next {
        right: 8px;
    }
}

/* ---- 打开 / 关闭过渡 ---- */
.viewer-enter-active,
.viewer-leave-active {
    transition: opacity 0.25s ease;
}

.viewer-enter-from,
.viewer-leave-to {
    opacity: 0;
}

/* 低动效：去掉过渡 */
:global(html[data-motion='low'] .viewer.viewer-enter-active),
:global(html[data-motion='low'] .viewer.viewer-leave-active),
:global(html[data-motion='low'] .viewer .original-img),
:global(html[data-motion='low'] .viewer .shortcuts-panel),
:global(html[data-motion='low'] .viewer .bg-fade-enter-active),
:global(html[data-motion='low'] .viewer .bg-fade-leave-active) {
    transition: none;
}
</style>
