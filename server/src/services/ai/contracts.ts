import type { immichProtocol, immichStatus } from './immich'
import type { getAiPreparation } from '../librarySettings'

/** 服务协议 v1。示例及 Immich ML v4.0.1 的 multipart 约定见 test/ai-client.test.ts。 */
export const aiTasks = ['clip', 'ocr', 'facial-recognition'] as const
export type AiTask = typeof aiTasks[number]
export type AiModel = {
  task: AiTask
  modelName: string
  revision: string
  preprocessing: string
  dimension: number | null
  normalization: string
  device: string
  actualDevice?: string | null
  ready: boolean
}
export type AiCapabilities = { gpuMemoryGb?: number; gpuResidency?: boolean; features: AiTask[]; models: AiModel[] } & (
  { protocolVersion: 1; serviceVersion: string } | { protocolVersion: typeof immichProtocol; serviceVersion: null }
)
export type AiPicture = { jpeg: Buffer; width: number; height: number; source: 'original' | 'screen' | 'heic' }
export type OcrResult = { text: string[]; box: number[]; boxScore: number[]; textScore: number[] }
export type FaceResult = { boundingBox: { x1: number; y1: number; x2: number; y2: number }; embedding: Float32Array; score: number }
export type AiResults = { clip: Float32Array; ocr: OcrResult; 'facial-recognition': FaceResult[] }
/** location_missing：MyPhotoMap AI 存放模型的文件夹找不到，例如移动硬盘没接上 */
export type AiFailure = 'offline' | 'key' | 'protocol' | 'model' | 'timeout' | 'image' | 'cancelled' | 'storage' | 'location_missing'

/** 一个图库一项的情况。missing 还没有下载模型，off 已关闭，done 没有剩下的，waiting 没连上服务或出错停下，away 图库的文件夹找不到 */
export type AiLibraryState = 'missing' | 'off' | 'done' | 'running' | 'queued' | 'paused' | 'waiting' | 'away'
export type AiLibraryStatus = {
  /** 图库的文件夹，没有归属文件夹的照片是 null */
  root: string | null
  /** 开关。还没有模型时不算开启 */
  enabled: boolean
  /** 存下来的开关。没有模型时也照实给出，以后有了模型按它决定识别不识别 */
  saved: boolean
  state: AiLibraryState
  /** 本图库剩余秒数，null 表示正在估算，无需显示时省略 */
  etaSeconds?: number | null
  /** 能识别的照片，不含垃圾桶里的和没有画面的 RAW */
  total: number
  /** 当前模型已经识别的。换模型期间从头数 */
  analysed: number
  failed: number
  /** 现在能搜、能用的结果，不受开关和换模型影响。清除时说的就是这些 */
  usable: number
}
/** 能选的一款模型。usable 是识别服务现在能运行它，只下载好但当前设备不能运行时为 false */
export type ModelOption = ModelInfo & { usable: boolean }
export type ModelId = Pick<AiModel, 'modelName' | 'revision'>
export type AiFeature = {
  task: AiTask
  /** 该项所有开启图库的剩余秒数 */
  etaSeconds?: number | null
  /** mt 是人物识别正在用 MT Photos AI，immich 是搜图和文本识别正在用 Immich ML */
  provider: 'ai' | 'immich' | 'mt'
  /** 设置里选中的模型，可能还没下载。没选过时是推荐的一款 */
  model: ModelId | null
  /** 有没有能用来识别的模型。没连上服务时按上次的情况 */
  ready: boolean
  options: ModelOption[]
  /** 正在提供搜索结果的模型，还没有结果时是 null */
  active: string | null
  /** 正在换成另一款模型，换好之前用的仍是 active */
  switching: boolean
  error: { code: AiFailure | null; message: string } | null
  libraries: AiLibraryStatus[]
}
export type AiConnectionStatus = {
  address: string; configured: boolean; source: 'auto' | 'env' | 'manual' | 'none'
  immich: ReturnType<typeof immichStatus>
}
export type FallbackReason = 'oom' | 'worker-exit' | 'device-unavailable' | 'other' | 'unsupported'
export type BatchMode = 'fast' | 'saver'
export type AiState = AiConnectionStatus & {
  people: ReturnType<typeof import('./index').peopleProgress>
  connected: boolean
  /** 第一次检测还没有结果，不知道服务开没开 */
  connecting: boolean
  /** 上次连接失败的原因 */
  failure: { code: AiFailure; message: string } | null
  paused: boolean
  batch: { mode: BatchMode; recommended: BatchMode; vramGb: number; fallback: boolean; fallbackReason?: FallbackReason } | null
  preparation: ReturnType<typeof getAiPreparation>
  /** 正在识别哪一项哪个图库 */
  running: { task: AiTask; root: string | null } | null
  features: AiFeature[]
}
export type ModelDownload = Pick<AiModel, 'task' | 'modelName' | 'revision'> & { accepted?: boolean }
export const modelSourceRoles = ['detection', 'recognition', 'orientation', 'model'] as const
export type ModelSource = { role: typeof modelSourceRoles[number]; source: string }
export type ModelInfo = Omit<ModelDownload, 'accepted'> & {
  source: string; license: string; requiresAcceptance: boolean; ready: boolean; downloadable: boolean
  /** 多个来源的仓库主页，仅供展示。缺省时使用 source，不参与下载参数、缓存键或模型身份。 */
  sources?: ModelSource[]
  bytes: number; downloadedBytes: number; status: 'missing' | 'downloading' | 'ready' | 'paused' | 'failed'; error: string | null
}
/**
 * /api/ai 使用应用会话令牌，有变化时（开关、进度、连接、下载百分比）广播 ai-changed，界面收到后重读 /state。
 * 服务凭据只在服务端使用。
 * GET /state -> AiState，只读数据库和内存里记下的连接情况，不去连接识别服务
 * POST /refresh -> AiState，立即重新检测识别服务
 * PUT /switch {task, roots:(string|null)[], enabled} -> AiState，同一项可一次改多个图库
 * PUT /paused {paused} -> AiState，三项一起暂停或继续
 * PUT /batch {mode} -> AiState，选择批量识别模式
 * PUT /preparation {photos} -> AiState，调整后台同时准备的照片张数
 * PUT /model {task, modelName, revision} -> AiState，对全部图库生效。没下载的可以先选，下载好后自动换上
 * POST /retry {task, roots?} -> AiState，只重新识别失败的照片，不传 roots 为全部图库
 * POST /clear {task, roots, confirm:true} -> AiState，清除结果并关闭，人物的名字和手动整理保留
 * POST /models/download 或 /models/cancel ModelDownload -> AiState。需要许可的必须带 accepted:true
 * PUT /provider {provider:'ai'|'mt', confirm:true} -> AiState，人物识别换用哪个服务
 * POST /check {} 或 {address,key} -> AiCapabilities（不保存）
 * PUT /connection {address,key} 或 {auto:true} -> AiCapabilities（验证后保存）
 * 仅 /state.immich.protocol 匹配且 source 非 env 时提供兼容选项。/check 和 /connection 另接受
 * {protocol:'immich-ml-4.0.1', address:'http://127.0.0.1:端口', trustedOffline:true, installedModels:[...]}。
 * 用户须确认服务可信、离线、所选模型已安装；只用合成样本验证。返回的协议来自配置，版本和设备未知。
 * 失败 -> {error:string, code?:AiFailure}。不提供读写任意文件或透传推理的路由。
 */
