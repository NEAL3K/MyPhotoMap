import { ref, computed, watch, onUnmounted, type Ref } from 'vue'

// 查看器的缩放 / 平移：状态为缩放比 k（1 = 适应画框）与平移 tx、ty（相对画框左上角，CSS px）。
// 变换写作 translate(t) scale(k)，图上一点 p 映射到 t + k·p，
// k 与 t 用同一比例插值时各点沿直线移动。

const MIN_SCALE = 1
const EPS = 1e-3
// 缩放用「临界阻尼」二阶平滑：在对数倍数 ln k 上逼近目标，速度连续、不过冲。
// 一阶指数逼近每来一个滚轮刻度速度就跳一下，刻度间隔 100–250 ms 时缩放速度在最快和最慢之间忽快忽慢（模拟：4–26 倍），看起来一格一格
const ZOOM_TAU_MS = 60
const EASE_MS = 80 // 平移量单独在动（倍数已到位）时的一阶逼近
const WHEEL_STEP = 0.0015
const WHEEL_STEP_CTRL = 0.01
export const DRAG_THRESHOLD = 4
const VELOCITY_WINDOW_MS = 80
const INERTIA_START = 0.3
const INERTIA_STOP = 0.02
const INERTIA_DECAY_MS = 140

interface View {
    k: number
    tx: number
    ty: number
}

interface Options {
    stageRef: Ref<HTMLElement | null>
    frameRef: Ref<HTMLElement | null>
    isLow: Ref<boolean>
    // 传入画框宽度（px），返回最大缩放比
    maxScale: (frameWidth: number) => number
    // 开始缩放之前调用
    beforeZoom?: () => void
}

