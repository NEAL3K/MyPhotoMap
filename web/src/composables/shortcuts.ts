import { uiLabel } from './uiText'
import { computed, ref } from 'vue'

/**
 * 快捷键统一清单：每个操作登记所属范围、名称与默认按键，各组件用 matches() 判断按键，
 * 设置页「快捷键」与查看器的快捷键面板都从这里读取当前实际生效的按键。
 *
 * - 只有「可改」的操作能在设置里改键（单个按键，不支持组合键）；
 * - Esc、回车是固定约定。空格只可分配给放大鼠标所在的照片，地点和自动建议的勾选仍固定用空格；
 * - 同一范围内按键不能重复，不同范围之间允许相同；
 * - 只把改过的项存进 localStorage，读取时校验，无效值回退默认。
 */

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function matchesUndo(e: KeyboardEvent) {
  return !e.altKey && !e.shiftKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)
    && normalizeKey(e.key) === 'z'
}

/** 弹层打开时，页面快捷键让给弹层。大图本身也是 dialog。 */
export function shortcutOverlayOpen() {
  return !!document.querySelector('[role=dialog], [role=menu], [role=listbox], dialog[open]')
}

export type ShortcutScope = 'viewer' | 'suggest' | 'globe' | 'gallery' | 'album' | 'places' | 'compare'

type RatingKeyId = `viewer.star${0 | 1 | 2 | 3 | 4 | 5}`
/** 下标就是星级，0 是清除 */
export const RATING_KEYS: RatingKeyId[] = ['viewer.star0', 'viewer.star1', 'viewer.star2', 'viewer.star3', 'viewer.star4', 'viewer.star5']

const shared = new Set<ShortcutId>([...RATING_KEYS, 'viewer.pick', 'viewer.trash', 'viewer.trashJpg', 'viewer.trashRaw'])

export type ShortcutId =
  | 'viewer.prev'
  | 'viewer.next'
  | 'viewer.focusZoom'
  | 'viewer.portfolio'
  | RatingKeyId
  | 'viewer.pick'
  | 'viewer.info'
  | 'viewer.full'
  | 'viewer.confirmPlace'
  | 'viewer.source'
  | 'viewer.live'
  | 'viewer.scope'
  | 'viewer.similar'
  | 'viewer.trash'
  | 'viewer.trashJpg'
  | 'viewer.trashRaw'
  | 'viewer.compare'
  | 'compare.prev'
  | 'compare.next'
  | 'compare.zoom'
  | 'compare.swap'
  | 'compare.info'
  | 'compare.ignore'
  | 'suggest.dismiss'
  | 'suggest.restore'
  | 'globe.replay'
  | 'globe.reset'
  | 'globe.copy'
  | 'gallery.heatmap'
  | 'gallery.peek'

export interface ShortcutAction {
  id: ShortcutId
  scope: ShortcutScope
  label: string
  /** 补充说明：适用条件等 */
  hint?: string
  /** 默认按键，格式同 KeyboardEvent.key（字母小写） */
  defaultKey: string
}

