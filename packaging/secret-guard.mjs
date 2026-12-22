// 安装包和更新包发布在公开仓库，这里负责不让密钥进包。
// 任何输出都只能写文件名和命中原因，不能带密钥内容。
import fs from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'

// pk / sk / tk 开头的完整 Mapbox 密钥。要求两段都够长，避免把文档里的示例文字当成密钥
const MAPBOX_TOKEN_PATTERN = /(?<![A-Za-z0-9])(?:pk|sk|tk)\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{16,}/

// 只比对名字像密钥的变量，端口、照片目录等本来就会出现在产物里
const SECRET_NAME_PATTERN = /TOKEN|KEY|SECRET|PASSWORD/i

// 短于这个长度的多半是空值或占位文字，拿去比对容易误报
const MIN_SECRET_LENGTH = 16

/** 网页打包构建用的环境变量：空值的优先级高于 web/.env*，密钥不会写进产物 */
export function webBuildEnv(env = process.env) {
  const out = { ...env }
  // Windows 的环境变量名不分大小写
  for (const name of Object.keys(out)) {
    if (name.toUpperCase() === 'VITE_MAPBOX_TOKEN') delete out[name]
  }
  out.VITE_MAPBOX_TOKEN = ''
  return out
}

function secretValues(vars, source) {
  const found = []
  for (const [name, raw] of Object.entries(vars)) {
    if (!SECRET_NAME_PATTERN.test(name)) continue
    // GOOGLE_MAPS_KEYS 的写法是「账号:密钥,账号:密钥」
    for (const item of String(raw ?? '').split(',')) {
      const value = item.slice(item.lastIndexOf(':') + 1).trim()
      if (value.length >= MIN_SECRET_LENGTH) found.push({ value, label: `${source} 里的 ${name}` })
    }
  }
  return found
}

/** 本机实际在用的密钥：web/、server/ 下的 .env* 文件，以及系统环境变量里的网页密钥 */
export function loadLocalSecrets(repoRoot, env = process.env) {
  const secrets = []
  for (const sub of ['web', 'server']) {
    const dir = path.join(repoRoot, sub)
    if (!fs.existsSync(dir)) continue
    for (const file of fs.readdirSync(dir)) {
      if (!/^\.env(\..+)?$/.test(file) || file.endsWith('.example')) continue
      const vars = parseEnv(fs.readFileSync(path.join(dir, file), 'utf8'))
      secrets.push(...secretValues(vars, `${sub}/${file}`))
    }
  }
  secrets.push(...secretValues({ VITE_MAPBOX_TOKEN: env.VITE_MAPBOX_TOKEN }, '系统环境变量'))
  return secrets
}

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = path.join(dir, entry.name)
    return entry.isDirectory() ? listFiles(p) : [p]
  })
}

/** 扫描目录里的全部文件，发现密钥就抛错 */
export function assertNoSecrets(dir, secrets) {
  const hits = []
  for (const file of listFiles(dir)) {
    const text = fs.readFileSync(file, 'utf8')
    const reasons = secrets.filter((s) => text.includes(s.value)).map((s) => `与本机密钥相同（${s.label}）`)
    if (MAPBOX_TOKEN_PATTERN.test(text)) reasons.unshift('含有 Mapbox 密钥')
    if (reasons.length) hits.push(`  ${path.relative(dir, file).replaceAll('\\', '/')}：${reasons.join('，')}`)
  }
  if (hits.length) {
    throw new Error(`要打包的文件里发现密钥，已停止打包：\n${hits.join('\n')}`)
  }
}
