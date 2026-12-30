import type { AiTask } from '../../utils/aiApi'

/**
 * 关系图里「原图 → 智能识别 → 三项」的连线规则，不依赖界面，由 server/test 直接测试。
 *
 * 「原图」到「智能识别」的主线只影响显示，记在浏览器里：
 * - 单独连上它不开启任何一项；开启任何一项它也跟着连上，关掉最后一项它还在
 * - 拉断它，三项一起关闭，还没有模型的也关，不然下载好以后会自己开始识别
 */

export const AI_NODES = ['facial-recognition', 'clip', 'ocr'] as const satisfies AiTask[]
export type AiNode = 'ai' | AiTask
export const isAiNode = (k: string): k is AiNode => k === 'ai' || (AI_NODES as readonly string[]).includes(k)

/** 一个图库：开了哪几项。key 是图库键。saved 是存下来的开关，还没有模型的项画成没开，但开关可能是开的 */
export type AiRow = { key: string; root: string | null; on: ReadonlySet<AiTask>; saved: ReadonlySet<AiTask> }
/** 主线连着的图库 */
export type MainLines = Record<string, true>
export type AiChange = { task: AiTask; roots: (string | null)[]; enabled: boolean }

const STORAGE_KEY = 'libraryAiMainLines'

export function readMainLines(storage: Pick<Storage, 'getItem'>): MainLines {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY) ?? '')
    return Array.isArray(saved) ? Object.fromEntries(saved.filter((k) => typeof k === 'string').map((k) => [k, true])) : {}
  } catch {
    return {}
  }
}
export function saveMainLines(lines: MainLines, storage: Pick<Storage, 'setItem'>) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(Object.keys(lines)))
  } catch {
    // 存不下时只是下次打开不记得这条线
  }
}

export function setLines(lines: MainLines, rows: Pick<AiRow, 'key'>[], on: boolean): MainLines {
  const next = { ...lines }
  for (const r of rows) {
    if (on) next[r.key] = true
    else delete next[r.key]
  }
  return next
}
/** 开了任何一项的图库，主线跟着连上。没有变化时返回原来的对象 */
export function keepLines(lines: MainLines, rows: Pick<AiRow, 'key' | 'on'>[]): MainLines {
  const fresh = rows.filter((r) => r.on.size && !lines[r.key])
  return fresh.length ? setLines(lines, fresh, true) : lines
}
export const mainJoined = (lines: MainLines, rows: AiRow[]) => rows.some((r) => r.on.size > 0 || lines[r.key])

export type AiWire = {
  visible: boolean
  onCount: number
  total: number
  /** 只开了一部分图库：线上画半圆，后半段虚线 */
  showHalfBall: boolean
  tailDashed: boolean
  showBranchCount: false
}
export function aiWireStates(rows: AiRow[], lines: MainLines): Record<AiNode, AiWire> {
  const total = rows.length
  const wire = (onCount: number, visible = onCount > 0, part = visible && onCount < total): AiWire =>
    ({ visible, onCount, total, showHalfBall: part, tailDashed: part, showBranchCount: false })
  const of = (task: AiTask) => wire(rows.filter((r) => r.on.has(task)).length)
  const joined = mainJoined(lines, rows)
  return { ai: wire(joined ? total : 0, joined, false), 'facial-recognition': of('facial-recognition'), clip: of('clip'), ocr: of('ocr') }
}

/** 从 source 拉线能连到哪几个。没有模型的也能连，连上时打开它的卡片 */
export function aiTargetsFrom(source: 'orig' | 'ai', rows: AiRow[], lines: MainLines): AiNode[] {
  if (!rows.length) return []
  if (source === 'orig') return mainJoined(lines, rows) ? [] : ['ai']
  return AI_NODES.filter((task) => rows.some((r) => !r.on.has(task)))
}

export type AiPlan =
  /** 没有模型：打开它的卡片 */
  | { type: 'open'; task: AiTask }
  | { type: 'apply'; changes: AiChange[]; undo: AiChange[]; lines: MainLines }

const turn = (task: AiTask, rows: AiRow[], enabled: boolean, by: 'on' | 'saved' = 'on'): AiChange[] => {
  const roots = rows.filter((r) => r[by].has(task) !== enabled).map((r) => r.root)
  return roots.length ? [{ task, roots, enabled }] : []
}
const flipped = (changes: AiChange[]) => changes.map((c) => ({ ...c, enabled: !c.enabled })).reverse()

/** 连到 to，或从 from 拉开；两个都有是从一项改连到另一项 */
export function planAiWire(wire: { from?: AiNode; to?: AiNode }, rows: AiRow[], lines: MainLines, noModel: ReadonlySet<AiTask>): AiPlan {
  const { from, to } = wire
  if (to && to !== 'ai' && noModel.has(to)) return { type: 'open', task: to }
  const changes = [
    ...(to && to !== 'ai' ? turn(to, rows, true) : []),
    ...(from === 'ai' ? AI_NODES.flatMap((task) => turn(task, rows, false, 'saved')) : from ? turn(from, rows, false) : []),
  ]
  return { type: 'apply', changes, undo: flipped(changes), lines: setLines(lines, rows, from !== 'ai') }
}