export function usePanZoom(opts: Options) {
    const { stageRef, frameRef, isLow } = opts

    const current: View = { k: 1, tx: 0, ty: 0 }
    const target: View = { k: 1, tx: 0, ty: 0 }

    // 响应式镜像，用于渲染
    const view = ref<View>({ k: 1, tx: 0, ty: 0 })
    const targetK = ref(1)
    // 目标视图（手势或动画要到达的位置）：瓦片层用它提前知道视口要停在哪里，不必等动画走完
    const targetView = ref<View>({ k: 1, tx: 0, ty: 0 })
    const isDragging = ref(false)
    // 视图正在动（缩放动画、拖动、惯性）：瓦片层据此推迟重排，动完再补
    const isMoving = ref(false)
    // 最近一次是否为"放大到对焦点"，滚轮 / 拖动 / 还原后为 false
    const focusView = ref(false)

    const isZoomed = computed(() => targetK.value > 1)
    // 当前（动画中的）缩放比，相对适应画框
    const scale = computed(() => view.value.k)
    const transformStyle = computed(() => {
        const v = view.value
        if (v.k === 1 && v.tx === 0 && v.ty === 0) return { transformOrigin: '0 0' }
        return {
            transformOrigin: '0 0',
            transform: `translate(${v.tx}px, ${v.ty}px) scale(${v.k})`,
        }
    })

    function publish() {
        view.value = { k: current.k, tx: current.tx, ty: current.ty }
        targetK.value = target.k
        const tv = targetView.value
        if (tv.k !== target.k || tv.tx !== target.tx || tv.ty !== target.ty) targetView.value = { k: target.k, tx: target.tx, ty: target.ty }
    }

    // ---- 几何 ----
    function frameSize() {
        const el = frameRef.value
        return { W: el?.offsetWidth ?? 0, H: el?.offsetHeight ?? 0 }
    }

    // 舞台相对画框左上角的范围
    function stageBox() {
        const s = stageRef.value
        const f = frameRef.value
        if (!s || !f) return null
        const sr = s.getBoundingClientRect()
        const fr = f.getBoundingClientRect()
        return { x0: sr.left - fr.left, x1: sr.right - fr.left, y0: sr.top - fr.top, y1: sr.bottom - fr.top }
    }

    function axisClamp(t: number, size: number, s0: number, s1: number) {
        const lo = Math.min(s0, s1 - size)
        const hi = Math.max(s0, s1 - size)
        return Math.min(Math.max(t, lo), hi)
    }

    function clampView(v: View): View {
        const { W, H } = frameSize()
        const box = stageBox()
        if (v.k <= MIN_SCALE + EPS || !box) return { k: 1, tx: 0, ty: 0 }
        const max = opts.maxScale(W)
        const k = Math.min(Math.max(v.k, MIN_SCALE), max)
        return {
            k,
            tx: axisClamp(v.tx, k * W, box.x0, box.x1),
            ty: axisClamp(v.ty, k * H, box.y0, box.y1),
        }
    }

    function setView(dst: View, src: View) {
        dst.k = src.k
        dst.tx = src.tx
        dst.ty = src.ty
    }

    // ---- 动画循环 ----
    let raf = 0
    let lastTs = 0
    // ln k 方向的速度（1/ms），二阶平滑用；手势直接设定视图或动画停下时归零
    let zoomVel = 0

    function syncMoving() {
        const m = !!(raf || inertiaRaf || isDragging.value)
        if (isMoving.value !== m) isMoving.value = m
    }

    function stopLoop() {
        if (raf) cancelAnimationFrame(raf)
        raf = 0
        zoomVel = 0
        syncMoving()
    }

    function tick(ts: number) {
        const dt = Math.min(ts - lastTs, 50)
        lastTs = ts
        const dLnK = Math.log(target.k / current.k)
        // 倍数还在动：k 走二阶平滑，平移按「倍数走完的比例」同步，这样图上每一点沿直线移动，指针下的点保持不动
        // （与 k 用同一比例线性插值 tx、ty 等价；倍数已非常接近目标时改用一阶逼近）
        if (Math.abs(dLnK) > 5e-4 || Math.abs(zoomVel) > 1e-6) {
            const w = 1 / ZOOM_TAU_MS
            const e0 = -dLnK // ln k - ln target
            const a = zoomVel + w * e0
            const decay = Math.exp(-w * dt)
            const e = (e0 + a * dt) * decay
            zoomVel = (zoomVel - w * a * dt) * decay
            const kNew = target.k * Math.exp(e)
            const remain = current.k - target.k
            // 平移量始终跟着倍数按同一比例走完，一直到倍数几乎不剩：
            // 以前倍数剩不到 1% 就改用另一条一阶曲线收尾，它比倍数的二阶尾巴收敛得快，两者不同步，
            // 停下那一刻指针下的点会往运动方向多走 1–3 px 再弹回来（放大往右下、缩小往左上）
            if (Math.abs(remain) > current.k * 1e-7) {
                const q = Math.max(-2, Math.min(2, (current.k - kNew) / remain))
                current.tx += (target.tx - current.tx) * q
                current.ty += (target.ty - current.ty) * q
            } else {
                const f = 1 - Math.exp(-dt / EASE_MS)
                current.tx += (target.tx - current.tx) * f
                current.ty += (target.ty - current.ty) * f
            }
            current.k = kNew
        } else {
            const f = 1 - Math.exp(-dt / EASE_MS)
            current.k += (target.k - current.k) * f
            current.tx += (target.tx - current.tx) * f
            current.ty += (target.ty - current.ty) * f
        }
        if (
            Math.abs(target.k - current.k) < 0.002 * target.k &&
            Math.abs(zoomVel) < 5e-5 &&
            Math.abs(target.tx - current.tx) < 0.1 &&
            Math.abs(target.ty - current.ty) < 0.1
        ) {
            setView(current, target)
            zoomVel = 0
            raf = 0
        } else {
            raf = requestAnimationFrame(tick)
        }
        publish()
        syncMoving()
    }

    function animateTo(v: View) {
        cancelInertia()
        setView(target, clampView(v))
        if (isLow.value) {
            stopLoop()
            setView(current, target)
            publish()
            return
        }
        publish()
        if (!raf) {
            lastTs = performance.now()
            raf = requestAnimationFrame(tick)
        }
        syncMoving()
    }

    function applyInstant(v: View) {
        stopLoop()
        const c = clampView(v)
        setView(target, c)
        setView(current, c)
        publish()
    }

    // ---- 对外操作 ----
    function reset(animated = true) {
        focusView.value = false
        if (animated) {
            opts.beforeZoom?.()
            animateTo({ k: 1, tx: 0, ty: 0 })
        }
        else {
            cancelInertia()
            applyInstant({ k: 1, tx: 0, ty: 0 })
        }
    }

    // 放大到归一化区域：左上角 (L, T)，边长为整图的 s 倍
    function zoomToRegion(L: number, T: number, s: number) {
        opts.beforeZoom?.()
        const { W, H } = frameSize()
        const k = 1 / s
        focusView.value = true
        animateTo({ k, tx: -L * W * k, ty: -T * H * k })
    }

    // ---- 滚轮缩放 ----
    function onWheel(e: WheelEvent) {
        e.preventDefault()
        const s = stageRef.value
        if (!frameRef.value || !s) return
        cancelInertia()
        let dy = e.deltaY
        if (e.deltaMode === 1) dy *= 16
        else if (e.deltaMode === 2) dy *= s.clientHeight
        const factor = Math.exp(-dy * (e.ctrlKey ? WHEEL_STEP_CTRL : WHEEL_STEP))
        zoomAt(target.k * factor, e.clientX, e.clientY)
    }

    // 缩放到 k，并保持指针（视口坐标）下的那一点不动
    function zoomAt(k: number, clientX: number, clientY: number) {
        const f = frameRef.value
        if (!f) return
        opts.beforeZoom?.()
        const k2 = Math.min(Math.max(k, MIN_SCALE), opts.maxScale(f.offsetWidth))
        const fr = f.getBoundingClientRect()
        const cx = clientX - fr.left
        const cy = clientY - fr.top
        const px = (cx - target.tx) / target.k
        const py = (cy - target.ty) / target.k
        focusView.value = false
        animateTo({ k: k2, tx: cx - k2 * px, ty: cy - k2 * py })
    }

    // ---- 拖动平移 ----
    let pointerId = -1
    let startX = 0
    let startY = 0
    let lastX = 0
    let lastY = 0
    let moved = false
    let swallowClick = false
    let samples: Array<{ t: number; x: number; y: number }> = []

    function onPointerDown(e: PointerEvent) {
        if (e.button !== 0 || target.k <= 1) return
        if ((e.target as Element | null)?.closest('button')) return
        cancelInertia()
        stopLoop()
        setView(current, target)
        pointerId = e.pointerId
        startX = lastX = e.clientX
        startY = lastY = e.clientY
        moved = false
        samples = [{ t: performance.now(), x: e.clientX, y: e.clientY }]
    }

    function onPointerMove(e: PointerEvent) {
        if (e.pointerId !== pointerId) return
        if (!moved) {
            if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD) return
            moved = true
            isDragging.value = true
            syncMoving()
            focusView.value = false
            // 确认是拖动后才捕获指针：按下即捕获会让单击的 click 落到 .stage 上，误触空白处的操作
            try {
                stageRef.value?.setPointerCapture(e.pointerId)
            } catch {
                // 忽略
            }
        }
        const now = performance.now()
        const dx = e.clientX - lastX
        const dy = e.clientY - lastY
        lastX = e.clientX
        lastY = e.clientY
        samples.push({ t: now, x: e.clientX, y: e.clientY })
        while (samples.length > 2 && now - samples[0].t > VELOCITY_WINDOW_MS) samples.shift()
        const c = clampView({ k: target.k, tx: target.tx + dx, ty: target.ty + dy })
        setView(target, c)
        setView(current, c)
        publish()
    }

    function onPointerUp(e: PointerEvent) {
        if (e.pointerId !== pointerId) return
        pointerId = -1
        try {
            stageRef.value?.releasePointerCapture(e.pointerId)
        } catch {
            // 忽略
        }
        if (!moved) return
        isDragging.value = false
        syncMoving()
        swallowClick = true
        setTimeout(() => { swallowClick = false }, 50)
        if (isLow.value || e.type === 'pointercancel') return
        const now = performance.now()
        const first = samples[0]
        const last = samples[samples.length - 1]
        const span = last.t - first.t
        if (span <= 0 || now - last.t > VELOCITY_WINDOW_MS) return
        const vx = (last.x - first.x) / span
        const vy = (last.y - first.y) / span
        if (Math.hypot(vx, vy) > INERTIA_START) startInertia(vx, vy)
    }

    // 拖动结束后的点击不应触发 .stage 的"点空白关闭"
    function onClickCapture(e: MouseEvent) {
        if (!swallowClick) return
        swallowClick = false
        e.stopPropagation()
    }

    // ---- 惯性 ----
    let inertiaRaf = 0

    function cancelInertia() {
        if (inertiaRaf) cancelAnimationFrame(inertiaRaf)
        inertiaRaf = 0
        syncMoving()
    }

    function startInertia(vx: number, vy: number) {
        let last = performance.now()
        const step = (ts: number) => {
            const dt = Math.min(ts - last, 50)
            last = ts
            const wantX = target.tx + vx * dt
            const wantY = target.ty + vy * dt
            const c = clampView({ k: target.k, tx: wantX, ty: wantY })
            if (c.tx !== wantX) vx = 0
            if (c.ty !== wantY) vy = 0
            setView(target, c)
            setView(current, c)
            publish()
            const decay = Math.exp(-dt / INERTIA_DECAY_MS)
            vx *= decay
            vy *= decay
            inertiaRaf = Math.hypot(vx, vy) < INERTIA_STOP ? 0 : requestAnimationFrame(step)
            syncMoving()
        }
        inertiaRaf = requestAnimationFrame(step)
        syncMoving()
    }

    // ---- 画框尺寸变化：按比例缩放平移量 ----
    let ro: ResizeObserver | null = null
    let oldW = 0
    let oldH = 0
    // 画框宽度的响应式副本，供外部按原图像素换算百分比
    const frameWidth = ref(0)

    function onFrameResize() {
        const { W, H } = frameSize()
        frameWidth.value = W
        if (oldW > 0 && oldH > 0 && W > 0 && H > 0 && (W !== oldW || H !== oldH)) {
            const rx = W / oldW
            const ry = H / oldH
            applyInstant({ k: target.k, tx: target.tx * rx, ty: target.ty * ry })
        }
        if (W > 0 && H > 0) {
            oldW = W
            oldH = H
        }
    }

    /** 舞台大小要变之前调用，返回的函数在变完以后调用：放大着的照片留在屏幕上原来的位置，大小也不变 */
    function holdOnScreen() {
        const before = frameRef.value?.getBoundingClientRect()
        cancelInertia()
        return () => {
            const after = frameRef.value?.getBoundingClientRect()
            if (!before?.width || !after?.width) return
            const wasFocus = focusView.value
            applyInstant({
                k: target.k * before.width / after.width,
                tx: target.tx + before.left - after.left,
                ty: target.ty + before.top - after.top,
            })
            focusView.value = wasFocus
            // 画框尺寸已经在这里算过，不再按比例缩放一次
            const { W, H } = frameSize()
            oldW = W
            oldH = H
            frameWidth.value = W
        }
    }

    /** 画框还在做位移动画时开始缩放：停掉动画，从屏幕上看到的位置和大小接着动 */
    function takeOver(cancel: () => void) {
        const seen = frameRef.value?.getBoundingClientRect()
        cancel()
        const rest = frameRef.value?.getBoundingClientRect()
        if (!seen?.width || !rest?.width) return
        const s = seen.width / rest.width
        setView(current, { k: current.k * s, tx: seen.left - rest.left + current.tx * s, ty: seen.top - rest.top + current.ty * s })
        publish()
    }

    // ---- 元素出现 / 消失时挂载与卸载监听 ----
    function detach(stage: HTMLElement | null, frame: HTMLElement | null) {
        if (stage) {
            stage.removeEventListener('wheel', onWheel)
            stage.removeEventListener('pointerdown', onPointerDown)
            stage.removeEventListener('pointermove', onPointerMove)
            stage.removeEventListener('pointerup', onPointerUp)
            stage.removeEventListener('pointercancel', onPointerUp)
            stage.removeEventListener('click', onClickCapture, true)
        }
        if (frame) {
            ro?.disconnect()
            ro = null
        }
    }

    watch(
        [stageRef, frameRef],
        ([stage, frame], [oldStage, oldFrame]) => {
            if (stage !== oldStage) {
                detach(oldStage ?? null, null)
                if (stage) {
                    stage.addEventListener('wheel', onWheel, { passive: false })
                    stage.addEventListener('pointerdown', onPointerDown)
                    stage.addEventListener('pointermove', onPointerMove)
                    stage.addEventListener('pointerup', onPointerUp)
                    stage.addEventListener('pointercancel', onPointerUp)
                    stage.addEventListener('click', onClickCapture, true)
                }
            }
            if (frame !== oldFrame) {
                detach(null, oldFrame ?? null)
                if (frame) {
                    oldW = frame.offsetWidth
                    oldH = frame.offsetHeight
                    frameWidth.value = oldW
                    ro = new ResizeObserver(onFrameResize)
                    ro.observe(frame)
                }
            }
        },
        { flush: 'post', immediate: true },
    )

    onUnmounted(() => {
        detach(stageRef.value, frameRef.value)
        stopLoop()
        cancelInertia()
    })

    return {
        view,
        transformStyle,
        isZoomed,
        isDragging,
        isMoving,
        focusView,
        scale,
        targetView,
        frameWidth,
        zoomAt,
        zoomToRegion,
        holdOnScreen,
        takeOver,
        reset,
    }
}
