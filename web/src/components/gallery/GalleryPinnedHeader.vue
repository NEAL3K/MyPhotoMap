<template>
    <div ref="root" class="pin">
        <!-- 位置判断按第一个子元素量这一行的高度 -->
        <div class="pin-row">
            <template v-if="!finding && current">
                <div ref="yearRoot" class="pin-year">
                    <button ref="yearBtn" type="button" class="pin-btn year-btn" aria-haspopup="menu" :aria-expanded="yearOpen"
                        :aria-label="ui('切换年份：{0}', yearText(shownYear))" @click="toggleYears">
                        <span>{{ yearText(shownYear) }}</span>
                        <svg class="chevron" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor"
                            stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <polyline points="6 9 12 15 18 9" />
                        </svg>
                    </button>
                    <div v-if="yearOpen" class="year-menu" role="menu" :aria-label="ui('切换年份')" @keydown="onYearKey">
                        <button v-for="y in groups" :key="y.year" type="button" class="year-item" role="menuitemradio"
                            :aria-checked="y.year === shownYear" @click="pickYear(y.year)">
                            {{ yearText(y.year) }}<span>{{ countText(y.photoCount) }}</span>
                        </button>
                        <button type="button" class="year-item year-fold" role="menuitem" @click="foldYear">
                            {{ ui(isCollapsed(`year-${shownYear}`) ? '展开 {0}' : '折叠 {0}', yearText(shownYear)) }}
                        </button>
                    </div>
                </div>
                <template v-if="shownYear !== UNKNOWN">
                    <HeatmapToggle v-model="heatmap" />
                    <YearEntry :year="shownYear" @open="emit('open-book', shownYear)" />
                </template>
                <!-- 换日期 / 换月时叠两层：旧内容上移淡出，新内容从下面上移淡入。进来的那层只是画面，不能点 -->
                <div class="pin-dates">
                    <div v-for="layer in layers" :key="layer.key" class="pin-inner" :style="layer.rowStyle"
                        :inert="layer.incoming" :aria-hidden="layer.incoming || undefined">
                        <button v-if="layer.month" type="button" class="pin-btn pin-month" :class="{ collapsed: layer.monthCollapsed }"
                            :style="layer.monthStyle" :aria-expanded="!layer.monthCollapsed"
                            :aria-label="isEnglish ? `${layer.monthCollapsed ? 'Expand' : 'Collapse'} month: ${layer.monthTitle}` : `${layer.monthCollapsed ? '展开' : '折叠'}整个月：${layer.monthTitle}`"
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
                                    :aria-label="isEnglish ? `${selectMode ? 'Select all' : layer.dayCollapsed ? 'Expand' : 'Collapse'} day: ${layer.dayText}` : `${selectMode ? '全选' : layer.dayCollapsed ? '展开' : '折叠'}这一天：${layer.dayText}`"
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
                            <span class="pin-count">{{ countText(layer.count) }}</span>
                        </div>
                    </div>
                </div>
            </template>
            <!-- FindPhotos 把状态放到这里 -->
            <div v-show="finding" ref="statusHost" class="pin-status"></div>
            <span v-if="!finding && !current" class="pin-dates"></span>
            <div class="pin-total"><slot /></div>
        </div>
        <PhotoHeatmap v-if="!finding && current && shownYear !== UNKNOWN" :groups="groups" :year="shownYear" :expanded="heatmap" />
    </div>
</template>

<script setup lang="ts">
import { isEnglish, ui, dayNumber as formatDay, monthName, photoCountText } from '../../composables/uiText'
/**
 * 顶部栏下面固定的日期行：年份、拍摄热力图、年度画册、正在看的月和日，最右边是总张数（slot）。
 * 热力图展开在这一行下面，一起固定。位置由画廊页的 --bar-h、--pin-h 决定。
 */
import { computed, nextTick, ref, watch, watchEffect } from 'vue'
import type { DayGroup, MonthGroup, YearGroup } from '../../utils/groupPhotosByDate'
import { dayPlaceLabel, withPlace } from '../../utils/dayPlaceLabel'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import YearEntry from '../yearbook/YearEntry.vue'
import HeatmapToggle from './HeatmapToggle.vue'
import PhotoHeatmap from './PhotoHeatmap.vue'
import type { ReadingPosition } from './useReadingPosition'
import { enterFade, leaveFade, type PinContent } from './readingPosition'

const props = defineProps<{
    // 传整个对象而不是解开后的值：推走距离逐帧变化时只重渲染这一行
    position: ReadingPosition
    groups: YearGroup[]
    /** 还没滚过任何标题时的内容：最前面的年、月、日，它们的标题由这一行代替 */
    lead: PinContent | null
    isCollapsed: (id: string) => boolean
    selectMode: boolean
    daySelectState: (day: DayGroup) => 'none' | 'some' | 'all'
    /** 按画面找图时没有日期，这一行改放查找状态 */
    finding: boolean
}>()

