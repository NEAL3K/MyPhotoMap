import { ui, isEnglish } from '../../composables/uiText'
import { keyOf, nameOf, type LibraryInfo, type LibraryMaintSummary, type SkipReason } from './types'

/**
 * 批量补齐 / 重新生成「真正会处理哪些」的统一算法：批量表底栏、关系图节点卡片、单个图库的维护行都用它，
 * 显示的张数只算真正会被生成的部分。哪个图库的哪一项跳过由后端算好（LibraryInfo.cacheSkip，规则在 server/src/services/cacheSkip.ts）。
 */

export type CacheKind = 'thumb' | 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
export type { SkipReason }

/** 高像素预览方式的统一文案与悬停提示（列表视图、关系图、批量表、设置中心共用，见 AgentDocs/COPY.md） */
export const PREVIEW_MODE_COPY = {
  eager: {
    get label() { return ui('常驻') },
    get tip() { return ui('扫描时就生成，一直保留，打开最快') },
  },
  'on-demand': {
    get label() { return ui('按需') },
    get tip() { return ui('打开照片时才生成；超出缓存上限后，先清掉最久没看的') },
  },
  off: {
    get label() { return ui('已关闭') },
    get option() { return isEnglish.value ? 'Off' : '关闭' },
    get tip() { return ui('已关闭，不再生成；已有预览继续使用') },
  },
} as const

export const CACHE_LIMIT_TIP = '只管「按需」的预览；「常驻」的不受影响'

export const CACHE_KINDS: { key: CacheKind; label: string; verb: string; rebuildNote: string }[] = [
  { key: 'thumb', get label() { return ui('缩略图') }, get verb() { return ui('缩略图') }, get rebuildNote() { return ui('会一并刷新占位图和迷你缩略图。') } },
  { key: 'mini-thumb', get label() { return ui('迷你缩略图') }, get verb() { return ui('迷你缩略图') }, get rebuildNote() { return ui('从已有缩略图重新生成。') } },
  { key: 'thumbhash', get label() { return ui('占位图') }, get verb() { return ui('占位图') }, get rebuildNote() { return ui('从已有缩略图重新计算。') } },
  { key: 'heic', get label() { return ui('HEIC 转换') }, get verb() { return ui('HEIC 转换') }, get rebuildNote() { return ui('会重新读取 HEIC 原图。') } },
  { key: 'preview', get label() { return ui('高像素预览') }, get verb() { return ui('高像素预览') }, get rebuildNote() { return ui('会重新读取高像素原图，覆盖已有预览。') } },
]

export const cacheKindLabel = (k: CacheKind) => CACHE_KINDS.find((c) => c.key === k)?.label ?? k

/** 这个图库的这一项会不会被批量补齐 / 重新生成跳过（后端给的结果）；不跳过返回 null */
export function skipReasonOf(kind: CacheKind, lib: Pick<LibraryInfo, 'cacheSkip'>): SkipReason | null {
  return kind === 'thumb' ? null : lib.cacheSkip[kind]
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
  /** 会生成的部分里，总共多少张、已经有多少张（被跳过时都是 0）：节点、卡片顶部的「已完成 X / Y」都用它 */
  total: number
  done: number
  /** 后台还没统计完：done 未知，不要当作 0 */
  counting?: boolean
  /** 缺着但补齐不了的张数，不算进 fill */
  blocked: number
  /** 正在进行的操作（「清理中」等）；有值时 done、fill、rebuild 都是 0 */
  busy?: string
}

