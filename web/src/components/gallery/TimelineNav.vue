<template>
    <div v-if="days.length > 0" class="tl-nav" :class="{ hovering: hovering || dragging }" @pointerenter="hovering = true"
        @pointerleave="hovering = false">
        <!-- 面包屑：描述当前缩放窗口，点击片段缩放到对应范围 -->
        <div class="tl-crumbs">
            <template v-for="(c, i) in crumbs" :key="i">
                <span v-if="i > 0" class="tl-crumb-sep">›</span>
                <span class="tl-crumb" :class="{ clickable: !!c.range || c.reset, last: i === crumbs.length - 1 }"
                    @click="onCrumbClick(c)">{{ c.text }}</span>
            </template>
        </div>

        <!-- 时间轴刻度条 -->
        <div class="tl-rail" ref="railRef" @pointerdown="onPointerDown" @pointermove="onPointerMove"
            @pointerup="onPointerUp" @pointercancel="onPointerCancel" @dblclick="resetWindow" @wheel="onWheel">
            <div class="tl-line"></div>

            <div v-for="t in ticks" :key="t.key" class="tl-tick" :class="[`k-${t.kind}`, { 'hover-only': !t.always }]"
                :style="{ transform: `translateY(${t.y}px)` }">
                <span v-if="t.label" class="tl-tick-label"
                    :style="t.labelDy ? { transform: `translateY(${t.labelDy}px)` } : undefined">{{ t.label }}</span>
                <span class="tl-tick-mark"></span>
            </div>

            <!-- 当前位置指示（窗口内） -->
            <div v-if="cursorState === 'in'" class="tl-cursor" :style="{ transform: `translateY(${cursorY}px)` }">
            </div>
            <!-- 当前位置在窗口外：在对应端显示小箭头 -->
            <div v-else-if="cursorState === 'above'" class="tl-edge up"></div>
            <div v-else-if="cursorState === 'below'" class="tl-edge down"></div>

            <!-- 鼠标悬停位置线 -->
            <div v-if="hoverIdx !== null" class="tl-hoverline" :style="{ transform: `translateY(${hoverY}px)` }">
            </div>
        </div>

        <!-- 悬停气泡：鼠标所在日期 -->
        <div v-if="hoverIdx !== null && hoverDay" class="tl-bubble" :style="{ top: bubbleTop + 'px' }">
            {{ hoverDay.fullLabel }} · {{ hoverDay.count }}张
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { beginJump, endJump } from './jumpState'

const props = defineProps<{
    groups: YearGroup[]
}>()

/** 扁平化后的单日信息（轴按"有照片的日子"等分，不是真实时间） */
interface DayItem {
    fullDate: string
    monthKey: string
    yearKey: string
    yearText: string   // "2025" 或 "未知"
    monthText: string  // "4月" 或 "未知"
    dayText: string    // "15日" 或 "未知"
    fullLabel: string  // "2025年4月15日"
    count: number
    unknown: boolean
}

interface Tick {
    key: string
    y: number
    kind: 'year' | 'month' | 'day'
    label: string | null
    always: boolean // 静止状态下也显示标签
    labelDy?: number // 标签相对刻度线的下移量（避让用）
}

interface Crumb {
    text: string
    range?: [number, number] // 日索引区间 [first, last]
    reset?: boolean
}

const LABEL_GAP = 18      // 标签最小间距（像素）
const MIN_SPAN_DAYS = 7   // 最小缩放跨度（天）
const ZOOM_STEP = 1.25    // 每格滚轮缩放倍数
const TOP_OFFSET = 120    // 视口顶部判定"当前日期"的阈值

// ---------- 数据 ----------
const days = computed<DayItem[]>(() => {
    const list: DayItem[] = []
    for (const yg of props.groups) {
        const yUnknown = yg.year === '未知日期'
        for (const mg of yg.months) {
            for (const dg of mg.days) {
                list.push({
                    fullDate: dg.fullDate,
                    monthKey: mg.fullMonth,
                    yearKey: yg.year,
                    yearText: yUnknown ? '未知' : yg.year,
                    monthText: yUnknown ? '未知' : mg.label,
                    dayText: yUnknown ? '未知' : `${dg.date}日`,
                    fullLabel: yUnknown ? '未知日期' : `${yg.year}年${mg.month}月${dg.date}日`,
                    count: dg.photos.length,
                    unknown: yUnknown,
                })
            }
        }
    }
    return list
})