const emit = defineEmits<{
    // byKeyboard：键盘触发时，折叠这一天后把焦点交给原标题
    toggle: [level: 'year' | 'month' | 'day', key: string, byKeyboard: boolean]
    'select-day': [day: DayGroup]
    'pick-year': [year: string]
    'open-book': [year: string]
}>()

const UNKNOWN = '未知日期'
const root = ref<HTMLElement | null>(null)
watchEffect(() => {
    props.position.el.value = root.value
})
const statusHost = ref<HTMLElement | null>(null)
defineExpose({ statusHost })

const storageKey = 'gallery.heatmap.expanded'
const heatmap = ref(false)
try {
    heatmap.value = localStorage.getItem(storageKey) === 'true'
} catch { /* 禁用本地存储时仍可展开 */ }
watch(heatmap, value => {
    try { localStorage.setItem(storageKey, String(value)) } catch { /* 只在本次浏览生效 */ }
})

const yearText = (year: string) => year === UNKNOWN ? ui('未知日期') : year
const countText = (n: number) => isEnglish.value ? photoCountText(n) : `${n} 张`

const pinned = computed(() => props.position.pinned.value)

const months = computed(() => {
    const map = new Map<string, { year: YearGroup; month: MonthGroup }>()
    for (const year of props.groups) for (const month of year.months) map.set(month.fullMonth, { year, month })
    return map
})

/** 停在年标题上：没折叠就是它的第一个月，折叠了只有年份和张数 */
function textsOf(at: { year?: string; month: string | null; day: string | null }) {
    const content = !at.month && !at.year ? props.lead : at
    if (!content) return null
    const hit = content.month ? months.value.get(content.month) : undefined
    const year = hit?.year ?? props.groups.find((y) => y.year === content.year)
    if (!year) return null
    const folded = props.isCollapsed(`year-${year.year}`)
    // 没有拍摄时间的照片：只有「未知日期」和张数
    const month = folded || year.year === UNKNOWN ? null : (hit?.month ?? year.months[0])
    const day = month?.days.find((d) => d.fullDate === content.day) ?? null
    const dayNumber = day ? formatDay(day.date) : ''
    const dayText = day ? withPlace(dayNumber, dayPlaceLabel(day.photos)) : ''
    return {
        year: year.year,
        month,
        monthTitle: month ? (isEnglish.value ? monthName(month.month) : month.label) : '',
        day,
        dayNumber,
        dayText,
        dayRest: dayText.slice(dayNumber.length),
        count: (day?.photos.length ?? month?.photoCount) ?? year.photoCount,
    }
}

// 只依赖年、月、日的键：进度逐帧变化时不重算地点标签
const currentYear = computed(() => pinned.value.year)
const currentMonth = computed(() => pinned.value.month)
const currentDay = computed(() => pinned.value.day)
const hasNext = computed(() => !!pinned.value.next)
const nextYear = computed(() => pinned.value.next?.year)
const nextMonth = computed(() => pinned.value.next?.month ?? null)
const nextDay = computed(() => pinned.value.next?.day ?? null)
const current = computed(() => textsOf({ year: currentYear.value, month: currentMonth.value, day: currentDay.value }))
const incoming = computed(() => hasNext.value
    ? textsOf({ year: nextYear.value, month: nextMonth.value, day: nextDay.value }) : null)

// 年份不跟着滑动，换到一半时直接换
const shownYear = computed(() =>
    (pinned.value.progress > 0.5 ? incoming.value?.year : undefined) ?? current.value?.year ?? '')

const moved = (offset: number, opacity: number) => ({
    transform: `translateY(${offset}px)`,
    opacity,
    // 淡出的旧内容不再接受点击
    visibility: opacity ? undefined : ('hidden' as const),
})

