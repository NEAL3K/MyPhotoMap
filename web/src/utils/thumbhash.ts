import { thumbHashToDataURL } from 'thumbhash'
import type { CSSProperties } from 'vue'
import type { Photo } from '../stores/photos'

// 每张 thumbhash 只解码一次并缓存在内存里，避免列表重渲染或再次打开查看器时重复计算
const decodedCache = new Map<string, string>()
const failedCache = new Set<string>()

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** 读取已缓存的 thumbhash 解码结果，不触发解码 */
export function getCachedThumbHash(hash?: string | null): string | null {
  if (!hash) return null
  return decodedCache.get(hash) ?? null
}

/** 将服务端返回的 base64 thumbhash 解码为 data URL；无效值返回 null */
export function decodeThumbHash(hash?: string | null): string | null {
  if (!hash) return null
  const hit = decodedCache.get(hash)
  if (hit) return hit
  if (failedCache.has(hash)) return null
  try {
    const url = thumbHashToDataURL(base64ToBytes(hash))
    decodedCache.set(hash, url)
    return url
  } catch {
    failedCache.add(hash)
    return null
  }
}

/**
 * 浏览器空闲时按给定顺序提前解码（一张约 0.2ms，一天上千张时集中在挂载那一刻解码能感觉到卡顿）。
 * 返回取消函数
 */
export function predecodeThumbHashes(hashes: (string | null | undefined)[]): () => void {
  if (typeof requestIdleCallback !== 'function') return () => {}
  let i = 0
  let id = 0
  const step = (deadline: IdleDeadline) => {
    while (i < hashes.length && deadline.timeRemaining() > 1) decodeThumbHash(hashes[i++])
    if (i < hashes.length) id = requestIdleCallback(step)
  }
  id = requestIdleCallback(step)
  return () => cancelIdleCallback(id)
}

/** 解析平均色字段 avg(r,g,b) 为 CSS rgb() 字符串；无效返回 null */
export function parseAvgColor(thumbnailHash?: string | null): string | null {
  if (!thumbnailHash) return null
  const m = thumbnailHash.match(/^avg\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/)
  if (!m) return null
  return `rgb(${m[1]}, ${m[2]}, ${m[3]})`
}

/** 占位背景样式：thumbhash → 平均色 → undefined（回退现有灰底 CSS） */
export function placeholderStyle(photo: Pick<Photo, 'thumbhash' | 'thumbnailHash'> | null | undefined): CSSProperties | undefined {
  if (!photo) return undefined
  const dataUrl = decodeThumbHash(photo.thumbhash)
  if (dataUrl) {
    return {
      backgroundImage: `url("${dataUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    }
  }
  const avg = parseAvgColor(photo.thumbnailHash)
  if (avg) return { backgroundColor: avg }
  return undefined
}
