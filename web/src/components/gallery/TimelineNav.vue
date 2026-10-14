<template>
    <div class="timeline-nav" ref="timelineNavRef" :class="{ visible: isHovering }" @mouseenter="isHovering = true"
        @mouseleave="handleMouseLeave" @mousemove="handleMouseMove">
        <div class="timeline-track" ref="trackRef">
            <template v-for="(yearGroup, yearIdx) in groups" :key="yearGroup.year">
                <!-- 年份圆圈 -->
                <div class="timeline-dot year" :data-dot-index="getDotIndex('year', yearIdx)"
                    :class="{ hovered: hoveredId === `year-${yearGroup.year}` }"
                    :style="getDotStyle(getDotIndex('year', yearIdx))"
                    @mouseenter="onHover(`year-${yearGroup.year}`, yearGroup.label, $event)" @mouseleave="onLeave"
                    @click="scrollTo(`year-${yearGroup.year}`)"></div>

                <template v-for="(monthGroup, monthIdx) in yearGroup.months" :key="monthGroup.fullMonth">
                    <!-- 月份圆圈 -->
                    <div class="timeline-dot month" :data-dot-index="getDotIndex('month', yearIdx, monthIdx)"
                        :class="{ hovered: hoveredId === `month-${monthGroup.fullMonth}` }"
                        :style="getDotStyle(getDotIndex('month', yearIdx, monthIdx))"
                        @mouseenter="onHover(`month-${monthGroup.fullMonth}`, `${yearGroup.year}年${monthGroup.label}`, $event)"
                        @mouseleave="onLeave" @click="scrollTo(`month-${monthGroup.fullMonth}`)"></div>

                    <template v-for="(dayGroup, dayIdx) in monthGroup.days" :key="dayGroup.fullDate">
                        <!-- 日期圆圈 -->
                        <div class="timeline-dot day" :data-dot-index="getDotIndex('day', yearIdx, monthIdx, dayIdx)"
                            :class="{ hovered: hoveredId === `day-${dayGroup.fullDate}` }"
                            :style="getDotStyle(getDotIndex('day', yearIdx, monthIdx, dayIdx))"
                            @mouseenter="onHover(`day-${dayGroup.fullDate}`, `${yearGroup.year}年${monthGroup.month}月${dayGroup.date}日`, $event)"
                            @mouseleave="onLeave" @click="scrollTo(`day-${dayGroup.fullDate}`)"></div>
                    </template>
                </template>
            </template>
        </div>

        <!-- Tooltip -->
        <Transition name="fade">
            <div v-if="tooltipText" class="tooltip" :style="tooltipStyle">
                {{ tooltipText }}
            </div>
        </Transition>
    </div>

    <!-- 右侧触发区域（不可见） -->
    <div class="timeline-trigger" @mouseenter="isHovering = true"></div>
</template>

<script setup lang="ts">
import { ref, reactive, watch } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'

const props = defineProps<{
    groups: YearGroup[]
}>()

const isHovering = ref(false)
const hoveredId = ref<string | null>(null)
const tooltipText = ref('')
const tooltipStyle = reactive({ top: '50%', transform: 'translateY(-50%)' })
const timelineNavRef = ref<HTMLElement | null>(null)
const trackRef = ref<HTMLElement | null>(null)

// 鼠标在 timeline-track 内的相对 Y 坐标
const mouseY = ref<number | null>(null)
// 存储所有 dot 元素的位置信息
const dotPositions = ref<{ top: number; height: number }[]>([])

// 根据类型和索引计算全局 dot 索引
function getDotIndex(type: 'year' | 'month' | 'day', yearIdx: number, monthIdx?: number, dayIdx?: number): number {
    let index = 0
    for (let y = 0; y < yearIdx; y++) {
        index++ // year dot
        props.groups[y].months.forEach(m => {
            index++ // month dot
            index += m.days.length // day dots
        })
    }
    if (type === 'year') return index

    index++ // 当前 year dot
    for (let m = 0; m < (monthIdx ?? 0); m++) {
        index++ // month dot
        index += props.groups[yearIdx].months[m].days.length
    }
    if (type === 'month') return index

    index++ // 当前 month dot
    index += dayIdx ?? 0
    return index
}

// 更新 dot 位置信息
function updateDotPositions() {
    if (!trackRef.value) return
    const dots = trackRef.value.querySelectorAll('.timeline-dot')
    const trackRect = trackRef.value.getBoundingClientRect()
    dotPositions.value = Array.from(dots).map(dot => {
        const rect = dot.getBoundingClientRect()
        return {
            top: rect.top - trackRect.top + rect.height / 2,
            height: rect.height
        }
    })
}

