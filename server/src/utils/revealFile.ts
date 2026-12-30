import path from 'node:path'
import { spawn } from 'node:child_process'

/** 调用方必须先核实登记和文件身份。只选中文件，不打开文件，不经过 shell。 */
export function revealFile(file: string) {
  // explorer.exe 退出码不可靠，不等待；不经过 shell。/select 的参数要自己加引号（Windows 路径里不会有引号）
  const child =
    process.platform === 'win32'
      ? spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [`/select,"${path.win32.normalize(file)}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
      : process.platform === 'darwin'
        ? spawn('open', ['-R', file], { detached: true, stdio: 'ignore' })
        : spawn('xdg-open', [path.dirname(file)], { detached: true, stdio: 'ignore' })
  child.unref()
  return new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => resolve())
  })
}
