<template>
    <!-- 拱桥时间轴：外弧=全局概览，内弧=窗口细节。根节点不接收事件，仅弧带/面板接收 -->
    <div ref="rootRef" class="tl-nav" :class="{ expanded }" :style="{ width: W + 'px' }">
        <template v-if="m">
            <!-- 展开后的拱形半透明面板（同时作为展开态的交互面） -->
            <div class="tl-panel" :style="{ clipPath: m.clip, opacity: m.p, cursor: cursorStyle }"></div>

            <svg class="tl-svg" :width="W" :height="H" :viewBox="`0 0 ${W} ${H}`">
                <!-- 收起态的命中带：仅外弧附近 -->
                <path class="tl-band" :d="m.outerD" />

                <path class="tl-arc outer" :d="m.outerD" />
                <path class="tl-hl" :d="m.hlD" :style="{ strokeWidth: m.hlWidth + 'px', opacity: m.hlOpacity }" />

                <g v-if="m.p > 0.01" :style="{ opacity: m.p }">
                    <path class="tl-arc inner" :d="m.innerD" />
                    <line v-for="c in m.connectors" :key="c.key" class="tl-conn" :x1="c.x1" :y1="c.y1" :x2="c.x2"
                        :y2="c.y2" />
                    <circle v-for="h in m.handles" :key="h.key" class="tl-handle" :cx="h.x" :cy="h.y" r="5" />
                    <line v-for="t in m.iTicks" :key="t.key" :class="['tl-tk', t.cls]" :x1="t.x1" :y1="t.y1" :x2="t.x2"
                        :y2="t.y2" />
                    <text v-for="l in m.iLabels" :key="l.key" :class="['tl-lab', l.cls]" :x="l.x" :y="l.y"
                        text-anchor="start">{{ l.text }}</text>
                    <circle v-if="m.innerDot" class="tl-dot small" :cx="m.innerDot.x" :cy="m.innerDot.y" r="3" />
                    <line v-if="m.hover" class="tl-hover" :x1="m.hover.x1" :y1="m.hover.y1" :x2="m.hover.x2"
                        :y2="m.hover.y2" />
                </g>

                <line v-for="t in m.oTicks" :key="t.key" :class="['tl-tk', t.cls]" :x1="t.x1" :y1="t.y1" :x2="t.x2"
                    :y2="t.y2" />
                <text v-for="l in m.oLabels" :key="l.key" :class="['tl-lab', l.cls]" :x="l.x" :y="l.y"
                    text-anchor="end">{{ l.text }}</text>
                <circle class="tl-dot" :cx="m.outerDot.x" :cy="m.outerDot.y" r="4.5" />
            </svg>

            <!-- 悬停气泡：位于指针左侧 -->
            <div v-if="bubbleText" class="tl-bubble"
                :style="{ right: (W - hoverPx + 14) + 'px', top: hoverPy + 'px' }">{{ bubbleText }}</div>
        </template>
    </div>
</template>

<script setup lang="ts">
import { isEnglish, ui, monthName, photoCountText } from '../../composables/uiText'
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { YearGroup } from '../../utils/groupPhotosByDate'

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
    dayShort: string   // "15"
    fullLabel: string  // "2025年4月15日"
    count: number
    unknown: boolean
}

interface Seg { key: string; x1: number; y1: number; x2: number; y2: number; cls?: string }
interface Lab { key: string; x: number; y: number; text: string; cls: string }
interface Model {
    p: number
    clip: string
    outerD: string
    innerD: string
    hlD: string
    hlWidth: number
    hlOpacity: number
    connectors: Seg[]
    handles: { key: string; x: number; y: number }[]
    oTicks: Seg[]
    oLabels: Lab[]
    iTicks: Seg[]
    iLabels: Lab[]
    outerDot: { x: number; y: number }
    innerDot: { x: number; y: number } | null
    hover: Seg | null
}

// ---------- 常量 ----------
const LABEL_GAP_Y = 18        // 标签最小纵向间距（px）
const MONTH_TICK_GAP = 6      // 月刻度所需的相邻月首最小间距（沿内弧）
const DAY_TICK_GAP = 5        // 日刻度所需的每日间距（沿内弧）
const DAY_LABEL_GAP = 9       // 日标签候选所需的每日间距（再由 LABEL_GAP_Y 贪心筛选）
const PX_PER_DAY = 18         // 默认窗口：内弧上每天约 18px
const MIN_WIN = 7             // 窗口最小天数
const EDGE_MARGIN = 14        // 弧端与 SVG 上下边的留白，避免端点标签被裁切

// ---- 拱形几何（可自行调节）：外弧取自一个更大的椭圆的一段，圆心可在屏幕右边缘之外 ----
const ARC_ANGLE_DEG = 55      // 弧所用的椭圆角度范围 T（参数角 -T..T）。90 = 整个半椭圆；越小越平缓
const ARC_SPAN_RATIO = 0.5    // 弧两端点的垂直距离占组件高度 H 的比例（会被夹到不裁切端点标签）
const BULGE_EXP_RATIO = 0.05         // 展开时的弧深占页面宽度的比例：端点连线到弧最左点的距离（按 1920px 标定）
const BULGE_EXP_RATIO_COMPACT = 0.06  // 窄屏展开弧深比例（按 800px 标定）
const BULGE_REST_RATIO = 0.001       // 收起时的弧深比例
const BULGE_REST_RATIO_COMPACT = 0.0175
const END_INSET = 10          // 弧端点与 SVG 右边缘的间距（px），避免弧尾贴边/回钩
const INNER_GAP = 40          // 内外弧 rx 之差
const INNER_GAP_COMPACT = 24
const INNER_GAP_Y = 40        // 内外弧 ry 之差（与 rx 之差一致时两弧间距均匀）
const INNER_GAP_Y_COMPACT = 24
const EXPAND_MS = 200
const WIN_ANIM_TAU = 65       // 窗口动画时间常数（ms），约 200ms 到位
const FOLLOW_SUSPEND_MS = 3000
const FOLLOW_EDGE = 0.15      // 当前日距窗口边缘不足 15% 时重新居中
const WHEEL_PAN = 0.15        // 每格滚轮平移窗口的比例
const CTRL_ZOOM = 1.2         // Ctrl+滚轮每格缩放倍数
const HANDLE_HIT = 10         // 窗口端点手柄命中半径
const DRAG_THRESHOLD = 3
const TABLE_K = 512           // 弧长表采样数
const ARC_T = (ARC_ANGLE_DEG * Math.PI) / 180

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
                    yearText: yUnknown ? ui('未知') : yg.year,
                    monthText: yUnknown ? ui('未知') : isEnglish.value ? monthName(mg.month) : mg.label,
                    dayShort: yUnknown ? ui('未知') : String(dg.date),
                    fullLabel: yUnknown ? ui('未知日期') : isEnglish.value ? `${monthName(mg.month)} ${dg.date}, ${yg.year}` : `${yg.year}年${mg.month}月${dg.date}日`,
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
const rootRef = ref<HTMLElement | null>(null)
const W = ref(180)
const H = ref(0)
const expanded = ref(false)         // 展开目标
const dragging = ref(false)
const m = shallowRef<Model | null>(null)
const currentIdx = ref(0)
const curPos = ref(0)               // 当前位置（连续日坐标，0..N）

