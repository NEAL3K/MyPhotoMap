<template>
    <div v-if="days.length > 0" class="tl-nav" :class="{ hovering: hovering || dragging, locked }"
        @pointerenter="onEnter" @pointerleave="onLeave">
        <!-- 时间轴刻度条：始终显示全量范围，鼠标附近由鱼眼局部放大 -->
        <div class="tl-rail" ref="railRef" @pointerdown="onPointerDown" @pointermove="onPointerMove"
            @pointerup="onPointerUp" @pointercancel="onPointerCancel" @wheel="onWheel">
            <div class="tl-line"></div>

            <div v-for="t in ticks" :key="t.key" class="tl-tick" :class="[`k-${t.kind}`, { 'hover-only': !t.always }]"
                :style="{ transform: `translateY(${t.y}px)` }">
                <span v-if="t.label" class="tl-tick-label"
                    :style="t.labelDy ? { transform: `translateY(${t.labelDy}px)` } : undefined">{{ t.label }}</span>
                <span class="tl-tick-mark"></span>
            </div>

            <!-- 当前位置指示 -->
            <div class="tl-cursor" :style="{ transform: `translateY(${cursorY}px)` }"></div>

            <!-- 鼠标悬停位置线（吸附到所在日的刻度） -->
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
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import { beginJump, endJump } from './jumpState'
import { distort, undistort, strengthToD, lensSpan } from './fisheye'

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

const LABEL_GAP = 18         // 标签最小间距（像素）
const MONTH_TICK_GAP = 6     // 月刻度显示所需的相邻月首最小间距
const DAY_TICK_GAP = 5       // 日刻度显示所需的局部日间距
const DAY_LABEL_CAND_GAP = 9 // 日标签候选所需的局部日间距（再由 LABEL_GAP 贪心筛选）
const S_DEFAULT = 4         // 焦点处目标日间距默认值（px）
const S_MIN = 4              // 低于 DAY_TICK_GAP：最弱时任何位置都不会出现日刻度
const S_MAX = 25             // 滚轮往上的上限
const WHEEL_STEP = 1.15      // 每格滚轮的强度倍数
const D_TAU = 50             // 失真强度缓动时间常数（ms），约 150ms 内到位
const CATCH_TAU = 60         // 解锁后焦点追上指针的缓动时间常数（ms）
const LOCK_SPEED = 0.15      // 低于此速度（px/ms）持续 LOCK_HOLD 后锁定焦点
const LOCK_HOLD = 120        // ms
const UNLOCK_SPEED = 0.5     // 高于此速度解锁（滞回）
const UNLOCK_DIST = 0.35     // 指针离锁定焦点超过透镜跨度的此比例时解锁
const TOP_OFFSET = 120       // 视口顶部判定"当前日期"的阈值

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

/** 每天的刻度级别（2 年首 / 1 月首 / 0 普通日）与月首序号，仅随数据变化 */
const meta = computed(() => {
    const list = days.value
    const kinds = new Uint8Array(list.length)
    const msOrd = new Int32Array(list.length).fill(-1)
    const monthStarts: number[] = []
    for (let i = 0; i < list.length; i++) {
        const prev = i > 0 ? list[i - 1] : null
        let k = 0
        if (!prev || prev.yearKey !== list[i].yearKey) k = 2
        else if (prev.monthKey !== list[i].monthKey) k = 1
        kinds[i] = k
        if (k > 0) {
            msOrd[i] = monthStarts.length
            monthStarts.push(i)
        }
    }
    return { kinds, msOrd, monthStarts }
})

// ---------- 状态 ----------
const railRef = ref<HTMLElement | null>(null)
const railH = ref(0)
const hovering = ref(false)
const dragging = ref(false)
const locked = ref(false) // 焦点锁定中（同时驱动视觉提示）

const ticks = shallowRef<Tick[]>([])
const hoverIdx = ref<number | null>(null)
const hoverY = ref(0)
const bubbleTop = ref(0)
const cursorY = ref(0)
const currentIdx = ref(0)

const hoverDay = computed(() => (hoverIdx.value === null ? null : days.value[hoverIdx.value] ?? null))

function isLow() {
    return document.documentElement.dataset.motion === 'low'
}

// ---------- 鱼眼状态（非响应式，由 rAF 帧统一发布） ----------
let sPx = S_DEFAULT                // 焦点处目标日间距（滚轮调节；刷新/翻转排序时保留）
let dCur = 0                       // 当前失真强度（缓动中）
let focus = 0.5                    // 焦点（归一化，变形前后相同）
let catching = false               // 解锁后焦点正在追上指针
let pointerP: number | null = null // 指针在刻度条内的归一化位置（变形空间）
let pos = new Float64Array(0)      // 每天的变形后 y（px）
let frameRaf = 0
let lastFrameT = 0

