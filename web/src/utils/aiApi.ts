import { mutate } from './albumsApi'

// /api/ai 的浏览器契约，与后端 services/ai/contracts.ts 一致。使用应用会话，服务密钥和发现过程只留在后端。
export type AiTask = 'clip' | 'ocr' | 'facial-recognition'
/** location_missing：MyPhotoMap AI 存放模型的文件夹找不到，例如移动硬盘没接上 */
export type AiFailure = 'offline' | 'key' | 'protocol' | 'model' | 'timeout' | 'image' | 'cancelled' | 'storage' | 'location_missing'
export type ModelId = { task: AiTask; modelName: string; revision: string }
export type ModelFile = ModelId & {
  source: string
  sources?: { role: 'detection' | 'recognition' | 'orientation' | 'model'; source: string }[]
  license: string
  requiresAcceptance: boolean
  ready: boolean
  downloadable: boolean
  bytes: number
  downloadedBytes: number
  status: 'missing' | 'downloading' | 'ready' | 'paused' | 'failed'
  error: string | null
}
/** usable 是识别服务现在能运行它。已下载但当前设备不能运行时为 false */
export type ModelOption = ModelFile & { usable: boolean }

/** 一个图库一项的情况。missing 还没有下载模型，off 已关闭，done 没有剩下的，waiting 没连上服务或出错停下，away 图库的文件夹找不到 */
export type AiLibraryState = 'missing' | 'off' | 'done' | 'running' | 'queued' | 'paused' | 'waiting' | 'away'
export type AiLibraryStatus = {
  root: string | null
  /** 开关。还没有模型时不算开启 */
  enabled: boolean
  /** 存下来的开关。没有模型时也照实给出，以后有了模型按它决定识别不识别 */
  saved: boolean
  state: AiLibraryState
  /** 本图库剩余秒数，null 表示正在估算，无需显示时省略 */
  etaSeconds?: number | null
  total: number
  /** 当前模型已经识别的。换模型期间从头数 */
  analysed: number
  failed: number
  /** 现在能搜、能用的结果，不受开关和换模型影响 */
  usable: number
}
export type AiFeature = {
  task: AiTask
  /** 该项所有开启图库的剩余秒数 */
  etaSeconds?: number | null
  /** mt 是人物识别正在用 MT Photos AI，immich 是搜图和文本识别正在用 Immich ML */
  provider: 'ai' | 'immich' | 'mt'
  /** 选中的模型，可能还没有下载 */
  model: Omit<ModelId, 'task'> | null
  ready: boolean
  options: ModelOption[]
  /** 正在提供结果的模型 */
  active: string | null
  switching: boolean
  error: { code: AiFailure | null; message: string } | null
  libraries: AiLibraryStatus[]
}

export const immichProtocol = 'immich-ml-4.0.1'
type ImmichSupport = { protocol: typeof immichProtocol; supportedModels: string[]; installedModels: string[] | null }
export type ImmichConnection = { protocol: typeof immichProtocol; address: string; trustedOffline: true; installedModels: string[] }
export type AiCapabilities = { protocolVersion: 1 | typeof immichProtocol }
export type AiState = {
  people: Pick<import('./peopleApi').PeopleStatus, 'enabled' | 'ready' | 'status' | 'error' | 'total' | 'analysed' | 'failed'>
  address: string
  configured: boolean
  source: 'auto' | 'env' | 'manual' | 'none'
  immich?: ImmichSupport
  connected: boolean
  /** 第一次检测还没有结果 */
  connecting: boolean
  failure: { code: AiFailure; message: string } | null
  paused: boolean
  preparation: { photos: number; recommended: number; memoryGb: number; options: number[] }
  /** 几项识别怎么用显存。没有能用的独立显卡时为 null。fallback：本轮改用节省显存，只有 oom 表示显存不足 */
  batch: { mode: 'saver' | 'fast'; recommended: 'saver' | 'fast'; vramGb: number; fallback: boolean; fallbackReason?: string } | null
  running: { task: AiTask; root: string | null } | null
  features: AiFeature[]
}

const send = (method: string, path: string, body?: unknown) => mutate<AiState>(method, '/api/ai/' + path, body)

/** 改动都返回最新的情况 */
export const aiApi = {
  /** 只读本机记下的情况，不去连识别服务 */
  state: () => send('GET', 'state'),
  /** 重新检测识别服务 */
  refresh: () => send('POST', 'refresh', {}),
  /** 同一项可一次改多个图库 */
  setSwitch: (task: AiTask, roots: (string | null)[], enabled: boolean) => send('PUT', 'switch', { task, roots, enabled }),
  setPaused: (paused: boolean) => send('PUT', 'paused', { paused }),
  setPreparation: (photos: number) => send('PUT', 'preparation', { photos }),
  setBatch: (mode: 'saver' | 'fast') => send('PUT', 'batch', { mode }),
  /** 对所有图库生效 */
  chooseModel: ({ task, modelName, revision }: ModelId) => send('PUT', 'model', { task, modelName, revision }),
  /** 只重新识别失败的照片，不写 roots 为全部图库 */
  retry: (task: AiTask, roots?: (string | null)[]) => send('POST', 'retry', { task, roots }),
  /** 清除结果并关闭 */
  clear: (task: AiTask, roots: (string | null)[]) => send('POST', 'clear', { task, roots, confirm: true }),
  /** 人物识别换用哪个服务 */
  provider: (provider: 'ai' | 'mt') => send('PUT', 'provider', { provider, confirm: true }),
  transfer: (action: 'download' | 'cancel', { task, modelName, revision }: ModelId, accepted = false) =>
    send('POST', 'models/' + action, { task, modelName, revision, accepted }),
  immich(save: boolean, { address, installedModels, trustedOffline }: ImmichConnection) {
    const body = { protocol: immichProtocol, address, installedModels, trustedOffline }
    return mutate<AiCapabilities>(save ? 'PUT' : 'POST', save ? '/api/ai/connection' : '/api/ai/check', body)
  },
  /** 从 Immich ML 换回 MyPhotoMap AI */
  automatic: () => mutate<AiCapabilities>('PUT', '/api/ai/connection', { auto: true }),
}