/** 单个图库某一类缓存的处理张数 */
export function libKindPlan(kind: CacheKind, lib: LibraryInfo, s: LibraryMaintSummary | undefined): LibKindPlan {
  if (!s) return { fill: 0, rebuild: 0, skip: null, relevant: 0, total: 0, done: 0, blocked: 0 }
  const [total, counted, uncountable] =
    kind === 'thumb'
      ? [s.photoCount, s.thumbDone, s.thumbBlocked]
      : kind === 'mini-thumb'
        ? [s.photoCount, s.miniDone, s.miniBlocked]
        : kind === 'thumbhash'
          ? [s.photoCount, s.thumbhashDone, s.thumbhashBlocked]
          : kind === 'heic'
            ? [s.heicEligible, s.heicDone, s.heicBlocked]
            : [s.previewEligible, s.previewDone, s.previewBlocked]
  // 正在清理 / 生成：和还没统计完一样不给张数，另外也不能再点同一个操作
  const busy = s.busy?.[kind]
  const counting = !!busy || counted === null
  const done = busy ? 0 : (counted ?? 0)
  const blocked = busy ? 0 : (uncountable ?? 0)
  const pending = counting ? { counting: true, ...(busy ? { busy } : {}) } : {}
  const skip = skipReasonOf(kind, lib)
  if (skip) return { fill: 0, rebuild: 0, skip, relevant: total, total: 0, done: 0, blocked: 0, ...pending }
  const fill = counting ? 0 : Math.max(0, total - done - blocked)
  return { fill, rebuild: busy ? 0 : total, skip: null, relevant: total, total, done, blocked, ...pending }
}

/** 缺着但这一项补齐不了时的说法 */
export const blockedLabel = (kind: CacheKind) => (kind === 'mini-thumb' || kind === 'thumbhash' ? ui('缺缩略图') : ui('缺原图'))

/** 进度后面补一句「（N 张缺原图）」；没有就是空串 */
export const blockedNote = (kind: CacheKind, blocked: number) =>
  blocked > 0 ? ui('（{0} 张{1}）', blocked.toLocaleString(), blockedLabel(kind)) : ''

/**
 * 一类缓存现在处在哪种状态：还没统计完 / 正在操作、差几张、剩下的补齐不了、没有缺口。
 * 节点圆点和文字、批量表格子、单图库维护行都按它分支
 */
export function kindState(p: { counting?: boolean; fill: number; blocked: number }): 'counting' | 'gap' | 'blocked' | 'done' {
  if (p.counting) return 'counting'
  if (p.fill > 0) return 'gap'
  return p.blocked > 0 ? 'blocked' : 'done'
}

export type LibKindStatus = { text: string; warn: boolean; muted: boolean }

/**
 * 单个图库某一类缓存的一格状态文字（批量表的格子、关系图卡片的明细行共用）：
 * 「已关闭」「无 HEIC」「无大图」「统计中…」「已完成」「差 N 张」「N 张缺原图」或预览的「已存 / 可准备」。
 * 数字来自 libKindPlan，和节点、卡片顶部、补齐按钮同源。
 */
export function libKindStatus(kind: CacheKind, lib: LibraryInfo, s: LibraryMaintSummary | undefined): LibKindStatus {
  const p = libKindPlan(kind, lib, s)
  const counting = { text: p.busy ?? ui('统计中…'), warn: false, muted: true }
  if (p.busy) return counting
  if (kind === 'preview') {
    if (lib.previewMode === 'off') return { text: ui('已关闭'), warn: false, muted: true }
    if (!s) return { text: '—', warn: false, muted: false }
    if (p.relevant === 0) return { text: ui('无大图'), warn: false, muted: false }
    if (p.counting) return counting
    // 按需的图库没有「缺口」：只显示已有多少，不标黄
    const done = s.previewDone ?? 0
    return { text: `${done.toLocaleString()} / ${p.relevant.toLocaleString()}${blockedNote(kind, p.blocked)}`, warn: p.fill > 0, muted: false }
  }
  if (p.skip) return { text: ui('已关闭'), warn: false, muted: true }
  if (!s) return { text: '—', warn: false, muted: false }
  if (kind === 'heic' && p.total === 0) return { text: ui('无 HEIC'), warn: false, muted: false }
  const state = kindState(p)
  if (state === 'counting') return counting
  if (state === 'gap') return { text: ui('差 {0} 张{1}', p.fill.toLocaleString(), blockedNote(kind, p.blocked)), warn: true, muted: false }
  if (state === 'blocked') return { text: ui('{0} 张{1}', p.blocked.toLocaleString(), blockedLabel(kind)), warn: false, muted: false }
  return { text: ui('已完成'), warn: false, muted: false }
}

