<template>
    <div class="day-label">
        <!-- 选择模式：点标签全选 / 取消当天，不再折叠，箭头换成照片上的勾选圈 -->
        <button :id="`day-${day.fullDate}`" type="button" class="day-btn" :class="{ collapsed: folded }"
            :aria-pressed="selectMode ? (selectState === 'some' ? 'mixed' : selectState === 'all') : undefined"
            :aria-expanded="selectMode ? undefined : !folded" :aria-label="label"
            @click="selectMode ? emit('select-day', day) : emit('toggle', `day-${day.fullDate}`)">
            <span class="lead">
                <SelectionMark v-if="selectMode" class="mark" :selected="selectState === 'all'" :partial="selectState === 'some'" />
                <svg v-else class="chevron" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
            </span>
            <!-- 放不下时只省略地名，日期始终看得全 -->
            <span class="date">{{ date }}</span>
            <span v-if="place" class="place" v-tooltip.overflow="withPlace(date, place)"> · {{ place }}</span>
        </button>
        <span class="count">{{ count }}</span>
    </div>
</template>

<script setup lang="ts">
/** 一天的标签：日期 · 地点 · 张数，点它折叠这一天 */
import { computed } from 'vue'
import { dayNumber, isEnglish, monthName, photoCountText, ui } from '../../composables/uiText'
import type { DayGroup } from '../../utils/groupPhotosByDate'
import SelectionMark from './SelectionMark.vue'
import { dayPlaceLabel, withPlace } from '../../utils/dayPlaceLabel'

const props = defineProps<{
    day: DayGroup
    withMonth: boolean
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
    gap: 2px;
    min-width: 0;
}

.day-btn {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 36px;
    padding: 0 8px 0 4px;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--g-text);
    font: inherit;
    font-size: 20px;
    cursor: pointer;
    transition: background-color 0.2s;
}

.day-btn:hover {
    background: color-mix(in srgb, var(--g-text) 7%, transparent);
}

.day-btn:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
}

/* 箭头和勾选圈占一样宽，切换选择模式时文字不动 */
.lead {
    display: grid;
    flex-shrink: 0;
    place-items: center;
    width: 24px;
    margin-right: 6px;
}

.lead .mark {
    position: static;
}

.chevron {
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
    font-size: 16px;
    text-overflow: ellipsis;
    white-space: pre;
}

.count {
    flex-shrink: 0;
    margin-left: 2px;
    color: var(--g-text-muted);
    font-size: 16px;
    font-variant-numeric: tabular-nums;
}

html[data-motion='low'] .day-btn,
html[data-motion='low'] .chevron {
    transition: none;
}
</style>
