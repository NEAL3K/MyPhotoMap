<template>
    <div class="date-group-header" :class="[`level-${level}`, { collapsed }]" @click="$emit('toggle')">
        <!-- 折叠箭头：展开 0°，折叠 -90° -->
        <svg class="icon" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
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
}>()

// 按天缓存：只依赖本天照片的地名与城市，地名被修改时自动更新
const place = computed(() => (props.photos ? dayPlaceLabel(props.photos) : ''))
const fullLabel = computed(() => (place.value ? `${props.label} · ${place.value}` : props.label))
// 有地点且文字被省略时，悬浮显示完整标签（.overflow：完整可见时不提示）；空值不显示提示
const tip = computed(() => (place.value ? fullLabel.value : ''))

defineEmits<{
    toggle: []
}>()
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
