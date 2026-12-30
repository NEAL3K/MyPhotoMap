<template>
    <div class="row-head" :style="{ top: `${head.top}px`, height: `${head.height}px` }">
        <!-- 换月时先写月，后面跟当天 -->
        <button v-if="head.year" :id="`year-${head.year.year}`" type="button" class="head-btn" :class="{ collapsed: yearFolded }"
            :aria-expanded="!yearFolded" :aria-label="toggleLabel('year', yearText, yearFolded)" @click="emit('toggle', `year-${head.year.year}`)">
            <svg class="chevron" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
            <span>{{ yearText }}</span>
        </button>
        <button v-if="head.month" :id="`month-${head.month.fullMonth}`" type="button" class="head-btn" :class="{ collapsed: monthFolded }"
            :aria-expanded="!monthFolded" :aria-label="toggleLabel('month', monthText, monthFolded)" @click="emit('toggle', `month-${head.month.fullMonth}`)">
            <svg class="chevron" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
            <span>{{ monthText }}</span>
        </button>
        <!-- 折叠起来的年、月，未知日期：张数算它们自己的 -->
        <span v-if="unknown || !head.day" class="count">{{ countText((head.month ?? head.year)!.photoCount) }}</span>
        <DayLabel v-else :day="head.day" :with-month="!head.month" :folded="isCollapsed(`day-${head.day.fullDate}`)" :select-mode="selectMode"
            :select-state="selectMode ? daySelectState(head.day) : 'none'" @toggle="emit('toggle', $event)" @select-day="emit('select-day', $event)" />
    </div>
</template>

<script setup lang="ts">
/** 照片列表里日期标签那一行 */
import { computed } from 'vue'
import { isEnglish, monthName, photoCountText, ui } from '../../composables/uiText'
import { UNKNOWN_YEAR, type DayGroup } from '../../utils/groupPhotosByDate'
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

// 没有拍摄时间的照片只有一组，月和日没有意义
const unknown = computed(() => props.head.year?.year === UNKNOWN_YEAR)
const yearFolded = computed(() => !!props.head.year && props.isCollapsed(`year-${props.head.year.year}`))
const monthFolded = computed(() => !!props.head.month && props.isCollapsed(`month-${props.head.month.fullMonth}`))
const yearText = computed(() => {
    const y = props.head.year
    return !y ? '' : y.year === UNKNOWN_YEAR ? ui('未知日期') : isEnglish.value ? y.year : y.label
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
</script>

<style scoped>
.row-head {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    gap: 2px;
    font-family: var(--font-kaiti);
    white-space: nowrap;
}

.head-btn {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
    height: 36px;
    padding: 0 8px;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--g-text);
    font: inherit;
    font-size: 22px;
    -webkit-text-stroke: var(--heavy);
    cursor: pointer;
    transition: background-color 0.2s;
}

.head-btn:hover {
    background: color-mix(in srgb, var(--g-text) 7%, transparent);
}

.head-btn:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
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

.collapsed .chevron {
    transform: rotate(-90deg);
}

.count {
    margin-left: 2px;
    color: var(--g-text-muted);
    font-size: 16px;
    font-variant-numeric: tabular-nums;
}

html[data-motion='low'] .head-btn,
html[data-motion='low'] .chevron {
    transition: none;
}
</style>
