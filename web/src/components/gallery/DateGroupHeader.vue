<template>
    <div class="date-group-header" :class="[`level-${level}`, { collapsed }]" @click="$emit('toggle')">
        <span class="icon">{{ collapsed ? '▶' : '▼' }}</span>
        <span class="label">{{ label }}</span>
        <span class="count">{{ count }}张</span>
    </div>
</template>

<script setup lang="ts">
defineProps<{
    label: string
    count: number
    level: 'year' | 'month' | 'day'
    collapsed: boolean
}>()

defineEmits<{
    toggle: []
}>()
</script>

<style scoped>
.date-group-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    cursor: pointer;
    user-select: none;
    border-radius: 6px;
    transition: background-color 0.2s;
}

.date-group-header:hover {
    background: var(--ui-bg-elevated);
}

.icon {
    font-size: 10px;
    transition: transform 0.2s;
    color: var(--ui-text-secondary, #888);
}

.label {
    font-weight: 600;
    color: var(--ui-text);
}

.count {
    font-size: 12px;
    color: var(--ui-text-secondary, #888);
    margin-left: auto;
}

/* 不同层级的样式 */
.level-year {
    font-size: 18px;
    padding-left: 0;
    margin-top: 16px;
}

.level-year .icon {
    font-size: 12px;
}

.level-month {
    font-size: 15px;
    padding-left: 16px;
    margin-top: 8px;
}

.level-day {
    font-size: 13px;
    padding-left: 32px;
    margin-top: 4px;
}

/* 折叠状态图标旋转已由三角符号本身表示 */
</style>
