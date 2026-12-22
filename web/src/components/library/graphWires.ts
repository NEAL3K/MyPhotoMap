import type { FeatureKey, LibraryInfo, PreviewMode } from './types'
import { keyOf } from './types'
import { pathCompareKey } from '../../utils/folderPath'

/**
 * 关系图拖线连节点的纯函数逻辑：
 * - 连线拓扑、状态计算（已连上 / 未连上 / 部分开启 / 锁住 / 分支）
 * - 连 / 断 / 从黑白球补开 / 改连 / 切换常驻与按需的「含义计算」
 * - 撤销快照生成、分组与批量执行失败回滚
 * 不依赖 Vue 或 DOM，可直接被 server/test 里的 tsx --test 引用测试。
 */

export type GraphNodeKey =
  | 'orig'
  | 'thumb'
  | 'mini-thumb'
  | 'thumbhash'
  | 'heic'
  | 'preview'
  | 'preview-eager'
  | 'preview-on-demand'
  | 'gps'
  | 'geocode'

export type ToggleableFeature = FeatureKey
export type WireKind = 'locked' | 'feature' | 'preview' | 'preview-branch'

export type WireSpec = {
  /** 与现有连线一致，以指向的目标节点命名 */
  key: Exclude<GraphNodeKey, 'orig'>
  source: GraphNodeKey
  target: Exclude<GraphNodeKey, 'orig'>
  kind: WireKind
  feature?: FeatureKey
  branch?: 'eager' | 'on-demand'
}

export const WIRE_SPECS: readonly WireSpec[] = [
  { key: 'thumb', source: 'orig', target: 'thumb', kind: 'locked' },
  { key: 'heic', source: 'orig', target: 'heic', kind: 'feature', feature: 'heic' },
  { key: 'preview', source: 'orig', target: 'preview', kind: 'preview' },
  { key: 'gps', source: 'orig', target: 'gps', kind: 'locked' },
  { key: 'mini-thumb', source: 'thumb', target: 'mini-thumb', kind: 'feature', feature: 'mini-thumb' },
  { key: 'thumbhash', source: 'thumb', target: 'thumbhash', kind: 'feature', feature: 'thumbhash' },
  { key: 'geocode', source: 'gps', target: 'geocode', kind: 'feature', feature: 'geocode' },
  { key: 'preview-eager', source: 'preview', target: 'preview-eager', kind: 'preview-branch', branch: 'eager' },
  { key: 'preview-on-demand', source: 'preview', target: 'preview-on-demand', kind: 'preview-branch', branch: 'on-demand' },
] as const

export const WIRE_BY_TARGET: Record<Exclude<GraphNodeKey, 'orig'>, WireSpec> = Object.fromEntries(
  WIRE_SPECS.map((w) => [w.target, w]),
) as Record<Exclude<GraphNodeKey, 'orig'>, WireSpec>

export const OUTPUT_NODES: readonly GraphNodeKey[] = ['orig', 'thumb', 'preview', 'gps'] as const

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  'mini-thumb': '迷你缩略图',
  thumbhash: '占位图',
  heic: 'HEIC 转换',
  geocode: '地名',
}

export type RememberedPreviewModes = Record<string, 'eager' | 'on-demand'>

export const PREVIEW_MODE_MEMORY_STORAGE_KEY = 'libraryPreviewModeMemory'

export function readRememberedPreviewModes(storage?: Pick<Storage, 'getItem'> | null): RememberedPreviewModes {
  if (!storage) return {}
  try {
    const raw = storage.getItem(PREVIEW_MODE_MEMORY_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: RememberedPreviewModes = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (v === 'eager' || v === 'on-demand') out[k ? pathCompareKey(k) : ''] = v
    }
    return out
  } catch {
    return {}
  }
}

