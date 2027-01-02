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
// Node 启动时可能已根据环境变量启用代理，本命令只访问自己的回环端口。
for (const name of Object.keys(process.env)) {
  if (/^(NODE_USE_ENV_PROXY|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i.test(name)) delete process.env[name]
}
const join = (...parts) => path.join(...parts).replaceAll('\\', '/')
const temp = fs.realpathSync(os.tmpdir())
const seed = join(temp, 'myphotomap-synthetic-v3')
const work = fs.mkdtempSync(join(temp, 'myphotomap-run-'))
const data = join(work, 'data')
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
// 生成器、识别模型身份和画面指纹规则都参与校验。比较其他版本时仍由当前命令生成同一套数据。
function recipe() {
  const hash = createHash('sha256')
  for (const file of [
    'generate.cjs',
    '../../src/services/ai/client.ts',
    '../../src/services/ai/schema.ts',
    '../../src/services/scenes/rules.ts',
  ]) {
    hash.update(fs.readFileSync(path.join(import.meta.dirname, file)))
  }
  return hash.digest('hex')
}

async function prepareSeed() {
  if (!fs.existsSync(seed)) {
    const staging = fs.mkdtempSync(join(temp, 'myphotomap-building-'))
    try {
      for (const k of Object.keys(process.env)) if (/^(PHOTOMAP_|PHOTOS_|.*_BASE_PATH)/i.test(k)) delete process.env[k]
      Object.assign(process.env, env(staging))
      await generate(staging, seed)
      const manifest = { recipe: recipe(), files: await digest(staging) }
      fs.writeFileSync(join(staging, 'manifest'), JSON.stringify(manifest), { flag: 'wx' })
      try {
        fs.renameSync(staging, seed)
      } catch (error) {
        if (!fs.existsSync(seed)) throw error // 并发首次运行时，另一份可能已先发布。
      }
    } finally {
      if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, maxRetries: 6 })
    }
  }
  try {
    const file = join(seed, 'manifest')
    if (!fs.lstatSync(seed).isSymbolicLink() && fs.lstatSync(file).isFile()) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (saved.recipe === recipe() && saved.files === (await digest(seed))) return
    }
  } catch {
    /* 清单缺失、损坏或包含链接，统一拒绝使用。 */
  }
  throw Error(`合成图库校验失败（${seed}）。请检查目录内容，确认只有测试数据后可删除此目录，再运行命令重新生成。`)
}

let child, exited
const stop = new AbortController()
function interrupt() {
  stop.abort()
  child?.kill()
  process.exitCode = 130
}
process.on('SIGINT', interrupt)
if (process.platform === 'win32') process.on('SIGBREAK', interrupt)
try {
  await prepareSeed()
  stop.signal.throwIfAborted()
  fs.mkdirSync(data)
  copy(seed, data)
  const run = await prepare(data, bulk)
  stop.signal.throwIfAborted()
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
    stop.signal.throwIfAborted()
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
} catch (error) {
  if (!stop.signal.aborted) throw error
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
