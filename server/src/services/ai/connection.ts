import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { getUsageDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { cleanFaceKey, normalizeFaceAddress } from '../faceClient'
import { AiError, type AiConnection } from './client'
import type { AiConnectionStatus } from './contracts'
import { immichConnection, immichStatus } from './immich'

const defaultAddress = 'http://127.0.0.1:5321'
const tokenPath = () => process.env.PHOTOMAP_AI_HOME ? path.resolve(process.env.PHOTOMAP_AI_HOME, 'token.dpapi')
  : process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'MyPhotoMap-AI', 'token.dpapi')

function saved(): AiConnection | undefined {
  const row = getUsageDB().prepare("SELECT secret AS address,key FROM api_keys WHERE provider='local-ai' AND account='default'").get() as
    { address: string; key: string } | undefined
  if (!row || row.key !== '') return row
  // 空密钥只用于完整的兼容配置。绝不将其 JSON 当作 Bearer 或把普通地址当作免密配置。
  try { return immichConnection(JSON.parse(row.address)) } catch { throw new AiError('protocol') }
}
export function connectionStatus(auto = false): AiConnectionStatus {
  const immich = immichStatus()
  if (process.env.PHOTOMAP_AI_TOKEN) {
    return { address: normalizeFaceAddress(process.env.PHOTOMAP_AI_URL || defaultAddress), source: 'env', configured: true, immich }
  }
  const manual = !auto && saved()
  if (manual) return { address: normalizeFaceAddress(manual.address), source: 'manual', configured: true,
    immich: manual.protocol ? immichStatus(manual) : immich }
  const file = tokenPath()
  const configured = process.platform === 'win32' && !!file && fs.existsSync(file)
  return { address: defaultAddress, source: configured ? 'auto' : 'none', configured, immich }
}

// Windows 当前用户 DPAPI。只走匿名管道，命令行和异常不含明文或文件路径。
let cached: { bytes: Buffer; key: string } | undefined
async function automaticKey(): Promise<string> {
  const file = tokenPath()
  if (!file || process.platform !== 'win32' || !process.env.SystemRoot) throw new AiError('key')
  const bytes = await fs.promises.readFile(file).catch(() => { throw new AiError('key') })
  if (cached && cached.bytes.equals(bytes)) return cached.key
  const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script = 'Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); ' +
    '[Console]::Write([Text.Encoding]::ASCII.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,"CurrentUser")))'
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 8000, maxBuffer: 4096,
    }, (err, out) => {
      if (err || !/^[A-Za-z0-9_-]{43}$/.test(out)) return reject(new AiError('key'))
      cached = { bytes, key: out }
      resolve(out)
    })
    child.stdin?.on('error', () => reject(new AiError('key')))
    child.stdin?.end(bytes.toString('base64'))
  })
}

export async function connection(auto = false): Promise<AiConnection> {
  const { source, address, immich } = connectionStatus(auto)
  if (source === 'none') throw new AiError('offline')
  if (immich.installedModels) return { protocol: immich.protocol, address, trustedOffline: true, installedModels: immich.installedModels }
  const key = source === 'auto' ? await automaticKey() : source === 'env' ? process.env.PHOTOMAP_AI_TOKEN : saved()?.key
  return { address, key: cleanFaceKey(key), ...(source === 'auto' ? { automatic: true } : {}) }
}
export async function candidate(body: Record<string, unknown>, save: boolean): Promise<AiConnection> {
  if ('protocol' in body || 'installedModels' in body || 'trustedOffline' in body) {
    if (process.env.PHOTOMAP_AI_TOKEN) throw new ApiError(409, '识别服务由环境变量指定')
    return immichConnection(body)
  }
  if (body.auto === true) {
    if (body.address || body.key || (save && process.env.PHOTOMAP_AI_TOKEN)) throw new ApiError(409, '无法切换到自动连接')
    return connection(true)
  }
  if (!save && body.address === undefined && body.key === undefined) return connection()
  if (save && process.env.PHOTOMAP_AI_TOKEN) throw new ApiError(409, '识别服务由环境变量指定')
  // 手填地址必须配新的密钥，绝不把已有密钥带到另一个端口。
  return { address: normalizeFaceAddress(body.address), key: cleanFaceKey(body.key) }
}
export function saveConnection(service: AiConnection, auto: boolean) {
  if (auto) getUsageDB().prepare("DELETE FROM api_keys WHERE provider='local-ai'").run()
  else getUsageDB().prepare(`INSERT OR REPLACE INTO api_keys(provider,account,key,secret,updated_at)
    VALUES ('local-ai','default',?,?,?)`).run(service.key ?? '', service.protocol ? JSON.stringify(service) : service.address, new Date().toISOString())
}