export function saveRememberedPreviewModes(
  memory: RememberedPreviewModes,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  if (!storage) return
  try {
    storage.setItem(PREVIEW_MODE_MEMORY_STORAGE_KEY, JSON.stringify(memory))
  } catch {
    // 忽略存储配额或隐私模式异常
  }
}

/** 恢复某个图库断开前记下的高像素预览模式；没有记录默认按需（与新图库的默认一致） */
export function rememberedPreviewModeOf(
  libKey: string,
  memory: RememberedPreviewModes,
): 'eager' | 'on-demand' {
  const v = memory[libKey]
  return v === 'eager' || v === 'on-demand' ? v : 'on-demand'
}

export function isWireSpec(k: GraphNodeKey): k is Exclude<GraphNodeKey, 'orig'> {
  return k !== 'orig'
}

export type WireState = {
  spec: WireSpec
  /** locked：不可断开；connected：全部开启或分支有图库；disconnected：全部关闭或分支为空；partial：部分图库开启 */
  state: 'locked' | 'connected' | 'disconnected' | 'partial'
  /** 是否画出这条连线（关闭、分支为空、或父级高像素预览关闭时不画） */
  visible: boolean
  /** 当前开启的图库数（分支线为该分支的图库数） */
  onCount: number
  /** 范围内总图库数 */
  total: number
  /** 是否画中间黑白球（仅普通可开关连线和原图→高像素预览在多图库部分开启时为 true） */
  showHalfBall: boolean
  /** 中点之后的后半段是否为虚线（仅部分开启的黑白球连线为 true，分支线整条保持实线） */
  tailDashed: boolean
  /** 是否画分支个数小标签（范围多于 1 个图库且该分支有图库时为 true） */
  showBranchCount: boolean
}

export type WireStateMap = Record<Exclude<GraphNodeKey, 'orig'>, WireState>

/** 计算范围内所有连线的状态 */
export function computeWireStates(libs: LibraryInfo[]): WireStateMap {
  const total = libs.length
  const activePreviewLibs = libs.filter((l) => l.previewMode !== 'off')
  const eagerCount = libs.filter((l) => l.previewMode === 'eager').length
  const onDemandCount = libs.filter((l) => l.previewMode === 'on-demand').length
  const previewAllOff = total > 0 && activePreviewLibs.length === 0

  const makeFeatureState = (spec: WireSpec): WireState => {
    const f = spec.feature!
    const onCount = libs.filter((l) => !l.disabledFeatures?.[f]).length
    if (total === 0) {
      return { spec, state: 'disconnected', visible: false, onCount: 0, total: 0, showHalfBall: false, tailDashed: false, showBranchCount: false }
    }
    if (onCount === total) {
      return { spec, state: 'connected', visible: true, onCount, total, showHalfBall: false, tailDashed: false, showBranchCount: false }
    }
    if (onCount === 0) {
      return { spec, state: 'disconnected', visible: true, onCount: 0, total, showHalfBall: false, tailDashed: false, showBranchCount: false }
    }
    const half = total > 1
    return { spec, state: 'partial', visible: true, onCount, total, showHalfBall: half, tailDashed: half, showBranchCount: false }
  }

  const pvOnCount = activePreviewLibs.length
  const previewState: WireState =
    total === 0
      ? { spec: WIRE_BY_TARGET.preview, state: 'disconnected', visible: false, onCount: 0, total: 0, showHalfBall: false, tailDashed: false, showBranchCount: false }
      : pvOnCount === total
        ? { spec: WIRE_BY_TARGET.preview, state: 'connected', visible: true, onCount: pvOnCount, total, showHalfBall: false, tailDashed: false, showBranchCount: false }
        : pvOnCount === 0
          ? { spec: WIRE_BY_TARGET.preview, state: 'disconnected', visible: false, onCount: 0, total, showHalfBall: false, tailDashed: false, showBranchCount: false }
          : { spec: WIRE_BY_TARGET.preview, state: 'partial', visible: true, onCount: pvOnCount, total, showHalfBall: total > 1, tailDashed: total > 1, showBranchCount: false }

  const makeBranchState = (spec: WireSpec, count: number): WireState => {
    const visible = total > 0 && !previewAllOff && count > 0
    return {
      spec,
      state: visible ? 'connected' : 'disconnected',
      visible,
      onCount: count,
      total: activePreviewLibs.length,
      showHalfBall: false,
      tailDashed: false,
      showBranchCount: total > 1 && visible,
    }
  }

  return {
    thumb: { spec: WIRE_BY_TARGET.thumb, state: 'locked', visible: total > 0, onCount: total, total, showHalfBall: false, tailDashed: false, showBranchCount: false },
    gps: { spec: WIRE_BY_TARGET.gps, state: 'locked', visible: total > 0, onCount: total, total, showHalfBall: false, tailDashed: false, showBranchCount: false },
    heic: makeFeatureState(WIRE_BY_TARGET.heic),
    'mini-thumb': makeFeatureState(WIRE_BY_TARGET['mini-thumb']),
    thumbhash: makeFeatureState(WIRE_BY_TARGET.thumbhash),
    geocode: makeFeatureState(WIRE_BY_TARGET.geocode),
    preview: previewState,
    'preview-eager': makeBranchState(WIRE_BY_TARGET['preview-eager'], eagerCount),
    'preview-on-demand': makeBranchState(WIRE_BY_TARGET['preview-on-demand'], onDemandCount),
  }
}