// 指针速度跟踪
let lastMoveY = 0
let lastMoveT = 0
let speedEma = 1                   // 初值取"快"，避免刚进入就锁定
let slowSince = 0
let idleTimer: ReturnType<typeof setTimeout> | null = null

function requestFrame() {
    if (!frameRaf) frameRaf = requestAnimationFrame(frame)
}

/** 按当前映射由变形空间位置 p 反查日索引 */
function idxAt(p: number): number {
    const n = N.value
    const x = undistort(p, focus, dCur)
    return Math.min(n - 1, Math.max(0, Math.floor(x * n)))
}

/**
 * 一帧：推进 d 与焦点缓动 → 一次遍历算出全部日的变形位置 → 生成刻度/指示/悬停。
 * 由 pointermove、wheel、缓动、尺寸与数据变化触发（rAF 节流）。
 */
function frame(now: number) {
    frameRaf = 0
    const H = railH.value
    const n = N.value
    const dt = lastFrameT ? Math.min(50, Math.max(0, now - lastFrameT)) : 16
    lastFrameT = now
    if (n === 0 || H <= 0) {
        ticks.value = []
        hoverIdx.value = null
        return
    }

    const low = isLow()
    const lensOn = hovering.value || dragging.value
    if (!lensOn) {
        pointerP = null
        catching = false
        if (locked.value) locked.value = false
        clearIdle()
    }

    // 失真强度缓动：进入/离开/滚轮改变强度时平滑过渡（低动效直接到位）
    const dTarget = lensOn ? strengthToD(sPx, n, H) : 0
    let animating = false
    if (low) dCur = dTarget
    else if (dCur !== dTarget) {
        dCur += (dTarget - dCur) * (1 - Math.exp(-dt / D_TAU))
        if (Math.abs(dTarget - dCur) < Math.max(0.02, dTarget * 0.003)) dCur = dTarget
        else animating = true
    }

    // 焦点：未锁定时跟随指针；解锁后先缓动追上，避免布局突变
    if (pointerP !== null && !locked.value) {
        if (catching && !low) {
            focus += (pointerP - focus) * (1 - Math.exp(-dt / CATCH_TAU))
            if (Math.abs(pointerP - focus) * H < 0.5) { focus = pointerP; catching = false }
            else animating = true
        } else {
            focus = pointerP
            catching = false
        }
    }

    // 一次遍历计算全部日的变形位置
    if (pos.length !== n) pos = new Float64Array(n)
    for (let i = 0; i < n; i++) pos[i] = H * distort((i + 0.5) / n, focus, dCur)

    ticks.value = buildTicks(H, n)

    const ci = Math.min(n - 1, Math.max(0, currentIdx.value))
    cursorY.value = pos[ci]

    if (pointerP !== null && lensOn) {
        const idx = idxAt(pointerP)
        hoverIdx.value = idx
        hoverY.value = pos[idx]
        bubbleTop.value = pos[idx] + (railRef.value?.offsetTop ?? 0)
    } else if (hoverIdx.value !== null) {
        hoverIdx.value = null
    }

    if (animating) requestFrame()
}

