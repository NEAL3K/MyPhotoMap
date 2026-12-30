<template>
    <div class="row-head" :style="{ top: `${head.top}px`, height: `${head.height}px` }">
        <!-- 换年、换月时先写年和月，后面跟当天，与固定的日期行同一个顺序 -->
        <div class="part" :style="{ maxWidth: head.days[0] ? `${head.days[0].width}px` : undefined }">
            <button v-if="head.year" :id="`year-${head.year.year}`" type="button" class="head-btn year" :class="{ collapsed: yearFolded }"
                :aria-expanded="!yearFolded" :aria-label="toggleLabel('year', yearText, yearFolded)" @click="emit('toggle', `year-${head.year.year}`)">
                <svg class="chevron" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
                <span>{{ yearText }}</span>
            </button>
            <button v-if="head.month && !unknown" :id="`month-${head.month.fullMonth}`" type="button" class="head-btn month" :class="{ collapsed: monthFolded }"
                :aria-expanded="!monthFolded" :aria-label="toggleLabel('month', monthText, monthFolded)" @click="emit('toggle', `month-${head.month.fullMonth}`)">
                <svg class="chevron" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
                <span>{{ monthText }}</span>
            </button>
            <!-- 折叠起来的年、月，未知日期：张数算它们自己的 -->
            <span v-if="unknown || !head.days.length" class="count">{{ countText((head.month ?? head.year)!.photoCount) }}</span>
            <DayLabel v-else v-bind="dayProps(0)" @toggle="emit('toggle', $event)" @select-day="emit('select-day', $event)" />
        </div>
        <!-- 共用一行的其他几天，标签对齐自己的第一张照片 -->
        <div v-for="(d, i) in head.days.slice(1)" :key="d.day.fullDate" class="part other" :style="{ left: `${d.left}px`, maxWidth: `${d.width}px` }">
            <DayLabel v-bind="dayProps(i + 1)" @toggle="emit('toggle', $event)" @select-day="emit('select-day', $event)" />
        </div>
    </div>
</template>

<script setup lang="ts">
/** 照片列表里日期标签那一行。照片少的几天共用一行时，每天一个标签 */
import { computed } from 'vue'
import { isEnglish, monthName, photoCountText, ui } from '../../composables/uiText'
import type { DayGroup } from '../../utils/groupPhotosByDate'
import DayLabel from './DayLabel.vue'
import type { Head } from './galleryRows'

const props = defineProps<{
    head: Head
    isCollapsed: (id: string) => boolean
    selectMode: boolean
    daySelectState: (day: DayGroup) => 'none' | 'some' | 'all'
}>()

const emit = defineEmits<{
    /** year- / month- / day- 加日期键 */
    toggle: [id: string]
    'select-day': [day: DayGroup]
}>()

const UNKNOWN = '未知日期'
// 没有拍摄时间的照片只有一组，月和日没有意义
const unknown = computed(() => props.head.month?.fullMonth.startsWith(UNKNOWN))
const yearFolded = computed(() => !!props.head.year && props.isCollapsed(`year-${props.head.year.year}`))
const monthFolded = computed(() => !!props.head.month && props.isCollapsed(`month-${props.head.month.fullMonth}`))
const yearText = computed(() => {
    const y = props.head.year
    return !y ? '' : y.year === UNKNOWN ? ui('未知日期') : isEnglish.value ? y.year : y.label
})
const monthText = computed(() => {
    const m = props.head.month
    return !m ? '' : isEnglish.value ? monthName(m.month) : m.label
})
const countText = (n: number) => isEnglish.value ? photoCountText(n) : `${n} 张`

const LEVEL = { year: '整年', month: '整个月' } as const
function toggleLabel(level: 'year' | 'month', text: string, folded: boolean) {
    const action = folded ? '展开' : '折叠'
    return isEnglish.value ? `${ui(action)} ${level}: ${text}` : `${action}${LEVEL[level]}：${text}`
}

function dayProps(i: number) {
    const { day, count } = props.head.days[i]
    return {
        day,
        showCount: count,
        // 前面已经写了月份时只写日
        withMonth: i > 0 || !props.head.month,
        folded: props.isCollapsed(`day-${day.fullDate}`),
        selectMode: props.selectMode,
        selectState: props.selectMode ? props.daySelectState(day) : 'none' as const,
    }
}
</script>

<style scoped>
.row-head {
    position: absolute;
    left: 0;
    right: 0;
    font-family: var(--font-kaiti);
    white-space: nowrap;
}

.part {
    display: flex;
    align-items: center;
    gap: 6px;
    width: max-content;
    height: 100%;
}

.part.other {
    position: absolute;
    top: 0;
}

.head-btn {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 6px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--g-text);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.2s;
}

.head-btn:hover {
    background: color-mix(in oklab, var(--g-accent), transparent 88%);
}

.head-btn:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
}

.year {
    color: var(--g-accent);
    font-size: 21px;
}

.month {
    font-size: 20px;
}

.chevron {
    flex-shrink: 0;
    fill: none;
    stroke: var(--g-text-muted);
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform 0.25s ease;
}

.year .chevron {
    stroke: currentColor;
}

.collapsed .chevron {
    transform: rotate(-90deg);
}

.count {
    color: var(--g-text-muted);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
}

html[data-motion='low'] .head-btn,
html[data-motion='low'] .chevron {
    transition: none;
}

@media (max-width: 800px) {
    .part {
        gap: 1px;
    }

    .head-btn {
        gap: 3px;
        padding: 0 3px;
        font-size: 16px;
    }
}
</style>