const hoverArc = ref<'outer' | 'inner' | null>(null)
const hoverF = ref(0)
const hoverIdx = ref(0)
const hoverPx = ref(0)
const hoverPy = ref(0)
const cursorStyle = ref('pointer')

const bubbleText = computed(() => {
    if (hoverArc.value === null) return ''
    const d = days.value[hoverIdx.value]
    if (!d) return ''
    if (hoverArc.value === 'outer') {
        if (isEnglish.value) return d.unknown ? ui('未知日期') : `${d.monthText} ${d.yearText}`
        return d.unknown ? '未知日期' : d.fullLabel.slice(0, d.fullLabel.lastIndexOf('月') + 1)
    }
    return `${d.fullLabel} · ${isEnglish.value ? photoCountText(d.count) : `${d.count}张`}`
})

function isLow() {
    return document.documentElement.dataset.motion === 'low'
}

// ---------- 弧长表 ----------
/** 椭圆弧：x = cx − rx·cosθ, y = cy + ry·sinθ，θ ∈ [−T, T]（θ=0 为最左点） */
interface Table { rx: number; ry: number; cx: number; T: number; L: number; len: Float64Array }

function buildTable(rx: number, ry: number, cx: number, T: number): Table {
    const len = new Float64Array(TABLE_K + 1)
    const speed = (th: number) => Math.hypot(rx * Math.sin(th), ry * Math.cos(th))
    let prev = speed(-T)
    let acc = 0
    const dth = (2 * T) / TABLE_K
    for (let k = 1; k <= TABLE_K; k++) {
        const sp = speed(-T + dth * k)
        acc += ((prev + sp) / 2) * dth
        len[k] = acc
        prev = sp
    }
    return { rx, ry, cx, T, L: acc, len }
}

/** 弧长 s → 参数角 θ（二分 + 线性插值） */
function thetaAt(t: Table, s: number): number {
    s = Math.min(t.L, Math.max(0, s))
    let lo = 0
    let hi = TABLE_K
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (t.len[mid] <= s) lo = mid
        else hi = mid
    }
    const seg = t.len[hi] - t.len[lo]
    const frac = seg > 0 ? (s - t.len[lo]) / seg : 0
    return -t.T + (2 * t.T * (lo + frac)) / TABLE_K
}

/** 参数角 θ → 弧长 s */
function lenAt(t: Table, th: number): number {
    const u = Math.min(TABLE_K, Math.max(0, ((th + t.T) / (2 * t.T)) * TABLE_K))
    const k = Math.min(TABLE_K - 1, Math.floor(u))
    return t.len[k] + (t.len[k + 1] - t.len[k]) * (u - k)
}

interface Pt { x: number; y: number; nx: number; ny: number }

/** 弧上归一化弧长位置 f∈[0,1] 的点与外向单位法线（外向 = 远离圆心，即向左） */
function pointAt(t: Table, f: number): Pt {
    const th = thetaAt(t, f * t.L)
    const c = Math.cos(th)
    const s = Math.sin(th)
    let nx = -c / t.rx
    let ny = s / t.ry
    const l = Math.hypot(nx, ny) || 1
    nx /= l
    ny /= l
    return { x: t.cx - t.rx * c, y: H.value / 2 + t.ry * s, nx, ny }
}

function arcPath(t: Table, f1: number, f2: number): string {
    const a = pointAt(t, f1)
    const b = pointAt(t, f2)
    return `M${a.x.toFixed(2)} ${a.y.toFixed(2)}A${t.rx.toFixed(2)} ${t.ry.toFixed(2)} 0 0 0 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`
}

// ---------- 几何（CSS 像素） ----------
let compact = false
let tickYear = 12
let tickMonth = 8
let tickDay = 4
let labelGap = 6
let depthRest = 0 // 收起弧深（px，由 readMode 按页面宽度算出）
let depthExp = 0  // 展开弧深（px）
let innerGap = INNER_GAP
let innerGapY = INNER_GAP_Y
let labelRoom = 54        // 外弧最左点左侧留给年份刻度与标签的宽度
let depthCur = 0 // 当前弧深（动画中）
let prog = 0              // 展开进度 0..1（线性）
let tblO: Table | null = null
let tblI: Table | null = null
let defaultWin = MIN_WIN
let handleS = { x: -999, y: -999 }
let handleE = { x: -999, y: -999 }

/** 从根节点 CSS 变量读取刻度长度与标签间距（用户可在样式中修改） */
function readCssLens() {
    const el = rootRef.value
    if (!el) return
    const cs = getComputedStyle(el)
    const num = (name: string, def: number) => {
        const v = parseFloat(cs.getPropertyValue(name))
        return Number.isFinite(v) ? v : def
    }
    tickYear = num('--tl-year-tick', 12)
    tickMonth = num('--tl-month-tick', 8)
    tickDay = num('--tl-day-tick', 4)
    labelGap = num('--tl-label-gap', 6)
}

