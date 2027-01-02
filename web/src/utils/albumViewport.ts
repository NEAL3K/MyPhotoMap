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

type Tile = { x: number; y: number; ready: boolean; resolution?: number }
type Cell = Position & { id: string; p: { thumbnailUrl?: string | null; miniThumbnailUrl?: string | null; isLivePhoto?: unknown } }

/** 离屏图集只存裁好的照片，标记始终画在输出层。图集预算按屏幕像素分配。 */
export function createOverview(
  makeCanvas = () => document.createElement('canvas'),
  makeImage = () => new Image(),
) {
  let atlas: HTMLCanvasElement | undefined
  let detail: HTMLCanvasElement | undefined
  let detailSide = 0
  const sharp = new Map<string, Tile>()
  function resetDetail(next?: HTMLCanvasElement) {
    observe(detail, next)
    detail = next
    sharp.clear()
  }
  let screen: HTMLCanvasElement | undefined
  let layout: Cell[] | undefined
  let restore: (() => void) | undefined
  const lost = new Set<HTMLCanvasElement>()
  function onLost(e: Event) {
    const target = e.currentTarget as HTMLCanvasElement
    lost.add(target)
    if (target === detail) sharp.clear()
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
    resetDetail()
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

  // 平移时复用格位，先保留视口内的照片，再替换视口外最早分配的格位。
  function reserveDetail(groups: Map<string, Cell[]>, pixels: number, room: number,
    cam: Camera, width: number, height: number, size: number) {
    const wanted = new Map<string, Tile>()
    const capacity = detail ? detail.width * detail.height / (detailSide * detailSide) : 0
    const across = Math.ceil(Math.sqrt(groups.size))
    const fit = Math.floor(Math.sqrt(room / (across * Math.ceil(groups.size / across))))
    if (!detail || detailSide < pixels || (capacity < groups.size && detailSide > pixels) || detail.width * detail.height > room) {
      detailSide = Math.min(160, Math.max(pixels, Math.floor(fit * .95)))
      const slots = Math.floor(room / (detailSide * detailSide))
      if (slots > 0) {
        const next = makeCanvas()
        const cols = Math.ceil(Math.sqrt(slots))
        next.width = cols * detailSide
        next.height = Math.floor(slots / cols) * detailSide
        next.getContext('2d')!.imageSmoothingQuality = 'high'
        resetDetail(next)
      } else resetDetail()
    }
    if (detail) {
      const cols = detail.width / detailSide
      const limit = cols * (detail.height / detailSide)
      const keys = [...groups.keys()]
      // 预取边缘可能超过预算，先给真正显示在屏幕上的照片分格。
      if (keys.length > limit) {
        const visible = (url: string) => groups.get(url)!.some(c =>
          cam.x + c.x * cam.k < width && cam.x + (c.x + size) * cam.k > 0 &&
          cam.y + c.y * cam.k < height && cam.y + (c.y + size) * cam.k > 0)
        keys.sort((a, b) => Number(visible(b)) - Number(visible(a)))
        keys.length = limit
      }
      const recycle = sharp.keys()
      for (const url of keys) {
        const tile = sharp.get(url)
        if (!tile) continue
        wanted.set(url, tile)
      }
      for (const url of keys) {
        if (wanted.has(url)) continue
        let tile: Tile
        if (sharp.size < limit) {
          tile = { x: sharp.size % cols * detailSide, y: Math.floor(sharp.size / cols) * detailSide, ready: false }
        } else {
          let oldest = recycle.next().value!
          while (wanted.has(oldest)) oldest = recycle.next().value!
          tile = sharp.get(oldest)!
          sharp.delete(oldest)
          tile.ready = false
        }
        sharp.set(url, tile)
        wanted.set(url, tile)
      }
    }
    return wanted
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
    // 整册小图够清晰时独占四屏。首次放大超过格子大小后，再腾出空间给附近的清晰图。
    const pixels = Math.min(160, Math.ceil(size * cam.k * scale))
    const budget = 4 * w * h
    const overview = !backdropOnly && all.length > 2000
    const needDetail = overview && pixels > side
    if (!atlas || layout !== all || canvas.width !== w || canvas.height !== h || (needDetail && !detail)) {
      const urls = new Set(all.map(c => c.p.thumbnailUrl || c.p.miniThumbnailUrl || ''))
      const cols = Math.ceil(Math.sqrt(urls.size))
      const rows = Math.ceil(urls.size / cols)
      const full = Math.min(160, Math.floor(Math.sqrt(budget / (cols * rows))))
      const split = (overview && pixels > full) || (!!detail && full < 160)
      const target = Math.max(1, split ? Math.floor(Math.sqrt(1.5 * w * h / (cols * rows))) : full)
      layout = all
      if (!atlas || target !== side || tiles.size !== urls.size || [...urls].some(url => !tiles.has(url))) {
        resetDetail()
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

    if (!atlas) return
    const wanted = overview && pixels > side
      ? reserveDetail(groups, pixels, budget - atlas.width * atlas.height, cam, width, height, size)
      : undefined

    // 在同一帧内从图集合成可见层。选择、垃圾桶和悬停都不会清空图集。
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    ctx.resetTransform()
    ctx.clearRect(0, 0, w, h)
    // 整块重画用双线性采样。高质量缩小会在显卡上反复分配整张图集的多级副本。
    ctx.imageSmoothingQuality = 'low'
    ctx.setTransform(scale * cam.k, 0, 0, scale * cam.k, scale * cam.x, scale * cam.y)
    const trashFilter = canvas.ownerDocument?.defaultView?.getComputedStyle(canvas).getPropertyValue('--trash-filter').trim()
    function draw(c: Cell, tile: Tile, image?: HTMLImageElement, fine?: Tile) {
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
        } else if (fine?.ready && detail) {
          // 同一比例平移时按设备像素原样贴回，避免对已缩小的小图再做一次插值。
          const resolution = fine.resolution ?? detailSide
          const unit = scale * cam.k
          if (resolution === pixels && size * unit <= 160) {
            const x = (Math.round(c.x * unit + scale * cam.x) - scale * cam.x) / unit
            const y = (Math.round(c.y * unit + scale * cam.y) - scale * cam.y) / unit
            ctx.drawImage(detail, fine.x, fine.y, resolution, resolution, x, y, resolution / unit, resolution / unit)
          } else ctx.drawImage(detail, fine.x, fine.y, resolution, resolution, c.x, c.y, size, size)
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
      const fine = wanted?.get(url)
      if (fine && detail) {
        detail.getContext('2d')!.drawImage(img, (img.naturalWidth - crop) / 2, (img.naturalHeight - crop) / 2,
          crop, crop, fine.x, fine.y, pixels, pixels)
        fine.resolution = pixels
        fine.ready = true
      }
      if (!tile.ready) dst.drawImage(img, (img.naturalWidth - crop) / 2, (img.naturalHeight - crop) / 2, crop, crop, tile.x, tile.y, side, side)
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
        if (original?.naturalWidth && (!tiles.get(url)?.ready || wanted?.get(url)?.ready === false)) {
          commit(url, original)
          imported.add(url)
        }
      }
    }
    pending = new Map()
    for (const [url, group] of groups) {
      if (imported.has(url)) continue
      const tile = tiles.get(url)!
      const fine = wanted?.get(url)
      if (!tile.ready && near.length > 2000 && !group.some(c => selected?.has(c.id) || trashed(c.id))) enqueue(group, tile)
      else for (const c of group) draw(c, tile, undefined, fine)
      const needsImage = !tile.ready || (fine && (!fine.ready || (fine.resolution ?? 0) < pixels))
      if (needsImage && !backdropOnly && url && !active.has(url) && !failed.has(url)) {
        pending.set(url, group[0].p.miniThumbnailUrl || url)
      }
    }
    while (pending.size && active.size < 12) void load()
  }
  return { paint, cancel, setIcons, icon }
}
