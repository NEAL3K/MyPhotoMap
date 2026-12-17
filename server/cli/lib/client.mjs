// 与运行中的 MyPhotoMap 通信。命令行只通过它的 HTTP 接口读写，从不直接碰数据库
import { discover } from './runtime.mjs'
import { CliError, EXIT } from './errors.mjs'

let cached = null

/** 取得运行中的实例信息；没有运行就抛出退出码 3 的错误 */
export async function requireRunning() {
  if (cached) return cached
  const info = await discover()
  if (!info.running) {
    throw new CliError(`MyPhotoMap 没有运行（${info.reason}）。请先启动软件（开发时在 server 目录运行 pnpm run dev），再重试`, {
      exitCode: EXIT.NOT_RUNNING,
      extra: { code: 'NOT_RUNNING', runtimeFile: info.file },
    })
  }
  cached = info
  return info
}

/** 发请求；成功返回解析后的 JSON，失败抛 CliError（4xx → 1，其他 → 2） */
export async function api(method, path, body) {
  const info = await requireRunning()
  const headers = { Accept: 'application/json', Authorization: `Bearer ${info.token}` }
  const init = { method, headers, signal: AbortSignal.timeout(120000) }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(`http://127.0.0.1:${info.port}${path}`, init)
  } catch (e) {
    throw new CliError(`请求 MyPhotoMap 失败：${e?.message ?? e}`, { exitCode: EXIT.INTERNAL })
  }
  let data = null
  try {
    data = await res.json()
  } catch {}
  if (res.ok) return data
  const message = (data && data.error) || `服务返回 ${res.status}`
  const hint = res.status === 401 ? '（令牌无效：软件可能刚重启过，重新运行命令即可）' : ''
  throw new CliError(message + hint, { exitCode: res.status >= 500 ? EXIT.INTERNAL : EXIT.USAGE, extra: { status: res.status } })
}