function readMode() {
    compact = window.innerWidth < 900
    const vw = window.innerWidth
    depthRest = vw * (compact ? BULGE_REST_RATIO_COMPACT : BULGE_REST_RATIO)
    depthExp = vw * (compact ? BULGE_EXP_RATIO_COMPACT : BULGE_EXP_RATIO)
    innerGap = compact ? INNER_GAP_COMPACT : INNER_GAP
    innerGapY = compact ? INNER_GAP_Y_COMPACT : INNER_GAP_Y
    labelRoom = tickYear + labelGap + 36
    // 外弧最左点 = W − END_INSET − 弧深，其左侧要容纳年份刻度与标签
    W.value = Math.round(END_INSET + depthExp + labelRoom)
}

interface Geom { rx: number; ry: number; cx: number; rxi: number; ryi: number; Ti: number }

/**
 * 由弧深 depth 推出椭圆：Ry = span/(2 sinT)，Rx = depth/(1−cosT)，
 * cx = (W − END_INSET) + Rx·cosT（端点距右边缘 END_INSET，cx 可超出 W）。
 * 内弧同心，rx/ry 各减一个常数；其角度范围取使端点仍在 END_INSET 以内的最大值。
 */
function geom(depth: number): Geom {
    const span = Math.max(40, Math.min(H.value - 2 * EDGE_MARGIN, H.value * ARC_SPAN_RATIO))
    const ry = span / (2 * Math.sin(ARC_T))
    const rx = depth / (1 - Math.cos(ARC_T))
    const cx = W.value - END_INSET + rx * Math.cos(ARC_T)
    const rxi = Math.max(4, rx - innerGap)
    const ryi = Math.max(4, ry - innerGapY)
    const q = Math.min(1, (rx * Math.cos(ARC_T)) / rxi)
    const Ti = Math.max(0.05, Math.min(ARC_T, Math.acos(q)))
    return { rx, ry, cx, rxi, ryi, Ti }
}

/** 默认窗口天数 = 展开态内弧长 / 18px，夹到 [min(7,N), N] */
function recomputeDefaultWin() {
    const n = N.value
    if (n === 0 || H.value <= 0) return
    const g = geom(depthExp)
    const L = buildTable(g.rxi, g.ryi, g.cx, g.Ti).L
    defaultWin = Math.min(n, Math.max(Math.min(MIN_WIN, n), L / PX_PER_DAY))
}

// ---------- 窗口（内弧所映射的日区间，日索引空间，第 i 天占 [i, i+1)） ----------
let ws = 0
let we = 0
let wsT = 0
let weT = 0
let suspendUntil = 0

const minWin = () => Math.min(MIN_WIN, N.value)

function clampWin(s: number, e: number): [number, number] {
    const n = N.value
    const size = Math.min(n, Math.max(minWin(), e - s))
    s = Math.min(Math.max(0, s), n - size)
    return [s, s + size]
}

function setWindow(s: number, e: number, opt: { animate?: boolean; manual?: boolean; exact?: boolean } = {}) {
    if (N.value === 0) return
    // exact：手柄拖拽时端点已自行夹取，不再平移
    if (!opt.exact) [s, e] = clampWin(s, e)
    wsT = s
    weT = e
    if (opt.manual) suspendUntil = performance.now() + FOLLOW_SUSPEND_MS
    if (!opt.animate || isLow()) {
        ws = s
        we = e
    }
    requestFrame()
}

function centerWindow(c: number, size: number, opt: { animate?: boolean; manual?: boolean } = {}) {
    setWindow(c - size / 2, c + size / 2, opt)
}

/** 页面滚动时让当前日保持在窗口内（距边缘 15% 内即重新居中） */
function followCurrent() {
    if (N.value === 0 || dragging.value) return
    const size = weT - wsT
    const c = curPos.value
    if (!expanded.value) {
        centerWindow(c, size)
        return
    }
    if (performance.now() < suspendUntil) return
    if (size >= N.value) return
    const mg = size * FOLLOW_EDGE
    if (c < wsT + mg || c > weT - mg) centerWindow(c, size, { animate: true })
}

/** 离开后：窗口恢复默认大小并居中到当前日 */
function resetWindow() {
    suspendUntil = 0
    centerWindow(curPos.value, defaultWin)
}

// ---------- 渲染帧 ----------
let frameRaf = 0
let lastFrameT = 0

function requestFrame() {
    if (!frameRaf) frameRaf = requestAnimationFrame(frame)
}

/** 估算标签宽度：CJK 约 12px，其余约 7px */
function textW(s: string) {
    let w = 0
    for (const ch of s) w += ch.charCodeAt(0) >= 0x2e80 ? 12 : 7
    return w
}

function frame(now: number) {
    frameRaf = 0
    const h = H.value
    const n = N.value
    const dt = lastFrameT ? Math.min(50, Math.max(0, now - lastFrameT)) : 16
    lastFrameT = now
    if (n === 0 || h <= 2 * EDGE_MARGIN + 20) {
        m.value = null
        return
    }
    let animating = false

    // 展开/收起动画（ease-out）
    const target = expanded.value ? 1 : 0
    if (isLow()) prog = target
    else if (prog !== target) {
        const step = dt / EXPAND_MS
        prog = target > prog ? Math.min(target, prog + step) : Math.max(target, prog - step)
        if (prog !== target) animating = true
    }
    const p = 1 - Math.pow(1 - prog, 3)
    depthCur = depthRest + (depthExp - depthRest) * p

    // 窗口动画
    if (ws !== wsT || we !== weT) {
        const k = 1 - Math.exp(-dt / WIN_ANIM_TAU)
        ws += (wsT - ws) * k
        we += (weT - we) * k
        if (Math.abs(wsT - ws) + Math.abs(weT - we) < 0.01) { ws = wsT; we = weT }
        else animating = true
    }

    // 弧长表仅在 rx/ry 变化时重建
    const g = geom(depthCur)
    if (!tblO || tblO.rx !== g.rx || tblO.ry !== g.ry || tblO.cx !== g.cx) tblO = buildTable(g.rx, g.ry, g.cx, ARC_T)
    if (!tblI || tblI.rx !== g.rxi || tblI.ry !== g.ryi || tblI.cx !== g.cx || tblI.T !== g.Ti) {
        tblI = buildTable(g.rxi, g.ryi, g.cx, g.Ti)
    }

    m.value = buildModel(p, n)
    if (animating) requestFrame()
}

