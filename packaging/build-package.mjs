import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { addAppLicenses, addRuntimeLicenses } from './licenses.mjs'
import { assertNoSecrets, loadLocalSecrets, webBuildEnv } from './secret-guard.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const serverDir = path.join(repoRoot, 'server')
const webDir = path.join(repoRoot, 'web')
const rootNodeModules = path.join(repoRoot, 'node_modules')

const NATIVE_DEP_NAMES = [
  'sharp',
  'better-sqlite3',
  'exiftool-vendored',
  'heic-decode',
  '@rapideditor/country-coder',
]

function parseArgs(argv) {
  const opts = {
    outDir: path.join(__dirname, 'dist'),
    version: '',
    notes: [],
    updateUrlBase: '',
    skipWebBuild: false,
    skipDeps: false,
    runtimeHashOverride: '',
    depsHashOverride: '',
    compileInstaller: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i])
    else if (a === '--version' && argv[i + 1]) opts.version = argv[++i].trim().replace(/^v/i, '')
    else if (a === '--notes' && argv[i + 1]) opts.notes = argv[++i].split('|').map((s) => s.trim()).filter(Boolean)
    else if (a === '--notes-file' && argv[i + 1]) {
      const txt = fs.readFileSync(path.resolve(argv[++i]), 'utf8')
      opts.notes = txt.split(/\r?\n/).map((s) => s.replace(/^[-*•]\s*/, '').trim()).filter(Boolean)
    } else if (a === '--update-url-base' && argv[i + 1]) opts.updateUrlBase = argv[++i].replace(/\/+$/, '')
    else if (a === '--skip-web-build') opts.skipWebBuild = true
    else if (a === '--skip-deps') opts.skipDeps = true
    else if (a === '--runtime-hash-override' && argv[i + 1]) opts.runtimeHashOverride = argv[++i].trim()
    else if (a === '--deps-hash-override' && argv[i + 1]) opts.depsHashOverride = argv[++i].trim()
    else if (a === '--compile-installer') opts.compileInstaller = true
    else if (a === '--help' || a === '-h') {
      console.log(`用法：node packaging/build-package.mjs [选项]
  --out <dir>                    输出目录（默认 packaging/dist）
  --version <ver>                版本号（默认读取 server/package.json）
  --notes "说明1|说明2"          更新说明
  --notes-file <path>            从文本文件读取更新说明（每行一条）
  --update-url-base <url>        更新包下载前缀（默认指向 GitHub Releases）
  --skip-web-build               跳过网页构建（复用已有 web/dist）
  --skip-deps                    只生成 app/、更新包 zip 和清单，不组装完整目录
  --compile-installer            检测到 Inno Setup 6 时编译 MyPhotoMap-Setup.exe
  --runtime-hash-override <hash> 测试用：覆盖 runtimeHash 以模拟原生组件变更
  --deps-hash-override <hash>    测试用：覆盖 depsHash 以模拟依赖变更`)
      process.exit(0)
    }
  }
  return opts
}