export type KindPlan = {
  key: CacheKind
  label: string
  rebuildNote: string
  fill: number
  rebuild: number
  /** 会生成的图库合计：总共多少张、已经有多少张 */
  total: number
  done: number
  blocked: number
  /** 会生成的图库（没被跳过的），不管有没有缺口 */
  activeLibs: LibraryInfo[]
  /** 补齐 / 重新生成各自要处理的图库（只含张数大于 0 的） */
  fillLibs: LibraryInfo[]
  rebuildLibs: LibraryInfo[]
  /** 因规则被跳过、且本来有东西可处理的图库 */
  skipped: { reason: SkipReason; libs: LibraryInfo[] }[]
  /** 后台还没统计完 */
  counting?: boolean
  /** 所选图库里有正在进行的操作；有值时不给补齐、重新生成 */
  busy?: string
}

export type BatchPlan = {
  kinds: KindPlan[]
  fillTotal: number
  rebuildTotal: number
}

// keyOf 统一从 ./types 引入（基于 pathCompareKey）

/** 图库是否可以立即登记重新扫描（未归属、离线或已有扫描任务时不可扫） */
export function isScannable(lib: Pick<LibraryInfo, 'root' | 'online'>, isScanning: boolean): boolean {
  return lib.root !== null && lib.online && !isScanning
}

export type BatchScanPlan = {
  scannable: LibraryInfo[]
  skippedCount: number
  disabled: boolean
  disabledTip: string
  skipText: string
}

/** 批量重新扫描的统一判定：批量表按钮、提示文字与登记逻辑共用同一口径 */
export function batchScanPlan(libs: LibraryInfo[], scanningKeys: Set<string>): BatchScanPlan {
  if (!libs.length) {
    return { scannable: [], skippedCount: 0, disabled: true, disabledTip: '', skipText: '' }
  }
  const scannable: LibraryInfo[] = []
  let hasOfflineOrNull = false
  let hasScanning = false
  for (const l of libs) {
    const scanning = scanningKeys.has(keyOf(l))
    if (isScannable(l, scanning)) {
      scannable.push(l)
    } else if (l.root === null || !l.online) {
      hasOfflineOrNull = true
    } else if (scanning) {
      hasScanning = true
    }
  }
  const skippedCount = libs.length - scannable.length
  if (scannable.length === 0) {
    const disabledTip = hasScanning
      ? (hasOfflineOrNull ? ui('所选图库都不能扫描（离线、未归属或正在扫描）') : ui('所选图库正在扫描'))
      : ui('所选图库都不能扫描（离线或未归属）')
    return { scannable, skippedCount, disabled: true, disabledTip, skipText: '' }
  }
  return {
    scannable,
    skippedCount,
    disabled: false,
    disabledTip: '',
    skipText: skippedCount > 0 ? ui('其中 {0} 个不能扫描，将跳过', skippedCount) : '',
  }
}

/** 所选图库的整体计划：每类各有多少张会被补齐 / 重新生成，哪些图库被跳过 */
export function batchPlan(libs: LibraryInfo[], summaries: Record<string, LibraryMaintSummary>): BatchPlan {
  const kinds: KindPlan[] = CACHE_KINDS.map((c) => {
    const fillLibs: LibraryInfo[] = []
    const rebuildLibs: LibraryInfo[] = []
    const skippedMap = new Map<SkipReason, LibraryInfo[]>()
    const activeLibs: LibraryInfo[] = []
    let fill = 0
    let rebuild = 0
    let total = 0
    let done = 0
    let blocked = 0
    let counting = false
    let busy: string | undefined
    for (const l of libs) {
      const p = libKindPlan(c.key, l, summaries[keyOf(l)])
      if (p.skip) {
        if (p.relevant > 0) skippedMap.set(p.skip, [...(skippedMap.get(p.skip) ?? []), l])
        continue
      }
      activeLibs.push(l)
      total += p.total
      done += p.done
      blocked += p.blocked
      if (p.counting) counting = true
      busy ??= p.busy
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
      fill: busy ? 0 : fill,
      rebuild: busy ? 0 : rebuild,
      total,
      done,
      blocked,
      activeLibs,
      fillLibs: busy ? [] : fillLibs,
      rebuildLibs: busy ? [] : rebuildLibs,
      skipped: [...skippedMap].map(([reason, ls]) => ({ reason, libs: ls })),
      ...(counting ? { counting: true } : {}),
      ...(busy ? { busy } : {}),
    }
  })
  return {
    kinds,
    fillTotal: kinds.reduce((n, k) => n + k.fill, 0),
    rebuildTotal: kinds.reduce((n, k) => n + k.rebuild, 0),
  }
}

