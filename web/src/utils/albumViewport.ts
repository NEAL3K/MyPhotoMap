export interface Camera { x: number; y: number; k: number }
interface Position { x: number; y: number }

/** 位置和选择保留完整布局。整册适应窗口时，即使全部落在视口里也不要创建几万个 DOM 节点。 */
export function visibleCells<T extends Position>(all: T[], camera: Camera, width: number, height: number, size: number, limit = 360) {
  const left = -camera.x / camera.k - size * 2
  const top = -camera.y / camera.k - size * 2
  const right = (width - camera.x) / camera.k + size * 2
  const bottom = (height - camera.y) / camera.k + size * 2
  const near = all.filter(c => c.x + size >= left && c.x <= right && c.y + size >= top && c.y <= bottom)
  return near.length > limit ? { cards: [] as T[], overview: near } : { cards: near, overview: [] as T[] }
}

type Tile = { x: number; y: number; ready: boolean }
type Cell = Position & { id: string; p: { thumbnailUrl?: string | null; miniThumbnailUrl?: string | null; isLivePhoto?: unknown } }

/** 离屏图集只存裁好的照片，标记始终画在输出层。图集预算按屏幕像素分配。 */
export function createOverview(
  makeCanvas = () => document.createElement('canvas'),
  makeImage = () => new Image(),
) {
  let atlas: HTMLCanvasElement | undefined
  let screen: HTMLCanvasElement | undefined
  let layout: Cell[] | undefined
  let restore: (() => void) | undefined
  const lost = new Set<HTMLCanvasElement>()
  function onLost(e: Event) {
    const target = e.currentTarget as HTMLCanvasElement
    lost.add(target)
    if (target === atlas) for (const tile of tiles.values()) tile.ready = false
  }
  function onRestored(e: Event) {
    lost.delete(e.currentTarget as HTMLCanvasElement)
    if (!lost.size) restore?.()
  }
  function observe(old: HTMLCanvasElement | undefined, next?: HTMLCanvasElement) {
    if (old) {
      old.removeEventListener?.('contextlost', onLost)
      old.removeEventListener?.('contextrestored', onRestored)
      lost.delete(old)
    }
    next?.addEventListener?.('contextlost', onLost)
    next?.addEventListener?.('contextrestored', onRestored)
  }
  let frame = 0
  let side = 0
  let tiles = new Map<string, Tile>()
  let pending = new Map<string, string>()
  const failed = new Set<string>()
  const active = new Map<string, HTMLImageElement>()
  let commit: (url: string, image: HTMLImageElement) => void = () => {}
  // 用同一套 SVG 绘制缩小后的实况、垃圾桶标识。
  function icon(svg: SVGElement) {
    const image = new Image()
    const xml = new XMLSerializer().serializeToString(svg).replace(/currentColor/g, 'white')
    image.src = 'data:image/svg+xml,' + encodeURIComponent(xml)
    return image
  }
  let live: HTMLImageElement | undefined
  let trash: HTMLImageElement | undefined
  function setIcons(liveIcon: HTMLImageElement, trashIcon: HTMLImageElement) {
    live = liveIcon
    trash = trashIcon
  }
  function cancel() {
    if (frame) cancelAnimationFrame(frame)
    pending.clear()
    for (const img of active.values()) img.removeAttribute('src')
    active.clear()
    failed.clear()
    tiles.clear()
    observe(screen)
    observe(atlas)
    screen = atlas = layout = restore = undefined
    commit = () => {}
  }

  async function load() {
    while (pending.size) {
      const [url, src] = pending.entries().next().value!
      pending.delete(url)
      const img = makeImage()
      active.set(url, img)
      try {
        // 普通缩略图地址也是图集的键。迷你文件缺失时仍可读取普通文件。
        for (const candidate of src === url ? [url] : [src, url]) {
          img.src = candidate
          try {
            await img.decode()
          } catch {
            if (active.get(url) !== img) return
            if (candidate === url) failed.add(url)
            continue
          }
          if (active.get(url) === img) commit(url, img)
          break
        }
      } finally {
        if (active.get(url) === img) active.delete(url)
      }
    }
  }

  function paint(
    canvas: HTMLCanvasElement, near: Cell[], cam: Camera, width: number, height: number, size: number,
    selected: ReadonlySet<string> | null, trashed: (id: string) => boolean,
    originals?: Map<string, HTMLImageElement>, backdropOnly = false, all = near,
  ) {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    if (screen !== canvas) {
      observe(screen, canvas)
      screen = canvas
    }
    restore = () => paint(canvas, near, cam, width, height, size, selected, trashed, originals, backdropOnly, all)
    if (lost.size) return
    canvas.hidden = !near.length
    if (!near.length) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scale = globalThis.devicePixelRatio || 1
    const w = Math.ceil(width * scale), h = Math.ceil(height * scale)
    const groups = new Map<string, Cell[]>()
    for (const c of near) {
      // 排版索引先给常规缩略图，稍后才补迷你地址。补字段不能让已画出的照片失效。
      const url = c.p.thumbnailUrl || c.p.miniThumbnailUrl || ''
      const group = groups.get(url)
      if (group) group.push(c)
      else groups.set(url, [c])
    }
    // 整册固定格位，像素总量不超过四屏。只加载视口附近，移出视口时仍保留小图。
    // 近景的清晰图由原生卡片接手，缩回全景不必重新解码。
    if (!atlas || layout !== all || canvas.width !== w || canvas.height !== h) {
      layout = all
      const urls = new Set(all.map(c => c.p.thumbnailUrl || c.p.miniThumbnailUrl || ''))
      const cols = Math.ceil(Math.sqrt(urls.size))
      const rows = Math.ceil(urls.size / cols)
      const target = Math.max(1, Math.min(160, Math.floor(Math.sqrt(4 * w * h / (cols * rows)))))
      if (!atlas || target !== side || tiles.size !== urls.size || [...urls].some(url => !tiles.has(url))) {
        const next = makeCanvas()
        next.width = cols * target
        next.height = rows * target
        const dst = next.getContext('2d')!
        dst.imageSmoothingQuality = 'low'
        const packed = new Map<string, Tile>()
        for (const url of urls) {
          const x = packed.size % cols * target, y = Math.floor(packed.size / cols) * target
          const old = tiles.get(url)
          if (atlas && old?.ready) dst.drawImage(atlas, old.x, old.y, side, side, x, y, target, target)
          packed.set(url, { x, y, ready: !!old?.ready })
        }
        dst.imageSmoothingQuality = 'high'
        observe(atlas, next)
        atlas = next
        tiles = packed
        side = target
      }
    }

    // 在同一帧内从图集合成可见层。选择、垃圾桶和悬停都不会清空图集。
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    ctx.resetTransform()
    ctx.clearRect(0, 0, w, h)
    // 整块重画用双线性采样。高质量缩小会在显卡上反复分配整张图集的多级副本。
    ctx.imageSmoothingQuality = 'low'
    ctx.setTransform(scale * cam.k, 0, 0, scale * cam.k, scale * cam.x, scale * cam.y)
    const trashFilter = canvas.ownerDocument?.defaultView?.getComputedStyle(canvas).getPropertyValue('--trash-filter').trim()
    function draw(c: Cell, tile: Tile, image?: HTMLImageElement) {
      if (!ctx || !atlas) return
      const removed = trashed(c.id)
      ctx.globalAlpha = selected?.size && !selected.has(c.id) && !removed ? 0.55 : 1
      if (tile.ready) {
        if (removed && trashFilter) ctx.filter = trashFilter
        if (image) {
          ctx.imageSmoothingQuality = 'high'
          const crop = Math.min(image.naturalWidth, image.naturalHeight)
          ctx.drawImage(image, (image.naturalWidth - crop) / 2, (image.naturalHeight - crop) / 2, crop, crop, c.x, c.y, size, size)
          ctx.imageSmoothingQuality = 'low'
        } else ctx.drawImage(atlas, tile.x, tile.y, side, side, c.x, c.y, size, size)
        if (removed && trashFilter) ctx.filter = 'none'
      } else {
        ctx.fillStyle = 'rgba(128,128,128,.16)'
        ctx.fillRect(c.x, c.y, size, size)
      }
      if (backdropOnly) return
      if (selected?.has(c.id)) {
        ctx.strokeStyle = '#e0a63a'
        ctx.lineWidth = 3
        ctx.strokeRect(c.x + 1.5, c.y + 1.5, size - 3, size - 3)
        const x = c.x + size - 12, y = c.y + 12
        ctx.fillStyle = '#e0a63a'
        ctx.beginPath()
        ctx.arc(x, y, 8, 0, 2 * Math.PI)
        ctx.fill()
        ctx.strokeStyle = '#1a1814'
        ctx.lineWidth = 1.8
        ctx.beginPath()
        ctx.moveTo(x - 3.4, y + .3)
        ctx.lineTo(x - 1.1, y + 2.6)
        ctx.lineTo(x + 3.4, y - 2.3)
        ctx.stroke()
      }
      if (c.p.isLivePhoto && live?.naturalWidth) {
        ctx.fillStyle = '#0009'
        ctx.beginPath()
        ctx.arc(c.x + 10.2, c.y + 10.2, 7.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.drawImage(live, c.x + 5.4, c.y + 5.4, 9.6, 9.6)
      }
      if (removed && trash?.naturalWidth) ctx.drawImage(trash, c.x + 19.8, c.y + 19.8, 26.4, 26.4)
    }
    // 同一张图可对应多处位置。新位置分帧补齐，已经有图的位置必须同步保留。
    const queue: { group: Cell[]; tile: Tile; from: number; image?: HTMLImageElement }[] = []
    function flush() {
      frame = 0
      const start = performance.now()
      while (queue.length) {
        const entry = queue[queue.length - 1]
        if (!entry.image && entry.tile.ready) {
          queue.pop()
          continue
        }
        const end = Math.min(entry.group.length, entry.from + 128)
        while (entry.from < end) draw(entry.group[entry.from++], entry.tile, entry.image)
        if (end === entry.group.length) queue.pop()
        if (performance.now() - start > 5) {
          frame = requestAnimationFrame(flush)
          break
        }
      }
    }
    function enqueue(group: Cell[], tile: Tile, image?: HTMLImageElement) {
      queue.push({ group, tile, from: 0, image })
      if (!frame) frame = requestAnimationFrame(flush)
    }
    const dst = atlas.getContext('2d')!
    commit = (url, img) => {
      const group = groups.get(url)
      const tile = tiles.get(url)
      if (!tile || lost.size) return
      const crop = Math.min(img.naturalWidth, img.naturalHeight)
      dst.drawImage(img, (img.naturalWidth - crop) / 2, (img.naturalHeight - crop) / 2, crop, crop, tile.x, tile.y, side, side)
      tile.ready = true
      if (!group) return
      if (group.length > 256 && !originals?.size) enqueue(group, tile, img)
      else for (const c of group) draw(c, tile, img)
    }
    // 从卡片切回时，先一次写完缺少的小图。交替读写会让显卡反复复制整份图集。
    const imported = new Set<string>()
    if (originals?.size) {
      for (const [url, group] of groups) {
        const original = originals.get(group[0].id)
        if (original?.naturalWidth && !tiles.get(url)?.ready) {
          commit(url, original)
          imported.add(url)
        }
      }
    }
    pending = new Map()
    for (const [url, group] of groups) {
      if (imported.has(url)) continue
      const tile = tiles.get(url)!
      if (!tile.ready && near.length > 2000 && !group.some(c => selected?.has(c.id) || trashed(c.id))) enqueue(group, tile)
      else for (const c of group) draw(c, tile)
      if (!backdropOnly && url && !active.has(url) && !failed.has(url) && !tile.ready) pending.set(url, group[0].p.miniThumbnailUrl || url)
    }
    while (pending.size && active.size < 12) void load()
  }
  return { paint, cancel, setIcons, icon }
}