const ACTIONS: ShortcutAction[] = [
  { id: 'viewer.prev', scope: 'viewer', label: '上一张', defaultKey: 'ArrowLeft' },
  { id: 'viewer.next', scope: 'viewer', label: '下一张', defaultKey: 'ArrowRight' },
  { id: 'viewer.focusZoom', scope: 'viewer', label: '放大到对焦点 / 还原', hint: '仅限有对焦点的照片', defaultKey: 'f' },
  { id: 'viewer.portfolio', scope: 'viewer', label: '标为 / 取消成片', defaultKey: 'p' },
  { id: 'viewer.star1', scope: 'viewer', label: '打 1 星', defaultKey: '1' },
  { id: 'viewer.star2', scope: 'viewer', label: '打 2 星', defaultKey: '2' },
  { id: 'viewer.star3', scope: 'viewer', label: '打 3 星', defaultKey: '3' },
  { id: 'viewer.star4', scope: 'viewer', label: '打 4 星', defaultKey: '4' },
  { id: 'viewer.star5', scope: 'viewer', label: '打 5 星', defaultKey: '5' },
  { id: 'viewer.star0', scope: 'viewer', label: '清除星级', defaultKey: '0' },
  { id: 'viewer.pick', scope: 'viewer', label: '加入选片夹', defaultKey: 't' },
  { id: 'viewer.info', scope: 'viewer', label: '显示 / 隐藏照片信息', defaultKey: 'i' },
  { id: 'viewer.full', scope: 'viewer', label: '固定 / 收起顶栏和底栏', defaultKey: 'h' },
  { id: 'viewer.confirmPlace', scope: 'viewer', label: '确认推荐的地点', hint: '仅限有推荐地点的照片', defaultKey: 'l' },
  { id: 'viewer.source', scope: 'viewer', label: '切换 JPG / RAW', hint: '仅限两个文件都有的照片', defaultKey: 'r' },
  { id: 'viewer.live', scope: 'viewer', label: '播放 / 停止实况', hint: '仅限实况照片', defaultKey: 'v' },
  { id: 'viewer.scope', scope: 'viewer', label: '切换筛选结果 / 整个画廊', hint: '仅限从画廊筛选结果打开时', defaultKey: 'g' },
  { id: 'viewer.similar', scope: 'viewer', label: '找相似', hint: '仅限画廊大图', defaultKey: 's' },
  { id: 'viewer.trash', scope: 'viewer', label: '放进垃圾桶', defaultKey: 'Delete' },
  { id: 'viewer.trashJpg', scope: 'viewer', label: '垃圾桶换成只删 JPG', hint: '再按一次回到删 JPG + RAW', defaultKey: 'j' },
  { id: 'viewer.trashRaw', scope: 'viewer', label: '垃圾桶换成只删 RAW', hint: '再按一次回到删 JPG + RAW', defaultKey: 'w' },
  { id: 'viewer.compare', scope: 'viewer', label: '查看重复与相似分组', defaultKey: 'c' },
  { id: 'compare.prev', scope: 'compare', label: '查看左图', hint: '单张时切换照片，放大后平移', defaultKey: 'ArrowLeft' },
  { id: 'compare.next', scope: 'compare', label: '查看右图', hint: '单张时切换照片，放大后平移', defaultKey: 'ArrowRight' },
  { id: 'compare.zoom', scope: 'compare', label: '放大 / 还原', defaultKey: 'f' },
  { id: 'compare.swap', scope: 'compare', label: '交换左右', defaultKey: 's' },
  { id: 'compare.info', scope: 'compare', label: '显示 / 隐藏照片信息', defaultKey: 'i' },
  { id: 'compare.ignore', scope: 'compare', label: '忽略这一对 / 找回', defaultKey: 'x' },
  { id: 'suggest.dismiss', scope: 'suggest', label: '忽略建议', defaultKey: 'x' },
  { id: 'suggest.restore', scope: 'suggest', label: '恢复已忽略的建议', hint: '仅限已忽略列表里的条目', defaultKey: 'r' },
  { id: 'globe.replay', scope: 'globe', label: '重播入场', hint: '仅「入场」栏', defaultKey: 'r' },
  { id: 'globe.reset', scope: 'globe', label: '恢复默认参数', defaultKey: 'd' },
  { id: 'globe.copy', scope: 'globe', label: '复制参数', defaultKey: 'c' },
  { id: 'gallery.heatmap', scope: 'gallery', label: '展开 / 收起拍摄热力图', defaultKey: 'h' },
  { id: 'gallery.peek', scope: 'gallery', label: '放大鼠标所在的照片 / 收回', hint: '相册内页、人物的照片和选片夹也可用', defaultKey: ' ' },
]

const ACTION_MAP = new Map(ACTIONS.map((a) => [a.id, a]))

/** 设置页与查看器面板里的一行：可改的操作，或只读的固定按键 / 鼠标操作 */
export type ShortcutRow =
  | { type: 'action'; id: ShortcutId }
  /** 固定按键（Esc、回车、空格） */
  | { type: 'fixed'; keys: string; label: string; hint?: string }
  /** 鼠标操作 */
  | { type: 'mouse'; keys: string; label: string }

export interface ShortcutScopeDef {
  id: ShortcutScope
  label: string
  rows: ShortcutRow[]
}