const N = computed(() => days.value.length)

// 年/月 对应的日索引区间，供面包屑缩放使用
const yearRanges = computed(() => {
    const map = new Map<string, [number, number]>()
    days.value.forEach((d, i) => {
        const r = map.get(d.yearKey)
        if (r) r[1] = i
        else map.set(d.yearKey, [i, i])
    })
    return map
})
const monthRanges = computed(() => {
    const map = new Map<string, [number, number]>()
    days.value.forEach((d, i) => {
        const r = map.get(d.monthKey)
        if (r) r[1] = i
        else map.set(d.monthKey, [i, i])
    })
    return map
})

// ---------- 状态 ----------
const railRef = ref<HTMLElement | null>(null)
const railH = ref(0)
const hovering = ref(false)
const dragging = ref(false)

// 缩放窗口（日索引空间，第 i 天占 [i, i+1)）：显示值 + 目标值
const winS = ref(0)
const winE = ref(0)
const tgtS = ref(0)
const tgtE = ref(0)

const hoverIdx = ref<number | null>(null)
const hoverY = ref(0)
const bubbleTop = ref(0)
const currentIdx = ref(0)

const hoverDay = computed(() => (hoverIdx.value === null ? null : days.value[hoverIdx.value] ?? null))

function isLow() {
    return document.documentElement.dataset.motion === 'low'
}

// ---------- 缩放窗口 ----------
let animRaf = 0

function minSpan() {
    return Math.min(MIN_SPAN_DAYS, N.value)
}

function setWindow(s: number, e: number, instant = false) {
    const total = N.value
    if (total === 0) return
    let span = Math.min(total, Math.max(minSpan(), e - s))
    // 平移保证窗口落在 [0, total] 内
    s = Math.min(Math.max(0, s), total - span)
    e = s + span
    tgtS.value = s
    tgtE.value = e
    if (instant || isLow()) {
        cancelAnim()
        winS.value = s
        winE.value = e
        return
    }
    if (!animRaf) animRaf = requestAnimationFrame(animStep)
}

function cancelAnim() {
    if (animRaf) {
        cancelAnimationFrame(animRaf)
        animRaf = 0
    }
}

function animStep() {
    animRaf = 0
    const k = 0.32
    winS.value += (tgtS.value - winS.value) * k
    winE.value += (tgtE.value - winE.value) * k
    if (Math.abs(tgtS.value - winS.value) + Math.abs(tgtE.value - winE.value) < 0.005) {
        winS.value = tgtS.value
        winE.value = tgtE.value
    } else {
        animRaf = requestAnimationFrame(animStep)
    }
}

function resetWindow() {
    setWindow(0, N.value)
}

// 分组变化（排序翻转/刷新）时重置缩放窗口
watch(days, () => {
    hoverIdx.value = null
    setWindow(0, N.value, true)
    nextTick(updateCurrent)
}, { immediate: true })

function onWheel(e: WheelEvent) {
    if (N.value === 0) return
    e.preventDefault()
    const rail = railRef.value
    if (!rail) return
    const rect = rail.getBoundingClientRect()
    if (rect.height <= 0) return
    const f = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    let dy = e.deltaY
    if (e.deltaMode === 1) dy *= 33
    else if (e.deltaMode === 2) dy *= rect.height
    // 向下滚动缩小（范围变大），向上滚动放大
    const notches = Math.max(-4, Math.min(4, dy / 100))
    const span = tgtE.value - tgtS.value
    const anchor = tgtS.value + f * span
    const newSpan = Math.min(N.value, Math.max(minSpan(), span * Math.pow(ZOOM_STEP, notches)))
    const s = anchor - f * newSpan
    setWindow(s, s + newSpan)
}