/** 生成可见刻度与标签：只渲染"局部间距足够"的刻度 */
function buildTicks(H: number, n: number): Tick[] {
    const list = days.value
    const { kinds, msOrd, monthStarts } = meta.value

    // 相邻月首（含年首）的局部间距：取前后间距的较大者
    const mGap = new Float64Array(monthStarts.length)
    for (let j = 0; j < monthStarts.length; j++) {
        const cur = pos[monthStarts[j]]
        const prev = j > 0 ? cur - pos[monthStarts[j - 1]] : -1
        const next = j < monthStarts.length - 1 ? pos[monthStarts[j + 1]] - cur : -1
        const g = Math.max(prev, next)
        mGap[j] = g < 0 ? Infinity : g
    }
    const dayGap = (i: number) => {
        if (n === 1) return H
        if (i === 0) return pos[1] - pos[0]
        if (i === n - 1) return pos[i] - pos[i - 1]
        return (pos[i + 1] - pos[i - 1]) / 2
    }

    const out: Tick[] = []
    const cands: { t: Tick; label: string; pri: number }[] = []
    for (let i = 0; i < n; i++) {
        const k = kinds[i]
        const d = list[i]
        let kind: Tick['kind']
        let label: string | null = null
        let pri = 0
        if (k === 2) {
            kind = 'year'
            const g = mGap[msOrd[i]]
            label = d.unknown ? '未知' : g >= LABEL_GAP ? `${d.yearText}年` : d.yearText
            pri = 3
        } else if (k === 1) {
            if (mGap[msOrd[i]] < MONTH_TICK_GAP) continue
            kind = 'month'
            if (!d.unknown) {
                label = dayGap(i) >= LABEL_GAP ? `${d.monthText}${d.dayText}` : d.monthText
                pri = 2
            }
        } else {
            const g = dayGap(i)
            if (g < DAY_TICK_GAP) continue
            kind = 'day'
            if (!d.unknown && g >= DAY_LABEL_CAND_GAP) { label = d.dayText; pri = 1 }
        }
        const t: Tick = { key: `${kind}-${i}`, y: pos[i], kind, label: null, always: kind === 'year' }
        out.push(t)
        if (label) cands.push({ t, label, pri })
    }

    // 标签避让：年份标签永不丢弃，与上一个年份标签重叠时顺延到下一个空位（刻度线保持原位）；
    // 月/日标签按优先级贪心选择，与已放置标签间距不足 LABEL_GAP 的丢弃
    const accepted: number[] = []
    let lastY = -Infinity
    for (const c of cands) {
        if (c.pri !== 3) continue
        const ly = Math.max(c.t.y, lastY + LABEL_GAP)
        lastY = ly
        accepted.push(ly)
        c.t.label = c.label
        c.t.labelDy = ly - c.t.y
    }
    const rest = cands.filter(c => c.pri < 3).sort((a, b) => b.pri - a.pri || a.t.y - b.t.y)
    for (const c of rest) {
        let ok = true
        for (const ay of accepted) {
            if (Math.abs(ay - c.t.y) < LABEL_GAP) { ok = false; break }
        }
        if (ok) {
            accepted.push(c.t.y)
            c.t.label = c.label
        }
    }
    return out
}

// 分组变化（排序翻转/刷新）：保留强度 sPx，解除锁定并重算
watch(days, () => {
    hoverIdx.value = null
    locked.value = false
    catching = false
    requestFrame()
    nextTick(updateCurrent)
}, { immediate: true })

watch([railH, currentIdx, hovering, dragging], requestFrame)

/** 滚轮调节放大强度（焦点处目标日间距 sPx） */
function onWheel(e: WheelEvent) {
    if (N.value === 0) return
    // Vue 的 @wheel 注册的是非 passive 监听，可以阻止页面滚动
    e.preventDefault()
    const rail = railRef.value
    if (!rail) return
    let dy = e.deltaY
    if (e.deltaMode === 1) dy *= 33
    else if (e.deltaMode === 2) dy *= rail.clientHeight
    // 向上滚动增强放大，向下减弱
    const notches = Math.max(-4, Math.min(4, dy / 100))
    sPx = Math.min(S_MAX, Math.max(S_MIN, sPx * Math.pow(WHEEL_STEP, -notches)))
    requestFrame()
}

// ---------- 当前位置 ----------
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

// ---------- 指针交互（含焦点锁定） ----------
let pointerStartY = 0
let moved = false
let scrubRaf = 0
let pendingIdx = -1

function clearIdle() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = null }
}

/** 指针停住（不再有 move 事件）一段时间后也要锁定 */
function scheduleIdleLock() {
    clearIdle()
    idleTimer = setTimeout(() => {
        idleTimer = null
        if (!hovering.value || dragging.value || locked.value || pointerP === null) return
        if (catching) { scheduleIdleLock(); return } // 等焦点追上指针再锁，避免锁在偏离处
        tryLock()
    }, LOCK_HOLD + 10)
}

function tryLock() {
    if (strengthToD(sPx, N.value, railH.value) <= 0) return // 无放大，无需锁定
    locked.value = true
}

/** 解锁：焦点保持原位，再缓动追上指针，悬停的日不跳变 */
function unlock() {
    if (!locked.value) return
    locked.value = false
    catching = !isLow()
    slowSince = 0
}

