<template>
    <!-- 不显示时用 visibility 隐藏而不是移除：位置判断要读它的实际位置与高度 -->
    <div ref="root" class="pin" :class="{ on: !!current }"
        :style="pinned.pushAll && pinned.push ? { transform: `translateY(${pinned.push}px)` } : undefined">
        <div v-if="current" class="pin-inner">
            <button type="button" class="pin-btn" :class="{ collapsed: monthCollapsed }" :aria-expanded="!monthCollapsed"
                :aria-label="`${monthCollapsed ? '展开' : '折叠'}整个月：${current.monthTitle}`"
                @click="emit('toggle', 'month', current.month.fullMonth, $event.detail === 0)">
                <svg class="chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
                    stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9" />
                </svg>
                <span>{{ current.monthTitle }}</span>
            </button>
            <div class="pin-clip">
                <div class="pin-move"
                    :style="!pinned.pushAll && pinned.push ? { transform: `translateY(${pinned.push}px)` } : undefined">
                    <template v-if="current.day">
                        <!-- 选择模式：与日标题一致，点日期是全选 / 取消当天 -->
                        <button v-if="selectMode" type="button" class="pin-btn pin-day" :aria-pressed="pressed"
                            :aria-label="`全选这一天：${current.dayText}`" @click="emit('select-day', current.day)">
                            <span class="day-mark" :class="daySelectState(current.day)" aria-hidden="true">
                                <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
                                    stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                                    <path v-if="daySelectState(current.day) === 'some'" d="M4 8h8" />
                                    <path v-else d="M3 8.5l3.2 3.2L13 5" />
                                </svg>
                            </span>
                            <span class="pin-text" v-tooltip.bottom.overflow="current.dayText">{{ current.dayText }}</span>
                        </button>
                        <button v-else type="button" class="pin-btn pin-day" :class="{ collapsed: dayCollapsed }"
                            :aria-expanded="!dayCollapsed"
                            :aria-label="`${dayCollapsed ? '展开' : '折叠'}这一天：${current.dayText}`"
                            @click="emit('toggle', 'day', current.day.fullDate, $event.detail === 0)">
                            <svg class="chevron" viewBox="0 0 24 24" width="14" height="14" fill="none"
                                stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
                                aria-hidden="true">
                                <polyline points="6 9 12 15 18 9" />
                            </svg>
                            <span class="pin-text" v-tooltip.bottom.overflow="current.dayText">{{ current.dayText }}</span>
                        </button>
                    </template>
                    <span class="pin-count">{{ current.day ? current.day.photos.length : current.month.photoCount }} 张</span>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
/** 当前月标题滚出去后固定在导航下面的一行：折叠整个月、折叠这一天。位置由画廊页的 --pin-* 变量决定 */
import { computed, ref, watchEffect } from 'vue'
import type { DayGroup, MonthGroup, YearGroup } from '../../utils/groupPhotosByDate'
import { dayPlaceLabel, withPlace } from '../../utils/dayPlaceLabel'
import type { ReadingPosition } from './useReadingPosition'

const props = defineProps<{
    // 传整个对象而不是解开后的值：推走距离逐帧变化时只重渲染这一行
    position: ReadingPosition
    groups: YearGroup[]
    isCollapsed: (id: string) => boolean
    selectMode: boolean
    daySelectState: (day: DayGroup) => 'none' | 'some' | 'all'
}>()

const emit = defineEmits<{
    // byKeyboard：键盘触发时，折叠这一天后把焦点交给原标题
    toggle: [level: 'month' | 'day', key: string, byKeyboard: boolean]
    'select-day': [day: DayGroup]
}>()

const root = ref<HTMLElement | null>(null)
watchEffect(() => {
    props.position.el.value = root.value
})

const pinned = computed(() => props.position.pinned.value)

const months = computed(() => {
    const map = new Map<string, { year: YearGroup; month: MonthGroup }>()
    for (const year of props.groups) for (const month of year.months) map.set(month.fullMonth, { year, month })
    return map
})