// ---------- 刻度计算（只生成窗口内可见的刻度） ----------
const ticks = computed<Tick[]>(() => {
    const H = railH.value
    const list = days.value
    const total = list.length
    if (total === 0 || H <= 0) return []

    const s = winS.value
    const e = winE.value
    const span = Math.max(1e-6, e - s)
    const i0 = Math.max(0, Math.floor(s))
    const i1 = Math.min(total - 1, Math.ceil(e) - 1)
    const posOf = (i: number) => ((i + 0.5 - s) / span) * H

    // 每个日索引的刻度级别：年首 > 月首 > 普通日
    const kinds: Array<'year' | 'month' | 'day'> = []
    let monthCount = 0
    for (let i = i0; i <= i1; i++) {
        const prev = i > 0 ? list[i - 1] : null
        let k: 'year' | 'month' | 'day' = 'day'
        if (!prev || prev.yearKey !== list[i].yearKey) k = 'year'
        else if (prev.monthKey !== list[i].monthKey) k = 'month'
        if (k !== 'day') monthCount++
        kinds.push(k)
    }

    const pxPerDay = H / span
    const level: 'year' | 'month' | 'day' =
        pxPerDay >= LABEL_GAP ? 'day' : monthCount * LABEL_GAP <= H ? 'month' : 'year'
    const showMinor = level === 'year' ? monthCount * 5 <= H : pxPerDay >= 4

    const out: Tick[] = []
    const cands: { idx: number; pri: number }[] = []
    const labels: (string | null)[] = []

    for (let i = i0; i <= i1; i++) {
        const k = kinds[i - i0]
        const y = posOf(i)
        if (y < -4 || y > H + 4) continue
        const d = list[i]
        let label: string | null = null
        let keep = false
        let pri = 0

        if (level === 'year') {
            if (k === 'year') { keep = true; pri = 3; label = d.yearText }
            else if (k === 'month' && showMinor) keep = true
        } else if (level === 'month') {
            if (k === 'year') { keep = true; pri = 3; label = d.unknown ? '未知' : `${d.yearText}年` }
            else if (k === 'month') { keep = true; pri = 2; label = d.monthText }
            else if (showMinor) keep = true
        } else {
            keep = true
            if (k === 'day') { pri = 1; label = d.dayText }
            else { pri = k === 'year' ? 3 : 2; label = d.unknown ? '未知' : `${d.monthText}${d.dayText}` }
        }
        if (!keep) continue
        out.push({ key: `${k}-${i}`, y, kind: k, label: null, always: k === 'year' })
        labels.push(label)
        if (label) cands.push({ idx: out.length - 1, pri })
    }

    // 标签避让：年份标签永不丢弃，与上一个年份标签重叠时顺延到下一个空位（刻度线保持原位）；
    // 月/日标签按优先级贪心选择，与已放置标签间距不足 LABEL_GAP 的丢弃
    const accepted: number[] = []
    const years = cands.filter(c => c.pri === 3).sort((a, b) => out[a.idx].y - out[b.idx].y)
    let lastY = -Infinity
    for (const c of years) {
        const t = out[c.idx]
        const ly = Math.max(t.y, lastY + LABEL_GAP)
        lastY = ly
        accepted.push(ly)
        t.label = labels[c.idx]
        t.labelDy = ly - t.y
    }
    const rest = cands.filter(c => c.pri < 3).sort((a, b) => b.pri - a.pri || out[a.idx].y - out[b.idx].y)
    for (const c of rest) {
        const y = out[c.idx].y
        let ok = true
        for (const ay of accepted) {
            if (Math.abs(ay - y) < LABEL_GAP) { ok = false; break }
        }
        if (ok) {
            accepted.push(y)
            out[c.idx].label = labels[c.idx]
        }
    }
    return out
})

// ---------- 面包屑 ----------
const crumbs = computed<Crumb[]>(() => {
    const list = days.value
    const total = list.length
    const res: Crumb[] = [{ text: '全部', reset: true }]
    if (total === 0) return res
    const a = Math.max(0, Math.min(total - 1, Math.round(tgtS.value)))
    const b = Math.max(a, Math.min(total - 1, Math.round(tgtE.value) - 1))
    if (a === 0 && b === total - 1) return res
    const da = list[a]
    const db = list[b]
    if (da.yearKey === db.yearKey) {
        res.push({ text: da.unknown ? '未知日期' : `${da.yearText}年`, range: yearRanges.value.get(da.yearKey) })
        if (da.monthKey === db.monthKey && !da.unknown) {
            res.push({ text: da.monthText, range: monthRanges.value.get(da.monthKey) })
        }
    } else {
        res.push({ text: `${da.yearText}年 – ${db.yearText}年` })
    }
    return res
})

