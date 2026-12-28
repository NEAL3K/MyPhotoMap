import { ui, uiLabel } from '../composables/uiText'
import type { Photo } from '../stores/photos'
import type { AlbumCluster, LayoutMode } from '../components/album/types'
import { dayPlaceLabel } from './dayPlaceLabel'
import { photoDayKey, takenMs } from './localDay'
import { FOCAL_BANDS, LIGHT_SLOTS, UNKNOWN_DAY, placeLabel } from './albumFilter'

function takenTime(p: Photo): number {
  return takenMs(p) ?? Infinity
}

/** 按拍摄时间升序（缺日期的排最后），时间相同保持原顺序 */
export function sortByTime(photos: Photo[]): Photo[] {
  return photos
    .map((p, i) => ({ p, i, t: takenTime(p) }))
    .sort((a, b) => (a.t === b.t ? a.i - b.i : a.t - b.t))
    .map((x) => x.p)
}

// 排布方式的名称，抬头的选择器和画布空状态共用
export const LAYOUT_MODES: { key: LayoutMode; label: string }[] = [
  { key: 'day', get label() { return ui('按天') } },
  { key: 'slot', get label() { return ui('按时段') } },
  { key: 'place', get label() { return ui('按地点') } },
  { key: 'lens', get label() { return ui('按镜头') } },
  { key: 'focal', get label() { return ui('按焦段') } },
]

/**
 * 胶片条分隔上竖排的简短标识：中日韩字符算 1 格、其余约 0.6 格，超出 max 格就截断加省略号。
 * 分隔宽只有一道细条，文字太长会撑破它。
 */
export function shortTag(s: string, max = 5): string {
  const width = (c: string) => (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(c) ? 1 : 0.6)
  const chars = [...s]
  if (chars.reduce((n, c) => n + width(c), 0) <= max) return s
  let used = 0
  let out = ''
  for (const c of chars) {
    if (used + width(c) > max - 0.6) break // 给省略号留位
    used += width(c)
    out += c
  }
  return out + '…'
}

// 镜头的简短标识：优先取名称里的焦距部分（"FE 24-70mm F2.8 GM" → "24-70mm"），没有就截取名称
function lensTag(name: string): string {
  const m = name.match(/(\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*mm/i)
  return m ? `${m[1].replace(/\s+/g, '')}mm` : shortTag(name)
}

interface Bucket {
  key: string
  title: string
  tag: string
  all: Photo[]
  order: number // 固定顺序的排布用（时段、焦段）；其余按首次出现
}

/**
 * 把一本相册的照片按排布方式聚成团。
 * - day：按“一天”（当地日期）分，时间正序，标签带当天的地点；
 * - slot：按光线时段分（清晨、上午、午后、黄昏、夜晚），固定顺序，没有时间的归「未知时段」；
 * - place：按具体地名（没有则城市）分，按首次出现的时间排，没有地点的归「未标地点」排最后；
 * - lens：按镜头分，张数多的在前，没有镜头信息的归「未知镜头」排最后；
 * - focal：按焦段区间分，由广到长，没有焦距的归「未知焦段」排最后。
 * 每一团里的照片按拍摄时间排好。onlyEdited 时只保留成片，没有成片的团整团不出现；
 * 地点（按天排布时标签里的）按这一团全部照片取，与是否只看成片无关。
 */
export function groupAlbumClusters(photos: Photo[], mode: LayoutMode, onlyEdited: boolean): AlbumCluster[] {
  const buckets = new Map<string, Bucket>()
  const add = (key: string, title: string, tag: string, order: number, p: Photo) => {
    const b = buckets.get(key)
    if (b) b.all.push(p)
    else buckets.set(key, { key, title, tag, all: [p], order })
  }
  const LAST = 1e6
  for (const p of sortByTime(photos)) {
    switch (mode) {
      case 'day': {
        // “一天”与画廊、服务端同一规则（拍摄地当地日期）
        const key = photoDayKey(p) ?? UNKNOWN_DAY
        add(key, key === UNKNOWN_DAY ? ui('未知日期') : key.replace(/-/g, '.'), key === UNKNOWN_DAY ? ui('未知') : key.slice(5).replace('-', '.'), 0, p)
        break
      }
      case 'slot': {
        const s = LIGHT_SLOTS.find((x) => x.key === p.lightSlot)
        if (s) add(s.key, `${uiLabel(s.label)} ${s.range}`, uiLabel(s.label), LIGHT_SLOTS.indexOf(s), p)
        else add('unknown', ui('未知时段'), ui('未知'), LAST, p)
        break
      }
      case 'place': {
        const v = placeLabel(p)
        if (v) add('p:' + v, v, shortTag(v), 0, p)
        else add('unknown', ui('未标地点'), ui('未标地点'), LAST, p)
        break
      }
      case 'lens': {
        const v = p.lensName?.trim()
        if (v) add('l:' + v, v, lensTag(v), 0, p)
        else add('unknown', ui('未知镜头'), ui('未知'), LAST, p)
        break
      }
      case 'focal': {
        const b = FOCAL_BANDS.find((x) => x.key === p.focalBand)
        if (b) {
          add(b.key, `${uiLabel(b.label)} ${b.range}`, uiLabel(b.label), FOCAL_BANDS.indexOf(b), p)
        } else add('unknown', ui('未知焦段'), ui('未知'), LAST, p)
        break
      }
    }
  }

  let list = [...buckets.values()]
  // 稳定排序：固定顺序的排布按 order；地点保持首次出现的先后、未标地点沉底
  if (mode === 'slot' || mode === 'focal' || mode === 'place') list.sort((a, b) => a.order - b.order)
  else if (mode === 'lens') list.sort((a, b) => a.order - b.order || b.all.length - a.all.length)

  const out: AlbumCluster[] = []
  for (const b of list) {
    const shown = onlyEdited ? b.all.filter((p) => p.isFinal === 1) : b.all
    if (!shown.length) continue
    out.push({
      key: b.key,
      title: b.title,
      sub: mode === 'day' ? dayPlaceLabel(b.all) : '',
      tag: b.tag,
      photos: shown,
      editedCount: onlyEdited ? shown.length : shown.filter((p) => p.isFinal === 1).length,
    })
  }
  return out
}
