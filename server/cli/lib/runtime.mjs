// 找到正在运行的 MyPhotoMap：读后端启动时写下的运行信息文件，再用 /health 确认它真的在跑。
// 路径规则与 server/src/services/runtime.ts 一致，改一处要改另一处
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function runtimeDir() {
  if (process.env.PHOTOMAP_HOME) return path.resolve(process.env.PHOTOMAP_HOME)
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'MyPhotoMap')
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'MyPhotoMap')
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'MyPhotoMap')
}

export const runtimeFile = () => path.join(runtimeDir(), 'runtime.json')

function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e && e.code === 'EPERM' // 进程存在但无权限发信号，也算活着
  }
}

/**
 * 返回 { running: true, port, token, pid, startedAt } 或 { running: false, reason }。
 * 文件不存在、进程已不在、/health 不通或不是 MyPhotoMap，都算没有运行（运行信息文件是遗留的）
 */
export async function discover(checkHealth = async (port) => {
  const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000), redirect: 'error' })
  return { ok: res.ok, body: await res.json() }
}) {
  const file = runtimeFile()
  let info
  try {
    info = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    return { running: false, reason: e && e.code === 'ENOENT' ? '没有找到运行信息文件' : '运行信息文件无法读取', file }
  }
  if (!info || !Number.isInteger(info.port) || info.port < 1 || info.port > 65535 || typeof info.token !== 'string' || !Number.isInteger(info.pid) || info.pid <= 0) {
    return { running: false, reason: '运行信息文件格式不对', file }
  }
  if (!pidAlive(info.pid)) return { running: false, reason: `运行信息文件是遗留的，进程 ${info.pid} 已不存在`, file }
  try {
    const { ok, body } = await checkHealth(info.port)
    if (!ok || body?.status !== 'ok' || !('photosPath' in body)) return { running: false, reason: `端口 ${info.port} 上的服务不是 MyPhotoMap`, file }
    return { running: true, port: info.port, token: info.token, pid: info.pid, startedAt: info.startedAt ?? null, health: body, file }
  } catch {
    return { running: false, reason: `连不上端口 ${info.port}（软件可能刚退出）`, file }
  }
}
