<template>
    <aside class="month-sidebar" aria-label="当前月份概览">
        <template v-if="month">
            <h2 class="title">{{ title }}</h2>

            <DayMiniMap :points="points" :label="dayMapLabel(mapDays)" :empty-text="noPointsText(mapDays)" />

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
// 画廊宽屏侧栏：显示当前浏览月份的概览（拍摄天数、常用器材）和正在看的那一天的位置小地图。
// 统计只针对传入的这一个月，月份切换时才重新计算；地图按天换，停下来才换。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { DayGroup, MonthGroup } from '../../utils/groupPhotosByDate'
import DayMiniMap from './DayMiniMap.vue'
import { createSettler, dayMapLabel, noPointsText, pointsOf, readingDays } from './dayMap'
import type { MonthItem } from './groupMetrics'
import { monthOfDay } from './readingPosition'
import type { ReadingPosition } from './useReadingPosition'

const props = defineProps<{
    month: MonthGroup | null
    // 传整个对象而不是解开后的日期：换天时只重渲染侧栏，不带动整个画廊页
    position: ReadingPosition
    // fullMonth → 这个月的显示单元（单独的一天 / 并排行）
    layouts: Map<string, MonthItem[]>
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

// 一趟遍历本月照片：相机与镜头计数。没有器材信息的照片不计入
const stats = computed(() => {
    const cameras = new Map<string, number>()
    const lenses = new Map<string, number>()
    for (const d of props.month?.days ?? []) {
        for (const p of d.photos) {
            const cam = p.cameraName
            if (cam) cameras.set(cam, (cameras.get(cam) ?? 0) + 1)
            const lens = p.lensName
            if (lens) lenses.set(lens, (lenses.get(lens) ?? 0) + 1)
        }
    }
    return { cameras: top(cameras), lenses: top(lenses) }
})

// ---- 地图画哪几天 ----
// 正在看的几天随滚动立即变，地图上的几天（shownKeys）等停下来才跟上
const reading = computed(() =>
    readingDays(props.layouts.get(props.month?.fullMonth ?? '') ?? [], props.position.browsingDay.value)
)
const readingKey = computed(() => reading.value.map((d) => d.fullDate).join(' '))
const shownKeys = ref(readingKey.value)

function dayOf(key: string): DayGroup | undefined {
    for (const item of props.layouts.get(monthOfDay(key)) ?? []) {
        const day = item.kind === 'day' ? item.day : item.days.find((d) => d.fullDate === key)
        if (day?.fullDate === key) return day
    }
}

// 按日期键现取分组：筛选、刷新后同一天的位置立即更新；原来那几天都不在了就直接用正在看的
const mapDays = computed(() => {
    const days = shownKeys.value.split(' ').map(dayOf).filter((d): d is DayGroup => !!d)
    return days.length ? days : reading.value
})
const points = computed(() => pointsOf(mapDays.value))

const settler = createSettler(
    () => { shownKeys.value = readingKey.value },
    () => window.scrollY,
    () => window.innerHeight,
)
watch(readingKey, (key) => {
    // 很快又滚回原来那天：不用换
    if (key === shownKeys.value) settler.cancel()
    else settler.arm()
})
onBeforeUnmount(settler.cancel)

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
