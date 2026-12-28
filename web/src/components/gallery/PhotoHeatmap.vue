<template>
    <!-- 拍摄热力图：类似 GitHub 贡献图，按年份展示每天的照片张数，点击格子跳转到该日 -->
    <section v-if="years.length > 0" class="hm">
        <div class="hm-head">
            <div class="hm-year-nav">
                <button class="hm-nav-btn" :disabled="yearIdx <= 0" :aria-label="isEnglish ? 'Previous year' : '上一年'" @click="shiftYear(-1)">‹</button>
                <span class="hm-year">{{ year }}</span>
                <button class="hm-nav-btn" :disabled="yearIdx >= years.length - 1" :aria-label="isEnglish ? 'Next year' : '下一年'"
                    @click="shiftYear(1)">›</button>
            </div>
            <YearScroll :year="year" @open="emit('open-book', year)" />
        </div>

        <div class="hm-body">
            <div class="hm-main" :style="{ maxWidth: svgW * MAX_SCALE + 'px' }">
                <!-- 放不下时只有网格左右滚动；图例、统计和气泡留在滚动区外面 -->
                <div ref="scrollRef" class="hm-scroll" @scroll.passive="hover = null" @wheel.passive="markUserScrolled"
                    @pointerdown="markUserScrolled" @keydown="markUserScrolled">
                    <svg ref="svgRef" class="hm-svg" :style="{ minWidth: svgW + 'px' }" :viewBox="`0 0 ${svgW} ${svgH}`">
                        <text v-for="l in monthLabels" :key="l.key" class="hm-lab" :x="l.x" :y="l.y">{{ l.text }}</text>
                        <text v-for="l in rowLabels" :key="l.key" class="hm-lab" :x="l.x" :y="l.y"
                            text-anchor="end">{{ l.text }}</text>
                        <rect v-for="c in cells" :key="c.date" :class="['hm-cell', 'lv' + c.level, { clickable: c.count > 0 }]"
                            :x="c.x" :y="c.y" :width="CELL" :height="CELL" rx="2" ry="2"
                            @mouseenter="onHover(c)" @mouseleave="hover = null" @click="onCellClick(c)" />
                    </svg>
                </div>

                <div v-if="hover" ref="bubbleRef" class="hm-bubble" :style="{ left: hover.x + 'px', top: hover.y + 'px' }">
                    {{ hover.text }}
                </div>

                <div class="hm-legend">
                    <span>{{ isEnglish ? 'Less' : '少' }}</span>
                    <svg :width="LEGEND_W" :height="CELL" :viewBox="`0 0 ${LEGEND_W} ${CELL}`">
                        <rect v-for="lv in 5" :key="lv" :class="['hm-cell', 'lv' + (lv - 1)]" :x="(lv - 1) * STEP" y="0"
                            :width="CELL" :height="CELL" rx="2" ry="2" />
                    </svg>
                    <span>{{ isEnglish ? 'More' : '多' }}</span>
                </div>
            </div>

            <div v-if="isEnglish" class="hm-stats">
                <div><b>{{ stats.days }}</b> {{ stats.days === 1 ? 'day' : 'days' }} with photos</div>
                <div><b>{{ stats.total.toLocaleString('en-US') }}</b> {{ stats.total === 1 ? 'photo' : 'photos' }}</div>
                <div>Longest streak <b>{{ stats.streak }}</b> {{ stats.streak === 1 ? 'day' : 'days' }}</div>
                <div>Daily high <b>{{ stats.maxCount.toLocaleString('en-US') }}</b><span v-if="stats.maxLabel" class="hm-stat-sub"> ({{ stats.maxLabel }})</span></div>
            </div>
            <div v-else class="hm-stats">
                <div>拍摄 <b>{{ stats.days }}</b> 天</div>
                <div>共 <b>{{ stats.total }}</b> 张</div>
                <div>最长连续 <b>{{ stats.streak }}</b> 天</div>
                <div>单日最多 <b>{{ stats.maxCount }}</b> 张<span v-if="stats.maxLabel" class="hm-stat-sub">（{{ stats.maxLabel
                        }}）</span></div>
            </div>
        </div>
    </section>
