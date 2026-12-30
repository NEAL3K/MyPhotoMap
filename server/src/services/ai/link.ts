/**
 * 识别服务现在的情况：连没连上、有哪些模型、下载到哪里。只在后端跟踪，变化时发一次通知，界面不用轮询。
 * 只读服务的状态和模型清单，不发送照片
 */
import { connection, connectionStatus } from './connection'
import { AiError, capabilities, listModels, ping } from './client'
import type { AiCapabilities, AiFailure, AiModel, ModelInfo } from './contracts'

type Link = { connected: boolean; connecting: boolean; failure: AiFailure | null; models: AiModel[]; files: ModelInfo[] }
const nothing: Link = { connected: false, connecting: false, failure: null, models: [], files: [] }
/**
 * 下载时看进度，没连上时等它打开，存放模型的硬盘不在时等它接上。
 * 连上后很少再查：服务的空闲连接几秒就关闭，每次检测都是新连接，要启动一次 PowerShell 核对账户（约 1.7 秒）。
 * 识别每张照片时本来就会核对服务，打开图库页或设置里的「智能识别」时界面会马上查一次
 */
const DOWNLOADING_MS = 1000, WAITING_MS = 10_000, FAILURE_MS = 30_000, CONNECTED_MS = 5 * 60_000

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
  const before = link
  link = next
  if (JSON.stringify(before) === JSON.stringify(next)) return
  const usable = (l: Link) => l.connected && !l.failure
  listener?.(usable(next) && (!usable(before) || JSON.stringify(before.models) !== JSON.stringify(next.models)))
}
/** 识别照片时顺带得知的情况，不用等下一次检测 */
export function seen(info: AiCapabilities) {
  if (!link.connected) apply({ ...link, connected: true, connecting: false, failure: null, models: info.models })
}
export function lost(failure: AiFailure) {
  if (link.connected) apply({ ...link, connected: false, failure })
  if (watching) schedule(WAITING_MS)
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
    const { models } = await capabilities(service)
    const files = service.protocol ? [] : await listModels(service).catch(() => last.files)
    // 服务开着，但存放模型的硬盘不在
    const failure = files.some(f => f.error === 'location_missing') ? 'location_missing' : null
    return { connected: true, connecting: false, failure, models, files }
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
