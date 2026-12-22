// 把许可文本收进安装包和更新包。缺任何一份就抛错，打包停下。
import fs from 'node:fs'
import path from 'node:path'

const LICENSE_FILE = /^(licen[sc]e|copying)([-._].*)?$/i
const NOTICE_FILE = /^(notice|third[-_]?party)([-._].*)?$/i
const README_FILE = /^readme(\..*)?$/i
// 有些包没有单独的许可文件，全文写在 README 里
const LICENSE_TEXT = /Permission is hereby granted|Redistribution and use in source and binary forms|Permission to use, copy, modify/i

/** 网页构建时生成的清单：打进产物的第三方包目录 */
export const BUNDLED_LIST = 'bundled-packages.json'

// 代码进了网页产物、但构建工具的模块清单里看不到的包
const WEB_EXTRAS = ['tailwindcss', 'vite', '@vitejs/plugin-vue']

// 预编译发布的包：自己的依赖已经打在它的文件里，模块清单看不到
const PREBUILT = ['mapbox-gl']

// 依赖自带、安装包里必须有的许可文件（相对 node_modules）
const REQUIRED_IN_NODE_MODULES = [
  'exiftool-vendored.exe/bin/exiftool_files/LICENSE',
  'exiftool-vendored.exe/bin/exiftool_files/Licenses_Strawberry_Perl.zip',
  'libheif-js/libheif-wasm/LICENSE',
]

function readPkg(dir) {
  const file = path.join(dir, 'package.json')
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
}

function filesIn(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)
}

/**
 * 一个包的许可文件。顺序：包里的许可文件 → README 里的许可全文 → packaging/licenses/npm/。
 * fromPackage 表示包目录里本来就带着许可文件。
 */
function findLicense(pkgDir, name, suppliedDir) {
  const own = filesIn(pkgDir)
  const notices = own.filter((f) => NOTICE_FILE.test(f)).map((f) => path.join(pkgDir, f))
  const licenses = own.filter((f) => LICENSE_FILE.test(f)).map((f) => path.join(pkgDir, f))
  if (licenses.length) return { fromPackage: true, files: [...licenses, ...notices] }

  const readmes = own
    .filter((f) => README_FILE.test(f))
    .map((f) => path.join(pkgDir, f))
    .filter((f) => LICENSE_TEXT.test(fs.readFileSync(f, 'utf8')))
  if (readmes.length) return { fromPackage: false, files: [...readmes, ...notices] }

  const supplied = path.join(suppliedDir, 'npm', name.replaceAll('/', '__'))
  const files = filesIn(supplied).map((f) => path.join(supplied, f))
  return files.length ? { fromPackage: false, files: [...files, ...notices] } : null
}

function copyInto(files, dir) {
  fs.mkdirSync(dir, { recursive: true })
  for (const file of files) fs.copyFileSync(file, path.join(dir, path.basename(file)))
}

function packageFolder(pkg) {
  return `${pkg.name.replaceAll('/', '__')}@${pkg.version}`
}

function failMissing(missing) {
  if (!missing.length) return
  throw new Error(
    `缺少许可文本，已停止打包：\n${missing.map((m) => `  ${m}`).join('\n')}\n从官方来源取到后放进 packaging/licenses/npm/<包名>/（包名里的 / 写成 __）`,
  )
}

/** 按 Node 的规则向上找依赖装在哪 */
function resolveDependency(repoRoot, fromDir, name) {
  let dir = fromDir
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name)
    if (readPkg(candidate)) return candidate
    if (path.relative(repoRoot, dir) === '') return null
    dir = path.dirname(dir)
  }
}

