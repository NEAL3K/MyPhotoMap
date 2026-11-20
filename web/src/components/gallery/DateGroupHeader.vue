<template>
    <div class="date-group-header" :class="[`level-${level}`, { collapsed, 'select-day': daySelect }]" @click="onClick">
        <!-- 选择模式（仅日级标题）：点标题是全选 / 取消当天，不再折叠；箭头换成与卡片一致的勾选圈 -->
        <span v-if="daySelect" class="day-mark" :class="selectState" aria-hidden="true">
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6"
                stroke-linecap="round" stroke-linejoin="round">
                <path v-if="selectState === 'some'" d="M4 8h8" />
                <path v-else d="M3 8.5l3.2 3.2L13 5" />
            </svg>
        </span>
        <!-- 折叠箭头：展开 0°，折叠 -90° -->
        <svg v-else class="icon" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
            stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9" />
        </svg>
        <span class="label" v-tooltip.overflow="tip">{{ fullLabel }}</span>
        <!-- 仅年份显示向右延伸的渐变细线 -->
        <span v-if="level === 'year'" class="rule"></span>
        <span class="count">{{ count }} 张</span>
    </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Photo } from '../../stores/photos'
import { dayPlaceLabel } from '../../utils/dayPlaceLabel'

const props = defineProps<{
    label: string
    count: number
    level: 'year' | 'month' | 'day'
    collapsed: boolean
    // 仅日级标题传入：当天的照片，用来在日期后附上地点（如「7日 · 卡尔顿」）
    photos?: Photo[]
    // 选择模式：日级标题显示「全选当天 / 取消当天」；selectState 是当天卡片的选择情况
    selectMode?: boolean
    selectState?: 'none' | 'some' | 'all'
}>()

// 按天缓存：只依赖本天照片的地名与城市，地名被修改时自动更新
const place = computed(() => (props.photos ? dayPlaceLabel(props.photos) : ''))
const fullLabel = computed(() => (place.value ? `${props.label} · ${place.value}` : props.label))
// 有地点且文字被省略时，悬浮显示完整标签（.overflow：完整可见时不提示）；空值不显示提示
const tip = computed(() => (place.value ? fullLabel.value : ''))

const emit = defineEmits<{
    toggle: []
    'select-day': []
}>()

// 选择模式下的日级标题：点击全选 / 取消当天，放弃折叠
const daySelect = computed(() => !!props.selectMode && props.level === 'day')
function onClick() {
    if (daySelect.value) emit('select-day')
    else emit('toggle')
}
</script>

<style scoped>
.date-group-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    cursor: pointer;
    user-select: none;
    border-radius: 10px;
    /* 避免 TimelineNav 的 scrollIntoView 把标题藏到固定顶栏下面 */
    scroll-margin-top: 88px;
    transition: background-color 0.2s, color 0.4s;
}

.date-group-header:hover {
    background: color-mix(in oklab, var(--g-accent, #a8812a), transparent 92%);
}

.icon {
    flex-shrink: 0;
    color: var(--g-text-muted, #888);
    transition: transform 0.25s ease, color 0.2s;
}

.date-group-header:hover .icon {
    color: var(--g-accent, #a8812a);
}

.collapsed .icon {
    transform: rotate(-90deg);
}

.label {
    font-family: var(--font-kaiti);
    font-weight: 600;
    color: var(--g-text, var(--ui-text));
    transition: color 0.4s;
}

.rule {
    flex: 1;
    height: 1px;
    background: linear-gradient(90deg, var(--g-accent, #a8812a), transparent);
    opacity: 0.45;
}

.count {
    flex-shrink: 0;
    margin-left: auto;
    padding: 1px 10px;
    border-radius: 999px;
    font-family: var(--font-kaiti);
    font-size: 14px;
    line-height: 20px;
    color: var(--g-text-muted, #888);
    background: var(--g-surface, rgba(128, 128, 128, 0.12));
    border: 1px solid var(--g-border, transparent);
    transition: background-color 0.4s, color 0.4s, border-color 0.4s;
}

/* 选择模式的勾选圈：样式与卡片左上角的勾选圈一致（未选空心、部分选中一横、全选实心） */
.day-mark {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    box-sizing: border-box;
    border: 1.5px solid var(--g-text-muted, #888);
    border-radius: 50%;
    color: transparent;
    transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.date-group-header:hover .day-mark {
    border-color: var(--g-accent, #a8812a);
}

.day-mark.some {
    border-color: var(--g-accent, #a8812a);
    color: var(--g-accent, #a8812a);
}

.day-mark.all {
    border-color: var(--g-accent, #a8812a);
    background: var(--g-accent, #a8812a);
    color: #fff;
}

:global(.dark) .day-mark.all {
    color: #05070f;
}

.level-year .count {
    margin-left: 0;
}

/* 不同层级的样式 */
.level-year {
    font-size: 30px;
    padding-left: 0;
    margin-top: 24px;
}

.level-year .label {
    color: var(--g-accent, #a8812a);
    letter-spacing: 2px;
}

.level-year .icon {
    font-size: 16px;
}

.level-month {
    font-size: 22px;
    padding-left: 16px;
    margin-top: 10px;
}

.level-month .icon {
    font-size: 14px;
}

.level-day {
    font-size: 15px;
    padding-left: 32px;
    margin-top: 2px;
    padding-top: 5px;
    padding-bottom: 5px;
}

.level-day .label {
    font-weight: 500;
    color: var(--g-text-muted, #888);
    /* 地点过长时单行省略；数量胶囊不收缩，所以是文字让位 */
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.level-day .icon {
    font-size: 12px;
}
</style>