export const SCOPES: ShortcutScopeDef[] = [
  {
    id: 'viewer',
    label: '照片查看器',
    rows: [
      { type: 'action', id: 'viewer.prev' },
      { type: 'action', id: 'viewer.next' },
      { type: 'mouse', keys: '点击两侧箭头', label: '上一张 / 下一张' },
      { type: 'action', id: 'viewer.focusZoom' },
      { type: 'action', id: 'viewer.portfolio' },
      { type: 'action', id: 'viewer.star1' },
      { type: 'action', id: 'viewer.star2' },
      { type: 'action', id: 'viewer.star3' },
      { type: 'action', id: 'viewer.star4' },
      { type: 'action', id: 'viewer.star5' },
      { type: 'action', id: 'viewer.star0' },
      { type: 'action', id: 'viewer.pick' },
      { type: 'action', id: 'viewer.info' },
      { type: 'action', id: 'viewer.full' },
      { type: 'mouse', keys: '点击空白处', label: getAction('viewer.full').label },
      { type: 'action', id: 'viewer.confirmPlace' },
      { type: 'action', id: 'viewer.source' },
      { type: 'action', id: 'viewer.compare' },
      { type: 'action', id: 'viewer.live' },
      { type: 'action', id: 'viewer.scope' },
      { type: 'action', id: 'viewer.similar' },
      { type: 'action', id: 'viewer.trash' },
      { type: 'action', id: 'viewer.trashJpg' },
      { type: 'action', id: 'viewer.trashRaw' },
      { type: 'fixed', keys: mac ? 'Cmd+Z' : 'Ctrl+Z', label: '撤销', hint: '大图和对照以外，仅在提示中有「撤销」时可用' },
      { type: 'fixed', keys: 'Esc', label: '关闭 / 返回', hint: '依次关闭菜单、快捷键面板、图中文字或人物，还原缩放，最后关闭大图' },
      { type: 'mouse', keys: '滚轮', label: '以指针为中心放大 / 缩小' },
      { type: 'mouse', keys: '拖动', label: '放大后平移查看' },
      { type: 'mouse', keys: '按住图片', label: '播放实况，松开停止' },
      { type: 'mouse', keys: '双击图片', label: '放大到 100%（原图像素）/ 还原' },
      { type: 'mouse', keys: '胶片条上滚轮', label: '横向滚动胶片，点缩略图切换' },
    ],
  },
  {
    id: 'compare',
    label: '重复与相似',
    rows: [
      { type: 'action', id: 'compare.prev' },
      { type: 'action', id: 'compare.next' },
      { type: 'action', id: 'compare.zoom' },
      { type: 'action', id: 'compare.swap' },
      { type: 'action', id: 'compare.info' },
      { type: 'action', id: 'compare.ignore' },
      { type: 'fixed', keys: '+ / −', label: '放大 / 缩小' },
      { type: 'fixed', keys: '方向键', label: '平移，按住 Shift 微移', hint: '放大后' },
      { type: 'fixed', keys: '方向键', label: '移动分割线，按住 Shift 加快', hint: '焦点在分割线上时' },
      { type: 'fixed', keys: 'Esc', label: '关闭 / 返回', hint: '依次还原缩放、关闭对照、返回' },
      { type: 'mouse', keys: '滚轮', label: '以指针为中心放大 / 缩小' },
      { type: 'mouse', keys: '拖动', label: '放大后平移查看' },
      { type: 'mouse', keys: '双击图片', label: '放大 / 还原' },
      { type: 'mouse', keys: '双击分割线', label: '回到正中' },
    ],
  },
  {
    // 看图的按键（翻页、对焦点、JPG / RAW）和照片查看器是同一套，不另外登记
    id: 'places',
    label: '地点',
    rows: [
      { type: 'fixed', keys: '空格', label: '勾选 / 取消勾选当前照片' },
      { type: 'fixed', keys: '回车', label: '搜索地名', hint: '焦点在搜索框里时' },
      { type: 'fixed', keys: 'Esc', label: '关闭 / 返回', hint: '先还原缩放，再关闭' },
    ],
  },
  {
    id: 'suggest',
    label: '自动建议（焦点在卡片上时）',
    rows: [
      { type: 'fixed', keys: '回车', label: '直接收入相册', hint: '收入后可撤销' },
      { type: 'fixed', keys: 'Shift + 回车', label: '打开确认页', hint: '可改名称、调整收纳范围后再收入' },
      { type: 'fixed', keys: '空格', label: '选中' },
      { type: 'action', id: 'suggest.dismiss' },
      { type: 'action', id: 'suggest.restore' },
      { type: 'fixed', keys: 'Esc', label: '关闭 / 返回', hint: '先退出单条确认，再关闭抽屉' },
    ],
  },
  {
    id: 'globe',
    label: '足迹入场调参',
    rows: [
      { type: 'action', id: 'globe.replay' },
      { type: 'action', id: 'globe.reset' },
      { type: 'action', id: 'globe.copy' },
      { type: 'fixed', keys: 'Esc', label: '收起调参面板' },
    ],
  },
  {
    id: 'gallery',
    label: '画廊',
    rows: [
      { type: 'action', id: 'gallery.peek' },
      { type: 'fixed', keys: '← →', label: '放大后翻看照片' },
      { type: 'action', id: 'gallery.heatmap' },
      { type: 'fixed', keys: 'Esc', label: '退出选择模式' },
    ],
  },
  {
    id: 'album',
    label: '相册内页',
    rows: [{ type: 'fixed', keys: 'Esc', label: '关闭 / 返回', hint: '依次关闭菜单或对话框、退出拆分选择、关闭查看器，最后回到相册墙；焦点在输入框里时只让输入框失焦' }],
  },
]