export interface AiLibrary {
  state(): AiState
  setSwitch(task: AiTask, roots: (string | null)[], enabled: boolean): void
  setPaused(paused: boolean): void
  setBatch(mode: unknown): void
  setPreparation(photos: number): void
  chooseModel(task: AiTask, model: ModelId): void
  retry(task: AiTask, roots?: (string | null)[]): void
  clear(task: AiTask, roots: (string | null)[]): Promise<void>
  /** 所有开启的图库重新识别人物，识别好一个图库换一个 */
  rebuildFaces(): void
  activeModel(task: AiTask): AiModel | null
  /** 所有有效向量。只迭代当下版本，不跨 await 持有数据库游标。 */
  vectors(): Iterable<{ photoId: string; vector: Float32Array }>
  vector(photoId: string): Float32Array | null
  encodeText(text: string, signal?: AbortSignal): Promise<Float32Array>
  encodeImage(bytes: Buffer, signal?: AbortSignal): Promise<Float32Array>
  ocr(photoId: string): OcrResult | null
  /** 在大图里单独识别一张并保存，和开关、暂停无关 */
  ensureOcr(photoId: string): Promise<OcrResult>
  ocrFailure(photoId: string): AiFailure | null
  /** 清除一张的文字。之后不再自动识别这一张，直到原图变化、换模型或用户单独识别 */
  clearOcr(photoId: string): void
  /** 临时提取只返回结果，不入库。 */
  extractText(photoId: string): Promise<OcrResult>
}
export type Clause = { where: string; params: unknown[] }
/** 由模块在服务启动前注册。事务内只写本地派生表，人工数据由模块单独管理。 */
export interface AiModule<T extends AiTask> {
  /** 服务提供的这款模型能不能用 */
  accepts?(model: AiModel): boolean
  /** 这一项改由别的服务识别时返回进度读取函数，后台调度只判断有没有接管 */
  external?(): ((roots: string[]) => Pick<AiFeature, 'ready' | 'active' | 'error' | 'libraries' | 'etaSeconds'>) | null
  externalAction?(action: 'switch' | 'pause' | 'retry' | 'resume'): void
  /** 换来源之前的结果在哪些照片上。换好之前这些照片都要识别到，否则原来的结果会丢 */
  previous?(): Clause | null
  /** 正在使用的结果，按图库计数。没有时用 ai_results 的 */
  usable?(): Map<string, number>
  /** 事务外异步准备，save 得到同一个 result 对象。 */
  prepare?(model: AiModel, result: AiResults[T], picture: AiPicture): Promise<void>
  save?(photoId: string, model: AiModel, result: AiResults[T], picture: AiPicture, fingerprint: string): void
  /** 把已经识别好的结果换上去。全部识别完之前，只有 partial 允许时才会调用 */
  activate?(model: AiModel): void
  partial?(model: AiModel): boolean
  clear?(photoIds: readonly string[]): void
  prepareClear?(ids: readonly string[]): (photoIds: readonly string[]) => void
}