function buildModel(p: number, n: number): Model {
    const tO = tblO!
    const tI = tblI!
    const hgt = H.value
    const w = W.value
    const list = days.value
    const { kinds, msOrd, monthStarts } = meta.value
    const size = Math.max(1e-6, we - ws)
    const clampY = (y: number) => Math.min(hgt - 8, Math.max(8, y))

    // 外弧：仅年份刻度与标签（永不丢弃，顺延到下一个空位）
    const oTicks: Seg[] = []
    const oRaw: { key: string; text: string; ey: number; ex: number }[] = []
    for (let i = 0; i < n; i++) {
        if (kinds[i] !== 2) continue
        const pt = pointAt(tO, (i + 0.5) / n)
        const ex = pt.x + pt.nx * tickYear
        const ey = pt.y + pt.ny * tickYear
        oTicks.push({ key: `oy-${i}`, x1: pt.x, y1: pt.y, x2: ex, y2: ey, cls: 'tk-year' })
        oRaw.push({ key: `oyl-${i}`, text: list[i].yearText, ex, ey })
    }
    const lys = oRaw.map(r => clampY(r.ey))
    for (let j = 1; j < lys.length; j++) lys[j] = Math.max(lys[j], lys[j - 1] + LABEL_GAP_Y)
    for (let j = lys.length - 1; j >= 0; j--) {
        const lim = j < lys.length - 1 ? lys[j + 1] - LABEL_GAP_Y : hgt - 8
        lys[j] = Math.max(8, Math.min(lys[j], lim))
    }
    const oLabels: Lab[] = oRaw.map((r, j) => ({ key: r.key, x: r.ex - labelGap, y: lys[j], text: r.text, cls: 'lab-year' }))

    // 高亮段、连接线、手柄
    const f1 = ws / n
    const f2 = we / n
    const a = pointAt(tO, f1)
    const b = pointAt(tO, f2)
    handleS = { x: a.x, y: a.y }
    handleE = { x: b.x, y: b.y }
    const hlD = arcPath(tO, f1, f2)
    const innerTop = pointAt(tI, 0)
    const innerBot = pointAt(tI, 1)
    const connectors: Seg[] = [
        { key: 'c0', x1: a.x, y1: a.y, x2: innerTop.x, y2: innerTop.y },
        { key: 'c1', x1: b.x, y1: b.y, x2: innerBot.x, y2: innerBot.y },
    ]
    const handles = hlHover.value || (dragging.value && dragMode === 'handle')
        ? [{ key: 'hs', x: a.x, y: a.y }, { key: 'he', x: b.x, y: b.y }]
        : []

    // 内弧：按局部间距分级的刻度与标签
    const iTicks: Seg[] = []
    const iLabels: Lab[] = []
    if (p > 0.01) {
        const ppd = tI.L / size
        const i0 = Math.max(0, Math.floor(ws))
        const i1 = Math.min(n - 1, Math.ceil(we) - 1)
        const cands: { lab: Lab; pri: number }[] = []
        for (let i = i0; i <= i1; i++) {
            const f = (i + 0.5 - ws) / size
            if (f < 0 || f > 1) continue
            const k = kinds[i]
            const d = list[i]
            let len = 0
            let cls = ''
            let text: string | null = null
            let pri = 0
            if (k === 2) {
                len = tickYear; cls = 'tk-year'; pri = 3; text = d.yearText
            } else if (k === 1) {
                const ord = msOrd[i]
                const prevI = ord > 0 ? monthStarts[ord - 1] : -1
                const nextI = ord < monthStarts.length - 1 ? monthStarts[ord + 1] : -1
                let g = Infinity
                if (prevI >= 0 || nextI >= 0) {
                    g = Math.max(prevI >= 0 ? (i - prevI) * ppd : 0, nextI >= 0 ? (nextI - i) * ppd : 0)
                }
                if (g < MONTH_TICK_GAP) continue
                len = tickMonth; cls = 'tk-month'
                if (!d.unknown) { pri = 2; text = d.monthText }
            } else {
                if (ppd < DAY_TICK_GAP) continue
                len = tickDay; cls = 'tk-day'
                if (!d.unknown && ppd >= DAY_LABEL_GAP) { pri = 1; text = d.dayShort }
            }
            const pt = pointAt(tI, f)
            // 内弧刻度朝圆心（向右）
            const ex = pt.x - pt.nx * len
            const ey = pt.y - pt.ny * len
            iTicks.push({ key: `i-${i}`, x1: pt.x, y1: pt.y, x2: ex, y2: ey, cls })
            if (text) {
                const lx = ex + labelGap
                if (lx + textW(text) <= w - 2) {
                    cands.push({
                        pri,
                        lab: { key: `il-${i}`, x: lx, y: clampY(ey), text, cls: k === 2 ? 'lab-year' : k === 1 ? 'lab-month' : 'lab-day' },
                    })
                }
            }
        }
        // 优先级 年 > 月 > 日，纵向间距不足 18px 的丢弃
        cands.sort((x, y) => y.pri - x.pri || x.lab.y - y.lab.y)
        const taken: number[] = []
        for (const c of cands) {
            if (taken.some(ty => Math.abs(ty - c.lab.y) < LABEL_GAP_Y)) continue
            taken.push(c.lab.y)
            iLabels.push(c.lab)
        }
    }

    // 当前位置
    const cp = Math.min(n, Math.max(0, curPos.value))
    const op = pointAt(tO, cp / n)
    let innerDot: { x: number; y: number } | null = null
    if (cp >= ws && cp <= we) {
        const ip = pointAt(tI, (cp - ws) / size)
        innerDot = { x: ip.x, y: ip.y }
    }

    // 悬停标记
    let hover: Seg | null = null
    if (hoverArc.value && p > 0.5) {
        const t = hoverArc.value === 'outer' ? tO : tI
        const pt = pointAt(t, Math.min(1, Math.max(0, hoverF.value)))
        hover = { key: 'hv', x1: pt.x - pt.nx * 7, y1: pt.y - pt.ny * 7, x2: pt.x + pt.nx * 7, y2: pt.y + pt.ny * 7 }
    }

    return {
        p,
        clip: `ellipse(${(tO.rx + labelRoom).toFixed(1)}px ${(tO.ry + EDGE_MARGIN).toFixed(1)}px at ${tO.cx.toFixed(1)}px ${(hgt / 2).toFixed(1)}px)`,
        outerD: arcPath(tO, 0, 1),
        innerD: arcPath(tI, 0, 1),
        hlD,
        hlWidth: 3 + 3.5 * p,
        hlOpacity: 0.4 + 0.5 * p,
        connectors,
        handles,
        oTicks,
        oLabels,
        iTicks,
        iLabels,
        outerDot: { x: op.x, y: op.y },
        innerDot,
        hover,
    }
}