const layers = computed(() => {
    const { progress } = pinned.value
    const from = current.value
    const to = incoming.value
    // 换月、换年时整段换；同一个月里只换日期。内容不变时不做动画
    const whole = !!from && !!to && (from.year !== to.year || from.month !== to.month)
    const changing = whole || (!!from && !!to && from.day !== to.day)
    const height = (root.value?.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0
    const list = []
    for (const isIncoming of [false, true]) {
        const texts = isIncoming ? (changing ? to : null) : from
        if (!texts) continue
        const motion = !changing
            ? undefined
            : isIncoming
                ? moved((1 - progress) * height, enterFade(progress))
                : moved(-progress * height, leaveFade(progress))
        list.push({
            ...texts,
            // 换完之后进来的那层原地成为当前层
            key: `${texts.year}/${texts.month?.fullMonth ?? ''}/${texts.day?.fullDate ?? ''}`,
            incoming: isIncoming,
            rowStyle: whole ? motion : undefined,
            dayStyle: whole ? undefined : motion,
            // 只换日期时月份不动，进来的那层只占位
            monthStyle: isIncoming && !whole ? { visibility: 'hidden' as const } : undefined,
            monthCollapsed: !!texts.month && props.isCollapsed(`month-${texts.month.fullMonth}`),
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

// ---- 年份菜单 ----
const yearOpen = ref(false)
const yearRoot = ref<HTMLElement | null>(null)
const yearBtn = ref<HTMLElement | null>(null)
usePopoverDismiss(yearOpen, yearRoot, yearBtn)

async function toggleYears() {
    yearOpen.value = !yearOpen.value
    if (!yearOpen.value) return
    await nextTick()
    yearRoot.value?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
}
function pickYear(year: string) {
    yearOpen.value = false
    yearBtn.value?.focus()
    emit('pick-year', year)
}
function foldYear() {
    yearOpen.value = false
    yearBtn.value?.focus()
    emit('toggle', 'year', shownYear.value, false)
}
function onYearKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...(yearRoot.value?.querySelectorAll<HTMLElement>('.year-item') ?? [])]
    const step = e.key === 'ArrowDown' ? 1 : -1
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus()
}
</script>

<style scoped>
/* 左右留白与 main 一致，里面照片列的位置才和下面的照片相同 */
.pin {
    position: fixed;
    top: var(--bar-h);
    left: var(--nav-w);
    right: var(--scroll-lock-w, 0px);
    padding: 0 calc(72px - var(--scroll-lock-w, 0px)) 0 var(--main-left);
    z-index: 28;
    box-sizing: border-box;
    background: var(--g-bg);
    transition: background-color 0.4s;
}

.pin-row {
    display: flex;
    align-items: center;
    gap: 4px;
    height: var(--pin-h);
    max-width: 1400px;
    margin: 0 auto;
}

/* 换月、换日的两层叠在这一段里，不伸出这一行 */
.pin-dates {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 100%;
    overflow: hidden;
}

.pin-inner {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    gap: 4px;
}

.pin-move {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 6px;
}

.pin-btn {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 7px;
    height: 32px;
    padding: 0 8px;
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
    margin-left: -7px;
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

.pin-count,
.pin-total {
    flex-shrink: 0;
    color: var(--g-text-muted);
    font-size: 15px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}

/* 年份换了宽度也不变，右边的图标不跟着动 */
.pin-year {
    position: relative;
    flex: none;
}

.year-btn {
    margin-left: -8px;
    color: var(--g-accent);
    font-size: 21px;
    font-variant-numeric: tabular-nums;
}

.year-btn .chevron {
    color: inherit;
}

.year-menu {
    position: absolute;
    top: calc(100% + 2px);
    left: -8px;
    min-width: 168px;
    max-height: min(70vh, 480px);
    overflow-y: auto;
    padding: 4px;
    box-sizing: border-box;
    border: 1px solid var(--g-border);
    border-radius: 10px;
    background: var(--g-panel-solid);
    box-shadow: var(--g-shadow-hover);
}

.year-item {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 20px;
    width: 100%;
    padding: 7px 12px;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--g-text);
    font-family: var(--font-kaiti);
    font-size: 16px;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
}

.year-item:hover,
.year-item:focus-visible {
    outline: none;
    background: var(--g-surface);
}

.year-item[aria-checked='true'] {
    color: var(--g-accent);
}

.year-item span {
    color: var(--g-text-muted);
    font-size: 14px;
    font-variant-numeric: tabular-nums;
}

/* 年份多到要滚动时仍停在菜单底部 */
.year-fold,
.year-fold:hover,
.year-fold:focus-visible {
    position: sticky;
    bottom: -4px;
    margin-top: 4px;
    border-top: 1px solid var(--g-border);
    border-radius: 0 0 7px 7px;
    background: var(--g-panel-solid);
}

.year-fold:hover,
.year-fold:focus-visible {
    color: var(--g-accent);
}

/* 按画面找图的状态放在这里，放不下时左右滚动 */
.pin-status {
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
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

html[data-motion='low'] .pin,
html[data-motion='low'] .chevron,
html[data-motion='low'] .pin-btn {
    transition: none;
}

/* 窄窗口：收紧间距，总张数靠到右边缘 */
@media (max-width: 800px) {
    .pin {
        padding-right: calc(12px - min(12px, var(--scroll-lock-w, 0px)));
    }

    .pin-row,
    .pin-inner {
        gap: 0;
    }

    .pin-btn {
        gap: 3px;
        padding: 0 4px;
        font-size: 15px;
    }

    .year-btn {
        margin-left: 0;
        font-size: 18px;
    }

    .year-menu {
        left: 0;
    }

    .pin-place {
        margin-left: -3px;
    }

    .pin-count {
        display: none;
    }

    .pin-total {
        padding-left: 6px;
        font-size: 14px;
    }
}
</style>