</template>

<script setup lang="ts">
import { isEnglish, monthName, photoCountText } from '../../composables/uiText'
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import YearScroll from '../yearbook/YearScroll.vue'

const props = defineProps<{
    groups: YearGroup[]
}>()

const emit = defineEmits<{ (e: 'open-book', year: string): void }>()

interface Cell {
    date: string   // "2025-04-15"
    x: number
    y: number
    count: number
    level: number  // 0..4
    label: string  // "2025年4月15日"
}

// ---------- 常量 ----------
const CELL = 11               // 格子边长（px）
const GAP = 3                 // 格子间距
const STEP = CELL + GAP
const LEFT = 22               // 左侧行标签占宽
const TOP = 18                // 上方月份标签占高
const LEGEND_W = 5 * STEP - GAP
const ROW_NAMES: Record<number, string> = { 0: '一', 2: '三', 4: '五' }
const MAX_SCALE = 1.5         // 网格随可用宽度放大的上限

// ---------- 数据 ----------
/** 有照片的已知日期年份（升序） */
const years = computed(() =>
    props.groups
        .filter(g => g.year !== '未知日期' && g.photoCount > 0)
        .map(g => g.year)
        .sort(),
)

const year = ref('')
const yearIdx = computed(() => years.value.indexOf(year.value))

// 年份列表变化（刷新/新增年份/筛选）：当前年不存在时跳到离当前年最近的有结果年份（同距离取较新的）
watch(years, list => {
    if (list.includes(year.value)) return
    const cur = Number(year.value)
    if (!cur || !list.length) {
        year.value = list[list.length - 1] ?? ''
        return
    }
    let best = list[list.length - 1]
    let bestDist = Math.abs(Number(best) - cur)
    for (let i = list.length - 2; i >= 0; i--) {
        const d = Math.abs(Number(list[i]) - cur)
        if (d < bestDist) {
            bestDist = d
            best = list[i]
        }
    }
    year.value = best
}, { immediate: true })

function shiftYear(d: number) {
    const next = years.value[yearIdx.value + d]
    if (next) year.value = next
}

/** 当前年份每天的张数（fullDate → 张数） */
const dayCounts = computed(() => {
    const map = new Map<string, number>()
    const yg = props.groups.find(g => g.year === year.value)
    if (!yg) return map
    for (const mg of yg.months) {
        for (const dg of mg.days) map.set(dg.fullDate, dg.photos.length)
    }
    return map
})

/** 档位阈值：该年有照片的日子的张数四分位数 [q1, q2, q3] */
const thresholds = computed<[number, number, number]>(() => {
    const vals = [...dayCounts.value.values()].filter(v => v > 0).sort((a, b) => a - b)
    if (vals.length === 0) return [0, 0, 0]
    const q = (p: number) => vals[Math.max(0, Math.ceil(p * vals.length) - 1)]
    return [q(0.25), q(0.5), q(0.75)]
})