function onCrumbClick(c: Crumb) {
    if (c.reset) resetWindow()
    else if (c.range) setWindow(c.range[0], c.range[1] + 1)
}

// ---------- 当前位置指示 ----------
const cursorY = computed(() => {
    const span = Math.max(1e-6, winE.value - winS.value)
    return ((currentIdx.value + 0.5 - winS.value) / span) * railH.value
})
const cursorState = computed<'in' | 'above' | 'below'>(() => {
    const i = currentIdx.value
    if (i + 1 <= winS.value) return 'above'
    if (i >= winE.value) return 'below'
    return 'in'
})

let scrollRaf = 0

function scheduleUpdate() {
    if (scrollRaf) return
    scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0
        updateCurrent()
    })
}

/** 查找某天对应的标题元素：日 → 月 → 年 */
function findHeader(d: DayItem): HTMLElement | null {
    return (
        document.getElementById(`day-${d.fullDate}`) ||
        document.getElementById(`month-${d.monthKey}`) ||
        document.getElementById(`year-${d.yearKey}`)
    )
}

/** 当前视口顶部对应的日：最后一个顶部位于阈值之上的标题 */
function updateCurrent() {
    const list = days.value
    if (list.length === 0) return
    let cur = 0
    let lastEl: HTMLElement | null = null
    for (let i = 0; i < list.length; i++) {
        const el = findHeader(list[i])
        if (!el) continue
        // 折叠后多天共用同一个月/年标题：只取第一天
        if (el === lastEl) continue
        lastEl = el
        if (el.getBoundingClientRect().top <= TOP_OFFSET) cur = i
        else break
    }
    if (cur !== currentIdx.value) currentIdx.value = cur
}

// ---------- 跳转 ----------
// 瞬时跳转 + 落点修正：页面很长且分组懒加载会改变高度，落点后标题可能漂移，
// 所以每帧重新读取目标标题的实时位置，直到连续两帧到位（或超时）。
let jumpRaf = 0

function cancelJump() {
    if (jumpRaf) {
        cancelAnimationFrame(jumpRaf)
        jumpRaf = 0
        endJump()
    }
}

function instantScrollTo(top: number) {
    // 'instant' 不受 CSS scroll-behavior 影响
    window.scrollTo({ top, behavior: 'instant' as ScrollBehavior })
}

function headerTop(el: HTMLElement, margin: number) {
    return window.scrollY + el.getBoundingClientRect().top - margin
}

/** 立即定位到某天标题（拖拽擦洗用） */
function jumpNow(idx: number) {
    const d = days.value[idx]
    const el = d && findHeader(d)
    if (!el) return
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
    instantScrollTo(headerTop(el, margin))
}

/** 瞬时跳转到某天标题，然后修正落点 */
function startJump(idx: number) {
    cancelJump()
    const d = days.value[idx]
    const first = d && findHeader(d)
    if (!d || !first) return
    beginJump()
    const margin = parseFloat(getComputedStyle(first).scrollMarginTop) || 0
    instantScrollTo(headerTop(first, margin))
    let settleStart = 0
    let okFrames = 0

    const step = (now: number) => {
        jumpRaf = 0
        const el = findHeader(d)
        if (!el) { endJump(); return }
        const ty = headerTop(el, margin)
        if (!settleStart) settleStart = now
        if (Math.abs(ty - window.scrollY) <= 1.5) okFrames++
        else {
            okFrames = 0
            instantScrollTo(ty)
        }
        if (okFrames >= 2 || now - settleStart > 300) {
            endJump()
            return
        }
        jumpRaf = requestAnimationFrame(step)
    }
    jumpRaf = requestAnimationFrame(step)
}

/** 用户自己滚动/按键/点击别处时取消动画 */
function onUserInterrupt(e: Event) {
    if (!jumpRaf) return
    const rail = railRef.value
    if (rail && e.target instanceof Node && rail.contains(e.target)) return
    cancelJump()
}

// ---------- 指针交互 ----------
let pointerStartY = 0
let moved = false
let scrubRaf = 0
let pendingIdx = -1

function idxFromEvent(e: PointerEvent): { idx: number; y: number; rect: DOMRect } | null {
    const rail = railRef.value
    if (!rail || N.value === 0) return null
    const rect = rail.getBoundingClientRect()
    if (rect.height <= 0) return null
    const y = Math.min(rect.height, Math.max(0, e.clientY - rect.top))
    const pos = winS.value + (y / rect.height) * (winE.value - winS.value)
    const idx = Math.min(N.value - 1, Math.max(0, Math.floor(pos)))
    return { idx, y, rect }
}