/** 根据连线状态判断某个节点是否应按「关闭 / 断开」样式显示（不包含分支为空的淡化） */
export function isWireDisconnected(nodeKey: GraphNodeKey, wires: WireStateMap): boolean {
  if (nodeKey === 'orig') return false
  const w = wires[nodeKey]
  if (nodeKey === 'preview-eager' || nodeKey === 'preview-on-demand') {
    return wires.preview.state === 'disconnected' || w.state === 'disconnected'
  }
  return w.state === 'disconnected'
}

/** 高像素预览是否全部关闭（此时常驻 / 按需第二行写「—」） */
export function isPreviewParentOff(wires: WireStateMap): boolean {
  return wires.preview.total > 0 && wires.preview.state === 'disconnected'
}

/** 从普通 feature 节点输出圆点拖动时，有哪些还没全开的目标可以连 */
export function validTargetsFrom(
  source: GraphNodeKey,
  libs: LibraryInfo[],
  opts?: { excludeTarget?: GraphNodeKey },
): Exclude<GraphNodeKey, 'orig'>[] {
  if (!libs.length) return []
  const wires = computeWireStates(libs)
  const out: Exclude<GraphNodeKey, 'orig'>[] = []
  for (const spec of WIRE_SPECS) {
    if (spec.source !== source) continue
    if (spec.kind === 'locked') continue
    if (opts?.excludeTarget && spec.target === opts.excludeTarget) continue
    if (spec.kind === 'preview-branch') {
      // 高像素预览全关时不允许连分支；只要另一个分支有图库，就可把它们改过来
      if (isPreviewParentOff(wires)) continue
      const other: Exclude<GraphNodeKey, 'orig'> = spec.branch === 'eager' ? 'preview-on-demand' : 'preview-eager'
      if (wires[other].onCount > 0) out.push(spec.target)
      continue
    }
    const ws = wires[spec.target]
    if (ws.state === 'disconnected' || ws.state === 'partial') out.push(spec.target)
  }
  return out
}

/** 从某个节点的输入圆点按住拖动时，是否允许发起拖线 */
export function canDragInputPort(target: Exclude<GraphNodeKey, 'orig'>, libs: LibraryInfo[]): boolean {
  if (!libs.length) return false
  const wires = computeWireStates(libs)
  const ws = wires[target]
  if (ws.state === 'locked') return false
  return ws.state === 'connected' || ws.state === 'partial'
}

