import { ui } from '../../composables/uiText'
import { immichProtocol, type AiState } from '../../utils/aiApi'
import type { AiAction, AiCapabilities, AiFailure, AiMode, AiModel, AiPlan, AiScope, AiStatus, AiTask, ModelFile, ModelId } from '../../utils/aiApi'
import type { PeopleStatus } from '../../utils/peopleApi'
import type { AlbumSummary } from '../../utils/albumsApi'
import { zeroLast, type CheckRow } from '../../utils/checkList'
import { nameOf, type LibraryInfo } from '../library/types'

export function immichSupport(state?: AiState) {
  const support = state?.immich
  return state?.source !== 'env' && support?.protocol === immichProtocol ? support : undefined
}

// 人物模块可独立部署。旧接口、兼容连接和未知服务均保留原人物入口。
type PeopleService = Pick<PeopleStatus, 'hasFaces'> & Partial<Pick<PeopleStatus, 'aiAvailable' | 'provider' | 'switching' | 'mtModel' | 'folders' | 'connected' | 'ai'>>
export function peoplePlan(people: PeopleService | null, state?: AiState) {
  if (!state || state.immich?.installedModels?.length || people?.aiAvailable !== true) return
  if (people.provider !== 'mt' && people.provider !== 'ai') return
  // 有 AI 计划时 connected 指 MyPhotoMap AI，此时只看 MT Photos AI 留下的模型和识别范围。
  const used = !!people.mtModel || !!people.folders?.length || (!people.ai && !!people.connected)
  const mt = used && people.provider === 'mt'
  return { used, mt, first: people.provider === 'mt', switching: mt && !!people.switching, requireCoverage: mt && people.hasFaces }
}
export type PeoplePlan = NonNullable<ReturnType<typeof peoplePlan>>

export const taskNames = { clip: '搜图', ocr: '照片文字', 'facial-recognition': '人物' } as const
const failures = {
  offline: '无法连接识别服务', key: '识别服务密钥无效', protocol: '识别服务返回的数据无效',
  model: '所选模型不可用或已变更', timeout: '识别服务响应超时', image: '无法读取照片',
  cancelled: '识别已停止', storage: '无法保存识别结果',
} as const satisfies Record<AiFailure, string>
export const failureText = (error: AiFailure) => ui(failures[error])
export const modes = { off: '关闭', 'on-demand': '按需', eager: '预先' } as const
export const modeText = (mode: AiMode) => mode === 'off' ? ui('已关闭') : ui(modes[mode])

export function taskText(s: AiStatus) {
  if (s.mode === 'off') return modeText(s.mode)
  if (s.status === 'running') return ui('分析中')
  if (s.status === 'queued') return ui('排队中')
  if (s.status === 'paused') return ui('已暂停')
  if (s.error === 'offline' || s.error === 'timeout') return ui('连接中断')
  if (s.status === 'failed') return s.coverage.analysed ? ui('部分失败') : ui('识别失败')
  if (s.mode !== 'eager') return modeText(s.mode)
  if (s.coverage.failed) return ui('部分失败')
  return s.coverage.pending || !s.coverage.total ? ui('尚未开始') : ui('已完成')
}

export function taskActions(s: AiStatus, caps: AiCapabilities | null): AiAction[] {
  if (s.mode === 'off') return []
  if (s.status === 'running' || s.status === 'queued') return ['pause', 'cancel']
  if (s.status === 'paused' || s.status === 'failed') {
    const ready = caps?.models.some(m => m.ready && identity(m) === identity(s.model))
    if (!ready) return ['cancel']
    return [s.status === 'paused' ? 'resume' : 'retry', 'cancel']
  }
  return []
}

export type Choice = { scope: AiScope; label: string; count: number }
export function makeChoices(albums: AlbumSummary[], libraries: LibraryInfo[]): Choice[] {
  return [
    ...albums.map(a => ({ scope: { kind: 'album' as const, albumId: a.id }, label: a.name, count: a.photoCount })),
    ...libraries.map(l => ({ scope: { kind: 'library' as const, root: l.root }, label: nameOf(l), count: l.photoCount })),
  ]
}
export const scopeKey = (s: AiScope) => s.kind === 'album' ? 'album:' + s.albumId : 'library:' + JSON.stringify(s.root)
export function scopeNames(scopes: AiScope[], choices: Choice[]) {
  const names = new Map(choices.map(c => [scopeKey(c.scope), c.label]))
  return scopes.map(s => ui(s.kind === 'album' ? '相册「{0}」' : '图库「{0}」', names.get(scopeKey(s)) ?? ui('已移除'))).join(' · ')
}
export function scopeRows(choices: Choice[], selection: AiScope[], kind: AiScope['kind'], search: string) {
  const selected = new Set(selection.map(scopeKey))
  const query = search.trim().toLowerCase()
  const rows = choices.filter(c => c.scope.kind === kind && c.label.toLowerCase().includes(query)).map<CheckRow>(c => {
    const key = scopeKey(c.scope)
    return { key, label: c.label, count: c.count, state: selected.has(key) ? 'checked' : 'none' }
  })
  return zeroLast(rows, r => r)
}

