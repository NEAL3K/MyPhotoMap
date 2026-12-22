/**
 * 安装包和更新包发布在公开仓库：打包时的网页构建不带密钥，产物里有密钥就停止打包。
 * 测试里只用假密钥；打包脚本复制到临时目录里运行，不碰仓库里的 .env 和 web/dist。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
// @ts-expect-error 打包脚本是纯 JS，没有类型声明
import { webBuildEnv } from '../../packaging/secret-guard.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const nodeModules = path.join(repoRoot, 'node_modules')

// 拼接出来，避免仓库里出现长得像密钥的整串文字
const fakeToken = (tag: string) => ['pk', `eyJ${tag.repeat(30)}`, tag.repeat(22)].join('.')
const FILE_TOKEN = fakeToken('a')
const SYSTEM_TOKEN = fakeToken('b')
const FAKE_AMAP_KEY = 'f'.repeat(32)

const tmpDirs: string[] = []
function tmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mpm-secret-test-'))
  tmpDirs.push(dir)
  return dir
}
after(() => {
  for (const dir of tmpDirs) {
    // 先单独删掉指向仓库 node_modules 的链接，避免递归删除碰到它
    const link = path.join(dir, 'node_modules')
    if (fs.existsSync(link)) fs.unlinkSync(link)
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

test('打包用的网页构建不带密钥，.env 和系统环境变量里的都不带', () => {
  const root = tmpDir()
  const source = path.join(repoRoot, 'web/src/composables/mapboxToken.ts').replaceAll('\\', '/')
  write(path.join(root, 'index.html'), '<script type="module" src="/main.js"></script>')
  write(path.join(root, 'main.js'), `import { loadMapboxToken } from '${source}'\nloadMapboxToken()\n`)
  write(path.join(root, '.env'), `VITE_MAPBOX_TOKEN=${FILE_TOKEN}\n`)
  write(path.join(root, '.env.production'), `VITE_MAPBOX_TOKEN=${FILE_TOKEN}\n`)

  const build = (env: NodeJS.ProcessEnv) => {
    const r = spawnSync(process.execPath, [path.join(nodeModules, 'vite/bin/vite.js'), 'build'], {
      cwd: root,
      env,
      encoding: 'utf8',
    })
    assert.equal(r.status, 0, r.stderr)
    const assets = path.join(root, 'dist/assets')
    return fs.readdirSync(assets).map((f) => fs.readFileSync(path.join(assets, f), 'utf8')).join('\n')
  }

  const dirty = { ...process.env, VITE_MAPBOX_TOKEN: SYSTEM_TOKEN }
  // 对照：不处理时密钥确实会写进产物
  assert.ok(build(dirty).includes(SYSTEM_TOKEN))

  const clean = build(webBuildEnv(dirty))
  assert.ok(!clean.includes(SYSTEM_TOKEN))
  assert.ok(!clean.includes(FILE_TOKEN))
})

/** 搭一个最小的仓库，跑真正的打包脚本（沿用 web/dist，不装依赖） */
function packageWith(files: Record<string, string>) {
  const root = tmpDir()
  for (const name of ['build-package.mjs', 'secret-guard.mjs', 'licenses.mjs']) {
    fs.mkdirSync(path.join(root, 'packaging'), { recursive: true })
    fs.copyFileSync(path.join(repoRoot, 'packaging', name), path.join(root, 'packaging', name))
  }
  fs.symlinkSync(nodeModules, path.join(root, 'node_modules'), 'junction')
  write(path.join(root, 'server/package.json'), '{"version":"9.9.9"}')
  write(path.join(root, 'server/src/index.ts'), 'console.log(process.env.PORT)\n')
  write(path.join(root, 'web/dist/index.html'), '<!doctype html>')
  write(path.join(root, 'web/dist/bundled-packages.json'), '[]')
  write(path.join(root, 'LICENSE'), 'x')
  write(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'x')
  for (const [name, content] of Object.entries(files)) write(path.join(root, name), content)

  const out = path.join(root, 'out')
  const env = { ...process.env }
  delete env.VITE_MAPBOX_TOKEN
  const r = spawnSync(
    process.execPath,
    [path.join(root, 'packaging/build-package.mjs'), '--skip-web-build', '--skip-deps', '--out', out],
    { cwd: root, env, encoding: 'utf8' },
  )
  return {
    status: r.status,
    log: r.stdout + r.stderr,
    zipped: fs.existsSync(path.join(out, 'MyPhotoMap-update-9.9.9.zip')),
  }
}

const windowsOnly = { skip: process.platform !== 'win32' }

test('产物里放进 Mapbox 密钥时停止打包，输出只写文件名', windowsOnly, () => {
  const r = packageWith({ 'web/dist/assets/index.js': `const t="${FILE_TOKEN}"` })
  assert.equal(r.status, 1, r.log)
  assert.equal(r.zipped, false)
  assert.match(r.log, /web\/assets\/index\.js/)
  assert.ok(!r.log.includes(FILE_TOKEN))
  assert.ok(!r.log.includes(FILE_TOKEN.split('.')[1]))
})

test('产物里出现本机 .env 里的密钥值时停止打包', windowsOnly, () => {
  const r = packageWith({
    'server/.env': `GOOGLE_MAPS_KEYS=me:${'g'.repeat(39)}\nAMAP_KEY="${FAKE_AMAP_KEY}"\n`,
    'web/dist/assets/index.js': `fetch("?key=${FAKE_AMAP_KEY}")`,
  })
  assert.equal(r.status, 1, r.log)
  assert.equal(r.zipped, false)
  assert.match(r.log, /server\/\.env 里的 AMAP_KEY/)
  assert.ok(!r.log.includes(FAKE_AMAP_KEY))
})

test('示例文字、太短或空的值、非密钥变量不算密钥', windowsOnly, () => {
  const r = packageWith({
    'server/.env': 'PHOTOS_BASE_PATH=../test_photos_folder\nAMAP_KEY=short\nMAPBOX_TOKEN=\n',
    'web/.env': 'VITE_MAPBOX_TOKEN=\n',
    'web/dist/assets/index.js': 'const a="pk.eyJ1Ijoi...";const b="../test_photos_folder";const c="short"',
  })
  assert.equal(r.status, 0, r.log)
  assert.equal(r.zipped, true)
})