/** 从某个节点的输出圆点按住拖动时，是否允许发起拖线 */
export function canDragOutputPort(source: GraphNodeKey, libs: LibraryInfo[]): boolean {
  return validTargetsFrom(source, libs).length > 0
}

/** 单次设置写入指令（直接对应后端批量接口） */
export type SettingChange =
  | { kind: 'feature'; feature: FeatureKey; roots: (string | null)[]; disabled: boolean }
  | { kind: 'preview-mode'; roots: (string | null)[]; mode: PreviewMode }

export type WireBlockReason = 'locked-thumb' | 'locked-gps' | 'last-preview-branch' | 'invalid-target' | 'no-libs'

export type WireActionKind = 'connect' | 'connect-rest' | 'disconnect' | 'rewire' | 'switch-branch'

export type WirePlan =
  | { type: 'noop' }
  | { type: 'blocked'; reason: WireBlockReason; shakeNode?: GraphNodeKey }
  | {
      type: 'confirm-branch'
      fromBranch: 'eager' | 'on-demand'
      toBranch: 'eager' | 'on-demand'
      targets: LibraryInfo[]
      changes: SettingChange[]
      undoChanges: SettingChange[]
      memoryPatch: RememberedPreviewModes
    }
  | {
      type: 'apply'
      action: WireActionKind
      featureOrPreview: FeatureKey | 'preview' | 'preview-branch'
      fromNode?: GraphNodeKey
      toNode?: GraphNodeKey
      targets: LibraryInfo[]
      /** 本次实际改变状态的图库数 */
      affectedCount: number
      /** 切换单个图库分支时的名称 */
      fromBranch?: 'eager' | 'on-demand'
      toBranch?: 'eager' | 'on-demand'
      changes: SettingChange[]
      undoChanges: SettingChange[]
      memoryPatch: RememberedPreviewModes
    }

/** 改动指令里的根路径对应的图库键；匹配图库一律用它，不能拿原样路径比（Windows 路径的键是小写） */
const rootKey = (root: string | null) => keyOf({ root })

/** 把同类型、同目标值的改动合并去重 */
export function mergeSettingChanges(changes: SettingChange[]): SettingChange[] {
  const featMap = new Map<string, { feature: FeatureKey; disabled: boolean; roots: Map<string, string | null> }>()
  const pvMap = new Map<PreviewMode, Map<string, string | null>>()
  const order: ('feat' | 'pv')[] = []
  for (const ch of changes) {
    if (!ch.roots.length) continue
    if (ch.kind === 'feature') {
      const id = `${ch.feature}:${ch.disabled ? '1' : '0'}`
      let entry = featMap.get(id)
      if (!entry) {
        entry = { feature: ch.feature, disabled: ch.disabled, roots: new Map() }
        featMap.set(id, entry)
        order.push('feat')
      }
      for (const r of ch.roots) entry.roots.set(rootKey(r), r)
    } else {
      let roots = pvMap.get(ch.mode)
      if (!roots) {
        roots = new Map()
        pvMap.set(ch.mode, roots)
        order.push('pv')
      }
      for (const r of ch.roots) roots.set(rootKey(r), r)
    }
  }
  const out: SettingChange[] = []
  for (const entry of featMap.values()) {
    if (entry.roots.size > 0) {
      out.push({ kind: 'feature', feature: entry.feature, disabled: entry.disabled, roots: [...entry.roots.values()] })
    }
  }
  for (const [mode, roots] of pvMap.entries()) {
    if (roots.size > 0) {
      out.push({ kind: 'preview-mode', mode, roots: [...roots.values()] })
    }
  }
  return out
}

