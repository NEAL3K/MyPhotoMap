import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { PATHS } from './config'

let db: Database.Database | null = null

export function getDB() {
  if (!db) {
    const dbDir = path.dirname(PATHS.DB_PATH)
    fs.mkdirSync(dbDir, { recursive: true })
    db = new Database(PATHS.DB_PATH)
    db.pragma('journal_mode = WAL')
  }
  return db
}

export function closeDB() {
  if (db) {
    db.close()
    db = null
  }
}

export function prepareDB() {
  const d = getDB()
  d.exec(`
  CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY UNIQUE,
    title TEXT,
    description TEXT,
    width INTEGER,
    height INTEGER,
    aspectRatio REAL,
    dateTaken TEXT,
    storageKey TEXT,
    thumbnailKey TEXT,
    fileSize INTEGER,
    lastModified TEXT,
    originalUrl TEXT,
    thumbnailUrl TEXT,
    thumbnailHash TEXT,
    tags TEXT,
    exif TEXT,
    latitude REAL,
    longitude REAL,
    country TEXT,
    city TEXT,
    locationName TEXT,
    isLivePhoto INTEGER DEFAULT 0 NOT NULL,
    livePhotoVideoUrl TEXT,
    livePhotoVideoKey TEXT,
    mimeType TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_photos_dateTaken ON photos(dateTaken);
  CREATE INDEX IF NOT EXISTS idx_photos_geopt ON photos(latitude, longitude);
  `)
}

export type PhotoRow = {
  id: string
  title?: string
  description?: string
  width?: number
  height?: number
  aspectRatio?: number
  dateTaken?: string
  storageKey?: string
  thumbnailKey?: string
  fileSize?: number
  lastModified?: string
  originalUrl?: string
  thumbnailUrl?: string
  thumbnailHash?: string
  tags?: string // JSON string
  exif?: string // JSON string
  latitude?: number
  longitude?: number
  country?: string
  city?: string
  locationName?: string
  isLivePhoto?: number
  livePhotoVideoUrl?: string
  livePhotoVideoKey?: string
  // 按真实内容识别的 MIME 类型（不依赖扩展名）
  mimeType?: string
}

