<template>
    <div class="day-label">
        <!-- 选择模式：点标签全选 / 取消当天，不再折叠，箭头换成与卡片一致的勾选圈 -->
        <button :id="`day-${day.fullDate}`" type="button" class="day-btn" :class="{ collapsed: folded }"
            :aria-pressed="selectMode ? (selectState === 'some' ? 'mixed' : selectState === 'all') : undefined"
            :aria-expanded="selectMode ? undefined : !folded" :aria-label="label"
            @click="selectMode ? emit('select-day', day) : emit('toggle', `day-${day.fullDate}`)">
            <span v-if="selectMode" class="day-mark" :class="selectState" aria-hidden="true">
                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6"
                    stroke-linecap="round" stroke-linejoin="round">
                    <path v-if="selectState === 'some'" d="M4 8h8" />
                    <path v-else d="M3 8.5l3.2 3.2L13 5" />
                </svg>
            </span>
            <svg v-else class="chevron" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
            <!-- 放不下时只省略地名，日期始终看得全 -->
            <span class="date">{{ date }}</span>
            <span v-if="place" class="place" v-tooltip.overflow="withPlace(date, place)"> · {{ place }}</span>
        </button>
        <span v-if="showCount" class="count">{{ count }}</span>
    </div>
</template>

<script setup lang="ts">
/** 一天的标签：日期 · 地点 · 张数，点它折叠这一天 */
import { computed } from 'vue'
import { dayNumber, isEnglish, monthName, photoCountText, ui } from '../../composables/uiText'
import type { DayGroup } from '../../utils/groupPhotosByDate'
import { dayPlaceLabel, withPlace } from '../../utils/dayPlaceLabel'

const props = defineProps<{
    day: DayGroup
    withMonth: boolean
    showCount: boolean
    folded: boolean
    selectMode: boolean
    selectState: 'none' | 'some' | 'all'
}>()

const emit = defineEmits<{
    toggle: [id: string]
    'select-day': [day: DayGroup]
}>()

const date = computed(() => {
    const day = dayNumber(props.day.date)
    if (!props.withMonth) return day
    const month = String(Number(props.day.fullDate.split('-')[1]))
    return isEnglish.value ? `${monthName(month)} ${day}` : `${month}月${day}`
})
// 只依赖当天照片的地名与城市，地名被修改时自动更新
const place = computed(() => dayPlaceLabel(props.day.photos))
const count = computed(() => {
    const n = props.day.photos.length
    return isEnglish.value ? photoCountText(n) : `${n} 张`
})
const label = computed(() => {
    const action = props.selectMode ? '全选' : props.folded ? '展开' : '折叠'
    const text = withPlace(date.value, place.value)
    return isEnglish.value ? `${ui(action)} day: ${text}, ${count.value}` : `${action}这一天：${text}，${count.value}`
})
</script>

<style scoped>
.day-label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
}

.day-btn {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 32px;
    padding: 0 3px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--g-text);
    font: inherit;
    font-size: 17px;
    cursor: pointer;
    transition: background-color 0.2s;
}

.day-btn:hover {
    background: color-mix(in oklab, var(--g-accent), transparent 88%);
}

.day-btn:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
}

.chevron {
    flex-shrink: 0;
    margin-right: 6px;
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

.date {
    flex-shrink: 0;
}

.place {
    min-width: 0;
    overflow: hidden;
    color: var(--g-text-muted);
    font-size: 15px;
    text-overflow: ellipsis;
    white-space: pre;
}

.count {
    flex-shrink: 0;
    color: var(--g-text-muted);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
}

/* 勾选圈与卡片左上角的一致：未选空心、部分选中一横、全选实心 */
.day-mark {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    margin-right: 5px;
    box-sizing: border-box;
    border: 1.5px solid var(--g-text-muted);
    border-radius: 50%;
    color: transparent;
}

.day-btn:hover .day-mark,
.day-mark.some {
    border-color: var(--g-accent);
}

.day-mark.some {
    color: var(--g-accent);
}

.day-mark.all {
    border-color: var(--g-accent);
    background: var(--g-accent);
    color: #fff;
}

html.dark .day-mark.all {
    color: #05070f;
}

html[data-motion='low'] .day-btn,
html[data-motion='low'] .chevron {
    transition: none;
}

@media (max-width: 800px) {
    .day-label {
        gap: 1px;
    }

    .day-btn {
        font-size: 15px;
    }

    .chevron {
        margin-right: 2px;
    }

    .place {
        font-size: 13.5px;
    }
}
</style>