/** 给定改动前的 libs 与即将执行的 changes，生成精确恢复原样的 undoChanges */
export function buildUndoChanges(libs: LibraryInfo[], changes: SettingChange[]): SettingChange[] {
  const byKey = new Map(libs.map((l) => [keyOf(l), l]))
  const raw: SettingChange[] = []
  for (const ch of changes) {
    if (ch.kind === 'feature') {
      const prevTrue: (string | null)[] = []
      const prevFalse: (string | null)[] = []
      for (const r of ch.roots) {
        const l = byKey.get(rootKey(r))
        if (!l) continue
        if (l.disabledFeatures?.[ch.feature]) prevTrue.push(l.root)
        else prevFalse.push(l.root)
      }
      if (prevTrue.length) raw.push({ kind: 'feature', feature: ch.feature, disabled: true, roots: prevTrue })
      if (prevFalse.length) raw.push({ kind: 'feature', feature: ch.feature, disabled: false, roots: prevFalse })
    } else {
      const byMode = new Map<PreviewMode, (string | null)[]>()
      for (const r of ch.roots) {
        const l = byKey.get(rootKey(r))
        if (!l) continue
        const list = byMode.get(l.previewMode) ?? []
        list.push(l.root)
        byMode.set(l.previewMode, list)
      }
      for (const [mode, roots] of byMode.entries()) {
        raw.push({ kind: 'preview-mode', mode, roots })
      }
    }
  }
  return mergeSettingChanges(raw)
}

/** 计算「打开」一个非分支目标所需的 changes 与 memoryPatch */
function buildEnableChanges(
  target: Exclude<GraphNodeKey, 'orig'>,
  libs: LibraryInfo[],
  memory: RememberedPreviewModes,
): { targets: LibraryInfo[]; changes: SettingChange[]; memoryPatch: RememberedPreviewModes } {
  const spec = WIRE_BY_TARGET[target]
  if (spec.kind === 'feature') {
    const f = spec.feature!
    const offLibs = libs.filter((l) => !!l.disabledFeatures?.[f])
    return {
      targets: offLibs,
      changes: offLibs.length ? [{ kind: 'feature', feature: f, roots: offLibs.map((l) => l.root), disabled: false }] : [],
      memoryPatch: {},
    }
  }
  if (spec.kind === 'preview') {
    const offLibs = libs.filter((l) => l.previewMode === 'off')
    const byMode = new Map<'eager' | 'on-demand', (string | null)[]>()
    for (const l of offLibs) {
      const restored = rememberedPreviewModeOf(keyOf(l), memory)
      const list = byMode.get(restored) ?? []
      list.push(l.root)
      byMode.set(restored, list)
    }
    const changes: SettingChange[] = [...byMode.entries()].map(([mode, roots]) => ({
      kind: 'preview-mode',
      mode,
      roots,
    }))
    return { targets: offLibs, changes, memoryPatch: {} }
  }
  return { targets: [], changes: [], memoryPatch: {} }
}

/** 计算「关闭」一个非分支目标所需的 changes 与 memoryPatch */
function buildDisableChanges(
  target: Exclude<GraphNodeKey, 'orig'>,
  libs: LibraryInfo[],
): { targets: LibraryInfo[]; changes: SettingChange[]; memoryPatch: RememberedPreviewModes } {
  const spec = WIRE_BY_TARGET[target]
  if (spec.kind === 'feature') {
    const f = spec.feature!
    const onLibs = libs.filter((l) => !l.disabledFeatures?.[f])
    return {
      targets: onLibs,
      changes: onLibs.length ? [{ kind: 'feature', feature: f, roots: onLibs.map((l) => l.root), disabled: true }] : [],
      memoryPatch: {},
    }
  }
  if (spec.kind === 'preview') {
    const onLibs = libs.filter((l) => l.previewMode !== 'off')
    const memoryPatch: RememberedPreviewModes = {}
    for (const l of onLibs) {
      if (l.previewMode === 'eager' || l.previewMode === 'on-demand') {
        memoryPatch[keyOf(l)] = l.previewMode
      }
    }
    return {
      targets: onLibs,
      changes: onLibs.length ? [{ kind: 'preview-mode', mode: 'off', roots: onLibs.map((l) => l.root) }] : [],
      memoryPatch,
    }
  }
  return { targets: [], changes: [], memoryPatch: {} }
}

