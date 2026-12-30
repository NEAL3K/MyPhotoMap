import { distanceMeters } from './photoPoint'

/**
 * GPX 轨迹的读取和按时间匹配。只在本机进行，轨迹不提交服务器、不写日志、不存进浏览器。
 * 读取（parseGpx）在 gpxWorker.ts 里运行，坏文件不会卡住页面；匹配（matchTrack）是二分查找，在页面里当场算。
 */

export const MAX_GPX_BYTES = 24 * 1024 * 1024
export const MAX_GPX_POINTS = 160_000
const MAX_DEPTH = 64
/** 平均速度超过它（米 / 秒），两点里至少有一点不可信 */
const MAX_SPEED = 60

export type GpxErrorCode = 'type' | 'size' | 'encoding' | 'format' | 'points' | 'track' | 'time' | 'zone' | 'timeout' | 'read'
export class GpxError extends Error {
  constructor(public code: GpxErrorCode) {
    super(code)
  }
}

/** 轨迹点按文件里的顺序存放。没有可靠时间或坐标的点不在里面，它前后的点分属两段（run 不同） */
export interface GpxTrack {
  t: Float64Array // 毫秒时刻
  lat: Float64Array
  lng: Float64Array
  run: Uint32Array
  /** 按时间排好的点序号 */
  order: Uint32Array
  /** 位置无法确定的时间范围 [起, 止]，含两端，按时间排好且互不重叠：时间倒退、几段轨迹重叠、同一时刻有两处位置 */
  blocked: Float64Array
}

/** 必须写明 Z 或 UTC 偏移；没写明返回 'zone'，写错返回 null */
function readTime(text: string): number | 'zone' | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)?$/.exec(text)
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number)
  const at = new Date(0)
  at.setUTCFullYear(y, mo - 1, d)
  if (!y || at.getUTCMonth() !== mo - 1 || at.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null
  if (!m[8]) return 'zone'
  let offset = 0
  if (m[8] !== 'Z') {
    const minutes = Number(m[8].slice(1, 3)) * 60 + Number(m[8].slice(4))
    if (Number(m[8].slice(4)) > 59 || minutes > 14 * 60) return null
    offset = m[8][0] === '-' ? -minutes : minutes
  }
  return at.getTime() + ((h * 60 + mi - offset) * 60 + s) * 1000 + Math.round(Number(`0.${m[7] ?? 0}`) * 1000)
}

function readDegrees(text: string | undefined, max: number): number | null {
  if (!text || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/.test(text.trim())) return null
  const n = Number(text)
  return Math.abs(n) <= max ? n : null
}

