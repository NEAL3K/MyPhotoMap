import { execFile } from 'node:child_process'
import http from 'node:http'
import { Socket } from 'node:net'
import path from 'node:path'

/** 核对账户最多等多久。要启动 PowerShell，刚开机或电脑忙时第一次可能要十几秒 */
export const VERIFY_MS = 20_000

// 只查本次连接服务端的反向四元组。读取 SID 后再核对进程启动时间，避免把复用的 PID 当作原进程。
// 此检查只隔离 Windows 账户，不能鉴别同一账户下的应用。子进程只接收端口和时间。
async function sameUser(socket: Socket, started: number) {
  if (process.platform !== 'win32' || !process.env.SystemRoot || !socket.localPort || !socket.remotePort ||
      socket.localAddress !== '127.0.0.1' || socket.remoteAddress !== '127.0.0.1') return false
  const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script = `
    $ErrorActionPreference = 'Stop'
    $filter = "LocalAddress='127.0.0.1' AND RemoteAddress='127.0.0.1' AND LocalPort=${socket.remotePort} AND RemotePort=${socket.localPort} AND State=5"
    $tcp = @(Get-CimInstance -Namespace root/StandardCimv2 -ClassName MSFT_NetTCPConnection -Filter $filter)
    if ($tcp.Count -ne 1 -or $tcp[0].OwningProcess -le 0) { exit 1 }
    $owner = $tcp[0].OwningProcess
    $p = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$owner"
    $result = Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid
    if ($result.ReturnValue -ne 0 -or $result.Sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) { exit 1 }
    $created = [Diagnostics.Process]::GetProcessById($owner).StartTime.ToUniversalTime()
    if ($created -gt [DateTimeOffset]::FromUnixTimeMilliseconds(${started}).UtcDateTime) { exit 1 }
    [Console]::Write('ok')
  `
  return new Promise<boolean>(resolve => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: VERIFY_MS, maxBuffer: 4096 }, (error, out) => resolve(!error && out === 'ok'))
  })
}

/** 只有已核实的套接字才能交给 HTTP 写请求。自动连接单独复用，不借用手填地址的连接池。 */
export function createAccountAgent(verify = sameUser) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 2 })
  agent.createConnection = (options, callback) => {
    if (!callback || options.host !== '127.0.0.1') throw new Error('Invalid automatic connection')
    const socket = new Socket()
    let settled = false
    function denied() { finish(false) }
    function finish(allowed: boolean) {
      if (settled) return
      settled = true
      socket.off('error', denied).off('close', denied)
      if (allowed && !socket.destroyed) callback!(null, socket)
      else {
        socket.destroy()
        callback!(new Error('Unverified connection'), socket)
      }
    }
    socket.once('error', denied).once('close', denied)
    const started = Date.now()
    socket.connect(Number(options.port), '127.0.0.1', () => { void verify(socket, started).then(finish, denied) })
    return undefined
  }
  return agent
}
