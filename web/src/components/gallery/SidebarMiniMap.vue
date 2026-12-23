<template>
    <div class="mini-map">
        <MiniMapNoKey v-if="tokenLoaded && !token" />
        <template v-else-if="token">
            <!-- 地图实例常驻：没有位置时只把画布遮住，不销毁，避免来回切换时重新加载 -->
            <div ref="mapEl" class="mini-map-canvas" :class="{ hidden: points.length === 0 }"></div>
            <div v-if="points.length === 0" class="mini-map-tip">{{ emptyText }}</div>
        </template>
        <!-- 没有密钥、画不出地图时也显示：下面的张数和器材同样只算这几天 -->
        <div v-if="label" class="mini-map-date" v-tooltip.overflow="label">{{ label }}</div>
    </div>
</template>

<script setup lang="ts">
// 画廊宽屏侧栏里的小地图：一个常驻的 Mapbox 实例，用小圆点标出传入的拍摄位置（按日是正在看的那几天，按月是整个月），
// 换天、换月、切换日 / 月时只更新数据并重新取景。地图不可交互，不会抢走页面滚动。
import { onMounted, onBeforeUnmount, ref, watch, nextTick } from 'vue'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useMapCommon } from '../../composables/useMapCommon'
import { useMapboxToken } from '../../composables/mapboxToken'
import MiniMapNoKey from '../map/MiniMapNoKey.vue'

const props = defineProps<{
    // 去重后的位置 [经度, 纬度]
    points: Array<[number, number]>
    // 画的是哪天，写在地图左上角；按月时为空，不显示
    label: string
    // 没有位置时的说明
    emptyText: string
}>()

const SOURCE_ID = 'sidebar-points'
const LAYER_ID = 'sidebar-points-dot'
// 只有一个位置时的缩放：街区到城区级别
const SINGLE_ZOOM = 12
const MAX_ZOOM = 14
const FIT_PADDING = 24
// 左上角写着日期时上边多留一些，圆点不会落在日期下面
const LABEL_PADDING = 46

const { token, loaded: tokenLoaded, loadMapboxToken } = useMapboxToken()
const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
let alive = true
// 样式已加载且圆点图层就绪；样式重载（如 setStyle）时会重新置位
let ready = false
// 第一次取景直接跳到位，之后更换才有过渡
let fitted = false

const { mapTheme, applyStyle, applyFog, setupMapWatchers, createMapboxMap, lang } = useMapCommon()
setupMapWatchers(() => map)

function isLowMotion() {
    return document.documentElement.dataset.motion === 'low'
}

// 圆点颜色取画廊主题的强调色，描边取面板底色，保证在日/夜底图上都清晰
function themeColors() {
    const cs = mapEl.value ? getComputedStyle(mapEl.value) : null
    const accent = cs?.getPropertyValue('--g-accent').trim() || '#a8812a'
    const stroke = cs?.getPropertyValue('--g-panel-solid').trim() || '#ffffff'
    return { accent, stroke }
}

function toCollection(): GeoJSON.FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: props.points.map((p) => ({
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: p },
        })),
    }
}

// 数据源与图层：样式每次（重新）加载后都要补加一遍，因为换样式会清掉自定义图层
function ensureLayer() {
    if (!map) return
    try {
        if (!map.getSource(SOURCE_ID)) {
            map.addSource(SOURCE_ID, { type: 'geojson', data: toCollection() })
        }
        if (!map.getLayer(LAYER_ID)) {
            const { accent, stroke } = themeColors()
            map.addLayer({
                id: LAYER_ID,
                type: 'circle',
                source: SOURCE_ID,
                // Standard 样式里自定义图层放在最上层，圆点不会被底图标注压住
                slot: 'top',
                paint: {
                    'circle-radius': 4.5,
                    'circle-color': accent,
                    'circle-stroke-color': stroke,
                    'circle-stroke-width': 1.5,
                    'circle-opacity': 0.95,
                    // Standard 样式的夜间光照会把未发光的图层压暗成近黑色；设为 1 让圆点不受光照影响，保持主题色
                    'circle-emissive-strength': 1,
                },
            } as any)
        }
        ready = true
    } catch {
        ready = false
    }
}

// instant：容器尺寸变化后的重新取景，立即到位、不做过渡
function fit(instant = false) {
    if (!map) return
    const pts = props.points
    if (pts.length === 0) return
    const duration = !instant && fitted && !isLowMotion() ? 600 : 0
    fitted = true
    if (pts.length === 1) {
        map.easeTo({ center: pts[0], zoom: SINGLE_ZOOM, duration, essential: true })
        return
    }
    const bounds = new mapboxgl.LngLatBounds(pts[0], pts[0])
    for (const p of pts) bounds.extend(p)
    map.fitBounds(bounds, { padding: { top: props.label ? LABEL_PADDING : FIT_PADDING, right: FIT_PADDING, bottom: FIT_PADDING, left: FIT_PADDING }, maxZoom: MAX_ZOOM, duration, essential: true })
}

function sync() {
    if (!map) return
    if (!ready) ensureLayer()
    if (!ready) return
    try {
        (map.getSource(SOURCE_ID) as mapboxgl.GeoJSONSource | undefined)?.setData(toCollection())
    } catch { /* 忽略 */ }
    fit()
}