/** 单个类别的计划（关系图节点、卡片顶部、补齐 / 重新生成按钮共用这一个入口，保证数字永远一致） */
export function kindPlanOf(kind: CacheKind, libs: LibraryInfo[], summaries: Record<string, LibraryMaintSummary>): KindPlan {
  return batchPlan(libs, summaries).kinds.find((k) => k.key === kind)!
}

/** 所选图库里「已经存了多少张」，不管这些图库现在会不会再生成（清理缓存按它判断有没有东西可清） */
export function generatedCount(kind: CacheKind, libs: LibraryInfo[], summaries: Record<string, LibraryMaintSummary>): number {
  let n = 0
  for (const l of libs) {
    const s = summaries[keyOf(l)]
    if (!s || s.busy?.[kind]) continue
    n += kind === 'thumb'
      ? (s.thumbDone ?? 0)
      : kind === 'mini-thumb'
        ? (s.miniDone ?? 0)
        : kind === 'thumbhash'
          ? (s.thumbhashDone ?? 0)
          : kind === 'heic'
            ? (s.heicDone ?? 0)
            : (s.previewDone ?? 0)
  }
  return n
}

/** 被跳过图库的一行说明，例如「1 个图库为按需，不计入」 */
export function skipNote(reason: SkipReason, count: number): string {
  if (reason === 'on-demand') return ui('{0} 个图库为按需，不计入', count)
  return ui('{0} 个图库已关闭，不计入', count)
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

export type StorageBytesEntry = {
  thumbs?: { bytes: number }
  miniThumbs?: { bytes: number }
  previews?: { bytes: number }
  screenPreviews?: { bytes: number }
}

/**
 * 单个图库某类缓存占用的字节数（节点、卡片右上角、各图库明细、按需缓存上限、单图库维护行、清理确认框共用同一口径）：
 * - 高像素预览：快照里有该图库记录就用它（包括 0，硬盘确实为 0 就显示 0），只有快照未就绪（缺该图库键）才回退 maint-summary
 * - 缩略图 / 迷你缩略图 / HEIC：取硬盘快照；占位图：取 maint-summary 的 thumbhashBytes
 */
export function cacheBytesOf(
  kind: CacheKind,
  lib: { root: string | null },
  summaries: Record<string, LibraryMaintSummary>,
  storageByKey?: Record<string, StorageBytesEntry>,
): number {
  const k = keyOf(lib)
  // 进行中：旧的大小也不显示
  if (summaries[k]?.busy?.[kind]) return 0
  const st = storageByKey?.[k]
  if (kind === 'thumb') return Math.max(0, st?.thumbs?.bytes ?? 0)
  if (kind === 'mini-thumb') return Math.max(0, st?.miniThumbs?.bytes ?? 0)
  if (kind === 'thumbhash') return Math.max(0, summaries[k]?.thumbhashBytes ?? 0)
  if (kind === 'heic') return Math.max(0, st?.previews?.bytes ?? 0)
  const disk = st?.screenPreviews?.bytes
  if (disk !== undefined) return Math.max(0, disk)
  return Math.max(0, summaries[k]?.previewBytes ?? 0)
}

export type PreviewScope = 'all' | 'eager' | 'on-demand'

export type PreviewSplit = {
  eagerLibs: LibraryInfo[]
  onDemandLibs: LibraryInfo[]
  offLibs: LibraryInfo[]
  /** 常驻 + 按需的图库数（N） */
  activeCount: number
  eagerDone: number
  eagerTotal: number
  eagerBytes: number
  eagerGapLibs: number
  eagerBlocked: number
  /** 常驻 / 按需各自是否还没统计完 */
  eagerCounting: boolean
  onDemandCounting: boolean
  eagerBusy?: string
  onDemandBusy?: string
  onDemandDone: number
  onDemandBytes: number
  /** 常驻 + 按需的大小之和（总节点与总卡片口径） */
  totalBytes: number
  /** 含已关闭图库的全部大小之和（顶部「缓存 xx MB」口径） */
  allBytes: number
}

/** 高像素预览按「常驻 / 按需 / 关闭」拆分的统一取数（关系图节点与三张预览卡片共用） */
export function previewSplitOf(
  libs: LibraryInfo[],
  summaries: Record<string, LibraryMaintSummary>,
  storageByKey?: Record<string, StorageBytesEntry>,
): PreviewSplit {
  const eagerLibs = libs.filter((l) => l.previewMode === 'eager')
  const onDemandLibs = libs.filter((l) => l.previewMode === 'on-demand')
  const offLibs = libs.filter((l) => l.previewMode === 'off')
  const eagerPlan = kindPlanOf('preview', eagerLibs, summaries)
  const eagerBytes = eagerLibs.reduce((n, l) => n + cacheBytesOf('preview', l, summaries, storageByKey), 0)
  const onDemandDone = generatedCount('preview', onDemandLibs, summaries)
  const onDemandBytes = onDemandLibs.reduce((n, l) => n + cacheBytesOf('preview', l, summaries, storageByKey), 0)
  const offBytes = offLibs.reduce((n, l) => n + cacheBytesOf('preview', l, summaries, storageByKey), 0)
  const totalBytes = eagerBytes + onDemandBytes
  return {
    eagerLibs,
    onDemandLibs,
    offLibs,
    activeCount: eagerLibs.length + onDemandLibs.length,
    eagerDone: eagerPlan.done,
    eagerTotal: eagerPlan.total,
    eagerBytes,
    eagerGapLibs: eagerPlan.fillLibs.length,
    eagerBlocked: eagerPlan.blocked,
    eagerCounting: !!eagerPlan.counting,
    onDemandCounting: onDemandLibs.some((l) => summaries[keyOf(l)]?.previewDone === null || !!summaries[keyOf(l)]?.busy?.preview),
    eagerBusy: eagerPlan.busy,
    onDemandBusy: onDemandLibs.map((l) => summaries[keyOf(l)]?.busy?.preview).find(Boolean),
    onDemandDone,
    onDemandBytes,
    totalBytes,
    allBytes: totalBytes + offBytes,
  }
}

/** 按需缓存上限进度条色阶：沿用高像素预览橙色由深到浅（6 档），不与缩略图蓝/迷你紫/占位青/HEIC 粉混淆 */
export const ON_DEMAND_SHADES = ['#b8650f', '#d07d1c', '#e9a23b', '#f0b866', '#f5cd92', '#f8dcb0'] as const
export const ON_DEMAND_OTHER_COLOR = '#c9b8a0'

export type OnDemandSegment = {
  key: string
  label: string
  bytes: number
  color: string
  widthPct: number
  isOther?: boolean
  memberKeys: string[]
}

export type OnDemandCachePlan = {
  totalBytes: number
  limitBytes: number
  freeBytes: number
  segments: OnDemandSegment[]
  focus: {
    key: string
    label: string
    bytes: number
    otherBytes: number
    color: string
    segments: (OnDemandSegment & { active: boolean })[]
  } | null
}

/**
 * 全部按需图库的缓存占用与分段计划（单图库卡片与全部图库卡片共用）：
 * - 按各按需图库占用字节降序稳定分配高像素预览橙色色阶，保证同一图库在两边颜色一致
 * - 超过 5 个（且余下 ≥ 2 个）或占比极小的尾部图库合并为「其他 N 个图库」
 * - 传入 focusLib 时额外算出单图库视角：只亮本图库一段，其余按需图库以灰色显示
 */
export function onDemandCachePlan(
  allLibs: LibraryInfo[],
  summaries: Record<string, LibraryMaintSummary>,
  storageByKey: Record<string, { screenPreviews?: { bytes: number } }> | undefined,
  limitBytes: number,
  focusLib?: LibraryInfo | null,
): OnDemandCachePlan {
  const safeLimit = Math.max(0, limitBytes)
  const onDemandLibs = allLibs
    .filter((l) => l.previewMode === 'on-demand')
    .map((l) => ({
      lib: l,
      key: keyOf(l),
      label: nameOf(l),
      bytes: cacheBytesOf('preview', l, summaries, storageByKey),
    }))

  const totalBytes = onDemandLibs.reduce((sum, x) => sum + x.bytes, 0)
  const freeBytes = Math.max(0, safeLimit - totalBytes)
  const denom = Math.max(safeLimit, totalBytes, 1)

  const nonEmpty = onDemandLibs
    .filter((x) => x.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes || a.key.localeCompare(b.key))

  // 决定单独展示哪些图库：最多 5 个橙色独立段；恰好 6 个时第 6 个直接用第 6 色显示原名，避免「其他 1 个图库」；
  // 多于 6 个时，前 5 个中占比极小（< 2% 且后方连自己 ≥ 2 个）也并入「其他 N 个图库」。
  let splitAt = nonEmpty.length
  if (nonEmpty.length > 6) {
    splitAt = 5
    for (let i = 1; i < 5; i++) {
      if (nonEmpty[i].bytes / totalBytes < 0.02 && nonEmpty.length - i >= 2) {
        splitAt = i
        break
      }
    }
  }

  const segments: OnDemandSegment[] = []
  for (let i = 0; i < splitAt; i++) {
    const it = nonEmpty[i]
    const color = i < ON_DEMAND_SHADES.length ? ON_DEMAND_SHADES[i] : ON_DEMAND_OTHER_COLOR
    segments.push({
      key: it.key,
      label: it.label,
      bytes: it.bytes,
      color,
      widthPct: (it.bytes / denom) * 100,
      memberKeys: [it.key],
    })
  }
  if (splitAt < nonEmpty.length) {
    const tail = nonEmpty.slice(splitAt)
    const tailBytes = tail.reduce((s, x) => s + x.bytes, 0)
    segments.push({
      key: '__other__',
      label: ui('其他 {0} 个图库', tail.length),
      bytes: tailBytes,
      color: ON_DEMAND_OTHER_COLOR,
      widthPct: (tailBytes / denom) * 100,
      isOther: true,
      memberKeys: tail.map((x) => x.key),
    })
  }

  let focus: OnDemandCachePlan['focus'] = null
  if (focusLib) {
    const fKey = keyOf(focusLib)
    const fLabel = nameOf(focusLib)
    const fBytes = cacheBytesOf('preview', focusLib, summaries, storageByKey)
    const hit = segments.find((s) => s.memberKeys.includes(fKey))
    const fColor = hit ? hit.color : ON_DEMAND_SHADES[0]
    const fSegments: (OnDemandSegment & { active: boolean })[] = []
    for (const s of segments) {
      if (s.key === fKey) {
        fSegments.push({ ...s, active: true })
      } else if (s.isOther && s.memberKeys.includes(fKey)) {
        // 本图库在「其他」合并段里：单图库视角把本图库独立亮出（沿用同色），其余留作灰色段
        if (fBytes > 0) {
          fSegments.push({
            key: fKey,
            label: fLabel,
            bytes: fBytes,
            color: fColor,
            widthPct: (fBytes / denom) * 100,
            memberKeys: [fKey],
            active: true,
          })
        }
        const restBytes = Math.max(0, s.bytes - fBytes)
        const restCount = s.memberKeys.length - 1
        if (restBytes > 0 && restCount > 0) {
          fSegments.push({
            key: '__other_rest__',
            label: restCount === 1 ? ui('其他按需图库') : ui('其他 {0} 个图库', restCount),
            bytes: restBytes,
            color: ON_DEMAND_OTHER_COLOR,
            widthPct: (restBytes / denom) * 100,
            isOther: true,
            memberKeys: s.memberKeys.filter((k) => k !== fKey),
            active: false,
          })
        }
      } else {
        fSegments.push({ ...s, active: false })
      }
    }
    focus = {
      key: fKey,
      label: fLabel,
      bytes: fBytes,
      otherBytes: Math.max(0, totalBytes - fBytes),
      color: fColor,
      segments: fSegments,
    }
  }

  return { totalBytes, limitBytes: safeLimit, freeBytes, segments, focus }
}