/** 项目自己的 LICENSE、第三方说明，以及网页产物里各个库的许可，放进 app/（随更新包一起分发） */
export function addAppLicenses(repoRoot, stageAppDir) {
  for (const name of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
    fs.copyFileSync(path.join(repoRoot, name), path.join(stageAppDir, name))
  }

  const listFile = path.join(stageAppDir, 'web', BUNDLED_LIST)
  if (!fs.existsSync(listFile)) {
    throw new Error(`网页构建产物里没有 ${BUNDLED_LIST}，请重新构建网页（去掉 --skip-web-build）`)
  }
  const bundled = JSON.parse(fs.readFileSync(listFile, 'utf8'))
  fs.rmSync(listFile)

  const queue = [...bundled, ...WEB_EXTRAS.map((n) => `node_modules/${n}`)].map((p) => ({
    dir: path.join(repoRoot, p),
    prebuilt: false,
  }))
  const seen = new Set()
  const missing = []
  const suppliedDir = path.join(repoRoot, 'packaging', 'licenses')
  while (queue.length) {
    const { dir, prebuilt } = queue.shift()
    const pkg = readPkg(dir)
    if (!pkg) {
      missing.push(`${path.relative(repoRoot, dir)}（找不到这个包）`)
      continue
    }
    // 预编译包（及它的依赖）要沿依赖树继续收
    const followDeps = prebuilt || PREBUILT.includes(pkg.name)
    const key = `${dir}|${followDeps}`
    if (seen.has(key)) continue
    seen.add(key)

    const found = findLicense(dir, pkg.name, suppliedDir)
    if (found) copyInto(found.files, path.join(stageAppDir, 'licenses', 'web', packageFolder(pkg)))
    else missing.push(`${pkg.name}@${pkg.version}`)

    if (!followDeps) continue
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      if (name.startsWith('@types/')) continue
      const depDir = resolveDependency(repoRoot, dir, name)
      if (depDir) queue.push({ dir: depDir, prebuilt: true })
      else missing.push(`${name}（找不到这个包）`)
    }
  }
  failMissing([...new Set(missing)])
}

/** node_modules 里的全部包目录，含嵌套安装的 */
function installedPackages(nodeModules) {
  if (!fs.existsSync(nodeModules)) return []
  const out = []
  for (const entry of fs.readdirSync(nodeModules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const dir = path.join(nodeModules, entry.name)
    if (entry.name.startsWith('@')) out.push(...installedPackages(dir))
    else if (readPkg(dir)) out.push(dir, ...installedPackages(path.join(dir, 'node_modules')))
  }
  return out
}

/** 只进完整安装包的部分：Node.js、后端依赖里缺的许可、LGPL 全文 */
export function addRuntimeLicenses(repoRoot, appOutDir, nodeExe) {
  for (const name of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
    fs.copyFileSync(path.join(repoRoot, name), path.join(appOutDir, name))
  }
  const suppliedDir = path.join(repoRoot, 'packaging', 'licenses')
  const outDir = path.join(appOutDir, 'licenses')

  const nodeLicense = path.join(path.dirname(nodeExe), 'LICENSE')
  if (!fs.existsSync(nodeLicense)) {
    throw new Error(`缺少 Node.js 的许可文件：${nodeLicense}。请用 nodejs.org 的官方安装版或压缩包里的 node.exe 打包`)
  }
  copyInto([nodeLicense], path.join(outDir, 'node'))

  const common = path.join(suppliedDir, 'common')
  copyInto(
    ['LGPL-3.0.txt', 'GPL-3.0.txt', 'sharp-libvips-THIRD-PARTY-NOTICES.md'].map((f) => path.join(common, f)),
    path.join(outDir, 'lgpl'),
  )

  const nodeModules = path.join(appOutDir, 'node_modules')
  const missing = REQUIRED_IN_NODE_MODULES.filter((f) => !fs.existsSync(path.join(nodeModules, f)))
  for (const dir of installedPackages(nodeModules)) {
    const pkg = readPkg(dir)
    const found = findLicense(dir, pkg.name, suppliedDir)
    if (!found) missing.push(`${pkg.name}@${pkg.version}`)
    else if (!found.fromPackage) copyInto(found.files, path.join(outDir, 'npm', packageFolder(pkg)))
  }
  failMissing(missing)
}
