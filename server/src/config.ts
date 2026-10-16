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
  PREVIEWS_BASE_PATH: path.resolve(cwd, process.env.PREVIEWS_BASE_PATH || './data/previews'),
  DB_PATH: path.resolve(cwd, './data/app.sqlite3'),
}

export const MAPBOX = {
  TOKEN: process.env.MAPBOX_TOKEN || '',
}

export const IMAGE = {
  // Allowed extensions to scan
  ALLOWED_EXT: /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i,
}

