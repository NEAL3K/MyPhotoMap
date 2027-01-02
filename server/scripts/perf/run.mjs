import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { generate } from './generate.cjs'
import { copy } from './copy.cjs'
import { prepare } from './operations.mjs'

const {
  values: { code, only, bulk },
} = parseArgs({ options: { code: { type: 'string' }, only: { type: 'string' }, bulk: { type: 'boolean' } } })
const server = path.resolve(
  process.env.INIT_CWD ?? process.cwd(),
  code ?? path.join(import.meta.dirname, '../../..'),
  'server',
)
const entry = path.join(server, 'src/index.ts')
fs.accessSync(entry)
const selected = only ? new RegExp(only) : null
const temp = fs.realpathSync(os.tmpdir()).replaceAll('\\', '/')
const seed = temp + '/myphotomap-synthetic-v2'
const work = fs.mkdtempSync(temp + '/myphotomap-run-')
const data = work + '/data'
const env = (dir) => ({
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  TEMP: work,
  TMP: work,
  HOME: work,
  USERPROFILE: work,
  LOCALAPPDATA: work,
  APPDATA: work,
  PHOTOMAP_HOME: dir,
  PHOTOMAP_DATA_DIR: dir,
  PHOTOMAP_PACKAGED: '1',
  PHOTOS_BASE_PATH: dir + '/none',
  PHOTOMAP_WEB_DIR: work + '/none',
  PORT: '0',
})
// 只接受本命令生成、内容未变的普通文件。复制前不打开 SQLite。
async function digest(dir) {
  const hash = createHash('sha256')
  async function visit(folder) {
    for (const entry of fs.readdirSync(folder).sort()) {
      const name = path.relative(dir, path.join(folder, entry))
      if (name === 'manifest') continue
      const file = path.join(dir, name),
        st = fs.lstatSync(file)
      if (st.isSymbolicLink()) throw Error('合成库包含链接')
      hash.update(JSON.stringify([name, st.isDirectory() ? 0 : st.size]))
      if (st.isDirectory()) await visit(file)
      else if (st.isFile()) for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
      else throw Error('合成库包含特殊文件')
    }
  }
  await visit(dir)
  return hash.digest('hex')
}
let child, exited
try {
  if (!fs.existsSync(seed)) {
    fs.mkdirSync(seed, { mode: 0o700 })
    for (const k of Object.keys(process.env)) if (/^(PHOTOMAP_|PHOTOS_|.*_BASE_PATH)/i.test(k)) delete process.env[k]
    Object.assign(process.env, env(seed))
    await generate(seed)
    fs.writeFileSync(seed + '/manifest', await digest(seed), { flag: 'wx' })
  }
  if (
    fs.lstatSync(seed).isSymbolicLink() ||
    !fs.lstatSync(seed + '/manifest').isFile() ||
    fs.readFileSync(seed + '/manifest', 'utf8') !== (await digest(seed))
  )
    throw Error('合成库校验失败，拒绝使用')
  fs.mkdirSync(data)
  copy(seed, data)
  const run = await prepare(data, bulk)
  child = fork(new URL('./isolated.mjs', import.meta.url), [pathToFileURL(entry).href], {
    cwd: work,
    env: env(data),
    execArgv: ['--import', import.meta.resolve('tsx')],
    silent: true,
  })
  exited = once(child, 'exit')
  child.stdout.resume()
  child.stderr.pipe(process.stderr)
  const [port] = await Promise.race([
    once(child, 'message', { signal: AbortSignal.timeout(30000) }),
    exited.then(() => {
      throw Error('后端提前退出')
    }),
  ])
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('后端没有返回有效端口')
  const request = async (url, options) => {
    if (child.exitCode !== null || child.signalCode) throw Error('后端已退出')
    const r = await fetch('http://127.0.0.1:' + port + url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
    })
    const body = await r.text()
    if (!r.ok) throw Error(url + ' ' + r.status + ' ' + body.slice(0, 160))
    return { r, body }
  }
  const token = JSON.parse((await request('/api/session')).body).token
  const headers = { 'X-PhotoMap-Token': token, 'Content-Type': 'application/json' }
  await request('/api/first-page', { method: 'POST', headers })
  await sleep(4000)
  headers['X-PhotoMap-Database'] = (await request('/api/photos?ids=probe')).r.headers.get('X-PhotoMap-Database')
  let count = 0
  console.log('耗时(ms) | 最长等待(ms) | 操作')
  await run(async (name, method, url, body, times = 2, delay = 250) => {
    const show = !selected || selected.test(name)
    // 选测时保留后续请求需要的准备步骤。
    if (!show && !needed(name, selected, bulk)) return
    let value
    for (let i = 1; i <= (show ? times : 1); i++) {
      let active = true,
        max = 0,
        failure,
        reconnects = 0
      // 仅重试只读探针。后端忙过空闲连接时限时，从第一次发出到重连成功都计入等待。
      const probe = (async () => {
        do {
          const start = performance.now()
          try {
            await request('/health')
          } catch (error) {
            if (!['ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(error.cause?.code)) throw error
            reconnects++
            await request('/health', { headers: { Connection: 'close' } })
          }
          max = Math.max(max, performance.now() - start)
          await sleep(8)
        } while (active)
      })().catch((error) => {
        failure = error
      })
      const start = performance.now()
      let elapsed
      try {
        const reply = await request(url, { method, headers, body: JSON.stringify(body) })
        value = reply.body ? JSON.parse(reply.body) : null
        if (value?.task?.id) {
          const id = value.task.id
          while (true) {
            if (performance.now() - start > 120000) throw Error(name + ' 后台任务超时')
            const tasks = JSON.parse((await request('/api/tasks')).body).tasks
            const task = tasks.find((t) => t.id === id)
            if (!task || !['running', 'queued'].includes(task.status)) {
              if (task?.status === 'failed') throw Error(name + ' 后台任务失败')
              break
            }
            await sleep(50)
          }
        }
        elapsed = performance.now() - start
        await sleep(delay)
      } finally {
        active = false
        await probe
      }
      if (failure) throw failure
      if (show) {
        count++
        console.log(
          Math.round(elapsed),
          '|',
          max.toFixed(1),
          max > 100 ? '!' : ' ',
          '|',
          name,
          times > 1 ? i : '',
          reconnects ? '重连 ' + reconnects + ' 次' : '',
        )
      }
    }
    return value
  })
  if (!count) throw Error('没有匹配的操作')
} finally {
  if (child) {
    child.kill()
    await exited
  }
  fs.rmSync(work, { recursive: true, maxRetries: 6 })
}

function needed(name, selected, bulk) {
  const n = bulk ? 5000 : 500
  const prerequisites = {
    新建一本相册: ['删除相册'],
    新建空相册: [
      '加入相册 5000 张',
      '加入相册前预览 5000 张',
      '查 5000 张在哪些相册',
      '移动到另一本相册 5000 张',
      '撤销移动 5000 张',
      '移出相册 5000 张',
      '恢复自动 5000 张',
    ],
    '移动到另一本相册 5000 张': ['撤销移动 5000 张'],
    添加常用地点: ['修改常用地点', '删除常用地点'],
    ['放进垃圾桶 ' + n + ' 张']: ['从垃圾桶恢复 ' + n + ' 张', '改垃圾桶里 ' + n + ' 张要删的文件'],
    '给 5000 张填地点': ['清除 5000 张的地点'],
  }
  if (name === '加入相册 5000 张') return prerequisites['新建空相册'].slice(1).some((label) => selected.test(label))
  if (name === '人物列表' || name === '人物详情')
    return selected.test('人物详情') || selected.test('移动 105 张脸到新人物')
  return prerequisites[name]?.some((label) => selected.test(label))
}