// 容器尺寸变化（侧栏随窗口宽度伸缩）：重算画布尺寸，并立即按当前点位重新取景，圆点保持在画面中。
// 用 rAF 合并同一帧内的多次回调；拖拽窗口时每帧至多处理一次
let resizeObserver: ResizeObserver | null = null
let resizeRaf = 0
let lastW = 0
let lastH = 0
function handleResize() {
    resizeRaf = 0
    const el = mapEl.value
    if (!map || !el) return
    const w = el.clientWidth
    const h = el.clientHeight
    // 尺寸没变（含首次观察触发的那次）或容器被收成 0 时不处理
    if (w === 0 || h === 0 || (w === lastW && h === lastH)) return
    lastW = w
    lastH = h
    try { map.resize() } catch { /* 忽略 */ }
    if (ready) fit(true)
}

function destroyMap() {
    resizeObserver?.disconnect()
    resizeObserver = null
    if (resizeRaf) cancelAnimationFrame(resizeRaf)
    resizeRaf = 0
    try { map?.remove() } catch { /* 忽略 */ }
    map = null
    ready = false
    fitted = false
    lastSig = ''
}

function initMap(tok: string) {
    destroyMap()
    if (!mapEl.value || !tok) return
    mapboxgl.accessToken = tok
    try { (mapboxgl as any).setTelemetryEnabled?.(false) } catch { /* 忽略 */ }

    const first = props.points[0]
    const m = createMapboxMap(mapboxgl, mapEl.value, lang.value, {
        center: first ?? [0, 20],
        zoom: first ? SINGLE_ZOOM : 1.5,
        projection: 'mercator',
    })
    map = m
    // 完全不可交互：既不拖动也不缩放，滚轮和触摸都留给页面
    m.dragPan.disable()
    m.scrollZoom.disable()
    m.boxZoom.disable()
    m.doubleClickZoom.disable()
    m.touchZoomRotate.disable()
    m.dragRotate.disable()
    m.keyboard.disable()
    m.touchPitch?.disable?.()

    m.on('style.load', () => {
        if (map !== m) return
        ready = false
        applyFog(m)
        lastSig = signature()
        sync()
    })
    requestAnimationFrame(() => { try { if (map === m) m.resize() } catch { /* 忽略 */ } })
    lastW = mapEl.value.clientWidth
    lastH = mapEl.value.clientHeight
    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
            if (!resizeRaf) resizeRaf = requestAnimationFrame(handleResize)
        })
        resizeObserver.observe(mapEl.value)
    }
    // 初始样式的日夜预设与当前主题可能不一致时校正
    applyStyle(m)
}

let lastSig = ''
// 位置，加上有没有日期（取景的上边距不同）
const signature = () => `${!!props.label}|${props.points.map((p) => `${p[0]},${p[1]}`).join(';')}`

onMounted(async () => {
    const tok = await loadMapboxToken()
    if (!alive || !tok) return
    await nextTick()
    if (alive && token.value) initMap(token.value)
})

watch(token, async (next, prev) => {
    if (!alive || !tokenLoaded.value || next === prev) return
    destroyMap()
    if (!next) return
    await nextTick()
    if (alive && token.value === next) initMap(next)
})

// 换天、换月、切换日 / 月：只更新数据并重新取景。位置没变（如切换排序导致重新分组）时不动，避免无谓的镜头移动
watch([() => props.points, () => !!props.label], () => {
    const sig = signature()
    if (sig === lastSig) return
    lastSig = sig
    sync()
})

// 日夜切换：底图预设由 setupMapWatchers 处理（不重载样式，图层保留），这里只更新圆点配色；
// 等 DOM 上的主题类生效后再读取 CSS 变量
watch(mapTheme, async () => {
    await nextTick()
    if (!map || !ready) return
    try {
        const { accent, stroke } = themeColors()
        map.setPaintProperty(LAYER_ID, 'circle-color', accent)
        map.setPaintProperty(LAYER_ID, 'circle-stroke-color', stroke)
    } catch { /* 忽略 */ }
})

onBeforeUnmount(() => {
    alive = false
    destroyMap()
})
</script>

<style scoped>
.mini-map {
    position: relative;
    /* 随侧栏宽度成比例伸缩（近似方形），但高度封顶，矮而宽的窗口里下面的统计仍能露出 */
    aspect-ratio: 1 / 1;
    min-height: 160px;
    max-height: 42vh;
    /* 侧栏内容超出时由侧栏自身滚动，不压缩地图 */
    flex-shrink: 0;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid var(--g-border);
    background: var(--g-surface);
    color: var(--g-text-muted);
    transition: border-color 0.4s, background-color 0.4s;
}

.mini-map-canvas {
    position: absolute;
    inset: 0;
}

/* 无位置信息：遮住画布（保持尺寸，实例不销毁） */
.mini-map-canvas.hidden {
    visibility: hidden;
}

.mini-map-tip {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0 16px;
    text-align: center;
    font-family: var(--font-kaiti);
    font-size: 14px;
    color: var(--g-text-muted);
}

/* 画的是哪天：浮在地图左上角，不占位置；太长时单行省略 */
.mini-map-date {
    position: absolute;
    top: 8px;
    left: 8px;
    max-width: calc(100% - 16px);
    box-sizing: border-box;
    padding: 2px 10px;
    border: 1px solid var(--g-border);
    border-radius: 999px;
    background: var(--g-panel-solid);
    color: var(--g-text);
    font-family: var(--font-kaiti);
    font-size: 14px;
    line-height: 20px;
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

/* 非交互地图：光标保持默认，不显示手型 */
.mini-map :deep(.mapboxgl-canvas-container),
.mini-map :deep(.mapboxgl-canvas-container.mapboxgl-interactive) {
    cursor: default;
}

/* 与照片信息面板里的小地图一致：压缩归属栏尺寸 */
.mini-map :deep(.mapboxgl-ctrl-bottom-right),
.mini-map :deep(.mapboxgl-ctrl-bottom-left) {
    transform: scale(0.85);
    transform-origin: bottom right;
}
</style>
