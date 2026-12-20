import path from 'node:path'
import { config as dotenv } from 'dotenv'

dotenv()

const cwd = process.cwd()

export const APP = {
  PORT: Number(process.env.PORT || 5175),
}

export const PATHS = {
  PHOTOS_BASE_PATH: path.resolve(cwd, process.env.PHOTOS_BASE_PATH || '../test_photos'),
  THUMBS_BASE_PATH: path.resolve(cwd, process.env.THUMBS_BASE_PATH || './data/thumbs'),
  MINI_THUMBS_BASE_PATH: path.resolve(cwd, process.env.MINI_THUMBS_BASE_PATH || './data/mini-thumbs'),
  PREVIEWS_BASE_PATH: path.resolve(cwd, process.env.PREVIEWS_BASE_PATH || './data/previews'),
  // 查看器用的屏幕尺寸预览（services/screenPreview.ts），与缩略图同级；不同于上面 HEIC 转出的 JPEG
  SCREEN_PREVIEWS_BASE_PATH: path.resolve(cwd, process.env.SCREEN_PREVIEWS_BASE_PATH || './data/screen-previews'),
  DB_PATH: path.resolve(cwd, './data/app.sqlite3'),
  API_USAGE_DB_PATH: path.resolve(cwd, './data/api-usage.sqlite3'),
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
export const API_LIMITS = {
  GOOGLE_NEARBY_PRO: num(process.env.GOOGLE_NEARBY_PRO_LIMIT, 4800), // 月（America/Los_Angeles）
  AMAP_REGEO: num(process.env.AMAP_REGEO_DAILY_LIMIT, 4500), // 日（Asia/Shanghai）
  AMAP_AROUND: num(process.env.AMAP_AROUND_DAILY_LIMIT, 4500), // 日（Asia/Shanghai）
  MAPBOX_GEOCODE: num(process.env.MAPBOX_GEOCODE_LIMIT, 95000), // 月（UTC）
}

export const IMAGE = {
  // Allowed extensions to scan
  ALLOWED_EXT: /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i,
}

