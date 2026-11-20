import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * 运行信息文件：后端启动后写下端口、令牌和进程号，命令行读它找到正在运行的 MyPhotoMap。
 * 放在固定的“每用户目录”里，不依赖源码目录和启动时的工作目录，开发模式与以后的安装包都能用。
 * 命令行（cli/lib/runtime.mjs）有同一份路径规则，改这里时要一起改。
 */

export type RuntimeInfo = { port: number; token: string; pid: number; startedAt: string }

/** 每用户目录：Windows %APPDATA%、macOS Application Support、Linux $XDG_CONFIG_HOME；环境变量 PHOTOMAP_HOME 优先 */
export function runtimeDir(): string {
  const override = process.env.PHOTOMAP_HOME
  if (override) return path.resolve(override)
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'MyPhotoMap')
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'MyPhotoMap')
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'MyPhotoMap')
}

export function runtimeFile(): string {
  return path.join(runtimeDir(), 'runtime.json')
}

// 每次启动重新生成，进程内保持不变
const token = crypto.randomBytes(32).toString('hex')

export function getToken(): string {
  return token
}

let registered = false

/** 监听成功后调用：写运行信息文件，并在退出时（只要文件仍属于本进程）删掉 */
export function writeRuntimeFile(port: number): void {
  const info: RuntimeInfo = { port, token, pid: process.pid, startedAt: new Date().toISOString() }
  try {
    fs.mkdirSync(runtimeDir(), { recursive: true })
    fs.writeFileSync(runtimeFile(), JSON.stringify(info, null, 2), { mode: 0o600 })
    try {
      fs.chmodSync(runtimeFile(), 0o600) // 已存在的文件不会被 writeFile 改权限；Windows 上无效果，忽略
    } catch {}
  } catch (e) {
    console.error('[runtime] 写运行信息文件失败，命令行将找不到本进程：', e)
    return
  }
  if (registered) return
  registered = true
  const cleanup = () => removeRuntimeFile()
  process.on('exit', cleanup)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(sig, () => {
      cleanup()
      process.exit(0)
    })
  }
}

/** 只在文件仍属于本进程时删除（开发时重启，新进程可能已经写了新文件） */
export function removeRuntimeFile(): void {
  try {
    const cur = JSON.parse(fs.readFileSync(runtimeFile(), 'utf8')) as Partial<RuntimeInfo>
    if (cur.pid === process.pid) fs.unlinkSync(runtimeFile())
  } catch {}
}
