import net from 'node:net'
import path from 'node:path'
// 端口由系统分配，父进程只向本子进程通过 IPC 报出的端口发请求。
if (
  !process.send ||
  process.env.PORT !== '0' ||
  process.env.PHOTOMAP_DATA_DIR !== path.join(process.cwd(), 'data').replaceAll('\\', '/')
)
  throw Error('只允许由测量命令启动')
const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (port, host, ...args) {
  if (port !== 0 || host !== '127.0.0.1') throw Error('拒绝固定端口')
  this.once('listening', () => process.send(this.address().port))
  return listen.call(this, port, host, ...args)
}
net.Socket.prototype.connect = function () {
  throw Error('测量后端禁止外连')
}
globalThis.fetch = async () => {
  throw Error('测量后端禁止外连')
}
process.on('disconnect', () => process.exit())
await import(process.argv[2])
