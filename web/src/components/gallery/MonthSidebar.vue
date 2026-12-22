<template>
    <aside class="month-sidebar" aria-label="当前月份概览">
        <template v-if="month">
            <h2 class="title">{{ title }}</h2>

            <MonthMiniMap :points="stats.points" />

            <div class="summary">{{ summary }}</div>

            <section class="gear">
                <h3 class="gear-title">相机</h3>
                <ul v-if="stats.cameras.length" class="gear-list">
                    <li v-for="g in stats.cameras" :key="g.name" class="gear-row">
                        <span class="gear-name" v-tooltip.overflow="g.name">{{ g.name }}</span>
                        <span class="gear-count">· {{ g.count }}</span>
                    </li>
                </ul>
                <div v-else class="gear-none">无器材信息</div>
            </section>

            <section class="gear">
                <h3 class="gear-title">镜头</h3>
                <ul v-if="stats.lenses.length" class="gear-list">
                    <li v-for="g in stats.lenses" :key="g.name" class="gear-row">
                        <span class="gear-name" v-tooltip.overflow="g.name">{{ g.name }}</span>
                        <span class="gear-count">· {{ g.count }}</span>
                    </li>
                </ul>
                <div v-else class="gear-none">无器材信息</div>
            </section>
        </template>
    </aside>
</template>

<script setup lang="ts">
// 画廊宽屏侧栏：显示当前浏览月份的概览（位置小地图、拍摄天数、常用器材）。
// 统计只针对传入的这一个月，月份切换时才重新计算。
import { computed } from 'vue'
import type { MonthGroup } from '../../utils/groupPhotosByDate'
import { cameraName, lensName } from '../../utils/cameraNames'
import MonthMiniMap from './MonthMiniMap.vue'

const props = defineProps<{
    month: MonthGroup | null
}>()

interface Gear { name: string; count: number }

const TOP_N = 3

function isUnknown() {
    return props.month?.fullMonth.startsWith('未知日期') ?? false
}

const title = computed(() => {
    const m = props.month
    if (!m) return ''
    if (isUnknown()) return '未知日期'
    const [y, mm] = m.fullMonth.split('-')
    return `${y}年${parseInt(mm)}月`
})

// 前 N 名，次数相同时保持首次出现的先后（sort 是稳定的）
function top(counts: Map<string, number>): Gear[] {
    return [...counts]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, TOP_N)
}

// 一趟遍历本月照片：位置去重、相机与镜头计数。没有器材信息的照片不计入
const stats = computed(() => {
    const m = props.month
    const points: Array<[number, number]> = []
    const cameras = new Map<string, number>()
    const lenses = new Map<string, number>()
    if (!m) return { points, cameras: [] as Gear[], lenses: [] as Gear[] }

    const seen = new Set<string>()
    for (const d of m.days) {
        for (const p of d.photos) {
            const exif = p.exif
            // 与照片查看器的坐标取值一致：优先库里的坐标，缺失时用 EXIF
            const lat = Number(p.latitude ?? exif?.GPSLatitude)
            const lng = Number(p.longitude ?? exif?.GPSLongitude)
            if (
                (p.latitude != null || exif?.GPSLatitude != null) &&
                (p.longitude != null || exif?.GPSLongitude != null) &&
                Number.isFinite(lat) && Number.isFinite(lng) &&
                !(lat === 0 && lng === 0)
            ) {
                const key = `${lat.toFixed(5)},${lng.toFixed(5)}`
                if (!seen.has(key)) {
                    seen.add(key)
                    points.push([lng, lat])
                }
            }
            if (exif) {
                const cam = cameraName(exif)
                if (cam) cameras.set(cam, (cameras.get(cam) ?? 0) + 1)
                const lens = lensName(exif)
                if (lens) lenses.set(lens, (lenses.get(lens) ?? 0) + 1)
            }
        }
    }
    return { points, cameras: top(cameras), lenses: top(lenses) }
})

const summary = computed(() => {
    const m = props.month
    if (!m) return ''
    // 未知日期没有"天"的概念，只显示张数
    return isUnknown() ? `共 ${m.photoCount} 张` : `拍摄 ${m.days.length} 天 · ${m.photoCount} 张`
})
</script>

<style scoped>
.month-sidebar {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: 14px;
    border: 1px solid var(--g-border);
    background: var(--g-panel);
    color: var(--g-text);
    font-family: var(--font-kaiti);
    /* 高度不超过视口（顶部留给固定顶栏），极矮的窗口里内部滚动 */
    max-height: calc(100vh - var(--sidebar-top, 92px) - 24px);
    overflow-y: auto;
    scrollbar-width: thin;
    transition: background-color 0.4s, border-color 0.4s, color 0.4s;
}

.title {
    margin: 0;
    font-size: 22px;
    font-weight: 600;
    letter-spacing: 1px;
    color: var(--g-text);
}

.summary {
    font-size: 15px;
    color: var(--g-text-muted);
    transition: color 0.4s;
}

.gear {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 10px;
    border-top: 1px solid var(--g-border);
    transition: border-color 0.4s;
}

.gear-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--g-text-muted);
}

.gear-list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.gear-row {
    display: flex;
    gap: 6px;
    min-width: 0;
    font-size: 14px;
    line-height: 1.6;
}

/* 名称单行省略（完整名称在悬浮提示里），次数不收缩 */
.gear-name {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    color: var(--g-text);
}

.gear-count {
    flex-shrink: 0;
    color: var(--g-text-muted);
}

.gear-none {
    font-size: 14px;
    color: var(--g-text-muted);
}
</style>