// 一个完整的标签：结束标签的 /、名字、属性、自闭合的 /。带 y 标志，只从当前位置认一次，认不出就算格式错误
const TAG = /<(\/?)([^\s<>/="'&!?]+)((?:\s+[^\s<>/="'&]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/**
 * 只认 gpx > trk > trkseg > trkpt > time 这一条路径，其余内容（名称、扩展数据等）检查完整性后丢弃。
 * 不用 DOMParser：它只能在页面主线程里跑，大文件会让页面停住。带 DTD 或实体声明的文件直接拒绝
 */
export function parseGpx(xml: string): GpxTrack {
  const t: number[] = [], lat: number[] = [], lng: number[] = [], run: number[] = [], segment: number[] = []
  const stack: string[] = []
  const bad = (): never => { throw new GpxError('format') }
  let pos = xml.charCodeAt(0) === 0xfeff ? 1 : 0
  let core: string[] = [] // 带上文件自己用的命名空间前缀的五级名字
  let ended = false
  let runs = 0, segments = 0, count = 0, noZone = 0
  let fresh = true // 下一个有效点是否另起一段
  let point: { lat: number | null; lng: number | null } | null = null
  let time: string | null = null
  let times = 0

  const depthIs = (n: number) => stack.length === n && stack.every((name, i) => name === core[i])

  function close(name: string) {
    if (stack.length === 5 && time !== null && depthIs(5)) times++
    if (point && stack.length === 4 && depthIs(4)) {
      const at = times === 1 ? readTime(time!.trim()) : null
      if (at === 'zone') noZone++
      // 0,0 是设备没有定位时常见的占位坐标
      if (typeof at === 'number' && point.lat !== null && point.lng !== null && (point.lat !== 0 || point.lng !== 0)) {
        if (fresh) runs++
        fresh = false
        t.push(at); lat.push(point.lat); lng.push(point.lng); run.push(runs); segment.push(segments)
      } else fresh = true
      point = null
      time = null
      times = 0
    }
    if (stack.pop() !== name) bad()
    if (!stack.length) ended = true
  }

  while (pos < xml.length) {
    const next = xml.indexOf('<', pos)
    const end = next < 0 ? xml.length : next
    if (end > pos) {
      if (!stack.length) {
        if (xml.slice(pos, end).trim()) bad()
      } else if (time !== null && depthIs(5)) time += xml.slice(pos, Math.min(end, pos + 100))
    }
    if (next < 0) break
    const skip = xml.startsWith('<!--', next) ? '-->' : xml.startsWith('<?', next) ? '?>' : stack.length && xml.startsWith('<![CDATA[', next) ? ']]>' : ''
    if (skip) {
      const stop = xml.indexOf(skip, next + 2)
      if (stop < 0) bad()
      if (skip === ']]>' && time !== null && depthIs(5)) time += xml.slice(next + 9, Math.min(stop, next + 109))
      pos = stop + skip.length
      continue
    }
    TAG.lastIndex = next
    const m = TAG.exec(xml)
    if (!m || ended) return bad()
    pos = TAG.lastIndex
    const [, closing, name, attrs, selfClosing] = m
    if (closing) {
      if (attrs || selfClosing) bad()
      close(name)
      continue
    }
    if (!stack.length) {
      const prefix = /^((?:[^:]+:)?)gpx$/.exec(name)?.[1]
      if (prefix === undefined) return bad()
      core = ['gpx', 'trk', 'trkseg', 'trkpt', 'time'].map((n) => prefix + n)
    }
    if (stack.length >= MAX_DEPTH) bad()
    stack.push(name)
    if (depthIs(3)) {
      segments++
      fresh = true
    } else if (depthIs(4)) {
      if (++count > MAX_GPX_POINTS) throw new GpxError('points')
      const found: Record<string, string> = {}
      for (const [, key, a, b] of attrs.matchAll(ATTR)) if (key === 'lat' || key === 'lon') found[key] = a ?? b
      point = { lat: readDegrees(found.lat, 90), lng: readDegrees(found.lon, 180) }
    } else if (point && depthIs(5)) time = ''
    if (selfClosing) close(name)
  }
  if (!ended) bad()
  if (!count) throw new GpxError('track')
  if (!t.length) throw new GpxError(noZone ? 'zone' : 'time')
  return index(t, lat, lng, run, segment)
}

function index(t: number[], lat: number[], lng: number[], run: number[], segment: number[]): GpxTrack {
  const n = t.length
  const blocks: [number, number][] = []
  const spans: [number, number][] = []
  for (let i = 0; i < n; i++) {
    if (i && segment[i] === segment[i - 1]) {
      if (t[i] < t[i - 1]) blocks.push([t[i], t[i - 1]])
      const span = spans[spans.length - 1]
      span[0] = Math.min(span[0], t[i])
      span[1] = Math.max(span[1], t[i])
    } else spans.push([t[i], t[i]])
  }
  let end = -Infinity
  for (const [lo, hi] of spans.sort((a, b) => a[0] - b[0])) {
    if (lo < end) blocks.push([lo, Math.min(end, hi)])
    end = Math.max(end, hi)
  }
  const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => t[a] - t[b] || a - b)
  for (let i = 1; i < n; i++) {
    const a = order[i - 1], b = order[i]
    if (t[a] === t[b] && distanceMeters({ lat: lat[a], lng: lng[a] }, { lat: lat[b], lng: lng[b] }) > 1) blocks.push([t[a], t[a]])
  }
  const merged: number[] = []
  for (const [lo, hi] of blocks.sort((a, b) => a[0] - b[0])) {
    if (merged.length && lo <= merged[merged.length - 1]) merged[merged.length - 1] = Math.max(merged[merged.length - 1], hi)
    else merged.push(lo, hi)
  }
  return { t: Float64Array.from(t), lat: Float64Array.from(lat), lng: Float64Array.from(lng), run: Uint32Array.from(run), order, blocked: Float64Array.from(merged) }
}

/** 第一个不早于 at 的点在 order 里的位置 */
export function firstAt(track: GpxTrack, at: number): number {
  let lo = 0, hi = track.order.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (track.t[track.order[mid]] < at) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** 拍照前后严格早于、晚于该时刻的原始记录。恰好命中时，同一毫秒的记录只属于中间一行。 */
export function trackNeighbors(track: GpxTrack, at: number) {
  const { order, t } = track
  const i = firstAt(track, at)
  const exact = t[order[i]] === at
  return {
    before: i > 0 ? order[i - 1] : null,
    after: order[exact ? firstAt(track, at + 1) : i] ?? null,
    exact,
  }
}

function isBlocked({ blocked }: GpxTrack, from: number, to: number): boolean {
  let lo = 0, hi = blocked.length / 2
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (blocked[mid * 2 + 1] < from) lo = mid + 1
    else hi = mid
  }
  return lo * 2 < blocked.length && blocked[lo * 2] <= to
}

export type LinkProblem = 'conflict' | 'break' | 'gap' | 'meridian' | 'speed'

const tooFast = ({ t, lat, lng }: GpxTrack, a: number, b: number) =>
  distanceMeters({ lat: lat[a], lng: lng[a] }, { lat: lat[b], lng: lng[b] }) > MAX_SPEED * Math.max(1, (t[b] - t[a]) / 1000)

/** 点 a、b 之间能不能按时间比例估算位置；能返回 null。a、b 是时间上相邻的两点 */
export function linkProblem(track: GpxTrack, a: number, b: number, limitMs: number): LinkProblem | null {
  const { t, lng, run } = track
  if (isBlocked(track, t[a], t[b])) return 'conflict'
  if (run[a] !== run[b] || b !== a + 1) return 'break'
  if (t[b] - t[a] > limitMs) return 'gap'
  if (Math.abs(lng[a] - lng[b]) >= 180) return 'meridian'
  return tooFast(track, a, b) ? 'speed' : null
}

export type TrackMatch =
  // before、after：离前后两个记录点多少毫秒；正好落在记录点上时都是 0
  | { ok: true; lat: number; lng: number; before: number; after: number }
  | { ok: false; why: LinkProblem | 'outside' }

const round = (n: number) => Math.round(n * 1e7) / 1e7 // 约 1 厘米

/** 某个时刻在轨迹上的位置：先看有没有正好这一刻的记录点，没有再在同一段的前后两点之间估算 */
export function matchTrack(track: GpxTrack, at: number, limitMs: number): TrackMatch {
  const { t, lat, lng, run, order } = track
  const i = firstAt(track, at)
  const b = order[i]
  if (b !== undefined && t[b] === at) {
    if (isBlocked(track, at, at)) return { ok: false, why: 'conflict' }
    // 与前后记录点之间跳得不合理时，分不清是哪一点错了
    let last = i
    while (last + 1 < order.length && t[order[last + 1]] === at) last++
    const prev = order[i - 1], next = order[last + 1], end = order[last]
    if ((prev !== undefined && run[prev] === run[b] && b === prev + 1 && tooFast(track, prev, b)) ||
      (next !== undefined && run[next] === run[end] && next === end + 1 && tooFast(track, end, next))) return { ok: false, why: 'speed' }
    return { ok: true, lat: round(lat[b]), lng: round(lng[b]), before: 0, after: 0 }
  }
  const a = order[i - 1]
  if (a === undefined || b === undefined) return { ok: false, why: 'outside' }
  const why = linkProblem(track, a, b, limitMs)
  if (why) return { ok: false, why }
  const u = (at - t[a]) / (t[b] - t[a])
  return { ok: true, lat: round(lat[a] + u * (lat[b] - lat[a])), lng: round(lng[a] + u * (lng[b] - lng[a])), before: at - t[a], after: t[b] - at }
}