// 分组变化（排序翻转/刷新）：重新初始化窗口
watch(days, () => {
    hoverArc.value = null
    recomputeDefaultWin()
    if (N.value > 0) {
        const c = Math.min(N.value, curPos.value)
        centerWindow(c, defaultWin)
    }
    requestFrame()
    nextTick(updateCurrent)
}, { immediate: true })

watch(currentIdx, () => {
    followCurrent()
    requestFrame()
})

watch([H, W], () => {
    recomputeDefaultWin()
    if (!expanded.value) resetWindow()
    requestFrame()
})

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

/** 由滚动位置更新当前位置（连续日坐标 + 所在日） */
function updateCurrent() {
    const n = N.value
    if (n === 0) return
    const p = scrollToPos(window.scrollY)
    if (p !== curPos.value) {
        curPos.value = p
        requestFrame()
    }
    const cur = Math.min(n - 1, Math.floor(p))
    if (cur !== currentIdx.value) currentIdx.value = cur
}

// ---------- 跳转 ----------
// 瞬时跳转 + 落点修正：页面很长且分组懒加载会改变高度，落点后标题可能漂移，
// 所以每帧重新读取目标的实时位置，直到连续两帧到位（或超时）。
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

function headerTop(el: HTMLElement, margin: number) {
    return window.scrollY + el.getBoundingClientRect().top - margin
}

const marginCache = new WeakMap<HTMLElement, number>()

function marginOf(el: HTMLElement) {
    let m = marginCache.get(el)
    if (m === undefined) {
        m = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
        marginCache.set(el, m)
    }
    return m
}

function maxScroll() {
    return Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
}

// ---------- 连续日坐标 ↔ 滚动位置 ----------
// 判定线：平时在页眉处（标题的 scroll-margin），某天标题越过判定线即进入该天。
// 页面末尾的标题滚不到页眉，所以在最后 rampLen 的滚动距离里让判定线从页眉逐渐移到视口底部，
// 滚到底时判定线正好到达页面底部，位置 = N（最后一天结束）。
// 以下用"虚拟滚动值" R 表示判定线：R = 判定线所在处的标题对应的滚动目标。

interface Ramp { M: number; st: number; L: number }

function getRamp(margin: number): Ramp {
    const M = maxScroll()
    const L = Math.max(0, window.innerHeight - margin)
    return { M, st: Math.max(0, M - L), L }
}

function toVirtual(s: number, r: Ramp) {
    if (r.M <= r.st) return s
    return s + r.L * Math.min(1, Math.max(0, (s - r.st) / (r.M - r.st)))
}

function fromVirtual(v: number, r: Ramp) {
    if (v <= r.st || r.M <= r.st) return Math.min(r.M, Math.max(0, v))
    const k = r.L / (r.M - r.st)
    return Math.min(r.M, (v + k * r.st) / (1 + k))
}

/**
 * 连续日坐标 → 滚动位置。
 * 折叠后多天共用同一标题，所以按"标题段"插值：段 [a, b) 共用标题 a，
 * 段内位置在标题 a 与下一段标题之间线性分布；第一段从页面顶部算起，最后一段延伸到页面底部。
 */
function posToScroll(p: number): number | null {
    const list = days.value
    const n = list.length
    if (n === 0) return null
    p = Math.min(n, Math.max(0, p))
    const i = Math.min(n - 1, Math.floor(p))
    const el = findHeader(list[i])
    if (!el) return null
    let a = i
    while (a > 0 && findHeader(list[a - 1]) === el) a--
    let b = i + 1
    while (b < n && findHeader(list[b]) === el) b++
    const r = getRamp(marginOf(el))
    const end = r.M + r.L
    const ta = a === 0 ? 0 : headerTop(el, marginOf(el))
    const elB = b < n ? findHeader(list[b]) : null
    const tb = elB ? headerTop(elB, marginOf(elB)) : Math.max(ta, end)
    return fromVirtual(ta + ((p - a) / (b - a)) * (tb - ta), r)
}

/** 滚动位置 → 连续日坐标（posToScroll 的逆） */
function scrollToPos(y: number): number {
    const list = days.value
    const n = list.length
    let prevStart = -1
    let prevTop = 0
    let lastEl: HTMLElement | null = null
    let v = 0
    let r: Ramp | null = null
    for (let i = 0; i < n; i++) {
        const el = findHeader(list[i])
        if (!el || el === lastEl) continue
        lastEl = el
        if (!r) {
            r = getRamp(marginOf(el))
            v = toVirtual(y, r)
        }
        const t = i === 0 ? 0 : headerTop(el, marginOf(el))
        // 并排行里的多个日期标签顶部相同：与折叠后共用标题一样并入前一段（以该行第一天为段首），
        // 避免位置落在行内最后一天，也避免出现零长度的段
        if (prevStart >= 0 && Math.abs(t - prevTop) < 0.5) continue
        if (prevStart < 0) {
            if (v <= t) return i
        } else if (v < t) {
            return prevStart + ((v - prevTop) / (t - prevTop)) * (i - prevStart)
        }
        prevStart = i
        prevTop = t
    }
    if (!r || prevStart < 0) return 0
    const end = r.M + r.L
    if (end <= prevTop) return n
    return prevStart + Math.min(1, (v - prevTop) / (end - prevTop)) * (n - prevStart)
}

/** 立即定位到某天（拖拽擦洗用） */
function jumpNow(idx: number) {
    const ty = posToScroll(idx)
    if (ty !== null) instantScrollTo(ty)
}

/** 瞬时跳转到某天，然后修正落点 */
function startJump(idx: number) {
    settleTo(() => posToScroll(idx))
}

