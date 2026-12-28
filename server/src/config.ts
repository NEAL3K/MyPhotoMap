import fs from 'node:fs'
import path from 'node:path'
import { config as dotenv } from 'dotenv'
import { runtimeDir } from './services/runtime'
import { RAW_EXT } from './utils/rawFile'

const isPackagedEnv = process.env.PHOTOMAP_PACKAGED === '1'
// 开发模式从启动目录加载 .env；打包模式不加载 .env，避免读取无关目录里的环境变量或密钥
if (!isPackagedEnv) dotenv()

export interface ResolvedAppConfig {
  packaged: boolean
  port: number
  version: string
  dataDir: string
  photosBasePath: string
  thumbsBasePath: string
  miniThumbsBasePath: string
  previewsBasePath: string
  screenPreviewsBasePath: string
  dbPath: string
  apiUsageDbPath: string
  exifWorkdir: string
  webDistDir: string
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 && n < 65536 ? n : fallback
}

function readVersionFromFile(filePath: string | URL): string | null {
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { version?: unknown }
    return typeof data.version === 'string' && data.version.trim() ? data.version.trim() : null
  } catch {
    return null
  }
}

/**
 * 解析运行配置（供运行期与单元测试共用）。
 * - 打包模式（PHOTOMAP_PACKAGED=1）：默认端口 5280（避开开发 5173/5175 与预览 5160-5199）；
 *   数据目录取 PHOTOMAP_DATA_DIR || runtimeDir()；不再默认 ../test_photos。
 * - 开发模式：保持原行为，数据目录相对启动目录 ./data（即使设了 PHOTOMAP_HOME 隔离 runtime.json 也仍读主仓库 data）。
 */
export function resolveRuntimeConfig(env: NodeJS.ProcessEnv, cwd: string): ResolvedAppConfig {
  const packaged = env.PHOTOMAP_PACKAGED === '1'
  const port = parsePort(env.PORT, packaged ? 5280 : 5175)
  const useCustomDataDir = Boolean(env.PHOTOMAP_DATA_DIR) || packaged
  const dataDir = useCustomDataDir
    ? path.resolve(env.PHOTOMAP_DATA_DIR || runtimeDir())
    : path.resolve(cwd, './data')
  const resolveSub = (override: string | undefined, name: string) =>
    override ? path.resolve(cwd, override) : path.join(dataDir, name)

  const photosBasePath = env.PHOTOS_BASE_PATH
    ? path.resolve(cwd, env.PHOTOS_BASE_PATH)
    : packaged
      ? ''
      : path.resolve(cwd, '../test_photos')

  const version =
    env.PHOTOMAP_APP_VERSION?.trim() ||
    (env.PHOTOMAP_VERSION_FILE ? readVersionFromFile(env.PHOTOMAP_VERSION_FILE) : null) ||
    // 开发版取代码旁的 server/package.json，不看启动目录（换个目录起后端时版本号不能跟着变）
    readVersionFromFile(new URL('../package.json', import.meta.url)) ||
    '' // 读不到就留空，界面不显示，不编一个版本号

  const webDistDir = env.PHOTOMAP_WEB_DIR ? path.resolve(env.PHOTOMAP_WEB_DIR) : ''

  return {
    packaged,
    port,
    version,
    dataDir,
    photosBasePath,
    thumbsBasePath: resolveSub(env.THUMBS_BASE_PATH, 'thumbs'),
    miniThumbsBasePath: resolveSub(env.MINI_THUMBS_BASE_PATH, 'mini-thumbs'),
    previewsBasePath: resolveSub(env.PREVIEWS_BASE_PATH, 'previews'),
    screenPreviewsBasePath: resolveSub(env.SCREEN_PREVIEWS_BASE_PATH, 'screen-previews'),
    dbPath: path.join(dataDir, 'app.sqlite3'),
    apiUsageDbPath: path.join(dataDir, 'api-usage.sqlite3'),
    exifWorkdir: path.join(dataDir, '.exif_workdir'),
    webDistDir,
  }
}

const resolved = resolveRuntimeConfig(process.env, process.cwd())

export const APP = {
  PORT: resolved.port,
  PACKAGED: resolved.packaged,
  VERSION: resolved.version,
}

