import { ref, shallowRef, watch, onUnmounted, type Ref } from 'vue'

// 查看器放大时的瓦片层。
//
// 放大到比屏幕尺寸预览更清晰时，浏览器不再整张加载几十 MB 的原图（Chrome 解码、上传显存要零点几到一秒，期间滚轮和拖动都没反应），
// 而是向服务器按视口请求 512×512 的小块。服务器把原图完整解码一次留在内存里，每块从内存整图裁出来（几毫秒）。
//
// 本文件管：
// - 算出视口现在盖住原图的哪些块、该用哪个级别（缩小 1/2^level）
// - 请求它们（限制并发，视图变化时防抖，滚走的块取消）、缓存、淘汰
// - 给出要显示的块列表，位置用占画框的小数比例（transform）表示：瓦片放在随画面一起缩放的 zoom-layer 里，
//   拖动和缩放时它们跟着 CSS 变换整体移动，不需要每帧重算；空缺的地方由下面放大的预览顶着，块到了再补
//
// 与服务器 services/tiles.ts 的约定：块边长 512 个输出像素，级别 L 的一块覆盖原图 512·2^L 个像素，
// 右边和下边多取一个输出像素与邻块重叠（拼起来没有缝）。tileRect 与服务器的 tileGeometry 必须一致。

const TILE_SIZE = 512
const MAX_CONCURRENT = 6 // 同时在飞的瓦片请求（浏览器对同一来源本来也只放行 6 个）
const MAX_WANTED = 60 // 一次最多要这么多块
const MAX_CACHED = 160 // 内存里最多留这么多块（每块约 100–300KB，显示时解码约 1MB）
const MARGIN_TILES = 0.4 // 视口外再多要这么多块宽，拖动时边上不容易露出空白
const RENDER_MARGIN_TILES = 1.5 // 缓存里离视口不超过这么远的才放进页面，其余只留在内存里，不占显存
const DEBOUNCE_MS = 70 // 视图停下这么久才请求
const MAX_WAIT_MS = 250 // 持续拖动时，至少每隔这么久请求一次
const ZOOM_MAX_WAIT_MS = 1200 // 缩放中几乎不请求（等手势停顿再说）：中途换瓦片会让缩放一顿一顿，最多隔这么久才请求一次
const ADD_PER_FRAME = 3 // 视图在动时，每帧最多往页面里加这么多块（每块首次画出要上传约 1MB 纹理），其余下一帧再加
const MAX_ERRORS = 3 // 连续失败这么多次就放弃瓦片，让查看器退回加载原图

export interface TileView {
    k: number
    tx: number
    ty: number
}

export interface TileInfo {
    width: number
    height: number
    tileSize: number
    maxLevel: number
}

export interface TileItem {
    key: string
    src: string
    // 用变换摆放：位置、大小都是画框的小数比例，浏览器不会把它们取整到像素
    style: { transform: string }
}

interface Tile {
    key: string
    level: number
    x: number
    y: number
    src: string
    style: TileItem['style']
    // 覆盖的原图区域（原图像素）
    rect: { left: number; top: number; right: number; bottom: number }
    lastUsed: number
}

interface Options {
    photoId: Ref<string | null | undefined>
    // 用同名 RAW 的自带预览图，不用 JPG；改变前后由调用方 reset
    raw: Ref<boolean>
    stageRef: Ref<HTMLElement | null>
    frameRef: Ref<HTMLElement | null>
    // 视图的目标值（手势或动画要到达的位置）：用它而不是逐帧的当前值，动画还没走完就能开始请求
    target: Ref<TileView>
    frameWidth: Ref<number>
    dpr: Ref<number>
    // 视图正在动（缩放动画、拖动、惯性）
    moving: Ref<boolean>
}

export const tileRect = (info: { width: number; height: number }, level: number, x: number, y: number) => {
    const step = 2 ** level
    const span = TILE_SIZE * step
    const left = x * span
    const top = y * span
    if (left >= info.width || top >= info.height) return null
    return { left, top, srcW: Math.min(span + step, info.width - left), srcH: Math.min(span + step, info.height - top) }
}

