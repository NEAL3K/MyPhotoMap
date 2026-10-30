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

// “照片被编辑过”的原始线索列（均可空），由 prepareDB 迁移补齐，不在 CREATE TABLE 里
export const EDIT_SIGNAL_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  software: 'TEXT',
  creatorTool: 'TEXT',
  modifyDate: 'TEXT',
  subSecTimeOriginal: 'TEXT',
  crsProcessVersion: 'TEXT',
  crsHasSettings: 'INTEGER',
  xmpHistory: 'TEXT',
  derivedFrom: 'TEXT',
  documentId: 'TEXT',
  originalDocumentId: 'TEXT',
  preservedFileName: 'TEXT',
}

// 扫描相关列：记录照片所属的扫描根目录（规范化为正斜杠的绝对路径），旧记录为空直到下次扫描
export const SCAN_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  scanRoot: 'TEXT',
}

// 颜色列：由缩略图提取（services/color.ts），可由 backfill-colors 随时补全
export const COLOR_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  palette: 'TEXT', // JSON：[{ hex, weight }]，按占比降序
  accentColor: 'TEXT', // 特征色 hex，如 #d9822b
}

// 由 editDetection 推导出的列（可由 recomputeEditDetection 随时重算）
export const EDIT_DERIVED_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  isEdited: 'INTEGER', // 1 / 0
  editReasons: 'TEXT', // JSON 数组：命中的原因码
  originalPhotoId: 'TEXT', // 配对到的原片 id
}

// 作品集手动挑选：1 = 手动加入，-1 = 手动排除，NULL = 自动（按 isEdited）。扫描不会改写此列
export const PORTFOLIO_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  portfolioPick: 'INTEGER',
}

// 简单的键值设置（值为字符串，JSON 由调用方序列化）
export function getSetting(key: string): string | null {
  const row = getDB().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return row ? row.value : null
}

export function setSetting(key: string, value: string) {
  getDB()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value)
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

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_photos_dateTaken ON photos(dateTaken);
  CREATE INDEX IF NOT EXISTS idx_photos_geopt ON photos(latitude, longitude);
  `)

  // 迁移：补齐后加的列，旧库无需重置即可自动升级（新库同样走这里）
  const existingCols = new Set(
    (d.prepare('PRAGMA table_info(photos)').all() as { name: string }[]).map((c) => c.name),
  )
  for (const [name, type] of Object.entries({ ...EDIT_SIGNAL_COLUMNS, ...EDIT_DERIVED_COLUMNS, ...SCAN_COLUMNS, ...COLOR_COLUMNS, ...PORTFOLIO_COLUMNS })) {
    if (!existingCols.has(name)) d.exec(`ALTER TABLE photos ADD COLUMN ${name} ${type}`)
  }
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
  scanRoot?: string | null // 扫描根目录（正斜杠绝对路径）
  // 编辑痕迹线索（原始值，不做判断）
  software?: string | null // EXIF Software
  creatorTool?: string | null // XMP CreatorTool
  modifyDate?: string | null // ModifyDate（ISO，与 DateTimeOriginal 同格式）
  subSecTimeOriginal?: string | null // 亚秒时间，回退 SubSecTime
  crsProcessVersion?: string | null // Camera Raw / Lightroom ProcessVersion
  crsHasSettings?: number | null // Camera Raw HasSettings：1 / 0
  xmpHistory?: string | null // xmpMM:History 摘要（JSON 数组）
  derivedFrom?: string | null // xmpMM:DerivedFrom（JSON）
  documentId?: string | null
  originalDocumentId?: string | null
  preservedFileName?: string | null // Lightroom 写入的源文件名，如 DSC01624.ARW
  // 由 editDetection 推导
  isEdited?: number | null // 1 / 0
  editReasons?: string | null // JSON 数组
  originalPhotoId?: string | null
  // 颜色（由缩略图提取）
  palette?: string | null // JSON：[{ hex, weight }]
  accentColor?: string | null // 特征色 hex
  portfolioPick?: number | null // 1 手动加入 / -1 手动排除 / null 自动
}