/** 瞬时滚到 target()，之后每帧重新求值修正落点 */
function settleTo(target: () => number | null) {
    cancelJump()
    const first = target()
    if (first === null) return
    instantScrollTo(first)
    let settleStart = 0
    let okFrames = 0

    const step = (now: number) => {
        jumpRaf = 0
        const ty = target()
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

/** 用户自己滚动/按键/点击别处时取消动画 */
function onUserInterrupt(e: Event) {
    if (!jumpRaf) return
    const root = rootRef.value
    if (root && e.target instanceof Node && root.contains(e.target)) return
    cancelJump()
}

// ---------- 指针 → 弧 ----------
const hlHover = ref(false)

interface Loc { arc: 'outer' | 'inner'; f: number; px: number; py: number }

function localPoint(e: { clientX: number; clientY: number }) {
    const r = rootRef.value!.getBoundingClientRect()
    return { px: e.clientX - r.left, py: e.clientY - r.top }
}

/**
 * 指针 → (哪条弧, 该弧上的归一化弧长位置)。
 * 参数角 θ = atan2(dy/ry, dx/rx)（x = cx − rx·cosθ, y = cy + ry·sinθ），再查弧长表。
 * 选弧：比较到两条椭圆的归一化距离 |n−1|（乘各自 rx 折成大致像素），取较近者，即在两弧中间分界。
 */
function locate(px: number, py: number, force?: 'outer' | 'inner'): Loc | null {
    if (!tblO || !tblI) return null
    const dx = tblO.cx - px
    const dy = py - H.value / 2
    let arc: 'outer' | 'inner' = 'outer'
    if (force) arc = force
    else if (prog > 0.5) {
        const no = Math.hypot(dx / tblO.rx, dy / tblO.ry)
        const ni = Math.hypot(dx / tblI.rx, dy / tblI.ry)
        arc = Math.abs(no - 1) * tblO.rx <= Math.abs(ni - 1) * tblI.rx ? 'outer' : 'inner'
    }
    const t = arc === 'outer' ? tblO : tblI
    // 圆心可在屏幕外：按 Rx/Ry 归一化后求参数角，再夹到弧的范围
    const th = Math.min(t.T, Math.max(-t.T, Math.atan2(dy / t.ry, dx / t.rx)))
    const f = Math.min(1, Math.max(0, lenAt(t, th) / t.L))
    return { arc, f, px, py }
}

/** 弧上位置 → 日索引 */
function idxOf(loc: Loc): number {
    const n = N.value
    const pos = loc.arc === 'outer' ? loc.f * n : ws + loc.f * (we - ws)
    return Math.min(n - 1, Math.max(0, Math.floor(pos)))
}

/** 外弧上位置 → 连续日坐标 */
const outerPos = (f: number) => f * N.value

function handleAt(px: number, py: number): 'start' | 'end' | null {
    if (prog < 0.5) return null
    if (Math.hypot(px - handleS.x, py - handleS.y) <= HANDLE_HIT) return 'start'
    if (Math.hypot(px - handleE.x, py - handleE.y) <= HANDLE_HIT) return 'end'
    return null
}

function setHover(loc: Loc) {
    hoverArc.value = loc.arc
    hoverF.value = loc.f
    hoverIdx.value = idxOf(loc)
    hoverPx.value = loc.px
    hoverPy.value = loc.py
}

// ---------- 指针交互 ----------
type DragMode = 'pan' | 'follow' | 'handle' | 'scrub'
let dragMode: DragMode = 'follow'
let handleSide: 'start' | 'end' = 'start'
let pressX = 0
let pressY = 0
let moved = false
let scrubRaf = 0
let pendingIdx = -1
// 外弧拖拽带动页面：按下处的外弧日坐标、拖拽开始时页面的日坐标（-1 = 未开始）、待滚到的日坐标
let pressPos = 0
let pageFrom = -1
let pendingPos = 0

/**
 * 以页面位置为准移动窗口：窗口居中于 p，在两端被夹住。
 * 所以靠近两端时当前位置在窗口内滑向端点，页面与窗口同时触顶/触底。
 */
function windowAtPage(p: number) {
    centerWindow(p, weT - wsT, { manual: true })
}

/** 外弧拖拽：页面滚到连续日坐标 p（每帧最多一次） */
function schedulePageScroll(p: number) {
    pendingPos = Math.min(N.value, Math.max(0, p))
    if (scrubRaf) return
    scrubRaf = requestAnimationFrame(() => {
        scrubRaf = 0
        const y = posToScroll(pendingPos)
        if (y !== null) instantScrollTo(y)
    })
}

function onEnter() {
    expanded.value = true
    readCssLens()
    requestFrame()
}

/** 收起并恢复默认窗口（拖拽进行中不处理，松手后再判断） */
function collapse() {
    expanded.value = false
    hoverArc.value = null
    hlHover.value = false
    resetWindow()
    requestFrame()
}

function onLeave() {
    if (dragging.value) return
    collapse()
}

function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 || N.value === 0) return
    const { px, py } = localPoint(e)
    const loc = locate(px, py)
    if (!loc) return
    pressX = e.clientX
    pressY = e.clientY
    moved = false
    pageFrom = -1
    pressPos = outerPos(loc.f)
    if (loc.arc === 'inner') {
        dragMode = 'scrub'
    } else {
        const hs = handleAt(px, py)
        const pos = outerPos(loc.f)
        if (hs) { dragMode = 'handle'; handleSide = hs }
        else if (pos >= wsT && pos <= weT) dragMode = 'pan'
        else dragMode = 'follow'
    }
    rootRef.value!.setPointerCapture(e.pointerId)
    dragging.value = true
    suspendUntil = performance.now() + FOLLOW_SUSPEND_MS
    setHover(loc)
    requestFrame()
}