export function useTileLayer(opts: Options) {
    // 当前照片的整图尺寸（服务器解码好之后才有）
    const info = ref<TileInfo | null>(null)
    // 瓦片不可用（服务器解码失败、图太大、连续请求失败）：调用方退回加载原图
    const failed = ref(false)
    // 页面上要显示的块
    const tiles = shallowRef<TileItem[]>([])

    let active = false
    let session = 0 // 换张 / 重置时加一，丢弃旧会话里还没回来的结果
    let boundUrl: string | null = null // 同上，释放时用的地址
    let boundPhoto: string | null = null // 已经向服务器要过整图（需要在结束时释放）的照片
    let preparing: Promise<TileInfo | null> | null = null
    let errors = 0
    const cache = new Map<string, Tile>()
    const inflight = new Map<string, AbortController>()
    let wantedKeys = new Set<string>() // 最近一次要的块
    let queue: Array<{ key: string; level: number; x: number; y: number }> = []
    let curLevel = 0
    let flushPending = false

    const urlOf = (id: string) => `/api/photos/${encodeURIComponent(id)}/tiles${opts.raw.value ? '?raw=1' : ''}`

    // ---- 向服务器要整图尺寸（同时让它把整图解码好）----
    function prepare(): Promise<TileInfo | null> {
        const id = opts.photoId.value
        if (!id) return Promise.resolve(null)
        if (info.value && boundPhoto === id) return Promise.resolve(info.value)
        if (preparing && boundPhoto === id) return preparing
        const my = session
        boundPhoto = id
        boundUrl = urlOf(id)
        preparing = fetch(boundUrl, { cache: 'no-store' })
            .then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`)
                return r.json() as Promise<TileInfo>
            })
            .then((i) => {
                if (my !== session) return null
                info.value = i
                return i
            })
            .catch(() => {
                if (my === session) failed.value = true
                return null
            })
        return preparing
    }

    // 提前让服务器把整图解码好（停留一会儿时调用），第一次放大就不用等
    function warm() {
        if (failed.value) return
        void prepare()
    }

    // ---- 几何：视口盖住原图的哪一块 ----
    function viewRect() {
        const i = info.value
        const stage = opts.stageRef.value
        const frame = opts.frameRef.value
        if (!i || !stage || !frame) return null
        const W = frame.offsetWidth
        const H = frame.offsetHeight
        const { k, tx, ty } = opts.target.value
        if (!W || !H || k <= 0) return null
        const sr = stage.getBoundingClientRect()
        const fr = frame.getBoundingClientRect()
        // 舞台左上角在画框里的位置，再逆着变换（先平移再缩放）换到「放大前」的画框坐标，最后换成原图像素
        const sx = i.width / W
        const sy = i.height / H
        const x0 = ((sr.left - fr.left - tx) / k) * sx
        const x1 = ((sr.right - fr.left - tx) / k) * sx
        const y0 = ((sr.top - fr.top - ty) / k) * sy
        const y1 = ((sr.bottom - fr.top - ty) / k) * sy
        // 屏幕上每个物理像素对应多少原图像素的倒数：d = 原图 1 像素占多少物理像素
        const d = (W * k * opts.dpr.value) / i.width
        return {
            left: Math.max(0, x0), top: Math.max(0, y0),
            right: Math.min(i.width, x1), bottom: Math.min(i.height, y1),
            d,
        }
    }

    // 级别：取块比屏幕更细或相当的最粗一级（level 大一级，块覆盖的原图面积大 4 倍、像素数不变）
    const levelFor = (d: number, maxLevel: number) => Math.min(maxLevel, Math.max(0, Math.floor(Math.log2(1 / Math.max(d, 1e-6)))))

    function makeKey(level: number, x: number, y: number) {
        return `${level}:${x}:${y}`
    }

    // 某级别下覆盖 [left,right]×[top,bottom] 的所有块
    function tilesCovering(level: number, left: number, top: number, right: number, bottom: number) {
        const i = info.value!
        const span = TILE_SIZE * 2 ** level
        const out: Array<{ level: number; x: number; y: number }> = []
        const x0 = Math.max(0, Math.floor(left / span))
        const x1 = Math.min(Math.ceil(i.width / span) - 1, Math.floor((right - 1e-6) / span))
        const y0 = Math.max(0, Math.floor(top / span))
        const y1 = Math.min(Math.ceil(i.height / span) - 1, Math.floor((bottom - 1e-6) / span))
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ level, x, y })
        return out
    }

    // ---- 刷新：算出要哪些块，取消不要的，请求缺的 ----
    function refresh() {
        if (!active || failed.value) return
        const i = info.value
        const v = viewRect()
        if (!i || !v) return
        const level = levelFor(v.d, i.maxLevel)
        curLevel = level
        const span = TILE_SIZE * 2 ** level
        const m = span * MARGIN_TILES
        const cx = (v.left + v.right) / 2
        const cy = (v.top + v.bottom) / 2
        const visible = new Set(tilesCovering(level, v.left, v.top, v.right, v.bottom).map((t) => makeKey(t.level, t.x, t.y)))
        const all = tilesCovering(level, v.left - m, v.top - m, v.right + m, v.bottom + m)
        // 先要视口里的，再要边上的；各自由中心向外
        const ranked = all
            .map((t) => {
                const key = makeKey(t.level, t.x, t.y)
                const tx = (t.x + 0.5) * span
                const ty = (t.y + 0.5) * span
                return { ...t, key, vis: visible.has(key) ? 0 : 1, dist: Math.hypot(tx - cx, ty - cy) }
            })
            .sort((a, b) => a.vis - b.vis || a.dist - b.dist)
            .slice(0, MAX_WANTED)
        wantedKeys = new Set(ranked.map((t) => t.key))
        // 不再需要的请求取消（滚走了、级别变了）
        for (const [key, ctrl] of inflight) {
            if (!wantedKeys.has(key)) {
                ctrl.abort()
                inflight.delete(key)
            }
        }
        queue = ranked.filter((t) => !cache.has(t.key) && !inflight.has(t.key))
        for (const t of ranked) {
            const c = cache.get(t.key)
            if (c) c.lastUsed = performance.now()
        }
        pump()
        evict()
        scheduleFlush()
    }

    function pump() {
        const id = opts.photoId.value
        if (!id) return
        const my = session
        while (inflight.size < MAX_CONCURRENT && queue.length) {
            const t = queue.shift()!
            if (cache.has(t.key) || inflight.has(t.key)) continue
            const ctrl = new AbortController()
            inflight.set(t.key, ctrl)
            fetchTile(id, t, ctrl, my)
        }
    }

    async function fetchTile(id: string, t: { key: string; level: number; x: number; y: number }, ctrl: AbortController, my: number) {
        let url: string | null = null
        try {
            const r = await fetch(`/api/photos/${encodeURIComponent(id)}/tile?l=${t.level}&x=${t.x}&y=${t.y}${opts.raw.value ? '&raw=1' : ''}`, { signal: ctrl.signal, cache: 'no-store' })
            if (r.status === 404) return // 块不在图内（计算边界差一格）：忽略
            if (!r.ok) throw new Error(`HTTP ${r.status}`)
            const blob = await r.blob()
            url = URL.createObjectURL(blob)
            // 先解码好再放进页面，块出现时不会卡一下
            const img = new Image()
            img.src = url
            await img.decode().catch(() => {})
            if (my !== session || inflight.get(t.key) !== ctrl || !info.value) {
                URL.revokeObjectURL(url)
                url = null
                return
            }
            const g = tileRect(info.value, t.level, t.x, t.y)
            if (!g) {
                URL.revokeObjectURL(url)
                url = null
                return
            }
            errors = 0
            cache.set(t.key, {
                key: t.key, level: t.level, x: t.x, y: t.y, src: url,
                rect: { left: g.left, top: g.top, right: g.left + g.srcW, bottom: g.top + g.srcH },
                style: {
                    // 块元素本身铺满画框，再按块覆盖的区域平移 / 缩小（平移的百分比相对元素自身，即画框）
                    transform: `translate(${(g.left / info.value.width) * 100}%, ${(g.top / info.value.height) * 100}%) scale(${g.srcW / info.value.width}, ${g.srcH / info.value.height})`,
                },
                lastUsed: performance.now(),
            })
            url = null
            scheduleFlush()
        } catch (e) {
            if ((e as Error).name === 'AbortError') return
            if (my === session && ++errors >= MAX_ERRORS) failed.value = true
        } finally {
            if (url) URL.revokeObjectURL(url)
            if (inflight.get(t.key) === ctrl) inflight.delete(t.key)
            if (my === session) pump()
        }
    }

    // 超出上限时丢掉最久没用、又不在当前要的范围里的块
    function evict() {
        if (cache.size <= MAX_CACHED) return
        const olds = [...cache.values()].filter((t) => !wantedKeys.has(t.key)).sort((a, b) => a.lastUsed - b.lastUsed)
        for (const t of olds) {
            if (cache.size <= MAX_CACHED) break
            URL.revokeObjectURL(t.src)
            cache.delete(t.key)
        }
    }

    // ---- 页面上显示哪些块 ----
    // 当前级别、离视口不太远的块；当前级别的视口还没铺满时，其他级别（刚放大前 / 缩小前）的块也先顶着，铺满后就撤掉
    function flush() {
        flushPending = false
        const i = info.value
        const v = viewRect()
        if (!active || !i || !v) {
            tiles.value = []
            return
        }
        const level = curLevel
        const span = TILE_SIZE * 2 ** level
        const rm = span * RENDER_MARGIN_TILES
        const near = (t: Tile) =>
            t.rect.right > v.left - rm && t.rect.left < v.right + rm && t.rect.bottom > v.top - rm && t.rect.top < v.bottom + rm
        const visibleNow = tilesCovering(level, v.left, v.top, v.right, v.bottom)
        // 视图在动时限制每帧新增的块数，分几帧上屏；已经在页面里的不受限
        const shown = new Set(tiles.value.map((t) => t.key))
        let budget = opts.moving.value ? ADD_PER_FRAME : Infinity
        const inView = new Set(visibleNow.map((t) => makeKey(t.level, t.x, t.y)))
        const wantCur = [...cache.values()].filter((t) => t.level === level && near(t)).sort((a, b) => Number(inView.has(a.key) ? 0 : 1) - Number(inView.has(b.key) ? 0 : 1))
        const curList: Tile[] = []
        let deferred = false
        for (const t of wantCur) {
            if (shown.has(t.key)) curList.push(t)
            else if (budget > 0) {
                curList.push(t)
                budget--
            } else deferred = true
        }
        const curKeys = new Set(curList.map((t) => t.key))
        const complete = visibleNow.every((t) => curKeys.has(makeKey(t.level, t.x, t.y)))
        const list: Tile[] = [...curList]
        for (const t of cache.values()) {
            if (t.level === level || complete || !near(t)) continue
            if (!shown.has(t.key)) {
                if (budget <= 0) {
                    deferred = true
                    continue
                }
                budget--
            }
            list.push(t)
        }
        // 与当前级别越近越靠后（盖在上面）
        list.sort((a, b) => Math.abs(b.level - level) - Math.abs(a.level - level))
        tiles.value = list.map((t) => ({ key: t.key, src: t.src, style: t.style }))
        if (deferred) scheduleFlush()
    }

    function scheduleFlush() {
        if (flushPending) return
        flushPending = true
        requestAnimationFrame(flush)
    }

    // ---- 防抖：手势停顿时才请求；持续拖动也每隔一阵请求一次 ----
    let timer: ReturnType<typeof setTimeout> | null = null
    let burstStart = 0
    let burstZoom = false // 这一阵里倍数变过：按缩放的节奏（基本只在停顿后请求）
    let lastK = 1
    function schedule() {
        if (!active) return
        const now = performance.now()
        const k = opts.target.value.k
        if (!timer) {
            burstStart = now
            burstZoom = false
        } else clearTimeout(timer)
        if (Math.abs(Math.log(k / lastK)) > 1e-3) burstZoom = true
        lastK = k
        timer = setTimeout(() => {
            timer = null
            refresh()
        }, Math.max(0, Math.min(DEBOUNCE_MS, burstStart + (burstZoom ? ZOOM_MAX_WAIT_MS : MAX_WAIT_MS) - now)))
    }
    function cancelSchedule() {
        if (timer) clearTimeout(timer)
        timer = null
    }

    watch(opts.target, schedule)
    // 视图停下后补上还没来得及上屏的块
    watch(opts.moving, (m) => {
        if (!m && active) scheduleFlush()
    })
    watch([opts.frameWidth, opts.dpr], schedule)

    // ---- 启停 ----
    // 放大到需要瓦片时启动：要到整图尺寸后立即请求一次（第一次放大不等防抖）
    function activate() {
        if (active || failed.value) return
        active = true
        void prepare().then((i) => {
            if (i && active) refresh()
        })
    }

    function clearTiles() {
        cancelSchedule()
        for (const ctrl of inflight.values()) ctrl.abort()
        inflight.clear()
        queue = []
        wantedKeys = new Set()
        for (const t of cache.values()) URL.revokeObjectURL(t.src)
        cache.clear()
        tiles.value = []
    }

    // 还原到适应画框：不再需要块，释放页面里的和缓存的；服务器那边的整图留着（马上再放大不用重新解码，闲置会自己释放）
    function deactivate() {
        active = false
        clearTiles()
    }

    // 换张 / 关闭查看器：全部释放，并通知服务器丢掉这张的整图
    function reset() {
        active = false
        session++
        clearTiles()
        errors = 0
        info.value = null
        failed.value = false
        preparing = null
        const url = boundUrl
        boundPhoto = null
        boundUrl = null
        if (url) fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {})
    }

    onUnmounted(reset)

    return { info, failed, tiles, activate, deactivate, reset, warm }
}