function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return
    const r = idxFromEvent(e)
    if (!r) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragging.value = true
    moved = false
    pointerStartY = e.clientY
}

function onPointerMove(e: PointerEvent) {
    const r = idxFromEvent(e)
    if (!r) return
    if (hoverIdx.value !== r.idx) hoverIdx.value = r.idx
    hoverY.value = r.y
    // 气泡相对 nav 的位置（nav 顶部 = rail 顶部 - 面包屑高度，用 offsetTop 免去再读 rect）
    bubbleTop.value = r.y + (railRef.value?.offsetTop ?? 0)

    if (!dragging.value) return
    if (!moved && Math.abs(e.clientY - pointerStartY) > 3) moved = true
    if (moved) {
        beginJump()
        pendingIdx = r.idx
        if (!scrubRaf) {
            scrubRaf = requestAnimationFrame(() => {
                scrubRaf = 0
                jumpNow(pendingIdx)
            })
        }
    }
}

function onPointerUp(e: PointerEvent) {
    if (!dragging.value) return
    const el = e.currentTarget as HTMLElement
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    dragging.value = false
    if (!moved) {
        const r = idxFromEvent(e)
        if (r) startJump(r.idx)
    } else if (pendingIdx >= 0) {
        // 擦洗结束后做一次落点修正
        if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = 0; jumpNow(pendingIdx) }
        endJump()
        startJump(pendingIdx)
    }
}

function onPointerCancel(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    dragging.value = false
    if (moved) endJump()
}

// 指针离开刻度条后清除悬停气泡（拖拽中保留）
watch([hovering, dragging], () => {
    if (!hovering.value && !dragging.value) hoverIdx.value = null
})

// ---------- 生命周期 ----------
let ro: ResizeObserver | null = null

watch(railRef, (el, old) => {
    if (!ro) return
    if (old) ro.unobserve(old)
    if (el) {
        railH.value = el.clientHeight
        ro.observe(el)
    }
})

function onDocClick() {
    // 折叠/展开会改变标题位置，点击后重新计算当前日
    scheduleUpdate()
}

onMounted(() => {
    ro = new ResizeObserver(entries => {
        const h = entries[0]?.contentRect.height ?? 0
        if (h !== railH.value) railH.value = h
        scheduleUpdate()
    })
    if (railRef.value) {
        railH.value = railRef.value.clientHeight
        ro.observe(railRef.value)
    }
    // capture 以兼容任意滚动容器
    window.addEventListener('scroll', scheduleUpdate, { passive: true, capture: true })
    window.addEventListener('click', onDocClick, true)
    window.addEventListener('wheel', onUserInterrupt, { passive: true })
    window.addEventListener('touchstart', onUserInterrupt, { passive: true })
    window.addEventListener('keydown', onUserInterrupt)
    window.addEventListener('pointerdown', onUserInterrupt, true)
    nextTick(updateCurrent)
})

onBeforeUnmount(() => {
    ro?.disconnect()
    window.removeEventListener('scroll', scheduleUpdate, true)
    window.removeEventListener('click', onDocClick, true)
    window.removeEventListener('wheel', onUserInterrupt)
    window.removeEventListener('touchstart', onUserInterrupt)
    window.removeEventListener('keydown', onUserInterrupt)
    window.removeEventListener('pointerdown', onUserInterrupt, true)
    cancelJump()
    cancelAnim()
    if (scrollRaf) cancelAnimationFrame(scrollRaf)
    if (scrubRaf) cancelAnimationFrame(scrubRaf)
})
</script>

<style scoped>
.tl-nav {
    position: fixed;
    right: 6px;
    top: 84px;
    bottom: 24px;
    width: 64px;
    z-index: 100;
    display: flex;
    flex-direction: column;
    border-radius: 14px;
    border: 1px solid transparent;
    background: transparent;
    user-select: none;
    transition: width 0.25s ease, background-color 0.25s, border-color 0.25s, box-shadow 0.25s;
}