function onPointerMove(e: PointerEvent) {
    if (N.value === 0) return
    const { px, py } = localPoint(e)

    if (!dragging.value) {
        const loc = locate(px, py)
        if (!loc) return
        setHover(loc)
        // 手柄/高亮段上的光标与手柄显示
        let cur = 'pointer'
        let onHl = false
        if (loc.arc === 'outer' && prog > 0.5) {
            const pos = outerPos(loc.f)
            onHl = pos >= wsT && pos <= weT
            if (handleAt(px, py)) cur = 'ns-resize'
            else if (onHl) cur = 'grab'
        }
        cursorStyle.value = cur
        hlHover.value = onHl || cur === 'ns-resize'
        requestFrame()
        return
    }

    if (!moved && Math.hypot(e.clientX - pressX, e.clientY - pressY) > DRAG_THRESHOLD) moved = true
    const force = dragMode === 'scrub' ? 'inner' : 'outer'
    const loc = locate(px, py, force)
    if (!loc) return
    setHover(loc)
    if (moved) {
        if (dragMode === 'scrub') {
            pendingIdx = idxOf(loc)
            if (!scrubRaf) {
                scrubRaf = requestAnimationFrame(() => {
                    scrubRaf = 0
                    jumpNow(pendingIdx)
                })
            }
        } else {
            const pos = outerPos(loc.f)
            const n = N.value
            if ((dragMode === 'pan' || dragMode === 'follow') && pageFrom < 0) {
                cancelJump()
                pageFrom = scrollToPos(window.scrollY)
            }
            if (dragMode === 'pan') {
                // 拖高亮段：页面随指针相对移动（起拖不跳），窗口跟随页面位置
                const p = Math.min(n, Math.max(0, pageFrom + pos - pressPos))
                windowAtPage(p)
                schedulePageScroll(p)
            } else if (dragMode === 'follow') {
                // 在高亮段外按下拖动：页面直接跟到指针处
                centerWindow(pos, weT - wsT, { manual: true })
                schedulePageScroll(pos)
            } else if (handleSide === 'start') {
                const s = Math.min(Math.max(0, weT - n, pos), weT - minWin())
                setWindow(s, weT, { manual: true, exact: true })
            } else {
                const e2 = Math.max(Math.min(n, wsT + n, pos), wsT + minWin())
                setWindow(wsT, e2, { manual: true, exact: true })
            }
        }
    }
    requestFrame()
}

function onPointerUp(e: PointerEvent) {
    if (!dragging.value) return
    const root = rootRef.value!
    if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId)
    dragging.value = false
    const { px, py } = localPoint(e)

    if (dragMode === 'scrub') {
        if (!moved) {
            const loc = locate(px, py, 'inner')
            if (loc) startJump(idxOf(loc))
        } else if (pendingIdx >= 0) {
            // 擦洗结束后做一次落点修正
            if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = 0; jumpNow(pendingIdx) }
            startJump(pendingIdx)
        }
    } else if (moved && pageFrom >= 0) {
        // 外弧拖拽结束：停在当前连续位置，修正懒加载导致的漂移
        if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = 0 }
        const p = pendingPos
        settleTo(() => posToScroll(p))
    } else if (!moved && dragMode !== 'handle') {
        // 点击外弧：窗口居中到该日，并让页面跳转到该处（同点击内弧）
        const loc = locate(px, py, 'outer')
        if (loc) {
            const idx = idxOf(loc)
            centerWindow(idx + 0.5, weT - wsT, { animate: true, manual: true })
            startJump(idx)
        }
    }

    // 拖拽在拱形面板之外结束：视为已离开
    if (tblO) {
        const dx = tblO.cx - px
        const dy = py - H.value / 2
        const inside = Math.hypot(dx / (tblO.rx + labelRoom), dy / (tblO.ry + EDGE_MARGIN)) <= 1
        if (!inside) collapse()
    }
    requestFrame()
}

function onPointerCancel(e: PointerEvent) {
    const root = rootRef.value!
    if (root.hasPointerCapture(e.pointerId)) root.releasePointerCapture(e.pointerId)
    dragging.value = false
    if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = 0 }
    requestFrame()
}

// 滚轮带动页面：累计中的目标日坐标（-1 = 未在滚动），停止滚动后做落点修正
let wheelPos = -1
let wheelTimer: ReturnType<typeof setTimeout> | null = null
const WHEEL_SETTLE_MS = 150

function endWheel() {
    if (wheelTimer) { clearTimeout(wheelTimer); wheelTimer = null }
    if (wheelPos < 0) return
    if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = 0 }
    const p = wheelPos
    wheelPos = -1
    settleTo(() => posToScroll(p))
}

/** 滚轮：平移窗口并带动页面；Ctrl+滚轮（含触控板捏合）缩放窗口。须为非 passive 监听以便 preventDefault */
function onWheel(e: WheelEvent) {
    if (N.value === 0) return
    e.preventDefault()
    let dy = e.deltaY
    if (e.deltaMode === 1) dy *= 33
    else if (e.deltaMode === 2) dy *= 100
    const notches = Math.max(-4, Math.min(4, dy / 100))
    const size = weT - wsT
    if (e.ctrlKey) {
        // 向下 = 窗口变大（范围更广）。以当前位置为锚点缩放，当前位置始终留在窗口内；
        // 当前位置不在窗口内（拖动手柄后）时以窗口中心为锚点
        const ns = Math.min(N.value, Math.max(minWin(), size * Math.pow(CTRL_ZOOM, notches)))
        const cur = wheelPos >= 0 ? wheelPos : curPos.value
        const inWin = cur >= wsT && cur <= weT
        const a = inWin ? cur : (wsT + weT) / 2
        const f = inWin ? (a - wsT) / size : 0.5
        setWindow(a - f * ns, a + (1 - f) * ns, { manual: true })
    } else {
        // 向下 = 向显示顺序靠后，页面移动窗口大小的一定比例，窗口跟随页面位置
        const d = notches * WHEEL_PAN * size
        if (wheelPos < 0) {
            cancelJump()
            wheelPos = scrollToPos(window.scrollY)
        }
        wheelPos = Math.min(N.value, Math.max(0, wheelPos + d))
        windowAtPage(wheelPos)
        schedulePageScroll(wheelPos)
        if (wheelTimer) clearTimeout(wheelTimer)
        wheelTimer = setTimeout(endWheel, WHEEL_SETTLE_MS)
    }
}

// ---------- 生命周期 ----------
let ro: ResizeObserver | null = null

function onResize() {
    readMode()
    recomputeDefaultWin()
    scheduleUpdate()
    requestFrame()
}