function sha256Text(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

function sortedObject(obj) {
  const out = {}
  for (const k of Object.keys(obj || {}).sort()) out[k] = obj[k]
  return out
}

function computeRuntimeMeta(serverPkg, opts) {
  const deps = sortedObject(serverPkg.dependencies || {})
  const nativeDeps = {}
  for (const name of NATIVE_DEP_NAMES) {
    if (deps[name]) nativeDeps[name] = deps[name]
  }
  const nodeVersion = process.version.replace(/^v/i, '')
  const nodeMajor = Number(nodeVersion.split('.')[0]) || 0
  const runtimeHash = opts.runtimeHashOverride || sha256Text(JSON.stringify({ nodeMajor, nativeDeps }))
  const depsHash = opts.depsHashOverride || sha256Text(JSON.stringify(deps))
  return { nodeVersion, nodeMajor, nativeDeps, runtimeHash, depsHash, deps }
}

function isCompatibleOptionalPkg(pkgName) {
  // 排除非 win32-x64 平台包，控制安装包体积
  if (/^@img\/sharp-/.test(pkgName)) return pkgName.includes('win32-x64')
  if (/^exiftool-vendored\./.test(pkgName)) return pkgName === 'exiftool-vendored.exe'
  if (/-(darwin|linux|freebsd|openbsd|android|aix|sunos)/.test(pkgName)) return false
  if (/-win32-(arm64|ia32)/.test(pkgName)) return false
  return true
}

function readPkgJson(pkgDir) {
  const p = path.join(pkgDir, 'package.json')
  if (!fs.existsSync(p)) return null
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

function collectProdPackages(rootDeps) {
  const visited = new Map() // pkgName -> pkgDir
  const queue = Object.keys(rootDeps)

  while (queue.length > 0) {
    const name = queue.shift()
    if (visited.has(name)) continue
    const pkgDir = path.join(rootNodeModules, ...name.split('/'))
    const pkg = readPkgJson(pkgDir)
    if (!pkg) continue
    visited.set(name, pkgDir)

    const nextDeps = Object.keys(pkg.dependencies || {})
    for (const d of nextDeps) {
      if (!visited.has(d)) queue.push(d)
    }
    const optDeps = Object.keys(pkg.optionalDependencies || {})
    for (const d of optDeps) {
      if (!visited.has(d) && isCompatibleOptionalPkg(d)) queue.push(d)
    }
  }
  return visited
}

function copyDirFiltered(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  const skipDirs = new Set(['test', 'tests', '__tests__', '.github'])
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name)
    const to = path.join(dst, entry.name)
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name.toLowerCase())) continue
      copyDirFiltered(from, to)
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      // 尽量排除无用源码映射或文档，保留 LICENSE
      if (/\.d\.ts(\.map)?$/i.test(entry.name)) continue
      fs.copyFileSync(from, to)
    }
  }
}

function copyProdNodeModules(destNodeModules, rootDeps) {
  const pkgs = collectProdPackages(rootDeps)
  console.log(`收集生产依赖：共 ${pkgs.size} 个包`)
  fs.mkdirSync(destNodeModules, { recursive: true })
  for (const [name, srcDir] of pkgs.entries()) {
    const dstDir = path.join(destNodeModules, ...name.split('/'))
    copyDirFiltered(srcDir, dstDir)
  }
  // 去掉 better-sqlite3 构建产物外不需要的源码文件（deps/src/build/tmp 仅保留 build/Release）
  const bsql = path.join(destNodeModules, 'better-sqlite3')
  if (fs.existsSync(bsql)) {
    for (const sub of ['deps', 'src']) {
      fs.rmSync(path.join(bsql, sub), { recursive: true, force: true })
    }
  }
  return pkgs.size
}