/* 悬停：变为毛玻璃面板并向左展开，容纳面包屑 */
.tl-nav.hovering {
    width: 148px;
    background: var(--g-panel, color-mix(in oklab, var(--ui-bg-elevated), transparent 20%));
    border-color: var(--g-border, var(--ui-border, transparent));
    box-shadow: var(--g-shadow, none);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
}

/* 面包屑 */
.tl-crumbs {
    flex-shrink: 0;
    height: 30px;
    padding: 0 10px;
    display: flex;
    align-items: center;
    gap: 4px;
    overflow: hidden;
    white-space: nowrap;
    font-family: var(--font-kaiti);
    font-size: 12px;
    color: var(--g-text-muted, #888);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s;
}

.tl-nav.hovering .tl-crumbs {
    opacity: 1;
    pointer-events: auto;
}

.tl-crumb.clickable {
    cursor: pointer;
}

.tl-crumb.clickable:hover {
    color: var(--g-accent, #a8812a);
}

.tl-crumb.last {
    color: var(--g-text, var(--ui-text));
    font-weight: 600;
}

.tl-crumb-sep {
    opacity: 0.6;
}

/* 刻度条 */
.tl-rail {
    position: relative;
    flex: 1;
    min-height: 0;
    margin: 0 0 8px;
    cursor: pointer;
    touch-action: none;
    overflow: hidden;
}

.tl-line {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 12px;
    width: 1px;
    background: var(--g-text-muted, #888);
    opacity: 0.35;
}

.tl-tick {
    position: absolute;
    top: 0;
    right: 12px;
    height: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    pointer-events: none;
    will-change: transform;
}

.tl-tick-mark {
    display: block;
    height: 1px;
    background: var(--g-text-muted, #888);
    opacity: 0.7;
}

.tl-tick.k-year .tl-tick-mark {
    width: 12px;
    background: var(--g-accent, #a8812a);
    opacity: 0.9;
}

.tl-tick.k-month .tl-tick-mark {
    width: 8px;
}

.tl-tick.k-day .tl-tick-mark {
    width: 4px;
    opacity: 0.5;
}

.tl-tick-label {
    position: absolute;
    right: 16px;
    white-space: nowrap;
    font-family: var(--font-kaiti);
    font-size: 11px;
    line-height: 1;
    color: var(--g-text-muted, #888);
    transition: opacity 0.2s;
}

.tl-tick.k-year .tl-tick-label {
    color: var(--g-accent, #a8812a);
    font-weight: 600;
    font-size: 12px;
}

/* 非年份标签仅在悬停时显示 */
.tl-tick.hover-only .tl-tick-label {
    opacity: 0;
}

.tl-nav.hovering .tl-tick.hover-only .tl-tick-label {
    opacity: 1;
}

/* 当前位置指示 */
.tl-cursor {
    position: absolute;
    top: 0;
    right: 8px;
    width: 14px;
    height: 0;
    pointer-events: none;
    transition: transform 0.15s ease-out;
}

.tl-cursor::before {
    content: '';
    position: absolute;
    right: 0;
    top: -4px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--g-accent, #a8812a);
    box-shadow: var(--g-dot-glow, none);
}

/* 窗口外箭头 */
.tl-edge {
    position: absolute;
    right: 8px;
    width: 0;
    height: 0;
    border-left: 5px solid transparent;
    border-right: 5px solid transparent;
    pointer-events: none;
}

.tl-edge.up {
    top: 2px;
    border-bottom: 7px solid var(--g-accent, #a8812a);
}

.tl-edge.down {
    bottom: 2px;
    border-top: 7px solid var(--g-accent, #a8812a);
}

/* 悬停位置线 */
.tl-hoverline {
    position: absolute;
    top: 0;
    right: 12px;
    width: 22px;
    height: 0;
    border-top: 1px solid var(--g-accent, #a8812a);
    pointer-events: none;
}

/* 悬停气泡 */
.tl-bubble {
    position: absolute;
    right: calc(100% + 8px);
    transform: translateY(-50%);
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
}

/* 低动效：无过渡、无发光 */
:global(html[data-motion='low'] .tl-nav),
:global(html[data-motion='low'] .tl-crumbs),
:global(html[data-motion='low'] .tl-tick-label),
:global(html[data-motion='low'] .tl-cursor) {
    transition: none !important;
}

:global(html[data-motion='low'] .tl-cursor::before) {
    box-shadow: none !important;
}
</style>