export const PATHS = {
  DATA_DIR: resolved.dataDir,
  PHOTOS_BASE_PATH: resolved.photosBasePath,
  THUMBS_BASE_PATH: resolved.thumbsBasePath,
  MINI_THUMBS_BASE_PATH: resolved.miniThumbsBasePath,
  PREVIEWS_BASE_PATH: resolved.previewsBasePath,
  // 查看器用的屏幕尺寸预览（services/screenPreview.ts），与缩略图同级；不同于上面 HEIC 转出的 JPEG
  SCREEN_PREVIEWS_BASE_PATH: resolved.screenPreviewsBasePath,
  DB_PATH: resolved.dbPath,
  API_USAGE_DB_PATH: resolved.apiUsageDbPath,
  EXIF_WORKDIR: resolved.exifWorkdir,
  WEB_DIST_DIR: resolved.webDistDir,
}

/**
 * 画面相似用的本机模型（services/similarModel.ts）。两项都要手动设，不设就不启用，软件自己不下载也不安装：
 * - MODEL_DIR：EmbeddingGemma 2 ONNX 的模型文件夹，里面有 onnx 子文件夹
 * - RUNTIME_DIR：装着 onnxruntime-node 的 node_modules 文件夹
 */
export const SIMILAR = {
  MODEL_DIR: process.env.PHOTOMAP_SIMILAR_MODEL_DIR?.trim() || '',
  RUNTIME_DIR: process.env.PHOTOMAP_SIMILAR_RUNTIME_DIR?.trim() || '',
}

export const MAPBOX = {
  TOKEN: process.env.MAPBOX_TOKEN || '',
}

export const AMAP = {
  KEY: process.env.AMAP_KEY || '',
  SECRET: process.env.AMAP_SECRET || '', // 可选：数字签名
}

// Google Places（海外景点）：GOOGLE_MAPS_KEYS=账号标签:key,账号标签:key；无冒号的项账号为 default。额度按账号计
export const GOOGLE = {
  KEYS: (process.env.GOOGLE_MAPS_KEYS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((item) => {
      const i = item.indexOf(':')
      return i < 0 ? { account: 'default', key: item } : { account: item.slice(0, i).trim() || 'default', key: item.slice(i + 1).trim() }
    })
    .filter((k) => k.key),
}

// API 额度（可用 env 覆盖）；周期与上限见 services/apiUsage.ts
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d)
export function resolveApiLimits(env: NodeJS.ProcessEnv, warn: (message: string) => void = console.warn) {
  // 旧变量是每天的值，周期对不上，既不沿用也不换算：换成每月的默认值（在免费额度内），并提示改用新变量
  if (env.AMAP_AROUND_DAILY_LIMIT) {
    warn('[config] AMAP_AROUND_DAILY_LIMIT 已不再使用：高德地点搜索改为按月限额，请改用 AMAP_SEARCH_MONTHLY_LIMIT（每月次数，默认 4500）')
  }
  return {
    GOOGLE_NEARBY_PRO: num(env.GOOGLE_NEARBY_PRO_LIMIT, 4800), // 月（America/Los_Angeles）
    GOOGLE_TEXT_SEARCH_PRO: num(env.GOOGLE_TEXT_SEARCH_PRO_LIMIT, 4800), // 月（America/Los_Angeles）
    AMAP_REGEO: num(env.AMAP_REGEO_DAILY_LIMIT, 4500), // 日（Asia/Shanghai）
    AMAP_SEARCH: num(env.AMAP_SEARCH_MONTHLY_LIMIT, 4500), // 月（Asia/Shanghai）；个人认证开发者整类搜索合计每月免费 5000 次
    MAPBOX_GEOCODE: num(env.MAPBOX_GEOCODE_LIMIT, 95000), // 月（UTC）
  }
}
export const API_LIMITS = resolveApiLimits(process.env)

export const IMAGE = {
  // Allowed extensions to scan
  // 相机 RAW 的后缀在 utils/rawFile.ts
  ALLOWED_EXT: new RegExp(`\\.(jpe?g|png|webp|gif|heic|heif|bmp)$|${RAW_EXT.source}`, 'i'),
}

