import type { immichProtocol, immichStatus } from './immich'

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
export type AiCapabilities = { features: AiTask[]; models: AiModel[] } & (
  { protocolVersion: 1; serviceVersion: string } | { protocolVersion: typeof immichProtocol; serviceVersion: null }
)
export type AiPicture = { jpeg: Buffer; width: number; height: number; source: 'original' | 'screen' | 'heic' }
export type OcrResult = { text: string[]; box: number[]; boxScore: number[]; textScore: number[] }
export type FaceResult = { boundingBox: { x1: number; y1: number; x2: number; y2: number }; embedding: Float32Array; score: number }
export type AiResults = { clip: Float32Array; ocr: OcrResult; 'facial-recognition': FaceResult[] }
export type AiFailure = 'offline' | 'key' | 'protocol' | 'model' | 'timeout' | 'image' | 'cancelled' | 'storage'

/** 一个任务共用一套模型，多个范围取并集。OCR 只接受相册，按需临时提取不需要范围。 */
export type AiScope = { kind: 'library'; root: string | null } | { kind: 'album'; albumId: number }
export type AiMode = 'off' | 'on-demand' | 'eager'
export type AiCoverage = { total: number; analysed: number; failed: number; pending: number }
export type AiPlan = {
  task: AiTask; mode: AiMode; scopes: AiScope[]; model: AiModel | null
  /** 曾指定范围后，改为不限范围的按需须明确传 true。仅用于提交计划，不从状态回填。 */
  unrestricted?: true
}
export type AiStatus = AiPlan & {
  activeModel: AiModel | null
  status: 'idle' | 'running' | 'queued' | 'paused' | 'failed'
  error: AiFailure | null
  coverage: AiCoverage
  activeCoverage: AiCoverage
}
export type AiAction = 'pause' | 'resume' | 'retry' | 'cancel'
export type AiState = { address: string; configured: boolean; source: 'auto' | 'env' | 'manual' | 'none'
  immich: ReturnType<typeof immichStatus>; tasks: AiStatus[] }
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
 * /api/ai 使用应用会话令牌，修改后广播 ai-changed。服务凭据只在服务端使用。
 * GET /status -> AiState
 * POST /check {} 或 {address,key} -> AiCapabilities（不保存）
 * PUT /connection {address,key} 或 {auto:true} -> AiCapabilities（验证后保存）
 * 仅 /status.immich.protocol 匹配且 source 非 env 时提供兼容选项。/check 和 /connection 另接受
 * {protocol:'immich-ml-4.0.1', address:'http://127.0.0.1:端口', trustedOffline:true, installedModels:[...]}。
 * 用户须确认服务可信、离线、所选模型已安装；只用合成样本验证。返回的协议来自配置，版本和设备未知。
 * immich.installedModels 非 null 时使用兼容连接，隐藏模型管理。任务仍需单独选择模型与范围。
 * GET /models -> {models:ModelInfo[]}
 * POST /models/download 或 /models/cancel ModelDownload -> {ok:true}
 * POST /preview AiPlan -> AiStatus（不启动任务）
 * PUT /plan AiPlan -> AiStatus（显式确认范围和目标模型）
 * POST /action {task,action:AiAction} -> AiStatus
 * POST /clear {task,scopes,confirm:true} -> AiStatus
 * POST /coverage {task,scopes} -> AiCoverage（当前可查的版本）
 * 失败 -> {error:string, code?:AiFailure}。不提供读写任意文件或透传推理的路由。
 */
export interface AiLibrary {
  status(): AiState
  preview(plan: AiPlan): AiStatus
  configure(plan: AiPlan): AiStatus
  action(task: AiTask, action: AiAction): AiStatus
  clear(task: AiTask, scopes: AiScope[]): AiStatus
  coverage(task: AiTask, scopes: AiScope[]): AiCoverage
  activeModel(task: AiTask): AiModel | null
  /** 不传范围则读所有有效向量。只迭代当下版本，不跨 await 持有数据库游标。 */
  vectors(scopes?: AiScope[]): Iterable<{ photoId: string; vector: Float32Array }>
  vector(photoId: string): Float32Array | null
  /** 先读本地，缺失时只处理指定照片。 */
  ensureVector(photoId: string): Promise<Float32Array>
  ensureFaces(photoId: string): Promise<void>
  rebuildFaces(): AiStatus
  encodeText(text: string): Promise<Float32Array>
  encodeImage(bytes: Buffer): Promise<Float32Array>
  ocr(photoId: string): OcrResult | null
  ensureOcr(photoId: string): Promise<OcrResult>
  ocrFailure(photoId: string): AiFailure | null
  clearOcr(photoId: string): void
  /** 临时提取只返回结果，不入库。 */
  extractText(photoId: string): Promise<OcrResult>
  ocrRows(albumIds: number[]): Iterable<{ photoId: string; result: OcrResult }>
}
/** 由模块在服务启动前注册。事务内只写本地派生表，人工数据由模块单独管理。 */
export interface AiModule<T extends AiTask> {
  validate?(plan: AiPlan): void
  /** 事务外异步准备，save 得到同一个 result 对象。 */
  prepare?(model: AiModel, result: AiResults[T], picture: AiPicture): Promise<void>
  save?(photoId: string, model: AiModel, result: AiResults[T], picture: AiPicture, fingerprint: string): void
  /** 仅有单张不可读且已有成功项时，在激活事务内复核模块的旧结果。人物模块必须明确允许。 */
  canActivatePartial?(model: AiModel, scopes: AiScope[]): boolean
  activate?(model: AiModel, scopes: AiScope[], photoId?: string): void
  clear?(photoIds: readonly string[]): void
}
