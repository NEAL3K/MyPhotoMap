/**
 * 从一批单位向量里挑出画面相似的照片对。两两相比，但只留每张最像的几张，占用内存不随对数增长；
 * 每算一小段就让出一次，网页照常响应。
 */

/**
 * 分数到这个数才算画面相似。用 54 张公开样片定的：同一张照片裁切、缩小、调色、黑白、旋转、翻转后，每种都有 95% 以上在它之上；
 * 不同题材的 1377 对都不到 0.81。只用来决定列不列出来，不代表是同一张照片
 */
export const SIMILAR_MIN = 0.85
/** 每张照片最多列几张最像的 */
export const TOP_PER_PHOTO = 5
/** 从单张查找时最多列几张 */
export const TOP_FOR_ANCHOR = 24
/** 一次最多列这么多对，最像的在前 */
export const MAX_PAIRS = 1000
const SLICE_MS = 8

export type IndexPair = { i: number; j: number; score: number }

export function dot(a: Float32Array, b: Float32Array): number {
  let s0 = 0
  let s1 = 0
  let s2 = 0
  let s3 = 0
  for (let k = 0; k < a.length; k += 4) {
    s0 += a[k] * b[k]
    s1 += a[k + 1] * b[k + 1]
    s2 += a[k + 2] * b[k + 2]
    s3 += a[k + 3] * b[k + 3]
  }
  return s0 + s1 + s2 + s3
}

/**
 * anchor：只拿第一张和其余的比。
 * keep：这一对一定保留，不占名额（已忽略的：不挤掉别的，移回待看后也还在）
 */
export async function matchPairs(
  vectors: Float32Array[],
  { anchor = false, keep = () => false, min = SIMILAR_MIN }: { anchor?: boolean; keep?: (i: number, j: number) => boolean; min?: number } = {},
): Promise<IndexPair[]> {
  const limit = anchor ? TOP_FOR_ANCHOR : TOP_PER_PHOTO
  const best: IndexPair[][] = vectors.map(() => [])
  const kept: IndexPair[] = []
  const add = (at: number, pair: IndexPair) => {
    const list = best[at]
    if (list.length === limit && list[limit - 1].score >= pair.score) return
    let k = list.length
    while (k > 0 && list[k - 1].score < pair.score) k--
    list.splice(k, 0, pair)
    if (list.length > limit) list.pop()
  }
  let since = performance.now()
  for (let i = 0; i < (anchor ? Math.min(1, vectors.length) : vectors.length); i++) {
    for (let j = i + 1; j < vectors.length; j++) {
      if ((j & 255) === 0 && performance.now() - since > SLICE_MS) {
        await new Promise((resolve) => setImmediate(resolve))
        since = performance.now()
      }
      const score = dot(vectors[i], vectors[j])
      if (score < min) continue
      const pair = { i, j, score }
      if (keep(i, j)) kept.push(pair)
      else {
        add(i, pair)
        if (!anchor) add(j, pair)
      }
    }
  }
  const picked = [...new Set(best.flat())].sort((x, y) => y.score - x.score || x.i - y.i || x.j - y.j).slice(0, MAX_PAIRS)
  return [...picked, ...kept].sort((x, y) => y.score - x.score || x.i - y.i || x.j - y.j)
}

/**
 * 只把彼此直接命中的照片放在一组。按分数从高到低，先取尚未分组的一对，
 * 再从两者共同的候选里扩充。按组浏览时同一张只归入一组，其余直接命中仍可从照片发起查找。
 */
export function similarGroups(edges: [string, string][]): string[][] {
  const neighbors = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    if (!neighbors.has(a)) neighbors.set(a, new Set())
    neighbors.get(a)!.add(b)
  }
  for (const [a, b] of edges) {
    link(a, b)
    link(b, a)
  }
  const result: string[][] = []
  const placed = new Set<string>()
  for (const [a, b] of edges) {
    if (placed.has(a) || placed.has(b)) continue
    const group = [a, b]
    for (const id of neighbors.get(a)!) {
      if (!placed.has(id) && group.every((member) => neighbors.get(member)!.has(id))) group.push(id)
    }
    for (const member of group) placed.add(member)
    result.push(group)
  }
  return result
}