// 选择模型时要立即提示哪些结果需重新计算。与后端 client.modelKey 对照，设备、下载状态不影响兼容性。
export function identity(m: AiModel | null) {
  return m && JSON.stringify([m.task, m.modelName, m.revision, m.preprocessing, m.dimension, m.normalization])
}
export function planKey(plan: AiPlan) {
  return JSON.stringify([plan.mode, identity(plan.model), plan.scopes.map(scopeKey).sort()])
}

export const fileId = (m: ModelId) => JSON.stringify([m.task, m.modelName, m.revision])
const sourceRoles = { detection: '文字检测', recognition: '文字识别', orientation: '方向识别', model: '模型' } as const

// 多来源只用于展示。遇到旧版或无法完整显示的清单，仍用原来的 source。
export function modelSources(file?: ModelFile) {
  const list = file?.sources
  if (!Array.isArray(list) || list.length < 2) return []
  for (const item of list) {
    if (!item || typeof item.role !== 'string' || !Object.prototype.hasOwnProperty.call(sourceRoles, item.role) ||
      typeof item.source !== 'string') return []
    try {
      const url = new URL(item.source)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return []
    } catch { return [] }
  }
  if (list.every(item => item.source === list[0].source)) return []
  return list.map(item => ({ role: ui(sourceRoles[item.role]), source: item.source }))
}

/** 要自备的模型，导入时文件夹里须有的文件。与 MyPhotoMap AI 的模型清单一致 */
export const importFiles: Record<string, string[] | undefined> = {
  buffalo_l: ['det_10g.onnx', 'w600k_r50.onnx'],
  'siglip2-b16-224': ['textual\\model.onnx', 'textual\\model.safetensors', 'textual\\tokenizer.json', 'visual\\model.onnx', 'visual\\model.safetensors'],
  'chinese-clip-b16-rgb': ['tokenizer.json', 'onnx\\model.onnx'],
}

export type ModelOption = { id: string; title: string; model?: AiModel; file?: ModelFile }
const presets = new Map<string, '高性能' | '轻量'>([
  ['embeddinggemma-2-70-fp16', '高性能'], ['embeddinggemma-2-70-q8', '高性能'],
  ['siglip2-b16-224', '轻量'], ['PP-OCRv6_medium', '高性能'], ['PP-OCRv6_small', '轻量'],
] as const)
export function deviceText(device: string) {
  const d = device.toLowerCase()
  if (d === 'dml' || d === 'directml') return 'DirectML'
  return d === 'cpu' || d === 'cuda' ? d.toUpperCase() : device
}
export function modelOptions(task: AiTask, caps: AiCapabilities | null, files: ModelFile[]) {
  const options = new Map<string, ModelOption>()
  // 文件清单只负责下载。可运行的模型、设备与完整版本必须来自服务声明的能力。
  for (const m of [...(caps?.models ?? []), ...files]) {
    if (m.task !== task || (task === 'facial-recognition' && m.modelName !== 'buffalo_l')) continue
    const id = fileId(m)
    const preset = presets.get(m.modelName)
    const item: ModelOption = options.get(id) ?? { id, title: preset ? ui(preset) + ' · ' + m.modelName : m.modelName }
    if ('device' in m) item.model = m
    else item.file = m
    options.set(id, item)
  }
  return [...options.values()]
}

type Draft = { mode: AiMode; scopes: AiScope[]; option?: ModelOption; options: ModelOption[]; connected: boolean; checking: boolean }
/** 开始前最先缺的一项，空字符串表示可以开始。没有可开始的内容时返回 null，不显示按钮 */
export function startBlocker(status: AiStatus, { mode, scopes, option, options, connected, checking }: Draft): string | null {
  if (mode === 'off') return status.mode === 'off' ? null : ''
  const saved = !option || (status.model && option.id === fileId(status.model)) ? status.model : null
  const same = planKey({ task: status.task, mode, scopes, model: option?.model ?? saved }) === planKey(status)
  const waiting = status.status === 'idle' && status.coverage.pending > 0
  if (same && (mode === 'on-demand' || (scopes.length && !waiting))) return null
  if (checking && !option?.file && !option?.model?.ready) return ui('连接中…')
  if (!connected) return ui('先连接识别服务')
  if (!option) return options.length ? ui('先选择模型') : ui('服务未提供此模型')
  const { file, model } = option
  if (file && !file.ready) {
    if (file.status === 'downloading') return ui('正在下载模型')
    return file.downloadable ? ui('先下载模型') : ui('先导入模型')
  }
  if (!model?.ready) return file ? ui('当前设备不可用') : ui('模型不可用')
  return mode === 'eager' && !scopes.length ? ui('先选择范围') : ''
}
