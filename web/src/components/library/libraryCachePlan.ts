import type { LibraryInfo, LibraryMaintSummary } from './types'

/**
 * 批量补齐 / 重新生成「真正会处理哪些」的统一算法：批量表底栏、关系图节点卡片、单个图库的维护行都用它，
 * 显示的张数只算真正会被生成的部分。规则与后端 server/src/services/cacheRules.ts 保持一致（后端是最终把关的一方）：
 * - 迷你缩略图、占位图、HEIC 转换：该图库已停用这一项就跳过
 * - 高像素预览只有「预先生成」的图库才会被补齐 / 重新生成；「查看时生成」的图库等打开照片时才生成，「停用」的永远不生成，都跳过
 */

export type CacheKind = 'thumb' | 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
export type SkipReason = 'on-demand' | 'off' | 'disabled'

export const CACHE_KINDS: { key: CacheKind; label: string; verb: string; rebuildNote: string }[] = [
  { key: 'thumb', label: '缩略图', verb: '缩略图', rebuildNote: '会一并刷新从它派生的占位图和迷你缩略图。' },
  { key: 'mini-thumb', label: '迷你缩略图', verb: '迷你缩略图', rebuildNote: '从已有缩略图重新生成。' },
  { key: 'thumbhash', label: '占位图', verb: '占位图', rebuildNote: '从已有缩略图重新计算。' },
  { key: 'heic', label: 'HEIC 转换', verb: 'HEIC 转换', rebuildNote: '会重新读取 HEIC 原图。' },
  { key: 'preview', label: '高像素预览', verb: '高像素预览', rebuildNote: '会重新读取高像素原图，覆盖已有预览。' },
]

export const cacheKindLabel = (k: CacheKind) => CACHE_KINDS.find((c) => c.key === k)?.label ?? k

/** 这个图库的这一项会不会被批量补齐 / 重新生成跳过；不跳过返回 null */
export function skipReasonOf(kind: CacheKind, lib: LibraryInfo): SkipReason | null {
  if (kind === 'preview') {
    if (lib.previewMode === 'on-demand') return 'on-demand'
    if (lib.previewMode === 'off') return 'off'
    return null
  }
  if (kind === 'mini-thumb' || kind === 'thumbhash' || kind === 'heic') {
    return lib.disabledFeatures?.[kind] ? 'disabled' : null
  }
  return null
}

export type LibKindPlan = {
  /** 补齐会处理的张数（已把被跳过的算成 0） */
  fill: number
  /** 重新生成会处理的张数 */
  rebuild: number
  /** 被跳过的原因；被跳过时 fill / rebuild 都是 0 */
  skip: SkipReason | null
  /** 被跳过之前这一项本来有多少张可处理（用来决定要不要提示「不在此列」） */
  relevant: number
}

/** 单个图库某一类缓存的处理张数 */
export function libKindPlan(kind: CacheKind, lib: LibraryInfo, s: LibraryMaintSummary | undefined): LibKindPlan {
  if (!s) return { fill: 0, rebuild: 0, skip: null, relevant: 0 }
  let missing = 0
  let total = 0
  if (kind === 'thumb') {
    total = s.photoCount
    missing = s.photoCount - s.thumbDone
  } else if (kind === 'mini-thumb') {
    total = s.photoCount
    missing = s.photoCount - s.miniDone
  } else if (kind === 'thumbhash') {
    total = s.photoCount
    missing = s.photoCount - s.thumbhashDone
  } else if (kind === 'heic') {
    total = s.heicEligible
    missing = s.heicEligible - s.heicDone
  } else {
    total = s.previewEligible
    missing = s.previewEligible - s.previewDone
  }
  missing = Math.max(0, missing)
  const skip = skipReasonOf(kind, lib)
  if (skip) return { fill: 0, rebuild: 0, skip, relevant: total }
  return { fill: missing, rebuild: total, skip: null, relevant: total }
}

export type KindPlan = {
  key: CacheKind
  label: string
  rebuildNote: string
  fill: number
  rebuild: number
  /** 补齐 / 重新生成各自要处理的图库（只含张数大于 0 的） */
  fillLibs: LibraryInfo[]
  rebuildLibs: LibraryInfo[]
  /** 因规则被跳过、且本来有东西可处理的图库 */
  skipped: { reason: SkipReason; libs: LibraryInfo[] }[]
}

export type BatchPlan = {
  kinds: KindPlan[]
  fillTotal: number
  rebuildTotal: number
}

const keyOf = (l: { root: string | null }) => l.root ?? ''

/** 所选图库的整体计划：每类各有多少张会被补齐 / 重新生成，哪些图库被跳过 */
export function batchPlan(libs: LibraryInfo[], summaries: Record<string, LibraryMaintSummary>): BatchPlan {
  const kinds: KindPlan[] = CACHE_KINDS.map((c) => {
    const fillLibs: LibraryInfo[] = []
    const rebuildLibs: LibraryInfo[] = []
    const skippedMap = new Map<SkipReason, LibraryInfo[]>()
    let fill = 0
    let rebuild = 0
    for (const l of libs) {
      const p = libKindPlan(c.key, l, summaries[keyOf(l)])
      if (p.skip) {
        if (p.relevant > 0) skippedMap.set(p.skip, [...(skippedMap.get(p.skip) ?? []), l])
        continue
      }
      if (p.fill > 0) {
        fill += p.fill
        fillLibs.push(l)
      }
      if (p.rebuild > 0) {
        rebuild += p.rebuild
        rebuildLibs.push(l)
      }
    }
    return {
      key: c.key,
      label: c.label,
      rebuildNote: c.rebuildNote,
      fill,
      rebuild,
      fillLibs,
      rebuildLibs,
      skipped: [...skippedMap].map(([reason, ls]) => ({ reason, libs: ls })),
    }
  })
  return {
    kinds,
    fillTotal: kinds.reduce((n, k) => n + k.fill, 0),
    rebuildTotal: kinds.reduce((n, k) => n + k.rebuild, 0),
  }
}

/** 被跳过图库的一行说明，例如「2 个图库为查看时生成，不在此列」 */
export function skipNote(reason: SkipReason, count: number): string {
  if (reason === 'on-demand') return `${count} 个图库为查看时生成，不在此列`
  if (reason === 'off') return `${count} 个图库已停用预览，不在此列`
  return `${count} 个图库已停用这一项，不在此列`
}

/** 汇总所有类别里被跳过的说明（同一个图库、同一原因只说一次，按原因给出涉及的图库数） */
export function skipNotes(kinds: KindPlan[]): string[] {
  const byReason = new Map<SkipReason, Set<string>>()
  for (const k of kinds) {
    for (const s of k.skipped) {
      const set = byReason.get(s.reason) ?? new Set<string>()
      for (const l of s.libs) set.add(keyOf(l))
      byReason.set(s.reason, set)
    }
  }
  return [...byReason].map(([reason, set]) => skipNote(reason, set.size))
}