/** 切换高像素预览分支的计划（范围 1 个图库直接改，多个图库需弹确认框） */
function planBranchSwitch(
  toBranch: 'eager' | 'on-demand',
  libs: LibraryInfo[],
): WirePlan {
  const fromBranch: 'eager' | 'on-demand' = toBranch === 'eager' ? 'on-demand' : 'eager'
  const movingLibs = libs.filter((l) => l.previewMode === fromBranch)
  if (!movingLibs.length) return { type: 'noop' }
  const changes: SettingChange[] = [{ kind: 'preview-mode', mode: toBranch, roots: movingLibs.map((l) => l.root) }]
  const undoChanges = buildUndoChanges(libs, changes)
  if (libs.length === 1) {
    return {
      type: 'apply',
      action: 'switch-branch',
      featureOrPreview: 'preview-branch',
      fromBranch,
      toBranch,
      targets: movingLibs,
      affectedCount: movingLibs.length,
      changes,
      undoChanges,
      memoryPatch: {},
    }
  }
  return {
    type: 'confirm-branch',
    fromBranch,
    toBranch,
    targets: movingLibs,
    changes,
    undoChanges,
    memoryPatch: {},
  }
}

/** 在锁图标上按下：返回阻断原因和要抖动的节点 */
export function planLockedPress(target: GraphNodeKey): WirePlan {
  if (target === 'thumb') return { type: 'blocked', reason: 'locked-thumb', shakeNode: 'thumb' }
  if (target === 'gps') return { type: 'blocked', reason: 'locked-gps', shakeNode: 'gps' }
  return { type: 'noop' }
}

/** 从源节点的输出圆点拖到目标节点 */
export function planConnect(
  source: GraphNodeKey,
  target: GraphNodeKey,
  libs: LibraryInfo[],
  memory: RememberedPreviewModes,
): WirePlan {
  if (!libs.length) return { type: 'blocked', reason: 'no-libs' }
  if (!isWireSpec(target)) return { type: 'blocked', reason: 'invalid-target' }
  const spec = WIRE_BY_TARGET[target]
  if (spec.source !== source) return { type: 'blocked', reason: 'invalid-target' }
  if (spec.kind === 'locked') return planLockedPress(target)
  if (spec.kind === 'preview-branch') {
    const wires = computeWireStates(libs)
    if (isPreviewParentOff(wires)) return { type: 'blocked', reason: 'invalid-target' }
    return planBranchSwitch(spec.branch!, libs)
  }
  const { targets, changes, memoryPatch } = buildEnableChanges(target, libs, memory)
  if (!changes.length) return { type: 'noop' }
  const wires = computeWireStates(libs)
  const isPartial = wires[target].state === 'partial'
  return {
    type: 'apply',
    action: isPartial ? 'connect-rest' : 'connect',
    featureOrPreview: spec.kind === 'preview' ? 'preview' : spec.feature!,
    toNode: target,
    targets,
    affectedCount: targets.length,
    changes,
    undoChanges: buildUndoChanges(libs, changes),
    memoryPatch,
  }
}

/** 从黑白球按住拖到目标节点：只打开剩下没开的图库 */
export function planConnectPartial(
  target: GraphNodeKey,
  libs: LibraryInfo[],
  memory: RememberedPreviewModes,
): WirePlan {
  if (!libs.length) return { type: 'blocked', reason: 'no-libs' }
  if (!isWireSpec(target)) return { type: 'blocked', reason: 'invalid-target' }
  const spec = WIRE_BY_TARGET[target]
  if (spec.kind !== 'feature' && spec.kind !== 'preview') return { type: 'blocked', reason: 'invalid-target' }
  const wires = computeWireStates(libs)
  if (wires[target].state !== 'partial') return { type: 'noop' }
  const { targets, changes, memoryPatch } = buildEnableChanges(target, libs, memory)
  if (!changes.length) return { type: 'noop' }
  return {
    type: 'apply',
    action: 'connect-rest',
    featureOrPreview: spec.kind === 'preview' ? 'preview' : spec.feature!,
    toNode: target,
    targets,
    affectedCount: targets.length,
    changes,
    undoChanges: buildUndoChanges(libs, changes),
    memoryPatch,
  }
}