export function getAction(id: ShortcutId): ShortcutAction {
  return ACTION_MAP.get(id)!
}

// ---------- 按键规范 ----------

const STORAGE_KEY = 'shortcuts'

/** 固定给通用约定（关闭 / 收入 / 焦点切换），不能分配给其他操作 */
const RESERVED = new Set(['Escape', 'Enter', 'Tab'])
/** 导航类按键：方向键、翻页键。调参面板里滑块自己要用，那一范围不开放 */
const NAV_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

/** 字母不分大小写；其余按键名保持 KeyboardEvent.key 的写法 */
export function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key
}

export type KeyCheck = 'ok' | 'reserved' | 'unsupported'

export const peekStep = (key: string) => key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0

/** 这个按键能否分配给该操作。放大和收回共用一个键，不能占用放大时的翻看键。 */
export function checkKey(scope: ShortcutScope, key: string, id?: ShortcutId): KeyCheck {
  if ((scope === 'compare' || (id && shared.has(id))) && ['+', '=', '-', '_'].includes(key)) return 'reserved'
  if (key === ' ') return id === 'gallery.peek' ? 'ok' : 'reserved'
  if (id === 'gallery.peek' && peekStep(key)) return 'reserved'
  if (RESERVED.has(key)) return 'reserved'
  if (key.length === 1) return 'ok'
  if (NAV_KEYS.has(key)) return scope === 'globe' ? 'unsupported' : 'ok'
  return 'unsupported'
}

const KEY_LABELS: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Escape: 'Esc',
  Enter: '回车',
  ' ': '空格',
}

/** 按键的显示文字：字母大写，方向键用箭头 */
export function keyLabel(key: string): string {
  if (KEY_LABELS[key]) return uiLabel(KEY_LABELS[key])
  return key.length === 1 ? key.toUpperCase() : key
}

// ---------- 存储与状态 ----------

type Overrides = Partial<Record<ShortcutId, string>>

/** 把默认键与改过的键合在一起，返回每个操作实际生效的按键 */
function effective(overrides: Overrides): Record<ShortcutId, string> {
  const out = {} as Record<ShortcutId, string>
  for (const a of ACTIONS) out[a.id] = overrides[a.id] ?? a.defaultKey
  // 旧版可能已把 G、J、W、V、H、C 或数字分配给其他看图操作。保留原改键，后来新增的这几个临时用一个空闲键。
  for (const id of ['viewer.scope', 'viewer.trashJpg', 'viewer.trashRaw', 'viewer.full', 'viewer.live', 'viewer.compare', ...RATING_KEYS] as const) {
    if (overrides[id]) continue
    const used = new Set(ACTIONS.filter((a) => a.scope === 'viewer' && a.id !== id).map((a) => out[a.id]))
    if (used.has(out[id])) {
      const available = [...'abcdefghijklmnopqrstuvwxyz'].find((key) => !used.has(key))
      if (available) out[id] = available
    }
  }
  // 大图改键优先于对照的默认键。发生冲突时对照临时让位，冲突解除后自动恢复。
  const common = new Set([...shared].map(id => out[id]))
  const used = new Set([...common, ...ACTIONS.filter(a => a.scope === 'compare').map(a => out[a.id])])
  for (const a of ACTIONS) {
    if (a.scope !== 'compare' || !common.has(out[a.id])) continue
    const key = [a.defaultKey, ...'abcdefghijklmnopqrstuvwxy'].find(k => !used.has(k))
    if (key) {
      out[a.id] = key
      used.add(key)
    }
  }
  return out
}