function zipDirectory(sourceDir, outZipPath) {
  fs.rmSync(outZipPath, { force: true })
  // 使用系统自带 PowerShell Compress-Archive（Windows 无额外依赖）
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path -LiteralPath '${outZipPath.replace(/'/g, "''")}') { Remove-Item -LiteralPath '${outZipPath.replace(/'/g, "''")}' -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory('${sourceDir.replace(/'/g, "''")}', '${outZipPath.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Optimal, $false)
`
  execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { stdio: 'inherit' })
}

function dirSizeBytes(dir) {
  if (!fs.existsSync(dir)) return 0
  let total = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) total += dirSizeBytes(p)
    else if (entry.isFile()) total += fs.statSync(p).size
  }
  return total
}

function fmtMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function findIscc() {
  const candidates = [
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
  ]
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c
  }
  return null
}

function runEsbuildBundle(outFile) {
  const esbuildExe = path.join(rootNodeModules, '@esbuild', 'win32-x64', 'esbuild.exe')
  if (!fs.existsSync(esbuildExe)) {
    throw new Error(`找不到 esbuild：${esbuildExe}`)
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  execFileSync(
    esbuildExe,
    [
      path.join(serverDir, 'src', 'index.ts'),
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--packages=external',
      '--target=node22',
      '--minify',
      `--outfile=${outFile}`,
    ],
    { cwd: repoRoot, stdio: 'inherit' },
  )
}

function buildWeb() {
  console.log('构建网页产物…')
  const r = spawnSync('pnpm --filter myphotomap-web build', {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: true,
    env: webBuildEnv(),
  })
  if (r.status !== 0) throw new Error('网页构建失败')
}

function buildLauncher(outDir) {
  console.log('编译控制程序 MyPhotoMap.exe…')
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(__dirname, 'launcher', 'build.ps1'),
      '-OutDir',
      outDir,
      '-IconPath',
      path.join(__dirname, 'assets', 'mpm-icon.ico'),
    ],
    { cwd: repoRoot, stdio: 'inherit' },
  )
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const serverPkg = JSON.parse(fs.readFileSync(path.join(serverDir, 'package.json'), 'utf8'))
  const version = opts.version || serverPkg.version || '0.1.0'
  const meta = computeRuntimeMeta(serverPkg, opts)

  fs.mkdirSync(opts.outDir, { recursive: true })
  const stageAppDir = path.join(opts.outDir, '_stage-app')
  fs.rmSync(stageAppDir, { recursive: true, force: true })
  fs.mkdirSync(stageAppDir, { recursive: true })

  // 1. 构建并拷贝网页
  if (!opts.skipWebBuild) buildWeb()
  const webDist = path.join(webDir, 'dist')
  if (!fs.existsSync(path.join(webDist, 'index.html'))) {
    throw new Error(`找不到网页构建产物：${webDist}\\index.html`)
  }
  fs.cpSync(webDist, path.join(stageAppDir, 'web'), { recursive: true })

  // 2. 打包后端主入口（保留外部依赖，更新包只有几 MB）
  console.log('打包后端入口 server/index.mjs…')
  runEsbuildBundle(path.join(stageAppDir, 'server', 'index.mjs'))

  // 3. 写入 app/version.json
  const publishedAt = new Date().toISOString()
  const versionJson = {
    version,
    publishedAt,
    nodeVersion: meta.nodeVersion,
    nodeMajor: meta.nodeMajor,
    nativeDeps: meta.nativeDeps,
    runtimeHash: meta.runtimeHash,
    depsHash: meta.depsHash,
    notes: opts.notes,
  }
  fs.writeFileSync(path.join(stageAppDir, 'version.json'), JSON.stringify(versionJson, null, 2), 'utf8')

  console.log('收集许可文本…')
  addAppLicenses(repoRoot, stageAppDir)

  // 出包前扫一遍网页、后端和版本信息。更新包和安装包里的 app/ 都从这个暂存目录来
  console.log('检查要打包的文件里有没有密钥…')
  try {
    assertNoSecrets(stageAppDir, loadLocalSecrets(repoRoot))
  } catch (err) {
    fs.rmSync(stageAppDir, { recursive: true, force: true })
    console.error(`\n${err.message}`)
    process.exit(1)
  }

  // 4. 打出增量更新包 zip
  const updateZipName = `MyPhotoMap-update-${version}.zip`
  const updateZipPath = path.join(opts.outDir, updateZipName)
  console.log(`生成更新包：${updateZipPath}`)
  zipDirectory(stageAppDir, updateZipPath)
  const updateZipSize = fs.statSync(updateZipPath).size
  const updateZipSha256 = sha256File(updateZipPath)

  // 5. 生成更新清单和 Release 说明模板
  const releasesUrl = 'https://github.com/NEAL3K/MyPhotoMap/releases'
  const urlBase = opts.updateUrlBase || `${releasesUrl}/download/v${version}`
  const installerName = `MyPhotoMap-Setup-${version}.exe`
  const manifest = {
    version,
    publishedAt,
    notes: opts.notes,
    nodeVersion: meta.nodeVersion,
    nodeMajor: meta.nodeMajor,
    nativeDeps: meta.nativeDeps,
    runtimeHash: meta.runtimeHash,
    depsHash: meta.depsHash,
    update: {
      fileName: updateZipName,
      url: `${urlBase}/${updateZipName}`,
      size: updateZipSize,
      sha256: updateZipSha256,
    },
    installer: {
      fileName: installerName,
      url: `${urlBase}/${installerName}`,
      pageUrl: `${releasesUrl}/latest`,
    },
  }
  const manifestPath = path.join(opts.outDir, 'update-manifest.json')
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')

  const notesMdLines = [
    `# MyPhotoMap v${version}`,
    '',
    '## 更新内容',
    ...(opts.notes.length ? opts.notes.map((n) => `- ${n}`) : ['- （发布前补充更新说明）']),
    '',
    '## 安装',
    `下载 \`${installerName}\` 并运行。需要 64 位 Windows，不需要管理员权限。`,
    '',
    '安装包没有数字签名，Windows 可能提示「未知发布者」，点「更多信息」→「仍要运行」。',
    '',
    '## 开发进展',
    '- （发布前补充：交付了什么、工作方式的变化、下一步）',
    '',
    '## 文件说明',
    `- 完整安装包：\`${installerName}\`（首次安装或底层组件变更时使用）`,
    `- 增量更新包：\`${updateZipName}\`（${fmtMB(updateZipSize)}，由控制面板自动下载校验）`,
    `- 版本清单：\`update-manifest.json\``,
    '',
    '## 校验值',
    `- SHA-256（\`${installerName}\`）：（发布前补充）`,
    `- SHA-256（\`${updateZipName}\`）：\`${updateZipSha256}\``,
    '',
  ]
  fs.writeFileSync(path.join(opts.outDir, 'release-notes.md'), notesMdLines.join('\n'), 'utf8')

  let appOutDir = null
  if (!opts.skipDeps) {
    appOutDir = path.join(opts.outDir, 'MyPhotoMap-app')
    fs.rmSync(appOutDir, { recursive: true, force: true })
    fs.mkdirSync(appOutDir, { recursive: true })

    // 6.1 编译控制程序 MyPhotoMap.exe
    buildLauncher(appOutDir)

    // 6.2 复制独立 Node 运行时
    const runtimeDir = path.join(appOutDir, 'runtime')
    fs.mkdirSync(runtimeDir, { recursive: true })
    console.log(`复制 Node 运行时（${process.version}）：${process.execPath}`)
    fs.copyFileSync(process.execPath, path.join(runtimeDir, 'node.exe'))

    // 6.3 写入 runtime-manifest.json 与 package.json（确保 ESM 解析）
    fs.writeFileSync(
      path.join(appOutDir, 'runtime-manifest.json'),
      JSON.stringify(
        {
          version,
          nodeVersion: meta.nodeVersion,
          nodeMajor: meta.nodeMajor,
          nativeDeps: meta.nativeDeps,
          runtimeHash: meta.runtimeHash,
          depsHash: meta.depsHash,
        },
        null,
        2,
      ),
      'utf8',
    )
    fs.writeFileSync(
      path.join(appOutDir, 'package.json'),
      JSON.stringify(
        {
          name: 'myphotomap-runtime',
          private: true,
          type: 'module',
          version,
          dependencies: meta.deps,
        },
        null,
        2,
      ),
      'utf8',
    )

    // 6.4 复制纯净生产依赖到 node_modules/
    copyProdNodeModules(path.join(appOutDir, 'node_modules'), meta.deps)

    addRuntimeLicenses(repoRoot, appOutDir, process.execPath)

    // 6.5 复制 app/（含 version.json、server/index.mjs、web/、许可文本）
    fs.cpSync(stageAppDir, path.join(appOutDir, 'app'), { recursive: true })

    // 6.6 检查是否需要编译 Inno Setup 安装程序
    if (opts.compileInstaller) {
      const iscc = findIscc()
      if (!iscc) {
        console.log('未检测到 Inno Setup 6（ISCC.exe），跳过生成 Setup.exe。')
        console.log('第二阶段安装 Inno Setup 6 后运行：ISCC.exe packaging/installer/MyPhotoMap.iss')
      } else {
        console.log(`使用 Inno Setup 编译安装包：${iscc}`)
        execFileSync(
          iscc,
          [
            `/DAppVersion=${version}`,
            `/DSourceDir=${appOutDir}`,
            `/DOutputDir=${opts.outDir}`,
            path.join(__dirname, 'installer', 'MyPhotoMap.iss'),
          ],
          { cwd: repoRoot, stdio: 'inherit' },
        )
      }
    }
  }

  // 清理暂存目录
  fs.rmSync(stageAppDir, { recursive: true, force: true })

  console.log('\n=== 打包完成 ===')
  console.log(`版本：${version}`)
  console.log(`更新包：${updateZipPath}（${fmtMB(updateZipSize)}，SHA-256 ${updateZipSha256.slice(0, 12)}…）`)
  console.log(`清单：${manifestPath}`)
  if (appOutDir) {
    console.log(`完整目录：${appOutDir}（总大小 ${fmtMB(dirSizeBytes(appOutDir))}）`)
    console.log(`  - runtime/node.exe：${fmtMB(fs.statSync(path.join(appOutDir, 'runtime', 'node.exe')).size)}`)
    console.log(`  - node_modules：${fmtMB(dirSizeBytes(path.join(appOutDir, 'node_modules')))}`)
    console.log(`  - app：${fmtMB(dirSizeBytes(path.join(appOutDir, 'app')))}`)
    console.log(`  - MyPhotoMap.exe：${fmtMB(fs.statSync(path.join(appOutDir, 'MyPhotoMap.exe')).size)}`)
  }
}

main()
