// 开发时启动后端：先设好 Node 的后台线程数，再用 tsx watch 运行 src/index.ts。
// UV_THREADPOOL_SIZE 只在进程启动时有效（tsx 自己先用了线程池，到程序里再设就晚了），所以在这里按本机线程数一次给足；
// 实际同时处理几张由设置里的扫描线程决定，改设置不用重启。安装版在 packaging/launcher/ServerManager.cs 里设同样的值。
// 工作目录不变：数据和 .env 仍取自启动时所在的目录
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const tsx = createRequire(import.meta.url).resolve('tsx/cli')
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url))
const child = spawn(process.execPath, [tsx, 'watch', entry], {
  stdio: 'inherit',
  // 多出的 4 个留给扫描时网页读图片
  env: { ...process.env, UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || String(os.cpus().length + 4) },
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 0))