/** 把已连上的输入圆点拖到空白处（断开） */
export function planDisconnect(
  target: GraphNodeKey,
  libs: LibraryInfo[],
): WirePlan {
  if (!libs.length) return { type: 'blocked', reason: 'no-libs' }
  if (!isWireSpec(target)) return { type: 'blocked', reason: 'invalid-target' }
  const spec = WIRE_BY_TARGET[target]
  if (spec.kind === 'locked') return planLockedPress(target)
  if (spec.kind === 'preview-branch') {
    const other: 'eager' | 'on-demand' = spec.branch === 'eager' ? 'on-demand' : 'eager'
    const fromCount = libs.filter((l) => l.previewMode === spec.branch).length
    const otherCount = libs.filter((l) => l.previewMode === other).length
    if (fromCount === 0) return { type: 'noop' }
    if (otherCount === 0) {
      return { type: 'blocked', reason: 'last-preview-branch', shakeNode: target }
    }
    return planBranchSwitch(other, libs)
  }
  const { targets, changes, memoryPatch } = buildDisableChanges(target, libs)
  if (!changes.length) return { type: 'noop' }
  return {
    type: 'apply',
    action: 'disconnect',
    featureOrPreview: spec.kind === 'preview' ? 'preview' : spec.feature!,
    fromNode: target,
    targets,
    affectedCount: targets.length,
    changes,
    undoChanges: buildUndoChanges(libs, changes),
    memoryPatch,
  }
}

/** 把一条已连线的输入圆点拖到同一个源节点的另一个可连目标上（改连） */
export function planRewire(
  fromTarget: GraphNodeKey,
  toTarget: GraphNodeKey,
  libs: LibraryInfo[],
  memory: RememberedPreviewModes,
): WirePlan {
  if (fromTarget === toTarget) return { type: 'noop' }
  if (!libs.length) return { type: 'blocked', reason: 'no-libs' }
  if (!isWireSpec(fromTarget) || !isWireSpec(toTarget)) return { type: 'blocked', reason: 'invalid-target' }
  const fromSpec = WIRE_BY_TARGET[fromTarget]
  const toSpec = WIRE_BY_TARGET[toTarget]
  if (fromSpec.source !== toSpec.source) return { type: 'blocked', reason: 'invalid-target' }
  if (fromSpec.kind === 'locked') return planLockedPress(fromTarget)
  if (toSpec.kind === 'locked') return { type: 'blocked', reason: 'invalid-target' }

  // 高像素预览分支之间改连 = 把原分支的图库全改到另一个分支
  if (fromSpec.kind === 'preview-branch' && toSpec.kind === 'preview-branch') {
    const wires = computeWireStates(libs)
    if (isPreviewParentOff(wires)) return { type: 'blocked', reason: 'invalid-target' }
    return planBranchSwitch(toSpec.branch!, libs)
  }

  // 如果目标已经全开，不算可改连目标，视作无操作
  const valid = validTargetsFrom(fromSpec.source, libs, { excludeTarget: fromTarget })
  if (!valid.includes(toTarget)) return { type: 'blocked', reason: 'invalid-target' }

  const dis = buildDisableChanges(fromTarget, libs)
  const en = buildEnableChanges(toTarget, libs, memory)
  const changes = mergeSettingChanges([...dis.changes, ...en.changes])
  if (!changes.length) return { type: 'noop' }
  return {
    type: 'apply',
    action: 'rewire',
    featureOrPreview: toSpec.kind === 'preview' ? 'preview' : toSpec.feature!,
    fromNode: fromTarget,
    toNode: toTarget,
    targets: [...dis.targets, ...en.targets],
    affectedCount: dis.targets.length + en.targets.length,
    changes,
    undoChanges: buildUndoChanges(libs, changes),
    memoryPatch: { ...dis.memoryPatch, ...en.memoryPatch },
  }
}