// 只依赖月、日两个键：推走距离变化时不重算地点标签
const monthKey = computed(() => pinned.value.month)
const dayKey = computed(() => pinned.value.day)
const current = computed(() => {
    const hit = monthKey.value ? months.value.get(monthKey.value) : undefined
    if (!hit) return null
    const { year, month } = hit
    // 没有拍摄时间的照片：只显示「未知日期」，不显示「0日」
    const unknown = year.year === '未知日期'
    const day = unknown ? null : (month.days.find((d) => d.fullDate === dayKey.value) ?? null)
    return {
        month,
        monthTitle: unknown ? year.label : `${year.label}${month.label}`,
        day,
        dayText: day ? withPlace(`${day.date}日`, dayPlaceLabel(day.photos)) : '',
    }
})

const monthCollapsed = computed(() => !!current.value && props.isCollapsed(`month-${current.value.month.fullMonth}`))
const dayCollapsed = computed(() => !!current.value?.day && props.isCollapsed(`day-${current.value.day.fullDate}`))
const pressed = computed(() => {
    const day = current.value?.day
    if (!day) return false
    const s = props.daySelectState(day)
    return s === 'some' ? 'mixed' : s === 'all'
})
</script>

<style scoped>
.pin {
    position: fixed;
    top: var(--pin-top);
    left: 0;
    right: var(--scroll-lock-w, 0px);
    height: var(--pin-h);
    z-index: 19;
    box-sizing: border-box;
    background: var(--g-bg);
    border-bottom: 1px solid var(--g-float-border);
    visibility: hidden;
}

.pin.on {
    visibility: visible;
}

/* 导航与固定行之间不再透出照片 */
.pin::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 100%;
    height: var(--pin-top);
    background: var(--g-bg);
}

/* 左右留白与 main 一致，里面照片列的位置才和下面的标题相同 */
.pin {
    padding: 0 calc(72px - var(--scroll-lock-w, 0px)) 0 24px;
}

/*
 * 箭头、文字起点和张数右边缘与月标题对齐：左 6px + 按钮内距 10px = 月标题的 16px，右 12px 同月标题的内距
 * （悬停底色比文字多向外伸 10px）。胶片条、窄窗口下右上角三个图标落在这一行，
 * 照片列右侧的空白放不下它们时，张数改为让到图标左边
 */
.pin-inner {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 100%;
    max-width: 1400px;
    margin: 0 auto;
    box-sizing: border-box;
    padding: 0 max(12px, var(--pin-right-space) - max(0px, (100% - 1400px) / 2)) 0 6px;
}

.pin-clip {
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow: hidden;
}

.pin-move {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 100%;
}

/* 年月与日期同一套字号、字重、颜色 */
.pin-btn {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 10px;
    height: 32px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--g-text);
    font-family: var(--font-kaiti);
    font-size: 16px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.2s;
}

.pin-btn:hover {
    background: color-mix(in oklab, var(--g-accent), transparent 88%);
}

.pin-btn:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
}

/* 地名过长时日期按钮收缩、单行省略 */
.pin-day {
    flex-shrink: 1;
    min-width: 0;
}

.pin-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}

.chevron {
    flex-shrink: 0;
    color: var(--g-text-muted);
    transition: transform 0.25s ease;
}

.collapsed .chevron {
    transform: rotate(-90deg);
}

.pin-count {
    flex-shrink: 0;
    margin-left: auto;
    padding: 1px 10px;
    border: 1px solid var(--g-border);
    border-radius: 999px;
    background: var(--g-surface);
    color: var(--g-text-muted);
    font-family: var(--font-kaiti);
    font-size: 14px;
    line-height: 20px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

.day-mark {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    box-sizing: border-box;
    border: 1.5px solid var(--g-text-muted);
    border-radius: 50%;
    color: transparent;
}

.day-mark.some {
    border-color: var(--g-accent);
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

html[data-motion='low'] .chevron,
html[data-motion='low'] .pin-btn {
    transition: none;
}

/* 很窄时收紧日期一侧的间距，给地名多留些位置；年月一侧保持与月标题对齐 */
@media (max-width: 640px) {
    .pin-inner,
    .pin-move {
        gap: 2px;
    }

    .pin-btn {
        padding-right: 4px;
    }

    .pin-day {
        gap: 4px;
        padding-left: 4px;
    }
}
</style>