/** 更新指针位置与速度，并处理锁定/解锁；返回是否有效 */
function trackPointer(e: PointerEvent): boolean {
    const rail = railRef.value
    if (!rail || N.value === 0) return false
    const rect = rail.getBoundingClientRect()
    if (rect.height <= 0) return false
    const y = Math.min(rect.height, Math.max(0, e.clientY - rect.top))
    const p = y / rect.height
    pointerP = p

    const now = performance.now()
    if (lastMoveT) {
        const dt = Math.max(1, now - lastMoveT)
        const inst = Math.abs(y - lastMoveY) / dt
        speedEma += (inst - speedEma) * (1 - Math.exp(-dt / 40))
    }
    lastMoveT = now
    lastMoveY = y

    if (dragging.value) {
        // 擦洗：透镜跟随指针
        unlock()
        slowSince = 0
    } else if (locked.value) {
        const far = Math.abs(p - focus) > UNLOCK_DIST * lensSpan(dCur)
        if (speedEma > UNLOCK_SPEED || far) unlock()
    } else if (speedEma < LOCK_SPEED) {
        if (!slowSince) slowSince = now
        else if (now - slowSince >= LOCK_HOLD && !catching) tryLock()
    } else {
        slowSince = 0
    }
    if (!locked.value && !catching) focus = p
    if (!dragging.value) scheduleIdleLock()
    return true
}

function onEnter() {
    hovering.value = true
    speedEma = 1
    slowSince = 0
    lastMoveT = 0
}

/** 恢复默认状态：强度回默认值，丢弃锁定/追赶（d 由帧循环缓动回 0） */
function resetLens() {
    sPx = S_DEFAULT
    locked.value = false
    catching = false
    slowSince = 0
    clearIdle()
    requestFrame()
}

function onLeave() {
    // 擦洗（指针捕获）中不重置，等拖拽结束再处理
    if (dragging.value) return
    hovering.value = false
    resetLens()
}

function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return
    if (!trackPointer(e)) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragging.value = true
    moved = false
    pointerStartY = e.clientY
    clearIdle()
}

function onPointerMove(e: PointerEvent) {
    if (!trackPointer(e)) return
    requestFrame()

    if (!dragging.value) return
    if (!moved && Math.abs(e.clientY - pointerStartY) > 3) moved = true
    if (moved) {
        beginJump()
        pendingIdx = idxAt(pointerP!)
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
    // 拖拽在刻度面板外结束：视为指针已离开，恢复默认状态
    const navEl = el.parentElement
    if (navEl) {
        const r = navEl.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
            hovering.value = false
            resetLens()
        }
    }
    if (!moved) {
        // 点击：按当前（可能处于锁定的）映射反查日
        if (trackPointer(e)) startJump(idxAt(pointerP!))
    } else if (pendingIdx >= 0) {
        // 擦洗结束后做一次落点修正
        if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = 0; jumpNow(pendingIdx) }
        endJump()
        startJump(pendingIdx)
    }
    requestFrame()
}

function onPointerCancel(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    dragging.value = false
    if (moved) endJump()
    requestFrame()
}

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
    requestFrame()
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
    clearIdle()
    if (frameRaf) cancelAnimationFrame(frameRaf)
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

/* 悬停：变为毛玻璃面板并向左略微展开，容纳日期标签 */
.tl-nav.hovering {
    width: 100px;
    background: var(--g-panel, color-mix(in oklab, var(--ui-bg-elevated), transparent 20%));
    border-color: var(--g-border, var(--ui-border, transparent));
    box-shadow: var(--g-shadow, none);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
}

/* 刻度条 */
.tl-rail {
    position: relative;
    flex: 1;
    min-height: 0;
    margin: 10px 0;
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
    background: var(--g-text, #444);
    opacity: 0.85;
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

/* 月份：主文字色、加粗，比日更醒目（年份仍为强调色且最突出） */
.tl-tick.k-month .tl-tick-label {
    color: var(--g-text, var(--ui-text));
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

/* 当前位置指示：悬停时随鱼眼逐帧更新，不做位移过渡 */
.tl-cursor {
    position: absolute;
    top: 0;
    right: 8px;
    width: 14px;
    height: 0;
    pointer-events: none;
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
    transition: border-color 0.15s, color 0.15s;
}

/* 焦点锁定：悬停线加粗、气泡转为强调色（无额外文字） */
.tl-nav.locked .tl-hoverline {
    border-top-width: 2px;
    width: 26px;
}

.tl-nav.locked .tl-bubble {
    border-color: var(--g-accent, #a8812a);
    color: var(--g-accent, #a8812a);
}

/* 低动效：无过渡、无发光 */
:global(html[data-motion='low'] .tl-nav),
:global(html[data-motion='low'] .tl-tick-label),
:global(html[data-motion='low'] .tl-bubble) {
    transition: none !important;
}

:global(html[data-motion='low'] .tl-cursor::before) {
    box-shadow: none !important;
}
</style>
