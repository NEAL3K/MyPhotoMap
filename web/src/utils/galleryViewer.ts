import type { Photo } from '../stores/photos'
import type { YearGroup } from './groupPhotosByDate'

export type GalleryScope = 'results' | 'all'

type ViewerState = readonly [scope: GalleryScope | undefined, open: boolean]
export function switchedGalleryScope([previous, wasOpen]: ViewerState, [current, open]: ViewerState) {
  return wasOpen && open && !!previous && !!current && previous !== current
}

// 查找结果和大图一起换。主题切换已在全局禁用默认交叉淡入，单独让新画面盖住旧画面。
export async function restoreSearchView(
  viewer: string | null, lowMotion: boolean, update: () => Promise<void>, doc: Document = document,
) {
  if (!viewer || lowMotion || !doc.startViewTransition) return update()
  let transition: ViewTransition
  try {
    transition = doc.startViewTransition(update)
  } catch {
    return update()
  }
  // 切到后台等情况只跳过动画。浏览器仍会执行 update，不能再恢复一次。
  void transition.ready.then(() => {
    doc.documentElement.animate({ opacity: [0, 1] }, {
      duration: 250, easing: 'ease', pseudoElement: '::view-transition-new(root)',
    })
  }).catch(() => {})
  void transition.finished.catch(() => {})
  await transition.updateCallbackDone
}

// 退出时记下的是照片身份。中途又收到更新时，让接手的查询继续定位，不由旧查询提前消费。
export function galleryReturn() {
  let pending: string | null = null
  let generation = 0
  function remember(id: string | null) {
    pending = id
    generation++
  }
  async function settle(ready: Promise<boolean>, locate: (id: string, cancelled: () => boolean) => Promise<void>) {
    const mine = ++generation
    const cancelled = () => mine !== generation
    const ok = await ready
    if (cancelled() || !pending) return
    if (ok) await locate(pending, cancelled)
    if (!cancelled()) pending = null
  }
  return { remember, settle, cancel: () => remember(null) }
}

// 两个范围都沿用画廊的卡片顺序。连拍 / 包围曝光在封面位置展开，成员跟随当天的正序 / 倒序。
export function galleryViewerOrder(groups: YearGroup[], ascending: boolean): Photo[] {
  return groups.flatMap((y) =>
    y.months.flatMap((m) =>
      m.days.flatMap((d) =>
        d.cards.flatMap((c) => c.seq ? (ascending ? c.seq.members : [...c.seq.members].reverse()) : [c.photo])
      )
    )
  )
}

// results 取自当前画廊仍有卡片的照片，不能直接拿可能已过期的查询 id。
export function resultPhotoId(
  gallery: readonly Pick<Photo, 'id'>[],
  results: ReadonlyMap<string, unknown>,
  current: string,
  origin: string,
  visited: ReadonlySet<string>,
): string | null {
  const at = gallery.findIndex((p) => p.id === current)
  if (at < 0 || !results.size) return null
  if (results.has(current)) return current
  if (results.has(origin)) return origin
  let recent = null
  for (const id of visited) if (results.has(id)) recent = id
  if (recent) return recent

  // 出发照片不再命中时，从它原来的位置向两边找，等距先取下一张。已被移除则从当前照片找。
  const start = gallery.findIndex((p) => p.id === origin)
  const anchor = start < 0 ? at : start
  for (let i = 1; i < gallery.length; i++) {
    const next = gallery[anchor + i]
    if (next && results.has(next.id)) return next.id
    const prev = gallery[anchor - i]
    if (prev && results.has(prev.id)) return prev.id
  }
  return null
}
