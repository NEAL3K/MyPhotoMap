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

/** 小比例全景仍要显示所有照片。按地址合并同图，分批解码；只缓存最近用的一小批图。 */
export function createOverview() {
  const cache = new Map<string, HTMLImageElement>()
  let generation = 0
  let frame = 0
  const active = new Set<HTMLImageElement>()
  // 用同一套 SVG 绘制缩小后的实况、垃圾桶标识。
  function icon(svg: SVGElement) {
    const image = new Image()
    const xml = new XMLSerializer().serializeToString(svg).replaceAll('currentColor', 'white')
    image.src = 'data:image/svg+xml,' + encodeURIComponent(xml)
    return image
  }
  let live: HTMLImageElement | undefined
  let trash: HTMLImageElement | undefined
  function setIcons(container: HTMLElement) {
    const icons = container.querySelectorAll('svg')
    live = icon(icons[0])
    trash = icon(icons[1])
  }
  function cancel() {
    generation++
    cancelAnimationFrame(frame)
    for (const image of active) image.removeAttribute('src')
    active.clear()
  }

  function paint<T extends Position & { id: string; p: { thumbnailUrl?: string | null; miniThumbnailUrl?: string | null; isLivePhoto?: unknown } }>(
    canvas: HTMLCanvasElement, near: T[], cam: Camera, width: number, height: number, size: number,
    selected: ReadonlySet<string> | null, trashed: (id: string) => boolean,
  ) {
    cancel()
    const mine = generation
    delete canvas.dataset.ready
    canvas.hidden = !near.length
    if (!near.length) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scale = window.devicePixelRatio || 1
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(height * scale)
    ctx.setTransform(scale * cam.k, 0, 0, scale * cam.k, scale * cam.x, scale * cam.y)
    const pending = new Map<string, T[]>()
    function draw(c: T, img?: HTMLImageElement) {
      if (!ctx || mine !== generation) return
      const removed = trashed(c.id)
      ctx.globalAlpha = selected?.size && !selected.has(c.id) && !removed ? 0.55 : 1
      if (img) {
        if (!canvas.dataset.ready) canvas.dataset.ready = '1'
        const side = Math.min(img.naturalWidth, img.naturalHeight)
        ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, c.x, c.y, size, size)
      } else {
        ctx.fillStyle = 'rgba(128,128,128,.16)'
        ctx.fillRect(c.x, c.y, size, size)
      }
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
    const loading = new Map<string, T[]>()
    let cursor = 0
    function batch() {
      if (mine !== generation) return
      const start = performance.now()
      while (cursor < near.length && performance.now() - start < 6) {
        const c = near[cursor++]
        const url = c.p.miniThumbnailUrl || c.p.thumbnailUrl
        const img = url ? cache.get(url) : undefined
        draw(c, img)
        if (url && !img) {
          const list = loading.get(url) ?? pending.get(url)
          if (list) list.push(c)
          else pending.set(url, [c])
        }
      }
      if (cursor < near.length) frame = requestAnimationFrame(batch)
      while (pending.size && loading.size < 6) void load()
    }
    async function load() {
      while (pending.size && mine === generation) {
        const [url, cells] = pending.entries().next().value!
        pending.delete(url)
        loading.set(url, cells)
        const img = new Image()
        active.add(img)
        img.src = url
        try {
          await img.decode()
          if (mine !== generation) return
          if (cache.size >= 192) cache.delete(cache.keys().next().value!)
          cache.set(url, img)
          for (const c of cells) draw(c, img)
        } catch { /* 缩略图暂不可用，保留占位 */ }
        finally { active.delete(img); loading.delete(url) }
      }
    }
    batch()
  }
  return { paint, cancel, setIcons }
}