/** 同一范围里有两个操作用了同一个键时，把撞键的改动丢掉（回到默认），默认键本身不会重复，所以一定收敛 */
function dropConflicts(overrides: Overrides): Overrides {
  const o = { ...overrides }
  for (;;) {
    const eff = effective(o)
    const seen = new Map<string, ShortcutId>()
    let changed = false
    for (const a of ACTIONS) {
      const k = `${a.scope}\u0000${eff[a.id]}`
      const other = seen.get(k)
      if (other === undefined) {
        seen.set(k, a.id)
        continue
      }
      for (const id of [other, a.id]) {
        if (id in o) {
          delete o[id]
          changed = true
        }
      }
      if (changed) break
    }
    if (!changed) return o
  }
}

function readStored(): Overrides {
  const out: Overrides = {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return out
    const data: unknown = JSON.parse(raw)
    if (!data || typeof data !== 'object' || Array.isArray(data)) return out
    for (const a of ACTIONS) {
      const v = (data as Record<string, unknown>)[a.id]
      if (typeof v !== 'string') continue
      const k = normalizeKey(v)
      if (k !== a.defaultKey && checkKey(a.scope, k, a.id) === 'ok') out[a.id] = k
    }
  } catch { /* 本地存储不可用或内容损坏时回退默认 */ }
  return dropConflicts(out)
}

// 模块级状态，所有调用方共享；只存改过的项
const overrides = ref<Overrides>(readStored())
const keys = computed(() => effective(overrides.value))

function persist() {
  try {
    if (Object.keys(overrides.value).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides.value))
    else localStorage.removeItem(STORAGE_KEY)
  } catch { /* 忽略 */ }
}

/** 某个操作当前生效的按键 */
export function keyOf(id: ShortcutId): string {
  return keys.value[id]
}

/** 所有大图入口共用。长按 Esc 不穿透刚收起的上层，输入和组合文字交给编辑控件。 */
export function ignoreViewerKey(e: KeyboardEvent): boolean {
  const target = e.target as HTMLElement | null
  return e.defaultPrevented || e.isComposing || (e.key === 'Escape' && e.repeat)
    || !!target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
}

/** 这次按键是否触发该操作：字母不分大小写，带 Ctrl / Meta / Alt 时不匹配 */
export function matches(e: KeyboardEvent, id: ShortcutId): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false
  return normalizeKey(e.key) === keys.value[id]
}

export interface RebindResult {
  ok: boolean
  /** 失败原因：固定按键 / 不支持的按键 / 同一范围内已被占用 */
  reason?: 'reserved' | 'unsupported' | 'conflict'
  /** 冲突时占用这个按键的操作名称 */
  by?: string
}

function rebind(id: ShortcutId, rawKey: string): RebindResult {
  const action = ACTION_MAP.get(id)
  if (!action) return { ok: false, reason: 'unsupported' }
  const key = normalizeKey(rawKey)
  const check = checkKey(action.scope, key, id)
  if (check !== 'ok') return { ok: false, reason: check }
  const clash = ACTIONS.find((a) => a.id !== id && keys.value[a.id] === key && (
    a.scope === action.scope || (a.scope === 'compare' && shared.has(id) && a.id in overrides.value) || (action.scope === 'compare' && shared.has(a.id))
  ))
  if (clash) return { ok: false, reason: 'conflict', by: clash.label }
  const next = { ...overrides.value }
  if (key === action.defaultKey) delete next[id]
  else next[id] = key
  overrides.value = next
  persist()
  return { ok: true }
}

function reset(id: ShortcutId) {
  if (!(id in overrides.value)) return
  const next = { ...overrides.value }
  delete next[id]
  // 恢复默认时，原按键可能已让给同范围的另一个操作，按读取设置时的规则消除冲突。
  overrides.value = dropConflicts(next)
  persist()
}

function resetAll() {
  overrides.value = {}
  persist()
}

export function useShortcuts() {
  return {
    keys,
    keyOf,
    matches,
    rebind,
    reset,
    resetAll,
    isModified: (id: ShortcutId) => id in overrides.value,
    anyModified: computed(() => Object.keys(overrides.value).length > 0),
  }
}