/** 根据 changes 把前端 libs 副本就地算出更新后的新数组（用于即时更新界面状态或回滚） */
export function applyChangesToLibs(libs: LibraryInfo[], changes: SettingChange[]): LibraryInfo[] {
  const byKey = new Map(libs.map((l) => [keyOf(l), l]))
  const updated = new Map<string, LibraryInfo>()
  for (const ch of changes) {
    for (const r of ch.roots) {
      const k = rootKey(r)
      const base = updated.get(k) ?? byKey.get(k)
      if (!base) continue
      if (ch.kind === 'feature') {
        updated.set(k, {
          ...base,
          disabledFeatures: { ...base.disabledFeatures, [ch.feature]: ch.disabled },
        })
      } else {
        updated.set(k, { ...base, previewMode: ch.mode })
      }
    }
  }
  return libs.map((l) => updated.get(keyOf(l)) ?? l)
}

/**
 * 顺序执行一组批量设置修改；如果中途任何一次失败，把已经成功的改动用 undoChanges 恢复原样，
 * 再把原错误抛出（保证「要么全部成功，要么恢复原样」）。
 */
export async function executeChangesAtomically(
  changes: SettingChange[],
  undoChanges: SettingChange[],
  exec: (change: SettingChange) => Promise<void>,
): Promise<void> {
  const succeeded: SettingChange[] = []
  try {
    for (const ch of changes) {
      await exec(ch)
      succeeded.push(ch)
    }
  } catch (err) {
    if (succeeded.length > 0 && undoChanges.length > 0) {
      // 只回滚已经成功的那部分图库
      const touched = new Set<string>()
      for (const s of succeeded) {
        for (const r of s.roots) touched.add(rootKey(r))
      }
      const rollback = undoChanges
        .map((u) => ({ ...u, roots: u.roots.filter((r) => touched.has(rootKey(r))) }))
        .filter((u) => u.roots.length > 0)
      for (const u of rollback) {
        try {
          await exec(u)
        } catch {
          // 回滚失败不覆盖原始错误
        }
      }
    }
    throw err
  }
}

/**
 * 三次贝塞尔曲线在参数 t 处的 de Casteljau 精确切分（用于黑白球左右两段曲线严格沿同一条曲线切开，不折弯）。
 */
export function splitCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t = 0.5,
): {
  first: string
  second: string
  point: { x: number; y: number }
} {
  const cx = (x1 + x2) / 2
  const p0 = { x: x1, y: y1 }
  const p1 = { x: cx, y: y1 }
  const p2 = { x: cx, y: y2 }
  const p3 = { x: x2, y: y2 }

  const lerp = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  })
  const q0 = lerp(p0, p1)
  const q1 = lerp(p1, p2)
  const q2 = lerp(p2, p3)
  const r0 = lerp(q0, q1)
  const r1 = lerp(q1, q2)
  const s = lerp(r0, r1)
  const f = (n: number) => Number(n.toFixed(2))
  return {
    first: `M${f(p0.x)} ${f(p0.y)} C ${f(q0.x)} ${f(q0.y)}, ${f(r0.x)} ${f(r0.y)}, ${f(s.x)} ${f(s.y)}`,
    second: `M${f(s.x)} ${f(s.y)} C ${f(r1.x)} ${f(r1.y)}, ${f(q2.x)} ${f(q2.y)}, ${f(p3.x)} ${f(p3.y)}`,
    point: s,
  }
}