function levelOf(count: number): number {
    if (count <= 0) return 0
    const [q1, q2, q3] = thresholds.value
    if (count <= q1) return 1
    if (count <= q2) return 2
    if (count <= q3) return 3
    return 4
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** 网格几何：1 月 1 日所在的行（周一为 0）、总列数、格子与月份标签 */
const grid = computed(() => {
    const y = Number(year.value)
    const cells: Cell[] = []
    const monthLabels: { key: string; x: number; y: number; text: string }[] = []
    if (!y) return { cells, monthLabels, cols: 0 }

    const offset = (new Date(y, 0, 1).getDay() + 6) % 7  // 周一=0 … 周日=6
    const d = new Date(y, 0, 1)
    let idx = offset
    let lastMonth = -1
    while (d.getFullYear() === y) {
        const col = Math.floor(idx / 7)
        const row = idx % 7
        const m = d.getMonth()
        const date = `${y}-${pad2(m + 1)}-${pad2(d.getDate())}`
        const count = dayCounts.value.get(date) ?? 0
        const day = d.getDate()
        if (m !== lastMonth) {
            lastMonth = m
            monthLabels.push({ key: `m${m}`, x: LEFT + col * STEP, y: 10, text: isEnglish.value ? monthName(String(m + 1)) : `${m + 1}月` })
        }
        cells.push({
            date,
            x: LEFT + col * STEP,
            y: TOP + row * STEP,
            count,
            level: levelOf(count),
            label: isEnglish.value ? `${monthName(String(m + 1))} ${day}, ${y}` : `${y}年${m + 1}月${day}日`,
        })
        idx++
        d.setDate(d.getDate() + 1)
    }
    return { cells, monthLabels, cols: Math.ceil(idx / 7) }
})

const cells = computed(() => grid.value.cells)
const monthLabels = computed(() => grid.value.monthLabels)
const rowLabels = computed(() => Object.entries(isEnglish.value ? { 0: 'M', 2: 'W', 4: 'F' } : ROW_NAMES).map(([r, text]) => ({
    key: `r${r}`,
    x: LEFT - 6,
    y: TOP + Number(r) * STEP + CELL / 2 + 0.5,
    text,
})))

const svgW = computed(() => LEFT + grid.value.cols * STEP - GAP)
const svgH = TOP + 7 * STEP - GAP

/** 年度统计 */
const stats = computed(() => {
    const dates = [...dayCounts.value.entries()].filter(([, c]) => c > 0).sort((a, b) => a[0].localeCompare(b[0]))
    let total = 0
    let maxCount = 0
    let maxDate = ''
    let streak = 0
    let run = 0
    let prev = 0
    for (const [date, c] of dates) {
        total += c
        if (c > maxCount) { maxCount = c; maxDate = date }
        const [yy, mm, dd] = date.split('-').map(Number)
        const t = Date.UTC(yy, mm - 1, dd) / 86400000
        run = prev && t - prev === 1 ? run + 1 : 1
        prev = t
        if (run > streak) streak = run
    }
    const maxLabel = maxDate && isEnglish.value ? `${monthName(maxDate.slice(5, 7))} ${Number(maxDate.slice(8, 10))}` : maxDate ? `${Number(maxDate.slice(5, 7))}月${Number(maxDate.slice(8, 10))}日` : ''
    return { days: dates.length, total, streak, maxCount, maxLabel }
})

// ---------- 悬停气泡 ----------
const hover = ref<{ x: number; y: number; text: string } | null>(null)

watch(isEnglish, () => { hover.value = null })

// SVG 按容器宽度缩放，气泡定位需换算为实际像素
const svgRef = ref<SVGSVGElement | null>(null)
const scrollRef = ref<HTMLElement | null>(null)
const bubbleRef = ref<HTMLElement | null>(null)
const svgPx = ref(0)
const scale = computed(() => (svgPx.value > 0 ? svgPx.value / svgW.value : 1))
let ro: ResizeObserver | null = null

async function onHover(c: Cell) {
    hover.value = {
        x: (c.x + CELL / 2) * scale.value - (scrollRef.value?.scrollLeft ?? 0),
        y: c.y * scale.value,
        text: isEnglish.value ? `${c.label} · ${photoCountText(c.count)}` : `${c.label} · ${c.count > 0 ? c.count + '张' : '无照片'}`,
    }
    // 窄窗口里靠右的气泡不能伸出视口，否则页面会被撑出横向滚动条
    await nextTick()
    const el = bubbleRef.value
    if (!el || !hover.value) return
    const over = el.getBoundingClientRect().right - document.documentElement.clientWidth
    if (over > 0) hover.value.x -= over
}

// ---------- 网格的横向位置 ----------
// 网格放不下时默认让当年最近一个有照片的日子露出来；用户自己滚过之后不再改位置，直到这个日子变化（换年份、筛选）
let userScrolled = false

function markUserScrolled() {
    userScrolled = true
}

/** 当年最后一个有照片的日子 */
const latestCell = computed(() => [...cells.value].reverse().find(c => c.count > 0))

function showLatest() {
    const el = scrollRef.value
    const c = latestCell.value
    if (!el || !c || userScrolled) return
    // 右侧多露一列，看得出后面还有没有
    el.scrollLeft = (c.x + CELL + STEP) * scale.value - el.clientWidth
}

watch(() => latestCell.value?.date, () => {
    userScrolled = false
    void nextTick(showLatest)
})

// ---------- 跳转 ----------
// 与 TimelineNav 相同的做法：瞬时跳转 + 每帧修正落点（分组懒加载会改变页面高度）
let jumpRaf = 0

function cancelJump() {
    if (jumpRaf) {
        cancelAnimationFrame(jumpRaf)
        jumpRaf = 0
    }
}

function instantScrollTo(top: number) {
    // 'instant' 不受 CSS scroll-behavior 影响
    window.scrollTo({ top, behavior: 'instant' as ScrollBehavior })
}

/** 查找某天对应的标题元素：日 → 月 → 年（分组被折叠时日标题不存在） */
function findHeader(date: string): HTMLElement | null {
    return (
        document.getElementById(`day-${date}`) ||
        document.getElementById(`month-${date.slice(0, 7)}`) ||
        document.getElementById(`year-${date.slice(0, 4)}`)
    )
}

/** 标题对齐页眉时的滚动位置 */
function targetTop(date: string): number | null {
    const el = findHeader(date)
    if (!el) return null
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
    return Math.min(max, Math.max(0, window.scrollY + el.getBoundingClientRect().top - margin))
}

function jumpToDate(date: string) {
    cancelJump()
    const first = targetTop(date)
    if (first === null) return
    instantScrollTo(first)
    let settleStart = 0
    let okFrames = 0

    const step = (now: number) => {
        jumpRaf = 0
        const ty = targetTop(date)
        if (ty === null) return
        if (!settleStart) settleStart = now
        if (Math.abs(ty - window.scrollY) <= 1.5) okFrames++
        else {
            okFrames = 0
            instantScrollTo(ty)
        }
        if (okFrames >= 2 || now - settleStart > 300) {
            return
        }
        jumpRaf = requestAnimationFrame(step)
    }
    jumpRaf = requestAnimationFrame(step)
}

function onCellClick(c: Cell) {
    if (c.count > 0) jumpToDate(c.date)
}

/** 用户自己滚动/按键时取消修正 */
function onUserInterrupt() {
    cancelJump()
}

// svg 在 v-if 内，挂载/卸载时重新监听。放不下时窗口变窄只有滚动区变、网格不变，所以两个都要看
watch(svgRef, el => {
    ro?.disconnect()
    ro = null
    if (!el || !scrollRef.value) return
    ro = new ResizeObserver(() => {
        svgPx.value = el.getBoundingClientRect().width
        showLatest()
    })
    ro.observe(el)
    ro.observe(scrollRef.value)
})

onMounted(() => {
    window.addEventListener('wheel', onUserInterrupt, { passive: true })
    window.addEventListener('touchstart', onUserInterrupt, { passive: true })
    window.addEventListener('keydown', onUserInterrupt)
})

onBeforeUnmount(() => {
    ro?.disconnect()
    window.removeEventListener('wheel', onUserInterrupt)
    window.removeEventListener('touchstart', onUserInterrupt)
    window.removeEventListener('keydown', onUserInterrupt)
    cancelJump()
})
</script>

<style scoped>
.hm {
    max-width: 1400px;
    margin: 12px auto 16px;
    padding: 12px 4px 8px;
    border-bottom: 1px solid var(--g-border);
    transition: border-color 0.4s;
    user-select: none;
}

.hm-head {
    display: flex;
    align-items: center;
    margin-bottom: 8px;
}

.hm-year-nav {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-family: var(--font-kaiti);
    font-size: 18px;
    color: var(--g-text-muted);
}

.hm-year {
    min-width: 2.6em;
    text-align: center;
    color: var(--g-accent);
}

.hm-nav-btn {
    width: 24px;
    height: 24px;
    line-height: 1;
    border-radius: 999px;
    border: 1px solid var(--g-border);
    background: var(--g-surface);
    color: var(--g-text);
    font-size: 16px;
    cursor: pointer;
    transition: border-color 0.2s, color 0.2s;
}

.hm-nav-btn:hover:not(:disabled) {
    border-color: var(--g-accent);
    color: var(--g-accent);
}

.hm-nav-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
}