onMounted(() => {
    const root = rootRef.value!
    readCssLens()
    readMode()
    H.value = root.clientHeight
    ro = new ResizeObserver(entries => {
        const h = entries[0]?.contentRect.height ?? 0
        if (h !== H.value) H.value = h
        scheduleUpdate()
    })
    ro.observe(root)
    root.addEventListener('wheel', onWheel, { passive: false })
    root.addEventListener('pointerdown', onPointerDown)
    root.addEventListener('pointermove', onPointerMove)
    root.addEventListener('pointerup', onPointerUp)
    root.addEventListener('pointercancel', onPointerCancel)
    root.addEventListener('pointerenter', onEnter)
    root.addEventListener('pointerleave', onLeave)
    window.addEventListener('resize', onResize)
    // capture 以兼容任意滚动容器
    window.addEventListener('scroll', scheduleUpdate, { passive: true, capture: true })
    window.addEventListener('click', scheduleUpdate, true)
    window.addEventListener('wheel', onUserInterrupt, { passive: true })
    window.addEventListener('touchstart', onUserInterrupt, { passive: true })
    window.addEventListener('keydown', onUserInterrupt)
    window.addEventListener('pointerdown', onUserInterrupt, true)
    recomputeDefaultWin()
    if (N.value > 0) centerWindow(curPos.value, defaultWin)
    requestFrame()
    nextTick(updateCurrent)
})

onBeforeUnmount(() => {
    ro?.disconnect()
    const root = rootRef.value
    if (root) {
        root.removeEventListener('wheel', onWheel)
        root.removeEventListener('pointerdown', onPointerDown)
        root.removeEventListener('pointermove', onPointerMove)
        root.removeEventListener('pointerup', onPointerUp)
        root.removeEventListener('pointercancel', onPointerCancel)
        root.removeEventListener('pointerenter', onEnter)
        root.removeEventListener('pointerleave', onLeave)
    }
    window.removeEventListener('resize', onResize)
    window.removeEventListener('scroll', scheduleUpdate, true)
    window.removeEventListener('click', scheduleUpdate, true)
    window.removeEventListener('wheel', onUserInterrupt)
    window.removeEventListener('touchstart', onUserInterrupt)
    window.removeEventListener('keydown', onUserInterrupt)
    window.removeEventListener('pointerdown', onUserInterrupt, true)
    cancelJump()
    if (frameRaf) cancelAnimationFrame(frameRaf)
    if (scrollRaf) cancelAnimationFrame(scrollRaf)
    if (wheelTimer) clearTimeout(wheelTimer)
    if (scrubRaf) cancelAnimationFrame(scrubRaf)
})
</script>

<style scoped>
.tl-nav {
    /* 刻度长度与标签间距：集中在此处，可自行修改 */
    --tl-year-tick: 12px;
    --tl-month-tick: 8px;
    --tl-day-tick: 4px;
    --tl-label-gap: 6px;

    position: fixed;
    right: var(--scroll-lock-w, 0px); /* 查看器锁定滚动期间让出滚动条的宽度，见 useScrollLock */
    top: 84px;
    bottom: 24px;
    z-index: 100;
    pointer-events: none;
    user-select: none;
}

/* 展开后的拱形面板：同时是展开态的交互面（clip-path 同样裁剪命中区域） */
.tl-panel {
    position: absolute;
    inset: 0;
    background: var(--g-panel, color-mix(in oklab, var(--ui-bg-elevated), transparent 20%));
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    pointer-events: none;
    touch-action: none;
}

.tl-nav.expanded .tl-panel {
    pointer-events: auto;
}

.tl-svg {
    position: absolute;
    inset: 0;
    overflow: visible;
    pointer-events: none;
}

/* 收起态命中带：只有外弧附近可交互，不遮挡照片点击 */
.tl-band {
    fill: none;
    stroke: transparent;
    stroke-width: 24px;
    pointer-events: stroke;
    cursor: pointer;
    touch-action: none;
}

.tl-nav.expanded .tl-band {
    pointer-events: none;
}

.tl-arc {
    fill: none;
    stroke: var(--g-text-muted, #888);
    stroke-width: 1px;
}

.tl-arc.outer {
    opacity: 0.4;
}

.tl-arc.inner {
    opacity: 0.55;
}

/* 窗口高亮段 */
.tl-hl {
    fill: none;
    stroke: var(--g-accent, #a8812a);
    stroke-linecap: round;
}

.tl-conn {
    stroke: var(--g-accent, #a8812a);
    stroke-width: 1px;
    stroke-dasharray: 3 3;
    opacity: 0.6;
}

.tl-handle {
    fill: var(--g-panel-solid, #fff);
    stroke: var(--g-accent, #a8812a);
    stroke-width: 2px;
}

.tl-dot {
    fill: var(--g-accent, #a8812a);
    stroke: var(--g-panel-solid, #fff);
    stroke-width: 1.5px;
}

.tl-dot.small {
    stroke-width: 1px;
}

.tl-hover {
    stroke: var(--g-accent, #a8812a);
    stroke-width: 2px;
    stroke-linecap: round;
}

/* 刻度 */
.tl-tk {
    stroke-width: 1px;
    stroke: var(--g-text-muted, #888);
}

.tl-tk.tk-year {
    stroke: var(--g-accent, #a8812a);
    stroke-width: 1.5px;
    opacity: 0.9;
}

.tl-tk.tk-month {
    stroke: var(--g-month, #4f6680);
    opacity: 0.85;
}

.tl-tk.tk-day {
    opacity: 0.5;
}

/* 标签：始终水平 */
.tl-lab {
    font-family: var(--font-kaiti);
    dominant-baseline: central;
    pointer-events: none;
}

.tl-lab.lab-year {
    fill: var(--g-accent, #a8812a);
    font-weight: 600;
    font-size: 12px;
}

.tl-lab.lab-month {
    fill: var(--g-month, #4f6680);
    font-weight: 600;
    font-size: 12px;
}

.tl-lab.lab-day {
    fill: var(--g-text-muted, #888);
    font-size: 11px;
}

/* 悬停气泡 */
.tl-bubble {
    position: absolute;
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

/* 低动效：面板无模糊、背景更不透明，不做发光 */
:global(html[data-motion='low'] .tl-panel) {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    background: var(--g-panel-solid, var(--ui-bg-elevated)) !important;
}
</style>
