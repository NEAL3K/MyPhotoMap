import { mutate } from './albumsApi'

// /api/ai 的浏览器契约。使用应用会话，服务密钥和发现过程只留在后端。
export type AiTask = 'clip' | 'ocr' | 'facial-recognition'
export type AiMode = 'off' | 'on-demand' | 'eager'
export type AiAction = 'pause' | 'resume' | 'retry' | 'cancel'
export type AiScope = { kind: 'library'; root: string | null } | { kind: 'album'; albumId: number }
export type AiCoverage = { total: number; analysed: number; failed: number; pending: number }
export type AiFailure = 'offline' | 'key' | 'protocol' | 'model' | 'timeout' | 'image' | 'cancelled' | 'storage'
export type ModelId = { task: AiTask; modelName: string; revision: string }
export type AiModel = ModelId & {
  preprocessing: string
  dimension: number | null
  normalization: string
  device: string
  ready: boolean
}
export type ModelFile = ModelId & {
  source: string
  license: string
  requiresAcceptance: boolean
  ready: boolean
  downloadable: boolean
  bytes: number
  downloadedBytes: number
  status: 'missing' | 'downloading' | 'ready' | 'paused' | 'failed'
  error: string | null
}
export type AiCapabilities = { protocolVersion: 1; serviceVersion: string; features: AiTask[]; models: AiModel[] }
export type AiPlan = { task: AiTask; mode: AiMode; scopes: AiScope[]; model: AiModel | null }
export type AiStatus = AiPlan & {
  activeModel: AiModel | null
  status: 'idle' | 'running' | 'queued' | 'paused' | 'failed'
  error: AiFailure | null
  coverage: AiCoverage
  activeCoverage: AiCoverage
}
export type AiState = { address: string; configured: boolean; tasks: AiStatus[] }
type Check = () => void

export const aiApi = {
  status: () => mutate<AiState>('GET', '/api/ai/status', undefined),
  check: () => mutate<AiCapabilities>('POST', '/api/ai/check', {}),
  models: () => mutate<{ models: ModelFile[] }>('GET', '/api/ai/models', undefined),
  transfer(action: 'download' | 'cancel', { task, modelName, revision }: ModelId, accepted = false) {
    return mutate<ModelFile>('POST', '/api/ai/models/' + action, { task, modelName, revision, accepted })
  },
  preview: (plan: AiPlan) => mutate<AiStatus>('POST', '/api/ai/preview', plan),
  configure: (plan: AiPlan, check: Check) => mutate<AiStatus>('PUT', '/api/ai/plan', plan, check),
  action: (task: AiTask, action: AiAction, check: Check) => mutate<AiStatus>('POST', '/api/ai/action', { task, action }, check),
  coverage: (task: AiTask, scopes: AiScope[]) => mutate<AiCoverage>('POST', '/api/ai/coverage', { task, scopes }),
  clear: (task: AiTask, scopes: AiScope[], check: Check) =>
    mutate<AiStatus>('POST', '/api/ai/clear', { task, scopes, confirm: true }, check),
}
