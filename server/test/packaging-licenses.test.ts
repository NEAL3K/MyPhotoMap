/**
 * 打包时收集许可文本：缺一份就停下。测试用临时目录里编造的包。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
// @ts-expect-error 打包脚本是纯 JS，没有类型声明
import { addAppLicenses, addRuntimeLicenses } from '../../packaging/licenses.mjs'

const tmpDirs: string[] = []
after(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true })
})

function write(file: string, content = 'x') {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

function pkg(root: string, dir: string, files: Record<string, string> = {}, dependencies = {}) {
  const name = dir.slice(dir.lastIndexOf('node_modules/') + 'node_modules/'.length)
  write(path.join(root, dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', dependencies }))
  for (const [file, content] of Object.entries(files)) write(path.join(root, dir, file), content)
}

const README_WITH_TEXT = '## License\nPermission is hereby granted, free of charge, to any person'

/** 网页产物里打进了 alpha 和预编译的 mapbox-gl */
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mpm-license-test-'))
  tmpDirs.push(root)
  write(path.join(root, 'LICENSE'))
  write(path.join(root, 'THIRD-PARTY-NOTICES.md'))
  for (const name of ['tailwindcss', 'vite', '@vitejs/plugin-vue']) pkg(root, `node_modules/${name}`, { LICENSE: 'x' })
  pkg(root, 'node_modules/alpha', { LICENSE: 'x' }, { unbundled: '1' })
  pkg(root, 'node_modules/mapbox-gl', { 'LICENSE.txt': 'x' }, { inside: '1' })
  pkg(root, 'node_modules/inside', { 'README.md': README_WITH_TEXT })
  const stage = path.join(root, 'stage')
  write(path.join(stage, 'web/bundled-packages.json'), '["node_modules/alpha","node_modules/mapbox-gl"]')
  return { root, stage }
}

test('网页库的许可连同预编译包的依赖一起收，清单文件不进产物', () => {
  const { root, stage } = repo()
  addAppLicenses(root, stage)
  const web = path.join(stage, 'licenses/web')
  assert.ok(fs.existsSync(path.join(web, 'alpha@1.0.0/LICENSE')))
  assert.ok(fs.existsSync(path.join(web, 'mapbox-gl@1.0.0/LICENSE.txt')))
  assert.ok(fs.existsSync(path.join(web, 'inside@1.0.0/README.md')))
  assert.ok(fs.existsSync(path.join(stage, 'LICENSE')))
  assert.ok(!fs.existsSync(path.join(stage, 'web/bundled-packages.json')))
})

test('网页库没有许可文本时停下，补到 packaging/licenses 后通过；只有包名写在许可字段里不算', () => {
  const { root, stage } = repo()
  pkg(root, 'node_modules/inside', { 'README.md': 'License: MIT' })
  assert.throws(() => addAppLicenses(root, stage), /inside@1\.0\.0/)

  write(path.join(root, 'packaging/licenses/npm/inside/LICENSE'))
  write(path.join(stage, 'web/bundled-packages.json'), '["node_modules/mapbox-gl"]')
  addAppLicenses(root, stage)
  assert.ok(fs.existsSync(path.join(stage, 'licenses/web/inside@1.0.0/LICENSE')))
})

test('网页产物里没有打包清单时停下', () => {
  const { root, stage } = repo()
  fs.rmSync(path.join(stage, 'web/bundled-packages.json'))
  assert.throws(() => addAppLicenses(root, stage), /重新构建网页/)
})

test('完整安装包：缺 Node 许可、缺嵌套依赖或二进制自带的许可都停下', () => {
  const { root } = repo()
  for (const f of ['LGPL-3.0.txt', 'GPL-3.0.txt', 'sharp-libvips-THIRD-PARTY-NOTICES.md']) {
    write(path.join(root, 'packaging/licenses/common', f))
  }
  const app = path.join(root, 'app-out')
  const nodeExe = path.join(root, 'node/node.exe')
  assert.throws(() => (fs.mkdirSync(app), addRuntimeLicenses(root, app, nodeExe)), /Node\.js/)

  write(path.join(root, 'node/LICENSE'))
  pkg(app, 'node_modules/outer', { LICENSE: 'x' })
  pkg(app, 'node_modules/outer/node_modules/nested')
  assert.throws(
    () => addRuntimeLicenses(root, app, nodeExe),
    (err: Error) => /nested@1\.0\.0/.test(err.message) && /Licenses_Strawberry_Perl\.zip/.test(err.message),
  )

  for (const f of [
    'exiftool-vendored.exe/bin/exiftool_files/LICENSE',
    'exiftool-vendored.exe/bin/exiftool_files/Licenses_Strawberry_Perl.zip',
    'libheif-js/libheif-wasm/LICENSE',
  ]) {
    write(path.join(app, 'node_modules', f))
  }
  write(path.join(app, 'node_modules/outer/node_modules/nested/README.md'), README_WITH_TEXT)
  addRuntimeLicenses(root, app, nodeExe)
  assert.ok(fs.existsSync(path.join(app, 'licenses/node/LICENSE')))
  assert.ok(fs.existsSync(path.join(app, 'licenses/lgpl/LGPL-3.0.txt')))
  assert.ok(fs.existsSync(path.join(app, 'licenses/npm/nested@1.0.0/README.md')))
})
