/**
 * 识别服务现在的情况：连没连上、有哪些模型、下载到哪里。只在后端跟踪，变化时发一次通知，界面不用轮询。
 * 只读服务的状态和模型清单，不发送照片
 */
import { connection, connectionStatus } from './connection'
import { AiError, capabilities, listModels, modelKey, ping, socketOf, type AiConnection } from './client'
import type { AiFailure, AiModel, ModelInfo } from './contracts'

type Link = { gpuMemoryGb?: number; gpuResidency?: boolean; connected: boolean; connecting: boolean; failure: AiFailure | null; models: AiModel[]; files: ModelInfo[] }
const nothing: Link = { connected: false, connecting: false, failure: null, models: [], files: [] }
/**
 * 下载时看进度，没连上时等它打开，存放模型的硬盘不在时等它接上。
 * 连上后很少再查：服务的空闲连接几秒就关闭，每次检测都是新连接，要启动一次 PowerShell 核对账户（约 1.7 秒）。
 * 识别时会核对连接是否仍然有效，打开图库页或设置里的「智能识别」时界面会马上查一次
 */
const DOWNLOADING_MS = 1000, WAITING_MS = 10_000, FAILURE_MS = 30_000, CONNECTED_MS = 5 * 60_000
// Immich 没有模型版本接口，长批次每分钟用样例重新核对一次。
const IMMICH_PROBE_MS = 60_000

let link = nothing
let target = ''
let listener: ((fresh: boolean) => void) | undefined
let watching = false
let timer: NodeJS.Timeout | undefined
let current: Promise<void> | undefined

export const linkStatus = (): Readonly<Link> => link
/** fresh：刚能用，或能运行的模型变了，之前因此停下的可以接着识别 */
export function onLinkChange(fn: (fresh: boolean) => void) { listener = fn }

function apply(next: Link) {
  if (!next.connected || next.failure) forgetModels()
  const before = link
  link = next
  if (JSON.stringify(before) === JSON.stringify(next)) return
  const usable = (l: Link) => l.connected && !l.failure
  listener?.(usable(next) && (!usable(before) || JSON.stringify(before.models) !== JSON.stringify(next.models)))
}
function lost(failure: AiFailure) {
  if (link.connected) apply({ ...link, connected: false, failure })
  if (watching) schedule(WAITING_MS)
}

/** 只信任同一条仍然打开的连接。状态检测刚核对过的模型可以用于紧接着的第一批。 */
function remember(service: AiConnection, models: AiModel[]) {
  return { address: service.address, socket: socketOf(service), ready: new Set(models.filter(m => m.ready).map(modelKey)),
    expires: service.protocol ? Date.now() + IMMICH_PROBE_MS : Infinity, used: false }
}
let confirmed: ReturnType<typeof remember> | undefined
export function forgetModels() { confirmed = undefined }

export async function verifyModel(service: AiConnection, model: AiModel, signal: AbortSignal, mode: 'batch' | 'reuse' | 'force') {
  const key = modelKey(model)
  const previous = confirmed
  if (mode !== 'force' && previous?.address === service.address && previous.socket && !previous.socket.destroyed &&
      !previous.socket.readableEnded && previous.expires > Date.now() && previous.ready.has(key) && (mode !== 'batch' || !previous.used)) {
    if (mode === 'batch') previous.used = true
    return previous
  }
  const info = await capabilities(service, signal, model.task).catch((e: unknown) => {
    if (e instanceof AiError && ['offline', 'timeout', 'key', 'protocol'].includes(e.code)) lost(e.code)
    throw e
  })
  if (signal.aborted) throw new AiError('cancelled')
  const checked = remember(service, info.models)
  if (!service.protocol) {
    const { models, gpuResidency, gpuMemoryGb } = info
    const failure = link.failure === 'location_missing' ? link.failure : null
    apply({ ...link, connected: true, connecting: false, failure, models, gpuResidency, gpuMemoryGb })
  }
  if (!checked.ready.has(key)) throw new AiError('model')
  checked.used = true
  confirmed = checked
  return checked
}

/** 请求发出前连接恰好关闭时，HTTP 可能自动换用新连接。写入或交给搜索前必须重验。 */
export function needsRecheck(service: AiConnection, checked: ReturnType<typeof remember>) {
  return confirmed !== checked || socketOf(service) !== checked.socket
}

async function read(): Promise<Link> {
  const status = connectionStatus()
  const key = JSON.stringify([status.source, status.address, status.immich.installedModels])
  // 换了服务，之前那个的模型不能算数
  const same = key === target
  target = key
  const last = same ? link : nothing
  if (!status.configured) return nothing
  // 第一次核对可能要十几秒，让界面写明正在连接
  if (!same && !link.connected) apply({ ...nothing, connecting: true })
  try {
    const service = await connection()
    // 兼容连接没有状态接口，检查模型要实际识别一次样片。连着的时候只确认服务还在
    if (service.protocol && last.connected && last.models.length) {
      await ping(service)
      return last
    }
    const { models, gpuMemoryGb, gpuResidency } = await capabilities(service)
    confirmed = remember(service, models)
    const files = service.protocol ? [] : await listModels(service).catch(() => last.files)
    // 服务开着，但存放模型的硬盘不在
    const failure = files.some(f => f.error === 'location_missing') ? 'location_missing' : null
    return { connected: true, connecting: false, failure, models, files, gpuMemoryGb, gpuResidency }
  } catch (e) {
    return { ...last, connected: false, failure: e instanceof AiError ? e.code : 'offline' }
  }
}

function schedule(ms: number) {
  clearTimeout(timer)
  timer = setTimeout(() => void refreshLink().catch(() => {}), ms)
  timer.unref()
}
/** 立即检测一次。同时来的几次合并成一次 */
export function refreshLink(): Promise<void> {
  current ??= (async () => {
    clearTimeout(timer)
    try { apply(await read()) } finally {
      current = undefined
      if (watching) schedule(link.files.some(f => f.status === 'downloading') ? DOWNLOADING_MS : !link.connected ? WAITING_MS : link.failure ? FAILURE_MS : CONNECTED_MS)
    }
  })()
  return current
}
/** 服务地址刚改过，正在进行的检测可能还是旧地址，等它结束再检测一次 */
export async function relink() {
  await current?.catch(() => {})
  await refreshLink()
}
/** 软件启动后一直留意识别服务 */
export function watchLink() {
  watching = true
  void refreshLink().catch(() => {})
  return () => { watching = false; clearTimeout(timer) }
}
