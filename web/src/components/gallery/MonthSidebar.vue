<template>
    <aside class="month-sidebar" :aria-label="isEnglish ? 'Photo overview' : '正在看的照片概览'">
        <template v-if="view.month">
            <div class="head">
                <h2 class="title">{{ title }}</h2>
                <SegmentedControl class="range" :aria-label="isEnglish ? 'Group by day or month' : '按日或按月统计'" :options="RANGE_OPTIONS"
                    :model-value="sidebarRange" @update:model-value="setSidebarRange" />
            </div>

            <SidebarMiniMap :points="points" :label="label" :empty-text="noPointsText(days, sidebarRange)" />

            <div class="summary">{{ summaryText(days, sidebarRange) }}</div>

            <section class="gear">
                <h3 class="gear-title">{{ ui('相机') }}</h3>
                <ul v-if="gear.cameras.length" class="gear-list">
                    <li v-for="g in gear.cameras" :key="g.name" class="gear-row">
                        <span class="gear-name" v-tooltip.overflow="g.name">{{ g.name }}</span>
                        <span class="gear-count">· {{ g.count }}</span>
                    </li>
                </ul>
                <div v-else class="gear-none">{{ isEnglish ? 'No equipment data' : '无器材信息' }}</div>
            </section>

            <section class="gear">
                <h3 class="gear-title">{{ ui('镜头') }}</h3>
                <ul v-if="gear.lenses.length" class="gear-list">
                    <li v-for="g in gear.lenses" :key="g.name" class="gear-row">
                        <span class="gear-name" v-tooltip.overflow="g.name">{{ g.name }}</span>
                        <span class="gear-count">· {{ g.count }}</span>
                    </li>
                </ul>
                <div v-else class="gear-none">{{ isEnglish ? 'No equipment data' : '无器材信息' }}</div>
            </section>
        </template>
    </aside>
</template>

<script setup lang="ts">
import { ui, isEnglish, monthName } from '../../composables/uiText'
// 画廊宽屏侧栏：位置小地图、张数、常用器材。标题是当前浏览的月份；
// 其余内容按日时只算正在看的那一天（并排行是那几天），按月时算整个月。只算这一段，换天、换月、切换时才重新计算。
import { computed } from 'vue'
import type { MonthGroup } from '../../utils/groupPhotosByDate'
import { useSidebarRange, type SidebarRange } from '../../composables/sidebarRange'
import SegmentedControl from '../settings/SegmentedControl.vue'
import SidebarMiniMap from './SidebarMiniMap.vue'
import { dayLabel, gearOf, noPointsText, pointsOf, readingDays, summaryText } from './sidebarStats'
import type { MonthItem } from './groupMetrics'
import type { ReadingPosition } from './useReadingPosition'

const props = defineProps<{
    month: MonthGroup | null
    // 传整个对象而不是解开后的日期：换天时只重渲染侧栏，不带动整个画廊页
    position: ReadingPosition
    // fullMonth → 这个月的显示单元（单独的一天 / 并排行）
    layouts: Map<string, MonthItem[]>
    // 筛选结果还没回来：照片列暂时是空的，这里停在原来的内容上，地图不重建
    pending?: boolean
}>()

const { sidebarRange, setSidebarRange } = useSidebarRange()
const RANGE_OPTIONS: { value: SidebarRange; label: string }[] = [
    { value: 'day', get label() { return ui('日') } },
    { value: 'month', get label() { return ui('月') } },
]

interface View { month: MonthGroup | null; items: MonthItem[]; day: string | null }
const view = computed<View>((held) => props.pending && held ? held : {
    month: props.month,
    items: (props.month && props.layouts.get(props.month.fullMonth)) ?? [],
    day: props.position.browsingDay.value,
})

const title = computed(() => {
    const m = view.value.month
    if (!m) return ''
    if (m.fullMonth.startsWith('未知日期')) return ui('未知日期')
    const [y, mm] = m.fullMonth.split('-')
    if (isEnglish.value) return `${monthName(mm)} ${y}`
    return `${y}年${parseInt(mm)}月`
})

// 卡片上的内容都按这几天算
const days = computed(() => {
    const { month, items, day } = view.value
    if (!month) return []
    return sidebarRange.value === 'month' ? month.days : readingDays(items, day)
})
const points = computed(() => pointsOf(days.value))
const gear = computed(() => gearOf(days.value))
// 按月时标题已经写了月份，地图上不再写
const label = computed(() => (sidebarRange.value === 'day' ? dayLabel(days.value) : ''))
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

.head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
}

.title {
    margin: 0;
    white-space: nowrap;
    font-size: 22px;
    font-weight: 600;
    letter-spacing: 1px;
    color: var(--g-text);
}

/* 分段按钮在画廊里的配色。上下负外距：比标题高出的部分不把地图往下推 */
.range {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
    box-sizing: border-box;
    height: 30px;
    margin: -4px 0;
    padding: 2px;
    border-radius: 8px;
    background: var(--g-surface);
}

.range :deep(.seg-thumb) {
    position: absolute;
    left: 0;
    border-radius: 6px;
    background: color-mix(in oklab, var(--g-accent), transparent 78%);
    opacity: 0;
    pointer-events: none;
}

.range :deep(.seg-thumb.is-on) {
    opacity: 1;
}

.range :deep(.seg-thumb.is-anim) {
    transition: transform 0.22s cubic-bezier(0.3, 0.7, 0.4, 1);
}

.range :deep(.seg-btn) {
    position: relative;
    width: 32px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--g-text-muted);
    font-family: var(--font-kaiti);
    font-size: 15px;
    line-height: 1;
    cursor: pointer;
    transition: color 0.2s ease;
}

/* 可点区域上下各多出 3px，够 32px 高 */
.range :deep(.seg-btn)::before {
    content: '';
    position: absolute;
    inset: -3px 0;
}

.range :deep(.seg-btn:hover),
.range :deep(.seg-btn.active) {
    color: var(--g-text);
}

.range :deep(.seg-btn:focus-visible) {
    outline: 2px solid var(--g-accent);
    outline-offset: 1px;
}

html[data-motion='low'] .range :deep(.seg-thumb),
html[data-motion='low'] .range :deep(.seg-btn) {
    transition: none;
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