/* 网格占满剩余宽度（在 min/max 宽度之间等比放大），统计靠右 */
.hm-body {
    display: flex;
    /* 很窄时网格可视区不足 360px，统计换到下面一行 */
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 40px;
}

.hm-main {
    position: relative;
    flex: 1 1 360px;
    min-width: 0;
}

/* 只横向滚动，竖直方向的滚轮 / 触控板照常滚页面；横向滑到头不触发浏览器的后退 */
.hm-scroll {
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scrollbar-width: thin;
    scrollbar-color: color-mix(in oklab, var(--g-accent) 40%, transparent) transparent;
    /* 最下一行格子的悬停描边不被裁掉 */
    padding-bottom: 1px;
    margin-bottom: -1px;
}

.hm-scroll:focus-visible {
    outline: 2px solid var(--g-accent);
}

.hm-svg {
    display: block;
    width: 100%;
    height: auto;
}

.hm-lab {
    font-family: var(--font-kaiti);
    font-size: 11px;
    fill: var(--g-text-muted);
    dominant-baseline: central;
    pointer-events: none;
}

.hm-cell {
    cursor: default;
}

.hm-cell.clickable {
    cursor: pointer;
}

.hm-cell.clickable:hover {
    stroke: var(--g-accent);
    stroke-width: 1px;
}

