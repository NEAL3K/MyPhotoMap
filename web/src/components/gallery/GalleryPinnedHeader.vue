<template>
    <!-- 顶部导航下面唯一的一层底色：平时是原来的短渐变，有固定行时向下延长、盖住固定行 -->
    <div class="top-veil" :class="{ on: scrolled }" :style="veil" aria-hidden="true"></div>

    <!-- 不显示时用 visibility 隐藏而不是移除：位置判断要读它的实际位置与高度 -->
    <div ref="root" class="pin" :class="{ on: layers.length }">
        <!-- 换日期 / 换月时叠两层：旧内容上移淡出，新内容从下面上移淡入。进来的那层只是画面，不能点 -->
        <div v-for="layer in layers" :key="layer.key" class="pin-inner" :style="layer.rowStyle"
            :inert="layer.incoming" :aria-hidden="layer.incoming || undefined">
            <button type="button" class="pin-btn pin-month" :class="{ collapsed: layer.monthCollapsed }"
                :style="layer.monthStyle" :aria-expanded="!layer.monthCollapsed"
                :aria-label="`${layer.monthCollapsed ? '展开' : '折叠'}整个月：${layer.monthTitle}`"
                @click="emit('toggle', 'month', layer.month.fullMonth, $event.detail === 0)">
                <svg class="chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
                    stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9" />
                </svg>
                <span>{{ layer.monthTitle }}</span>
            </button>
            <div class="pin-move" :style="layer.dayStyle">
                <template v-if="layer.day">
                    <!-- 选择模式：与日标题一致，点日期是全选 / 取消当天 -->
                    <button type="button" class="pin-btn pin-day" :class="{ collapsed: !selectMode && layer.dayCollapsed }"
                        :aria-pressed="selectMode ? layer.pressed : undefined"
                        :aria-expanded="selectMode ? undefined : !layer.dayCollapsed"
                        :aria-label="`${selectMode ? '全选' : layer.dayCollapsed ? '展开' : '折叠'}这一天：${layer.dayText}`"
                        @click="selectMode ? emit('select-day', layer.day) : emit('toggle', 'day', layer.day.fullDate, $event.detail === 0)">
                        <span v-if="selectMode" class="day-mark" :class="daySelectState(layer.day)" aria-hidden="true">
                            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
                                stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                                <path v-if="daySelectState(layer.day) === 'some'" d="M4 8h8" />
                                <path v-else d="M3 8.5l3.2 3.2L13 5" />
                            </svg>
                        </span>
                        <svg v-else class="chevron" viewBox="0 0 24 24" width="14" height="14" fill="none"
                            stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
                            aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                        </svg>
                        <!-- 放不下时只省略地名，日期始终看得全 -->
                        <span class="pin-date">{{ layer.dayNumber }}</span>
                        <span v-if="layer.dayRest" class="pin-place" v-tooltip.bottom.overflow="layer.dayText">{{ layer.dayRest }}</span>
                    </button>
                </template>
                <span class="pin-count">{{ layer.count }} 张</span>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
/**
 * 当前月标题滚出去后固定在导航下面的一行：折叠整个月、折叠这一天。位置由画廊页的 --pin-* 变量决定。
 * 顶部导航下面的底色也在这里，和固定行是同一层渐变
 */
import { computed, ref, watchEffect } from 'vue'
import type { DayGroup, MonthGroup, YearGroup } from '../../utils/groupPhotosByDate'
import { dayPlaceLabel, withPlace } from '../../utils/dayPlaceLabel'
import type { ReadingPosition } from './useReadingPosition'
import { enterFade, leaveFade, veilAmount, veilGradient, type PinContent } from './readingPosition'