// 计算每个 dot 的缩放比例
function getDotStyle(index: number) {
    if (mouseY.value === null || dotPositions.value.length === 0) {
        return {}
    }

    const dotInfo = dotPositions.value[index]
    if (!dotInfo) return {}

    // 计算鼠标与 dot 中心的距离
    const distance = Math.abs(mouseY.value - dotInfo.top)
    // 影响范围（像素）
    const maxDistance = 80
    // 最大缩放比例
    const maxScale = 2.0
    // 最小缩放比例
    const minScale = 1.0

    if (distance > maxDistance) {
        return {}
    }

    // 使用平滑的缓动函数计算缩放
    const ratio = 1 - (distance / maxDistance)
    const easedRatio = Math.pow(ratio, 1.5) // 更平滑的曲线
    const scale = minScale + (maxScale - minScale) * easedRatio

    return {
        transform: `scale(${scale})`,
        zIndex: Math.round(easedRatio * 10)
    }
}

function handleMouseMove(e: MouseEvent) {
    if (!trackRef.value) return

    // 更新 dot 位置（考虑滚动）
    updateDotPositions()

    const trackRect = trackRef.value.getBoundingClientRect()
    mouseY.value = e.clientY - trackRect.top
}

function handleMouseLeave() {
    isHovering.value = false
    mouseY.value = null
}

function onHover(id: string, label: string, event: MouseEvent) {
    hoveredId.value = id
    tooltipText.value = label

    // 计算 tooltip 位置，使其显示在对应圆圈旁边
    if (timelineNavRef.value) {
        const navRect = timelineNavRef.value.getBoundingClientRect()
        const target = event.currentTarget as HTMLElement
        const dotRect = target.getBoundingClientRect()
        // 计算 dot 中心相对于 timeline-nav 的位置
        const dotCenterY = dotRect.top + dotRect.height / 2 - navRect.top
        tooltipStyle.top = `${dotCenterY}px`
        tooltipStyle.transform = 'translateY(-50%)'
    }
}

function onLeave() {
    hoveredId.value = null
    tooltipText.value = ''
}

function scrollTo(id: string) {
    const el = document.getElementById(id)
    if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
}

// 监听 groups 变化，重新计算位置
watch(() => props.groups, () => {
    setTimeout(updateDotPositions, 100)
}, { deep: true })
</script>

<style scoped>
.timeline-nav {
    position: fixed;
    right: 8px;
    top: 50%;
    transform: translateY(-50%);
    z-index: 100;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 12px 8px;
    background: var(--g-panel, color-mix(in oklab, var(--ui-bg-elevated), transparent 20%));
    border: 1px solid var(--g-border, transparent);
    box-shadow: var(--g-shadow, none);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-radius: 14px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.3s ease;
}

.timeline-nav.visible {
    opacity: 1;
    pointer-events: auto;
}

.timeline-trigger {
    position: fixed;
    right: 0;
    top: 0;
    bottom: 0;
    width: 50px;
    z-index: 99;
}

.timeline-track {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    max-height: 60vh;
    overflow-y: auto;
    scrollbar-width: none;
}

.timeline-track::-webkit-scrollbar {
    display: none;
}

.timeline-dot {
    border-radius: 50%;
    background: var(--g-text-muted, #888);
    cursor: pointer;
    transition: transform 0.15s cubic-bezier(0.34, 1.56, 0.64, 1),
        background-color 0.2s, box-shadow 0.2s;
    flex-shrink: 0;
    will-change: transform;
}

.timeline-dot:hover,
.timeline-dot.hovered {
    background: var(--g-accent, #007aff);
    box-shadow: var(--g-dot-glow, none);
}

/* 圆圈大小递减 */
.timeline-dot.year {
    width: 14px;
    height: 14px;
    margin: 6px 0;
}

.timeline-dot.month {
    width: 8px;
    height: 8px;
    margin: 3px 0;
}

.timeline-dot.day {
    width: 5px;
    height: 5px;
    margin: 2px 0;
}

/* Tooltip */
.tooltip {
    position: absolute;
    right: 100%;
    margin-right: 10px;
    padding: 6px 10px;
    background: var(--g-panel-solid, var(--ui-bg-elevated));
    border: 1px solid var(--g-border, var(--ui-border));
    border-radius: 8px;
    font-family: var(--font-kaiti);
    font-size: 14px;
    color: var(--g-text, var(--ui-text));
    white-space: nowrap;
    box-shadow: var(--g-shadow-hover, 0 4px 12px rgba(0, 0, 0, 0.15));
    pointer-events: none;
    transition: top 0.15s ease-out;
}

.fade-enter-active,
.fade-leave-active {
    transition: opacity 0.15s;
}

.fade-enter-from,
.fade-leave-to {
    opacity: 0;
}
</style>