/* 5 档：0 张为浅底，1–4 档为主题色由浅到深 */
.hm-cell.lv0 {
    fill: var(--g-surface);
}

.hm-cell.lv1 {
    fill: color-mix(in oklab, var(--g-accent) 28%, transparent);
}

.hm-cell.lv2 {
    fill: color-mix(in oklab, var(--g-accent) 50%, transparent);
}

.hm-cell.lv3 {
    fill: color-mix(in oklab, var(--g-accent) 75%, transparent);
}

.hm-cell.lv4 {
    fill: var(--g-accent);
}

/* 悬停气泡：位于格子正上方 */
.hm-bubble {
    position: absolute;
    transform: translate(-50%, -100%);
    margin-top: -6px;
    padding: 5px 10px;
    border-radius: 8px;
    background: var(--g-panel-solid, var(--ui-bg-elevated));
    border: 1px solid var(--g-border, var(--ui-border));
    box-shadow: var(--g-shadow-hover, 0 4px 12px rgba(0, 0, 0, 0.15));
    font-family: var(--font-kaiti);
    font-size: 14px;
    color: var(--g-text, var(--ui-text));
    white-space: nowrap;
    pointer-events: none;
    z-index: 5;
}

.hm-legend {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 6px;
    font-family: var(--font-kaiti);
    font-size: 12px;
    color: var(--g-text-muted);
}

.hm-legend svg {
    display: block;
}

.hm-stats {
    margin-left: auto;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
    padding-top: 18px;
    text-align: right;
    font-family: var(--font-kaiti);
    font-size: 16px;
    color: var(--g-text-muted);
    white-space: nowrap;
    transition: color 0.4s;
}

.hm-stats b {
    color: var(--g-accent);
    font-weight: 600;
}

.hm-stat-sub {
    font-size: 14px;
}
</style>