const props = defineProps<{
    // 传整个对象而不是解开后的值：推走距离逐帧变化时只重渲染这一行
    position: ReadingPosition
    groups: YearGroup[]
    isCollapsed: (id: string) => boolean
    selectMode: boolean
    // 页面已离开顶部：导航下面要垫底色
    scrolled: boolean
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

const veil = computed(() => {
    const amount = veilAmount(pinned.value)
    // 固定行顶端随窗口宽度变化，取它的实际位置
    return amount ? { background: veilGradient(amount, props.position.pinTop()) } : undefined
})

function textsOf(content: PinContent) {
    const hit = content.month ? months.value.get(content.month) : undefined
    if (!hit) return null
    const { year, month } = hit
    // 没有拍摄时间的照片：只显示「未知日期」，不显示「0日」
    const unknown = year.year === '未知日期'
    const day = unknown ? null : (month.days.find((d) => d.fullDate === content.day) ?? null)
    const dayNumber = day ? `${day.date}日` : ''
    const dayText = day ? withPlace(dayNumber, dayPlaceLabel(day.photos)) : ''
    return {
        month,
        monthTitle: unknown ? year.label : `${year.label}${month.label}`,
        day,
        dayNumber,
        dayText,
        dayRest: dayText.slice(dayNumber.length),
        count: day ? day.photos.length : month.photoCount,
    }
}

// 只依赖月、日的键：进度逐帧变化时不重算地点标签
const currentMonth = computed(() => pinned.value.month)
const currentDay = computed(() => pinned.value.day)
const nextMonth = computed(() => pinned.value.next?.month ?? null)
const nextDay = computed(() => pinned.value.next?.day ?? null)
const current = computed(() => textsOf({ month: currentMonth.value, day: currentDay.value }))
const incoming = computed(() => textsOf({ month: nextMonth.value, day: nextDay.value }))

const moved = (offset: number, opacity: number) => ({
    transform: `translateY(${offset}px)`,
    opacity,
    // 淡出的旧内容不再接受点击
    visibility: opacity ? undefined : ('hidden' as const),
})

const layers = computed(() => {
    const { next, progress, whole, day } = pinned.value
    // 只显示年月、下一个也只是同一个月（并排行的小日期）时，内容不变，不做动画
    const changing = !!next && (whole || next.day !== day)
    const height = root.value?.offsetHeight ?? 0
    const list = []
    for (const isIncoming of [false, true]) {
        const texts = isIncoming ? (changing ? incoming.value : null) : current.value
        if (!texts) continue
        const motion = !changing
            ? undefined
            : isIncoming
                ? moved((1 - progress) * height, enterFade(progress))
                : moved(-progress * height, leaveFade(progress))
        list.push({
            ...texts,
            // 换完之后进来的那层原地成为当前层
            key: `${texts.month.fullMonth}/${texts.day?.fullDate ?? ''}`,
            incoming: isIncoming,
            rowStyle: whole ? motion : undefined,
            dayStyle: whole ? undefined : motion,
            // 只换日期时年月不动，进来的那层只占位
            monthStyle: isIncoming && !whole ? { visibility: 'hidden' as const } : undefined,
            monthCollapsed: props.isCollapsed(`month-${texts.month.fullMonth}`),
            dayCollapsed: !!texts.day && props.isCollapsed(`day-${texts.day.fullDate}`),
            pressed: pressedOf(texts.day),
        })
    }
    return list
})

function pressedOf(day: DayGroup | null) {
    if (!day) return false
    const s = props.daySelectState(day)
    return s === 'some' ? ('mixed' as const) : s === 'all'
}
</script>

<style scoped>
/* 在照片之上、顶栏（20）之下；不挡照片的点击、右键和悬停 */
.top-veil {
    position: fixed;
    top: 0;
    left: 0;
    right: var(--scroll-lock-w, 0px);
    height: calc(var(--pin-top) + 94px);
    z-index: 19;
    pointer-events: none;
    background: linear-gradient(
        var(--g-bg) 34px,
        color-mix(in srgb, var(--g-bg) 92%, transparent) 69px,
        transparent 112px
    );
    opacity: 0;
    transition: opacity 0.2s ease;
}

.top-veil.on {
    opacity: 1;
}

/* 左右留白与 main 一致，里面照片列的位置才和下面的标题相同。整行没有底色，只有按钮接受点击 */
.pin {
    position: fixed;
    top: var(--pin-top);
    left: 0;
    right: var(--scroll-lock-w, 0px);
    height: var(--pin-h);
    padding: 0 calc(72px - var(--scroll-lock-w, 0px)) 0 24px;
    z-index: 19;
    box-sizing: border-box;
    pointer-events: none;
    visibility: hidden;
}

.pin.on {
    visibility: visible;
}

/*
 * 箭头、文字起点和张数右边缘与月标题对齐：左 6px + 按钮内距 10px = 月标题的 16px，右 12px 同月标题的内距
 * （悬停底色比文字多向外伸 10px）。胶片条、窄窗口下右上角三个图标落在这一行，
 * 照片列右侧的空白放不下它们时，张数改为让到图标左边
 */
.pin-inner {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 24px;
    right: calc(72px - var(--scroll-lock-w, 0px));
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 1400px;
    margin: 0 auto;
    box-sizing: border-box;
    /* 这里的 100% 是整个固定行的宽度，减去两侧留白才是照片列能用的宽度 */
    padding: 0 max(12px, var(--pin-right-space) - max(0px, (100% - 96px + var(--scroll-lock-w, 0px) - 1400px) / 2)) 0 6px;
}

.pin-move {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 8px;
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
    pointer-events: auto;
    transition: background-color 0.2s;
}

.pin-btn:hover {
    background: color-mix(in oklab, var(--g-accent), transparent 88%);
}

.pin-btn:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
}

/* 地名过长时日期按钮收缩、地名单行省略，日期本身不缩 */
.pin-day {
    flex-shrink: 1;
    min-width: 0;
}

.pin-date {
    flex-shrink: 0;
}

.pin-place {
    min-width: 0;
    margin-left: -10px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: pre;
}

.chevron {
    flex-shrink: 0;
    color: var(--g-text-muted);
    transition: transform 0.25s ease;
}

.collapsed .chevron {
    transform: rotate(-90deg);
}

/* 张数与日期同色：亮照片从下面经过时灰字看不清 */
.pin-count {
    flex-shrink: 0;
    margin-left: auto;
    padding: 1px 10px;
    border: 1px solid var(--g-border);
    border-radius: 999px;
    background: var(--g-surface);
    color: var(--g-text);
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
html[data-motion='low'] .pin-btn,
html[data-motion='low'] .top-veil {
    transition: none;
}

/* 很窄时收紧日期一侧，年月一侧保持与月标题对齐；张数去掉胶囊边框，给日期留位置 */
@media (max-width: 640px) {
    .pin-inner,
    .pin-move {
        gap: 2px;
    }

    .pin-month {
        padding-right: 4px;
    }

    .pin-day {
        gap: 3px;
        padding: 0 2px;
    }

    .pin-place {
        margin-left: -3px;
    }

    .pin-count {
        padding: 0;
        border: 0;
        background: none;
    }
}
</style>
