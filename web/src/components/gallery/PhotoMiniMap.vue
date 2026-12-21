<template>
    <div class="mini-map">
        <MiniMapNoKey v-if="tokenLoaded && !token" />
        <div v-show="token" ref="mapEl" class="mini-map-canvas"></div>
    </div>
</template>

<script setup lang="ts">
// 照片信息面板里的小地图：以照片 GPS 为中心，放一枚与「足迹」页一致风格的标记。
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import mapboxgl from 'mapbox-gl'
import 'mapbox-gl/dist/mapbox-gl.css'
import { useMapCommon } from '../../composables/useMapCommon'
import { useMapboxToken } from '../../composables/mapboxToken'
import MiniMapNoKey from '../map/MiniMapNoKey.vue'

const props = defineProps<{
    latitude: number
    longitude: number
    thumbnailUrl?: string
    // 所在面板是否展开。收起时不建地图、切换照片也不做飞行动画（隐藏的地图照样逐帧渲染，会拖慢切图）；
    // 展开后才创建，或直接跳到最新的位置。不传视为一直展开
    active?: boolean
}>()

// 街区级：标记约占一两个街口，能看清在哪条街上
const ZOOM = 13.5
const { token, loaded: tokenLoaded, loadMapboxToken } = useMapboxToken()
const mapEl = ref<HTMLDivElement | null>(null)
let map: mapboxgl.Map | null = null
let marker: mapboxgl.Marker | null = null
let markerEl: HTMLDivElement | null = null
let alive = true

const { applyStyle, applyFog, setupMapWatchers, createMapboxMap, lang } = useMapCommon()
setupMapWatchers(() => map)

// 标记：沿用足迹页单张照片的样式（白色内描边的圆角缩略图卡片），无缩略图时退回为蓝色圆点
function buildMarkerEl() {
    const el = document.createElement('div')
    el.className = 'mini-map-marker'
    updateMarkerEl(el)
    return el
}

function updateMarkerEl(el: HTMLDivElement) {
    el.replaceChildren()
    if (props.thumbnailUrl) {
        el.classList.remove('is-dot')
        const img = document.createElement('img')
        img.src = props.thumbnailUrl
        img.alt = ''
        img.draggable = false
        el.appendChild(img)
    } else {
        el.classList.add('is-dot')
    }
}

// 回到照片位置和默认缩放
function resetView() {
    map?.flyTo({ center: [props.longitude, props.latitude], zoom: ZOOM, duration: 800, essential: true })
}

// 创建地图要在主线程上跑几十毫秒。查看器打开、信息栏滑入的过渡期间先不建，等过渡结束再建，避免动画掉帧
const INIT_DELAY_MS = 300
let initTimer: number | null = null
const isActive = () => props.active !== false

function scheduleInit() {
    if (map || initTimer != null || !isActive()) return
    initTimer = window.setTimeout(() => {
        initTimer = null
        if (isActive()) initMap()
    }, INIT_DELAY_MS)
}

// 收起期间照片换过位置：展开时直接跳过去
let pendingJump = false
watch(() => props.active, () => {
    if (!isActive()) return
    if (!map) scheduleInit()
    else if (pendingJump) {
        pendingJump = false
        map.jumpTo({ center: [props.longitude, props.latitude], zoom: ZOOM })
    }
})

onMounted(() => {
    void loadMapboxToken()
    scheduleInit()
})

function destroyMap() {
    if (initTimer != null) {
        clearTimeout(initTimer)
        initTimer = null
    }
    try { marker?.remove() } catch { /* 忽略 */ }
    marker = null
    markerEl = null
    try { map?.remove() } catch { /* 忽略 */ }
    map = null
}

async function initMap() {
    if (map || !isActive()) return
    const tok = await loadMapboxToken()
    if (!alive || !mapEl.value || !tok || map || !isActive()) return
    mapboxgl.accessToken = tok
    try { (mapboxgl as any).setTelemetryEnabled?.(false) } catch { /* 忽略 */ }

    const center: [number, number] = [props.longitude, props.latitude]
    map = createMapboxMap(mapboxgl, mapEl.value, lang.value, { center, zoom: ZOOM, projection: 'mercator' })
    // 允许拖动和滚轮缩放（以画面中心为基准）；点击标记回到照片位置和默认缩放；其余交互禁用
    map.dragPan.enable()
    map.scrollZoom.enable({ around: 'center' })
    map.boxZoom.disable()
    map.doubleClickZoom.disable()
    map.touchZoomRotate.disable()
    map.dragRotate.disable()
    map.keyboard.disable()
    map.touchPitch?.disable?.()

    markerEl = buildMarkerEl()
    markerEl.addEventListener('click', (e) => {
        e.stopPropagation()
        resetView()
    })
    marker = new mapboxgl.Marker({ element: markerEl, anchor: 'center' }).setLngLat(center).addTo(map)

    const m = map
    m.on('style.load', () => { if (map === m) applyFog(m) })
    requestAnimationFrame(() => { try { if (map === m) m.resize() } catch { /* 忽略 */ } })
    // 初始样式的日夜预设与当前主题可能不一致时校正
    applyStyle(m)
}

watch(token, (next, prev) => {
    if (!alive || !tokenLoaded.value || next === prev) return
    destroyMap()
    if (next && isActive()) scheduleInit()
})

// 切换照片：不重建地图，只移动标记并平移视角
watch(() => [props.latitude, props.longitude] as const, ([lat, lng]) => {
    if (!map || !marker) return
    const center: [number, number] = [lng, lat]
    marker.setLngLat(center)
    if (isActive()) map.flyTo({ center, zoom: ZOOM, duration: 800, essential: true })
    else pendingJump = true
})

watch(() => props.thumbnailUrl, () => { if (markerEl) updateMarkerEl(markerEl) })

onBeforeUnmount(() => {
    alive = false
    destroyMap()
})
</script>

<style scoped>
.mini-map {
    position: relative;
    height: 160px;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid var(--v-border);
    background: rgba(128, 128, 128, 0.12);
    color: var(--v-text-muted);
    --nokey-link: var(--v-accent);
}

.mini-map-canvas {
    position: absolute;
    inset: 0;
}

/* 标记由 mapbox 挂在地图容器内，不在本组件作用域里，用 :deep 命中 */
.mini-map :deep(.mini-map-marker) {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    overflow: hidden;
    cursor: pointer;
    background: #f5f5f5;
    box-shadow: inset 0 0 0 2px #fff, 0 4px 10px rgba(0, 0, 0, 0.3);
}

.mini-map :deep(.mini-map-marker img) {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border: 2px solid #fff;
    box-sizing: border-box;
    border-radius: 10px;
    display: block;
}

.mini-map :deep(.mini-map-marker.is-dot) {
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: #007aff;
    box-shadow: 0 0 0 3px #fff, 0 3px 8px rgba(0, 122, 255, 0.5);
}

/* 隐藏 mapbox 的 logo 以外的归属栏会违反条款，这里仅压缩其尺寸 */
.mini-map :deep(.mapboxgl-ctrl-bottom-right),
.mini-map :deep(.mapboxgl-ctrl-bottom-left) {
    transform: scale(0.85);
    transform-origin: bottom right;
}
</style>
