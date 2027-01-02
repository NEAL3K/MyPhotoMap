import { preparePlacePending } from './services/placePending'
import { prepareLayoutCache } from './services/layoutCache'
import { setTimeout as delay } from 'node:timers/promises'
import { ApiError } from './utils/apiError'
import { upgradeMoveItems } from './services/albumMoves'
import { prepareMoveHistory, watchRuleMatches } from './services/albumMoveSchema'
import { fingerprint, prepareAi } from './services/ai/schema'
import { prepareScenes } from './services/scenes/schema'
import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PATHS } from './config'
import { dayKey, takenMs, wallFromDate } from './services/days'
import { backupBeforeUpgrade, upgradeCaptureTimes } from './services/captureTimeUpgrade'
import { cameraBrandOfExif, focalBandKeyOf, gearText, lightSlotOf, orientationOf, parseFocalMmFromValue, tagKey } from './services/filterDefs'
import { matchesFolderPrefix, pathCompareKey } from './utils/folderPath'
import { matchedFileName, matchesNameOrFolder } from './utils/fileName'
import { rawKindOf } from './utils/rawFile'
import { distanceMeters } from './utils/gcj02'
import { BUILTIN_PRESETS } from './services/presetParams'

let db: Database.Database | null = null

/** 只查看当前连接。重置期间不能为了核对连接而打开数据库文件。 */
export function getOpenDB() {
  return db?.open ? db : null
}

const readers = new Set<Database.Database>()
let resetting = false

// 跨批次持有的快照必须在 finally 中关闭。主连接关闭后，下一批会因连接不再匹配而退出。
export function openReader(main: Database.Database) {
  if (main !== getOpenDB()) throw new ApiError(409, '图库已更改')
  const reader = new Database(main.name, { readonly: true, fileMustExist: true })
  readers.add(reader)
  return {
    reader,
    close() {
      reader.close()
      readers.delete(reader)
    },
  }
}

export async function resetDBFiles(removeFiles: () => Promise<void>) {
  resetting = true
  try {
    closeDB()
    const deadline = performance.now() + 2000
    while (readers.size) {
      if (performance.now() >= deadline) throw new Error('等待只读连接关闭超时')
      await delay(5)
    }
    await removeFiles()
  } finally {
    resetting = false
  }
  // 解除限制后同步建好新库，不让其他请求先打开空文件。
  prepareDB()
}

export function getDB() {
  if (resetting) throw new ApiError(409, '正在重置数据库')
  if (!db) {
    const dbDir = path.dirname(PATHS.DB_PATH)
    fs.mkdirSync(dbDir, { recursive: true })
    db = new Database(PATHS.DB_PATH)
    db.pragma('journal_mode = WAL')
    // 相册手动记录靠外键随相册一起删除
    db.pragma('foreign_keys = ON')
    registerPhotoFunctions(db)
    watchRuleMatches(db, registerPhotoFunctions)
  }
  return db
}

/** 仅供独立工作线程使用，禁止创建新库或执行写操作。 */
export function openAlbumSnapshot() {
  if (db) throw new Error('Database already open')
  db = new Database(PATHS.DB_PATH, { readonly: true, fileMustExist: true })
  registerPhotoFunctions(db)
  return db
}

function registerPhotoFunctions(db: Database.Database) {
  // SQL 里的“一天”：与 services/days.ts 是同一个函数，筛选、分组统计和画廊的分天结果一致。无日期返回 NULL
  db.function('local_day', { deterministic: true }, (dateTaken: unknown) => dayKey(typeof dateTaken === 'string' ? dateTaken : null))
  // 比较先后用的时刻；不知道时区时按本机时区，所以不声明 deterministic
  db.function('taken_ms', (dateTaken: unknown, tzOffset: unknown) =>
    takenMs(typeof dateTaken === 'string' ? dateTaken : null, typeof tzOffset === 'string' ? tzOffset : null),
  )
  // 筛选共用函数：焦段（四舍五入整数 mm 与区间）、光线时段、构图（按已转正的宽高比）
  // 焦段和品牌只传要用的那一两个字段（由 SQLite 取出），不搬整段 EXIF：分面要对每张照片都算一遍
  db.function('focal_mm', { deterministic: true }, (focalLength: unknown) => {
    const mm = parseFocalMmFromValue(focalLength)
    return mm == null ? null : Math.round(mm)
  })
  db.function('focal_band', { deterministic: true }, (focalLength: unknown) => {
    const mm = parseFocalMmFromValue(focalLength)
    return mm == null ? null : focalBandKeyOf(mm)
  })
  db.function('light_slot', { deterministic: true }, (dateTaken: unknown) => lightSlotOf(typeof dateTaken === 'string' ? dateTaken : null))
  // 相机型号、镜头型号去首尾空格（规则在 filterDefs.ts）
  db.function('gear_text', { deterministic: true }, (v: unknown) => gearText(v))
  db.function('tag_key', { deterministic: true }, (v: unknown) => typeof v === 'string' ? tagKey(v) : null)
  // 相机品牌（Make 归一化，规则在 filterDefs.ts）
  db.function('camera_brand', { deterministic: true }, (make: unknown, model: unknown) => cameraBrandOfExif({ Make: make, Model: model }))
  db.function('photo_orientation', { deterministic: true }, (width: unknown, height: unknown, aspectRatio: unknown) =>
    orientationOf(
      typeof width === 'number' ? width : null,
      typeof height === 'number' ? height : null,
      typeof aspectRatio === 'number' ? aspectRatio : null,
    ),
  )
  // “文件名含”匹配，JPG 和同名 RAW 的文件名都查（规则在 utils/fileName.ts）
  db.function('file_name_contains', { deterministic: true }, (storageKey: unknown, rawKey: unknown, needle: unknown) =>
    typeof needle === 'string' &&
    matchedFileName(typeof storageKey === 'string' ? storageKey : null, typeof rawKey === 'string' ? rawKey : null, needle) != null
      ? 1
      : 0,
  )
  // 文件名或所在文件夹的名字里有这几个字（规则在 utils/fileName.ts）
  db.function('name_or_folder_contains', { deterministic: true }, (storageKey: unknown, rawKey: unknown, scanRoot: unknown, needle: unknown) => {
    const text = (v: unknown) => (typeof v === 'string' ? v : null)
    return typeof needle === 'string' && matchesNameOrFolder(text(storageKey), text(rawKey), text(scanRoot), needle) ? 1 : 0
  })
  // 有没有 RAW 文件（规则在 utils/rawFile.ts，与照片上的标记同一份）
  db.function('has_raw', { deterministic: true }, (storageKey: unknown, rawKey: unknown) =>
    rawKindOf(typeof storageKey === 'string' ? storageKey : null, typeof rawKey === 'string' ? rawKey : null) ? 1 : 0,
  )
  // 两点距离（米）：常用地点的范围判断
  db.function('dist_m', { deterministic: true }, (lat1: unknown, lng1: unknown, lat2: unknown, lng2: unknown) =>
    [lat1, lng1, lat2, lng2].every((v) => typeof v === 'number') ? distanceMeters(lat1 as number, lng1 as number, lat2 as number, lng2 as number) : null,
  )
  // 文件夹前缀边界匹配（与 utils/folderPath.ts 同一份逻辑）
  db.function('in_folder_prefix', { deterministic: true }, (storageKey: unknown, prefix: unknown, ci: unknown) =>
    typeof storageKey === 'string' && typeof prefix === 'string' && matchesFolderPrefix(storageKey, prefix, ci === 1) ? 1 : 0,
  )
}

// 地点组编号只在当前数据库内有效。用主文件身份区分重建和普通重读，
// 不随照片增删、恢复确认提示或同库重连变化，也不把本机文件信息发给界面。
let databaseId: string | undefined
export function currentDatabaseId() {
  if (!db) return undefined
  if (!databaseId) {
    const { dev, ino, birthtimeNs } = fs.statSync(PATHS.DB_PATH, { bigint: true })
    databaseId = createHash('sha256').update([dev, ino, birthtimeNs].join(':')).digest('hex')
  }
  return databaseId
}

export function closeDB() {
  if (db) {
    databaseId = undefined
    db.close()
    db = null
  }
}

// 外部 API 用量计数单独存放（data/api-usage.sqlite3），重置数据库不会清掉它
let usageDb: Database.Database | null = null

export function getUsageDB() {
  if (!usageDb) {
    fs.mkdirSync(path.dirname(PATHS.API_USAGE_DB_PATH), { recursive: true })
    const u = new Database(PATHS.API_USAGE_DB_PATH)
    u.pragma('journal_mode = WAL')
    // 各 API 的调用计数（按 key 指纹、sku、周期），用于按账号限额
    u.exec(`
    CREATE TABLE IF NOT EXISTS api_usage (
      provider TEXT NOT NULL, account TEXT NOT NULL, keyFingerprint TEXT NOT NULL,
      sku TEXT NOT NULL, period TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, updatedAt TEXT,
      PRIMARY KEY (provider, account, keyFingerprint, sku, period)
    );
    -- 界面保存的 API 密钥（优先于 .env）
    CREATE TABLE IF NOT EXISTS api_keys (
      provider TEXT NOT NULL, account TEXT NOT NULL, key TEXT NOT NULL, secret TEXT, updated_at TEXT,
      PRIMARY KEY (provider, account)
    );
    `)
    migrateUsageFromMainDB(u)
    usageDb = u
  }
  return usageDb
}

export function closeUsageDB() {
  if (usageDb) {
    usageDb.close()
    usageDb = null
  }
}

// 一次性迁移：用量库为空时，把旧主库 app.sqlite3 里的 api_usage 整体复制过来（主库旧表保留不动）
function migrateUsageFromMainDB(u: Database.Database) {
  try {
    if ((u.prepare('SELECT COUNT(*) AS n FROM api_usage').get() as { n: number }).n > 0) return
    if (resetting || !fs.existsSync(PATHS.DB_PATH)) return
    const old = new Database(PATHS.DB_PATH, { readonly: true, fileMustExist: true })
    try {
      const has = old.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='api_usage'").get()
      if (!has) return
      const rows = old.prepare('SELECT provider, account, keyFingerprint, sku, period, count, updatedAt FROM api_usage').all() as Record<string, unknown>[]
      if (!rows.length) return
      const ins = u.prepare(
        'INSERT OR IGNORE INTO api_usage (provider, account, keyFingerprint, sku, period, count, updatedAt) VALUES (@provider, @account, @keyFingerprint, @sku, @period, @count, @updatedAt)',
      )
      u.transaction(() => {
        for (const r of rows) ins.run(r)
      })()
    } finally {
      old.close()
    }
  } catch (e) {
    console.warn('[api-usage] 从主库迁移用量失败，已跳过：', e)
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
  rawFileName: 'TEXT',
  hasDxoXmp: 'INTEGER',
}

// 连拍 / 包围曝光的原始线索列（均可空，只存相机写入的原始值，不做判断），由 prepareDB 迁移补齐
export const SEQUENCE_SIGNAL_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  releaseMode: 'TEXT', // Sony ReleaseMode，如 Continuous / Exposure Bracketing / Normal
  releaseMode2: 'TEXT', // Sony ReleaseMode2
  seqNumber: 'INTEGER', // Sony SequenceNumber：一串连拍内的序号（1 起）
  shutterCount: 'INTEGER', // 机身快门计数
  bodySerial: 'TEXT', // 机身序列号（SerialNumber，回退 InternalSerialNumber）
  burstUuid: 'TEXT', // Apple BurstUUID
  bracketMode: 'TEXT', // Canon BracketMode，如 AEB / Off
  bracketShot: 'INTEGER', // Canon BracketShotNumber
  focusPosition: 'INTEGER', // Sony FocusPosition2：对焦位置 0–255（255 = 无穷远），用来区分对焦包围与曝光包围
}

// 由 sequenceGroups 推导出的列（可由 recomputeSequenceGroups 随时重算）
export const SEQUENCE_DERIVED_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  seqGroupId: 'TEXT', // 连拍 / 包围组 id；不在任何组里为 NULL
  seqKind: 'TEXT', // burst / exposure-bracket / focus-bracket
  seqIndex: 'INTEGER', // 在组内按拍摄顺序的序号（1 起）
}

// 扫描相关列：记录照片所属的扫描根目录（规范化为正斜杠的绝对路径），旧记录为空直到下次扫描
export const SCAN_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  scanRoot: 'TEXT',
}

// 缩略图占位（thumbhash，base64 字符串），保留 thumbnailHash 平均色字段不动
export const THUMBHASH_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  thumbhash: 'TEXT',
}

// 迷你缩略图档（长边 160px WebP）：文件名与带内容版本的 URL
export const MINI_THUMB_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  miniThumbnailKey: 'TEXT',
  miniThumbnailUrl: 'TEXT',
}

// 屏幕尺寸预览（services/screenPreview.ts）：文件名、带内容版本的 URL、文件大小、最近查看时间。没有预览（不需要或还没生成）为 NULL
export const PREVIEW_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  previewKey: 'TEXT',
  previewUrl: 'TEXT',
  previewSize: 'INTEGER',
  previewLastViewedAt: 'TEXT',
}

// 由 editDetection 推导出的列（可由 recomputeEditDetection 随时重算）
export const EDIT_DERIVED_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  isEdited: 'INTEGER', // 1 / 0
  editReasons: 'TEXT', // JSON 数组：命中的原因码
  originalPhotoId: 'TEXT', // 配对到的原片 id
}

// 手动成片标记：1 手动加入，-1 手动排除，NULL 自动。扫描不会改写此列。判断是不是成片只读 isFinal
export const PORTFOLIO_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  portfolioPick: 'INTEGER',
}

// 主人打的星级：1～5，NULL 没打过。只存在这里，不写进照片文件；扫描不会改写此列
export const RATING_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  rating: 'INTEGER',
}

// 主人加的标签：JSON 字符串数组，NULL 没有标签。只存在这里，不写进照片文件；扫描不会改写此列，读写规则在 services/tags.ts。
// 不能叫 tags：photos 一直有这个旧列，早期版本写过自动识别的内容，现在不再使用
export const TAG_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  userTags: 'TEXT',
}

// 「是不是成片」的唯一定义：手动标过的以手动为准，没标过的按自动识别。
// 用虚拟计算列：不占存储、不用回填，手动标记或重算成片后立即一致，SELECT * 和接口自动带上
// 改成片公式时同步提高 layoutCache.ts 的 version。
export const FINAL_EXPR = 'CASE portfolioPick WHEN 1 THEN 1 WHEN -1 THEN 0 ELSE COALESCE(isEdited = 1, 0) END'

// 手动填的地点和单张的组名例外：照片删除后也随 deleted_photos 保留 30 天。
const RETAINED_PLACE_COLUMNS = {
  placeNameMode: 'TEXT', // auto 忽略组名，group 显式整组改名优先于已有的常用地点
  gpsArea: 'TEXT', // 纠偏前自带 GPS 所在组的自动地名与区域，供恢复自动使用
  manualLat: 'REAL', // WGS-84；只写名字的没有坐标
  manualLng: 'REAL',
  manualName: 'TEXT',
  manualCity: 'TEXT',
  manualCountry: 'TEXT',
} as const

// 地点组（services/places.ts）：所属组与单张手动地名。扫描不会改写 placeOverride 和 manual* 列
export const PLACE_COLUMNS: Record<string, 'TEXT' | 'INTEGER' | 'REAL'> = {
  placeGroupId: 'INTEGER', // place_groups.id；没有坐标为 NULL
  placeOverride: 'TEXT', // 单张手动地名
  ...RETAINED_PLACE_COLUMNS,
  // 由 resolvePhotos 推导，可随时重算
  favoritePlaceId: 'INTEGER', // 坐标落在哪个常用地点的范围里
  placeOriginalName: 'TEXT', // 显示常用地点的名字时，原来的地名；没有替换为 NULL
}

/**
 * 照片坐标的唯一定义：手动坐标优先，没有才用照片自带的 GPS。地图、分组、统计都读 geoLat / geoLng，
 * 只有「推荐地点」要参考照片自带的 GPS，直接读 latitude / longitude。虚拟计算列，SELECT * 和接口自动带上
 */
const geoExpr = (own: string, manual: string) => `CASE WHEN manualLat IS NOT NULL AND manualLng IS NOT NULL THEN ${manual} WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN ${own} END`
// 改坐标公式时同步提高 layoutCache.ts 的 version。
export const GEO_COLUMNS = { geoLat: geoExpr('latitude', 'manualLat'), geoLng: geoExpr('longitude', 'manualLng') }

// 拍摄时间：dateTaken 是照片里记录的钟点（不带时区），时区单独存
export const TIME_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  tzOffset: 'TEXT', // "+08:00"；不知道为 NULL
  tzInferred: 'INTEGER', // 1 = 时区是按 GPS 等推断的
  timeFromFile: 'INTEGER', // 1 = 照片和文件名里都没有拍摄时间，用的是文件修改时间
  timePending: 'INTEGER', // 1 = 升级时还没从原图补读（硬盘没连上等），之后启动或扫描时补
}

// 相机 RAW（services/raw.ts）
export const RAW_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  rawKey: 'TEXT', // 同名 RAW 的绝对路径，此时 storageKey 是 JPEG；只有 RAW 文件的照片 storageKey 就是 RAW，此列为 NULL
  rawNoPreview: 'INTEGER', // 1 = 只有 RAW 文件，且里面没有可用的自带预览图（画面是占位图）
}

// 实况照片（services/livePhotos.ts）。isLivePhoto、livePhotoVideoKey 建表时就有
export const LIVE_COLUMNS: Record<string, 'TEXT' | 'INTEGER'> = {
  liveCheck: 'TEXT', // 上次核对编号时，同名的照片和 MOV 各自的名称、大小、修改时间（JSON）。没变就不重读；NULL = 没核对过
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

/**
 * 早期预览版把自动分组记成 faces.groupId，要逐组确认才成为人物。现在每一组直接是一个还没起名的人物：
 * 分组、特征、名字、确认和排除原样转过来，不重新分析，可撤销的操作也照样能撤
 */
function upgradeFaceGroups(d: Database.Database): void {
  const columns = (table: string) => new Set((d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name))
  if (!columns('faces').has('groupId')) return
  d.transaction(() => {
    if (!columns('people').has('hidden')) d.exec('ALTER TABLE people ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0')
    // 从没起名的组里移出过的脸，不再归进现有的任何匿名组
    d.exec('INSERT OR IGNORE INTO face_exclusions (markId, personId) SELECT m.id, p.id FROM face_marks m JOIN people p ON p.name IS NULL WHERE m.solo = 1')
    d.exec('ALTER TABLE faces RENAME COLUMN suggestId TO personId')
    const now = new Date().toISOString()
    const people = new Map<number, number>()
    for (const group of d.prepare('SELECT DISTINCT groupId FROM faces WHERE groupId IS NOT NULL ORDER BY groupId').pluck().all() as number[]) {
      const id = Number(d.prepare('INSERT INTO people (name, createdAt) VALUES (NULL, ?)').run(now).lastInsertRowid)
      d.prepare('UPDATE people SET rootId = id WHERE id = ?').run(id)
      d.prepare('UPDATE faces SET personId = ? WHERE groupId = ?').run(id, group)
      d.prepare(`INSERT OR IGNORE INTO face_exclusions (markId, personId)
        SELECT m.id, ? FROM face_marks m WHERE m.solo = 1`).run(id)
      people.set(group, id)
    }
    for (const op of d.prepare('SELECT id, before FROM people_ops').all() as { id: number; before: string }[]) {
      const before = JSON.parse(op.before) as { faces: { id: number; markId: number | null; groupId: number | null; suggestId: number | null }[] }
      const faces = before.faces.map((f) => ({ id: f.id, personId: f.suggestId ?? people.get(f.groupId ?? -1) ?? null }))
      d.prepare('UPDATE people_ops SET before = ? WHERE id = ?').run(JSON.stringify({ ...before, faces }), op.id)
    }
    d.exec("ALTER TABLE faces DROP COLUMN groupId; ALTER TABLE face_marks DROP COLUMN solo; DELETE FROM settings WHERE key = 'faceGroupSeq'")
  })()
}

/** 早先撤销用的数据和操作记录在同一行，只留 30 条。分开存，编号不变，原来能撤销的照样能撤 */
function splitPeopleOps(d: Database.Database): void {
  if (!(d.prepare('PRAGMA table_info(people_ops)').all() as { name: string }[]).some((c) => c.name === 'before')) return
  d.transaction(() => {
    d.exec('INSERT OR IGNORE INTO people_steps (opId, before) SELECT id, before FROM people_ops; ALTER TABLE people_ops DROP COLUMN before')
  })()
}

export function prepareDB() {
  const d = getDB()
  // 旧库改存拍摄钟点之前先备份；备份不成就抛错，不做任何改动
  backupBeforeUpgrade(d, PATHS.DB_PATH)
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

  -- 选片只接受扫描时见过的文件身份。登记写明原片和当时的去向，改了选片夹位置后旧登记照样有效。
  CREATE TABLE IF NOT EXISTS pick_sources (
    photoId TEXT PRIMARY KEY REFERENCES photos(id) ON UPDATE CASCADE ON DELETE CASCADE,
    mainStamp TEXT NOT NULL, rawStamp TEXT
  );
  CREATE TABLE IF NOT EXISTS pick_links (
    source TEXT NOT NULL, target TEXT NOT NULL, identity TEXT NOT NULL, managed INTEGER NOT NULL,
    PRIMARY KEY (source, target)
  );

  CREATE TABLE IF NOT EXISTS place_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lat REAL NOT NULL, lng REAL NOT NULL, -- 组内照片坐标均值（WGS-84）
    anchorLat REAL NOT NULL, anchorLng REAL NOT NULL, -- 建组时第一张照片的坐标，判定入组距离用
    startTime TEXT, endTime TEXT, -- 组内 dateTaken 最小/最大
    countryCode TEXT, -- country-coder 的 ISO 码，如 CN / JP / HK
    provider TEXT, -- 'amap' | 'google'（旧数据可能是 'osm'）
    country TEXT, city TEXT, district TEXT, -- 区域名（中文）
    candidates TEXT, -- JSON: PlaceCandidate[]
    autoName TEXT, -- 自动挑选结果
    autoSource TEXT, -- 自动挑选来源说明
    overrideName TEXT, -- 整组手动地名
    geocodedAt TEXT, geocodeError TEXT,
    rulesVersion INTEGER, -- 挑选规则版本，规则变化后可只重算 autoName
    farFetchedAt TEXT -- 远处知名景点最近一次按需获取的时间
  );

  -- 地理编码原始响应（每组每个 provider/kind 只留最新一份）
  CREATE TABLE IF NOT EXISTS place_raw (
    groupId INTEGER NOT NULL, provider TEXT NOT NULL, kind TEXT NOT NULL, -- provider: amap|mapbox|google；kind: near|far
    fetchedAt TEXT NOT NULL, request TEXT, response TEXT, -- request：参数 JSON（不含 key）
    PRIMARY KEY (groupId, provider, kind)
  );

  -- 常用地点：范围（圆）内的照片显示 name，原地名保留在照片的 placeOriginalName
  CREATE TABLE IF NOT EXISTS favorite_places (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    lat REAL NOT NULL, lng REAL NOT NULL, -- 圆心（WGS-84）
    radius INTEGER NOT NULL, -- 米
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  -- 相册：filter 是 PhotoFilter 的 JSON（NULL = 没有筛选条件，只含手动加入的照片）；position 为手动排序（NULL = 按日期）。
  -- sourcePresetIds（旧库由下面的迁移补列）：确认建议时记下它来自哪些预设（JSON 数组），NULL = 手动建的 / 拆分复制的 / 老相册
  CREATE TABLE IF NOT EXISTS albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    coverPhotoId TEXT,
    filter TEXT,
    position INTEGER,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  -- 相册里的手动选择：mode 1 = 手动加入，-1 = 手动移出（筛选条件拉不回来）。
  -- 不设照片外键：照片被移出图库后记录仍在，重新扫描回来后继续生效（照片 id 首次扫描时按路径生成，之后不随路径变化；换了路径重新扫描会得到新 id，搬家应用「重新指定位置」保留）
  CREATE TABLE IF NOT EXISTS album_photos (
    albumId INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    photoId TEXT NOT NULL,
    mode INTEGER NOT NULL,
    addedAt TEXT NOT NULL,
    PRIMARY KEY (albumId, photoId)
  );
  CREATE INDEX IF NOT EXISTS idx_album_photos_photoId ON album_photos(photoId);

  -- 移到相册和单纯移出（toAlbumId=0）每张一条，复制不记。批次和逐张校验在 prepareMoveHistory 里建表。
  -- fromPrev* / toPrev* 是移动之前两本相册里这张照片的手动记录原样（Mode：NULL = 没有记录，1 = 手动加入，-1 = 手动移出；AddedAt 是那条记录的时间），撤销时据此原样还原。
  -- movedAt 同时写在这次移动留下的两条手动记录的 addedAt 上，据此判断那两条记录之后有没有被别的操作改过。
  -- 来源相册被删除时记录一起删（外键）；目标相册可能被删，所以 toAlbumId 不设外键，相册 id 自增、不会被复用。
  -- 不设照片外键：与 album_photos 一样，照片被移出图库后记录仍在
  CREATE TABLE IF NOT EXISTS album_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    photoId TEXT NOT NULL,
    fromAlbumId INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    toAlbumId INTEGER NOT NULL,
    fromPrevMode INTEGER,
    fromPrevAddedAt TEXT,
    toPrevMode INTEGER,
    toPrevAddedAt TEXT,
    movedAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_album_moves_from ON album_moves(fromAlbumId, photoId);
  CREATE INDEX IF NOT EXISTS idx_album_moves_to ON album_moves(toAlbumId);

  -- 自动建议的预设：id 是可读的短名（内置 trip / event；自定义自动生成或由用户指定）；params 是 PresetParams 的 JSON。
  -- 草稿每次实时计算，不落表
  CREATE TABLE IF NOT EXISTS album_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    builtin INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    params TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  -- 被忽略的草稿：只记下它的范围（filter 是 PhotoFilter 的 JSON），之后覆盖照片与它大部分重合的同预设草稿默认不再出现
  CREATE TABLE IF NOT EXISTS dismissed_suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    presetId TEXT NOT NULL,
    title TEXT NOT NULL,
    dateFrom TEXT NOT NULL,
    dateTo TEXT NOT NULL,
    filter TEXT NOT NULL,
    dismissedAt TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_dismissed_suggestions_presetId ON dismissed_suggestions(presetId);

  CREATE TABLE IF NOT EXISTS auto_covers (
    kind TEXT NOT NULL, owner TEXT NOT NULL, slot INTEGER NOT NULL,
    priority INTEGER NOT NULL CHECK(priority IN (0,1)),
    photoId TEXT NOT NULL REFERENCES photos(id) ON UPDATE CASCADE ON DELETE CASCADE,
    PRIMARY KEY (kind, owner, slot, priority)
  );
  CREATE INDEX IF NOT EXISTS idx_auto_covers_photo ON auto_covers(photoId);
  CREATE TRIGGER IF NOT EXISTS album_cover_delete AFTER DELETE ON albums BEGIN
    DELETE FROM auto_covers WHERE kind='album' AND owner=CAST(OLD.id AS TEXT);
  END;

  -- 主人给图库封面选的照片（services/libraryCovers.ts）。library 是图库级设置的键，slot 从 0 开始；没有行的格子自动挑
  CREATE TABLE IF NOT EXISTS library_covers (
    library TEXT NOT NULL,
    slot INTEGER NOT NULL,
    photoId TEXT NOT NULL REFERENCES photos(id) ON UPDATE CASCADE ON DELETE CASCADE,
    PRIMARY KEY (library, slot)
  );
  CREATE INDEX IF NOT EXISTS idx_library_covers_photoId ON library_covers(photoId);

  -- 软件里的垃圾桶：放进来的照片，文件还没动。error 是上次没删成的原因（services/recycleBin.ts 的 RecycleFailure）。
  -- deleteKind 是放进来时选的「要删的文件」：both 整张 / jpg / raw。只记三选一，不记文件清单；NULL 是没记过的旧条目，按整张
  CREATE TABLE IF NOT EXISTS trash (
    photoId TEXT PRIMARY KEY,
    addedAt TEXT NOT NULL,
    filesAtAdd TEXT,
    deleteKind TEXT,
    error TEXT
  );

  -- 由软件删除的照片，保留手动数据 30 天，从回收站还原并重新扫描时恢复，到期清除（services/deletedPhotos.ts）。
  -- placeGroupId / groupName 是当时所在的地点组和它的整组手动地名
  CREATE TABLE IF NOT EXISTS deleted_photos (
    photoId TEXT PRIMARY KEY,
    portfolioPick INTEGER,
    placeOverride TEXT,
    placeGroupId INTEGER,
    groupName TEXT,
    deletedAt TEXT NOT NULL
  );
  -- 上面这些照片的文件：路径、大小、修改时间都对得上才算是原来那张
  CREATE TABLE IF NOT EXISTS deleted_files (
    path TEXT PRIMARY KEY,
    photoId TEXT NOT NULL,
    fileSize INTEGER,
    lastModified TEXT,
    deletedAt TEXT NOT NULL
  );

  -- 重复与相似（services/compare.ts）里忽略的照片对，主人手动点的，不能重算。digest 是忽略时两份文件的 SHA-256：
  -- 照片 id 可能换成别的内容（原处放了新文件），内容对不上就不算忽略过。photoA < photoB
  CREATE TABLE IF NOT EXISTS compare_ignored (
    photoA TEXT NOT NULL,
    photoB TEXT NOT NULL,
    digestA TEXT NOT NULL,
    digestB TEXT NOT NULL,
    ignoredAt TEXT NOT NULL,
    PRIMARY KEY (photoA, photoB)
  );
  -- 以下两张都能重算：重复与相似的分组（compareLibrary.ts）、读过的文件的 SHA-256
  CREATE TABLE IF NOT EXISTS compare_runs (
    mode TEXT PRIMARY KEY,
    data TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS file_digests (
    path TEXT PRIMARY KEY,
    stamp TEXT NOT NULL,
    digest TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_file_digests_digest ON file_digests(digest);

  -- 文字订正独立于可清理、可重算的识别结果。位置与原文都能对上时才重新采用。
  CREATE TABLE IF NOT EXISTS ocr_corrections (
    photoId TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    anchor TEXT NOT NULL,
    replacement TEXT NOT NULL,
    PRIMARY KEY (photoId, fingerprint, anchor)
  );

  -- 人物识别（services/people.ts）。people、face_marks、face_exclusions 是主人确认的，重新分析和清掉自动分组都不改；
  -- face_scans、faces 由分析得出，可以整个重算。
  -- 自动聚好的每一组脸就是一个人物，name 为 NULL 是还没起名。hidden 1 = 不在人物清单里显示。
  -- 合并只写 mergedInto，不改脸的归属，撤销合并时各自回到原来的人；rootId 是合并后实际显示的那个人，由 mergedInto 推导
  CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    mergedInto INTEGER,
    mergedAt TEXT,
    rootId INTEGER,
    hidden INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL
  );

  -- 归属已经定下来的每一张脸：位置是转正后画面的比例（0–1），位置为 NULL 表示只记到照片、不知道是哪张脸。
  -- 主人移动、拆分、合并、起名、隐藏时，相关人物当时的脸都记在这里，自动分组不再改动它们。
  -- 自带特征和头像，识别服务不在、分析结果清掉以后照样能看、能认。
  -- fingerprint 是记下时的画面版本（旧版只记文件大小和修改时间）；lost 1 = 位置需要复核。
  -- 不设照片外键：与 album_photos 一样，照片被移出图库后记录仍在
  CREATE TABLE IF NOT EXISTS face_marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    photoId TEXT NOT NULL,
    personId INTEGER,
    x REAL, y REAL, w REAL, h REAL,
    fingerprint TEXT,
    model TEXT,
    lost INTEGER NOT NULL DEFAULT 0,
    confirmedAt TEXT,
    embedding BLOB,
    crop BLOB
  );
  CREATE INDEX IF NOT EXISTS idx_face_marks_photoId ON face_marks(photoId);
  CREATE INDEX IF NOT EXISTS idx_face_marks_personId ON face_marks(personId);

  -- 「不是这个人」
  CREATE TABLE IF NOT EXISTS face_exclusions (
    markId INTEGER NOT NULL REFERENCES face_marks(id) ON DELETE CASCADE,
    personId INTEGER NOT NULL,
    PRIMARY KEY (markId, personId)
  );

  -- 人物操作历史，一直留着，只有「清除人物」会清空。kind 为 undo / redo 的是撤销、重做本身，不改原来那条。
  -- detail 是当时涉及谁、动了几张脸（JSON），操作时写定，之后改名、合并都不改它
  CREATE TABLE IF NOT EXISTS people_ops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    detail TEXT
  );
  -- actId 这条撤销、重做或撤销合并，针对的是 opId 这一条
  CREATE TABLE IF NOT EXISTS people_op_links (
    actId INTEGER NOT NULL,
    opId INTEGER NOT NULL,
    PRIMARY KEY (actId, opId)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS idx_people_op_links_op ON people_op_links(opId);
  -- 历史里的头像单独存一份：撤销后 face_marks 的行会删掉，重新识别会换掉 faces 的行
  CREATE TABLE IF NOT EXISTS people_op_crops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    photoId TEXT NOT NULL,
    hash TEXT NOT NULL,
    crop BLOB NOT NULL,
    UNIQUE (photoId, hash)
  );
  -- 一次操作动了哪些脸
  CREATE TABLE IF NOT EXISTS people_op_faces (
    opId INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    cropId INTEGER NOT NULL,
    PRIMARY KEY (opId, seq)
  ) WITHOUT ROWID;

  -- 撤销和重做用的数据，和历史分开：最近 30 步有效操作，加上撤销后还能重做的。
  -- before 是操作前的样子，after 是撤销前的样子（JSON）；undoneBy 是撤销它的那条 people_ops，NULL 表示现在有效。
  -- photos 是涉及的照片 id（JSON），旧记录里不确定的为 NULL
  CREATE TABLE IF NOT EXISTS people_steps (
    opId INTEGER PRIMARY KEY,
    before TEXT NOT NULL,
    after TEXT,
    undoneBy INTEGER,
    photos TEXT
  );
  -- 撤销时删掉的 face_marks 行，重做时放回去；有新的操作后清空
  CREATE TABLE IF NOT EXISTS people_undone_marks (
    id INTEGER PRIMARY KEY,
    photoId TEXT NOT NULL,
    personId INTEGER,
    x REAL, y REAL, w REAL, h REAL,
    fingerprint TEXT,
    model TEXT,
    lost INTEGER NOT NULL DEFAULT 0,
    confirmedAt TEXT,
    embedding BLOB,
    crop BLOB
  );

  -- 哪些照片用哪个模型分析过。fingerprint 对不上说明原图变了，要重新分析；error 不为空的下次再试
  CREATE TABLE IF NOT EXISTS face_scans (
    photoId TEXT NOT NULL,
    model TEXT NOT NULL,
    fingerprint TEXT,
    source TEXT, -- 送去分析的画面：screen 高像素预览 / heic HEIC 转换 / original 原图现缩
    width INTEGER, height INTEGER, -- 送去的画面（已转正）的像素
    error TEXT,
    scannedAt TEXT NOT NULL,
    PRIMARY KEY (photoId, model)
  );

  -- 找到的脸。特征只和同一个 model 的比。personId 是自动归入的人物，归属定下来的看 markId
  CREATE TABLE IF NOT EXISTS faces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    photoId TEXT NOT NULL,
    model TEXT NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
    score REAL NOT NULL,
    markId INTEGER,
    personId INTEGER,
    embedding BLOB NOT NULL,
    crop BLOB
  );
  CREATE INDEX IF NOT EXISTS idx_faces_photo ON faces(photoId, model);
  CREATE INDEX IF NOT EXISTS idx_faces_mark ON faces(markId);

  CREATE INDEX IF NOT EXISTS idx_deleted_files_photoId ON deleted_files(photoId);
  CREATE INDEX IF NOT EXISTS idx_photos_dateTaken ON photos(dateTaken);
  CREATE INDEX IF NOT EXISTS idx_photos_geopt ON photos(latitude, longitude);
  -- 扫描按 storageKey 找已有记录（照片 id 不一定等于 sha1(路径)），没有索引会逐张全表扫
  CREATE INDEX IF NOT EXISTS idx_photos_storageKey ON photos(storageKey);
  `)

  // 迁移：补齐后加的列，旧库无需重置即可自动升级（新库同样走这里）
  const existingCols = new Set(
    (d.prepare('PRAGMA table_info(photos)').all() as { name: string }[]).map((c) => c.name),
  )
  for (const [name, type] of Object.entries({ ...EDIT_SIGNAL_COLUMNS, ...EDIT_DERIVED_COLUMNS, ...SEQUENCE_SIGNAL_COLUMNS, ...SEQUENCE_DERIVED_COLUMNS, ...SCAN_COLUMNS, ...PREVIEW_COLUMNS, ...THUMBHASH_COLUMNS, ...MINI_THUMB_COLUMNS, ...PORTFOLIO_COLUMNS, ...RATING_COLUMNS, ...TAG_COLUMNS, ...PLACE_COLUMNS, ...TIME_COLUMNS, ...RAW_COLUMNS, ...LIVE_COLUMNS })) {
    if (!existingCols.has(name)) d.exec(`ALTER TABLE photos ADD COLUMN ${name} ${type}`)
  }
  d.exec(`CREATE INDEX IF NOT EXISTS idx_photos_preview
    ON photos(scanRoot, previewLastViewedAt, previewSize, id, previewKey) WHERE previewKey IS NOT NULL`)
  // 计算列依赖上面补的列；table_info 不列出计算列，要用 table_xinfo 判断是否已经有
  const allCols = new Set((d.prepare('PRAGMA table_xinfo(photos)').all() as { name: string }[]).map((c) => c.name))
  if (!allCols.has('isFinal')) d.exec(`ALTER TABLE photos ADD COLUMN isFinal INTEGER GENERATED ALWAYS AS (${FINAL_EXPR}) VIRTUAL`)
  // 旧库的虚拟列仍然按自带 GPS 优先计算。两个表达式在一个事务内一起升级。
  const schema = d.prepare("SELECT sql FROM sqlite_master WHERE name = 'photos'").pluck().get() as string
  d.transaction(() => {
    for (const [name, expr] of Object.entries(GEO_COLUMNS)) {
      if (allCols.has(name)) {
        if (schema.includes(expr)) continue
        d.exec(`ALTER TABLE photos DROP COLUMN ${name}`)
        d.exec("INSERT OR IGNORE INTO settings (key, value) VALUES ('rebuildManualGps', '1')")
      }
      d.exec(`ALTER TABLE photos ADD COLUMN ${name} REAL GENERATED ALWAYS AS (${expr}) VIRTUAL`)
    }
  })()
  upgradeCaptureTimes(d)
  upgradePickLinks(d)
  // 只留扫描已唯一配对的旧路径，等待用户重选图库外的指定根。
  const sourceCols = new Set((d.prepare("PRAGMA table_info(pick_sources)").all() as { name: string }[]).map(c => c.name))
  for (const col of ['pendingMain', 'pendingRaw'])
    if (!sourceCols.has(col)) d.exec(`ALTER TABLE pick_sources ADD COLUMN ` + col + ' TEXT')
  // 旧登记下次核实后再补目录身份，不从同名目录推断归属。
  const pickCols = new Set((d.prepare("PRAGMA table_info(pick_links)").all() as { name: string }[]).map(c => c.name))
  for (const col of ['sourceDir', 'targetDir', 'folder', 'folderId'])
    if (!pickCols.has(col)) d.exec(`ALTER TABLE pick_links ADD COLUMN ` + col + ' TEXT')
  // 列可能在上次中断前就已建好。补标与完成标记一起提交，保留扫描明确写入的 0 / 1。
  if (!existingCols.has('timeFromFile') || !d.prepare("SELECT 1 FROM settings WHERE key = 'fileTimesMarked'").get()) {
    d.transaction(() => {
      markFileTimes(d)
      // 旧库丢失 GPS 时可能只保留了单张手动名。补回显示名，查看器和「未标地点」无需等扫描。
      d.exec(`UPDATE photos SET locationName = placeOverride
        WHERE geoLat IS NULL AND NULLIF(placeOverride, '') IS NOT NULL AND locationName IS NOT placeOverride`)
      d.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('fileTimesMarked', '1')")
    })()
  }
  d.exec('CREATE INDEX IF NOT EXISTS idx_photos_placeGroupId ON photos(placeGroupId)')
  // 改常用地点时按原归属和新圆纬度筛选；自带 GPS 复用 idx_photos_geopt。
  d.exec('CREATE INDEX IF NOT EXISTS idx_photos_favorite ON photos(favoritePlaceId) WHERE favoritePlaceId IS NOT NULL')
  d.exec('CREATE INDEX IF NOT EXISTS idx_photos_manualLat ON photos(manualLat) WHERE manualLat IS NOT NULL')
  preparePlacePending(d)
  // 扫描按 rawKey 找回只剩 RAW 的照片
  d.exec('CREATE INDEX IF NOT EXISTS idx_photos_rawKey ON photos(rawKey)')
  // 手动相册汇总只读编号、城市、日期和成片标记。背景排除缺缩略图的成片，散页保留。
  d.exec('CREATE INDEX IF NOT EXISTS idx_photos_album ON photos(id,city,dateTaken,isFinal)')
  d.exec("CREATE INDEX IF NOT EXISTS idx_photos_backdrop ON photos(isFinal DESC,id,dateTaken,tzOffset) WHERE thumbnailUrl IS NOT NULL AND thumbnailUrl != ''")
  d.exec("CREATE INDEX IF NOT EXISTS idx_photos_final ON photos(isFinal,id,dateTaken,tzOffset) WHERE isFinal=1")
  // 大图详情按原片编号反查成片，只索引有配对的照片。
  d.exec('CREATE INDEX IF NOT EXISTS idx_photos_originalPhotoId ON photos(originalPhotoId) WHERE originalPhotoId IS NOT NULL')
  // 只按文件名搜索时，两个文件名都能从索引里取到，不用读整行
  d.exec('CREATE INDEX IF NOT EXISTS idx_photos_fileNames ON photos(storageKey, rawKey)')
  // 早期预览版的垃圾桶没有记录文件特征。保留原有条目，删除时核对可用的扫描信息。
  // deleteKind 不能叫 files：最早的预览版有过同名列，里面的旧值不能当成现在的选择。
  const trashCols = new Set((d.prepare('PRAGMA table_info(trash)').all() as { name: string }[]).map((c) => c.name))
  for (const name of ['filesAtAdd', 'deleteKind']) if (!trashCols.has(name)) d.exec(`ALTER TABLE trash ADD COLUMN ${name} TEXT`)
  const deletedCols = new Set((d.prepare('PRAGMA table_info(deleted_photos)').all() as { name: string }[]).map(c => c.name))
  for (const [name, type] of Object.entries({ ...RETAINED_PLACE_COLUMNS, ...RATING_COLUMNS, ...TAG_COLUMNS })) {
    if (!deletedCols.has(name)) d.exec(`ALTER TABLE deleted_photos ADD COLUMN ${name} ${type}`)
  }
  // 旧库的 place_groups 补列
  const groupCols = new Set((d.prepare('PRAGMA table_info(place_groups)').all() as { name: string }[]).map((c) => c.name))
  if (!groupCols.has('farFetchedAt')) d.exec('ALTER TABLE place_groups ADD COLUMN farFetchedAt TEXT')
  const favoriteCols = d.prepare('PRAGMA table_info(favorite_places)').all() as { name: string }[]
  if (!favoriteCols.some(c => c.name === 'excludedNames')) d.exec("ALTER TABLE favorite_places ADD COLUMN excludedNames TEXT NOT NULL DEFAULT '[]'")
  // 旧库的 albums 补列：来源预设，老相册留空（保持原来「盖住任何预设的建议」的规则）
  const albumCols = new Set((d.prepare('PRAGMA table_info(albums)').all() as { name: string }[]).map((c) => c.name))
  if (!getSetting('autoCoversSince')) setSetting('autoCoversSince', new Date().toISOString())
  if (!albumCols.has('sourcePresetIds')) d.exec('ALTER TABLE albums ADD COLUMN sourcePresetIds TEXT')
  if (!(d.prepare('PRAGMA table_info(people_ops)').all() as { name: string }[]).some((c) => c.name === 'detail')) d.exec('ALTER TABLE people_ops ADD COLUMN detail TEXT')
  upgradeFaceGroups(d)
  splitPeopleOps(d)
  d.exec('CREATE INDEX IF NOT EXISTS idx_faces_person ON faces(personId)')
  // 按模型和标记读取汇总字段，跳过向量和头像。
  d.exec('CREATE INDEX IF NOT EXISTS idx_faces_summary ON faces(model,markId,id,personId,photoId,w,h,crop IS NOT NULL)')

  prepareMoveHistory(d, upgradeMoveItems)
  prepareAi(d)
  prepareScenes(d)
  if (!(d.prepare('PRAGMA table_info(face_scans)').all() as { name: string }[]).some(c => c.name === 'needsGrouping')) {
    d.exec('ALTER TABLE face_scans ADD COLUMN needsGrouping INTEGER NOT NULL DEFAULT 0')
  }
  // 画面变化时，所有服务（含暂存结果）同时失效。保留人工记录、原位置与头像，待重新对位。
  d.exec(`CREATE TRIGGER IF NOT EXISTS face_version AFTER UPDATE ON photos
    WHEN (EXISTS (SELECT 1 FROM face_scans WHERE photoId=OLD.id) OR EXISTS (SELECT 1 FROM face_marks WHERE photoId=OLD.id))
      AND ${fingerprint('OLD')} IS NOT ${fingerprint('NEW')} BEGIN
      DELETE FROM faces WHERE photoId=OLD.id;
      DELETE FROM face_scans WHERE photoId=OLD.id;
      UPDATE face_marks SET lost=1, fingerprint=CASE WHEN fingerprint=OLD.fileSize || ':' || OLD.lastModified
        THEN ${fingerprint('OLD')} ELSE fingerprint END WHERE photoId=OLD.id AND x IS NOT NULL;
    END;`)
  watchRuleMatches(d, registerPhotoFunctions)

  // 内置预设：已存在就不动（用户改过的参数保留，「恢复默认」才回到代码里的默认值）
  const now = new Date().toISOString()
  const seed = d.prepare('INSERT OR IGNORE INTO album_presets (id, name, description, builtin, enabled, params, createdAt, updatedAt) VALUES (?, ?, ?, 1, 1, ?, ?, ?)')
  for (const p of BUILTIN_PRESETS) seed.run(p.id, p.name, p.description, JSON.stringify(p.params), now, now)

  // 迁移：把图库设置里可能带尾斜杠、反斜杠或多余斜杠的旧键统一规整为 pathCompareKey
  migrateLibrarySettingKeys(d)
  // 迁移：高像素预览默认值改为按需后，原有图库保持常驻（须在键规整之后）
  pinExistingLibrariesToEager(d)
  prepareLayoutCache(d)
}

/** 早期的选片登记只有原片路径，去向固定是同一文件夹下的 picked。补上去向，已加入的照片和扫描去重不受影响 */
function upgradePickLinks(d: Database.Database): void {
  if (d.prepare("SELECT 1 FROM pragma_table_info('pick_links') WHERE name = 'target'").get()) return
  d.transaction(() => {
    const rows = d.prepare('SELECT source, identity, managed FROM pick_links').all() as { source: string; identity: string; managed: number }[]
    d.exec(`DROP TABLE pick_links;
      CREATE TABLE pick_links (
        source TEXT NOT NULL, target TEXT NOT NULL, identity TEXT NOT NULL, managed INTEGER NOT NULL,
        PRIMARY KEY (source, target)
      )`)
    const add = d.prepare('INSERT INTO pick_links (source, target, identity, managed) VALUES (?, ?, ?, ?)')
    for (const r of rows) add.run(r.source, r.source.replace(/[^/]+$/, 'picked/$&'), r.identity, r.managed)
  })()
}

/**
 * 旧记录没存拍摄时间的来源：钟点和文件修改时间完全一致、又没有任何相机信息的，是用文件修改时间顶替的。
 * 有相机信息的不算：从存储卡复制出来的照片，文件修改时间本来就等于拍摄时间
 */
function markFileTimes(d: Database.Database): void {
  const rows = d
    .prepare("SELECT id, dateTaken, lastModified FROM photos WHERE timeFromFile IS NULL AND dateTaken IS NOT NULL AND lastModified IS NOT NULL AND (CASE WHEN json_valid(exif) THEN COALESCE(json_extract(exif, '$.Make'), json_extract(exif, '$.Model'), json_extract(exif, '$.ExposureTime')) END) IS NULL")
    .all() as { id: string; dateTaken: string; lastModified: string }[]
  const mark = d.prepare('UPDATE photos SET timeFromFile = 1 WHERE id = ?')
  for (const r of rows) {
    const t = new Date(r.lastModified)
    if (!Number.isNaN(t.getTime()) && wallFromDate(t) === r.dateTaken) mark.run(r.id)
  }
}

/**
 * 以前「没有记录」就是常驻，现在是按需。升级时给库里已有、没有记录的图库补写常驻，只做一次：
 * 做完记下标记，之后新添加的图库没有记录，按默认值走。
 */
function pinExistingLibrariesToEager(d: Database.Database): void {
  const marker = 'libraryPreviewDefault'
  const readStmt = d.prepare('SELECT value FROM settings WHERE key = ?')
  const writeStmt = d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  d.transaction(() => {
    if (readStmt.get(marker)) return
    let modes: Record<string, unknown> = {}
    try {
      const raw = (readStmt.get('libraryPreviewModes') as { value?: string } | undefined)?.value
      const obj = raw ? JSON.parse(raw) : null
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) modes = obj
    } catch {
      // 损坏时按空对象处理（与读取设置时一致）
    }
    const libraries = d.prepare('SELECT DISTINCT scanRoot FROM photos').all() as { scanRoot: string | null }[]
    for (const { scanRoot } of libraries) {
      const k = scanRoot === null ? '__null__' : pathCompareKey(scanRoot)
      if (!(k in modes)) modes[k] = 'eager'
    }
    writeStmt.run('libraryPreviewModes', JSON.stringify(modes))
    writeStmt.run(marker, 'on-demand')
  })()
}

function migrateLibrarySettingKeys(d: Database.Database): void {
  const readStmt = d.prepare('SELECT value FROM settings WHERE key = ?')
  const writeStmt = d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  for (const settingKey of ['libraryPreviewModes', 'libraryDisabledFeatures', 'libraryLastScanAt'] as const) {
    const row = readStmt.get(settingKey) as { value?: string } | undefined
    if (!row?.value) continue
    let parsed: Record<string, any>
    try {
      const obj = JSON.parse(row.value)
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue
      parsed = obj
    } catch {
      continue
    }
    let changed = false
    const next: Record<string, any> = {}
    // 先放已经符合规范的键，确保冲突时规范键优先
    const entries = Object.entries(parsed).sort(([a], [b]) => {
      const aNorm = a === '__null__' || pathCompareKey(a) === a ? 0 : 1
      const bNorm = b === '__null__' || pathCompareKey(b) === b ? 0 : 1
      return aNorm - bNorm
    })
    for (const [k, v] of entries) {
      const nk = k === '__null__' ? '__null__' : pathCompareKey(k)
      if (nk !== k) changed = true
      if (!(nk in next)) {
        next[nk] = v
      } else if (settingKey === 'libraryLastScanAt') {
        if (typeof v === 'string' && (typeof next[nk] !== 'string' || v > next[nk])) next[nk] = v
      } else if (settingKey === 'libraryDisabledFeatures' && v && typeof v === 'object' && next[nk] && typeof next[nk] === 'object') {
        next[nk] = { ...v, ...next[nk] }
        for (const [fk, fv] of Object.entries(v)) {
          if (fv) next[nk][fk] = true
        }
      }
    }
    if (changed) writeStmt.run(settingKey, JSON.stringify(next))
  }
}

export type PhotoRow = {
  id: string
  title?: string
  description?: string
  width?: number
  height?: number
  aspectRatio?: number
  dateTaken?: string // 照片里记录的钟点，不带时区
  tzOffset?: string | null
  tzInferred?: number | null
  timeFromFile?: number | null
  timePending?: number | null
  storageKey?: string
  thumbnailKey?: string
  fileSize?: number
  lastModified?: string
  originalUrl?: string
  thumbnailUrl?: string
  thumbnailHash?: string
  thumbhash?: string | null
  miniThumbnailKey?: string | null
  miniThumbnailUrl?: string | null
  tags?: string // JSON string
  exif?: string // JSON string
  latitude?: number
  longitude?: number
  country?: string
  city?: string
  locationName?: string
  isLivePhoto?: number // 1 = 实况照片，视频在 livePhotoVideoKey
  livePhotoVideoUrl?: string
  livePhotoVideoKey?: string | null // 配上的 MOV 的绝对路径
  liveCheck?: string | null
  // 按真实内容识别的 MIME 类型（不依赖扩展名）
  mimeType?: string
  scanRoot?: string | null // 扫描根目录（正斜杠绝对路径）
  rawKey?: string | null // 同名 RAW 的绝对路径
  rawNoPreview?: number | null // 1 = 只有 RAW 且没有自带预览图
  previewKey?: string | null // 屏幕尺寸预览的文件名
  previewUrl?: string | null // 带内容版本的预览 URL
  previewSize?: number | null // 预览文件大小（字节）
  previewLastViewedAt?: string | null // 最近查看时间（ISO，LRU 淘汰用）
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
  rawFileName?: string | null // Camera Raw 实际处理的文件名（crs:RawFileName）
  hasDxoXmp?: number | null // XMP 里是否有 DxO 命名空间字段（1/0）
  // 由 editDetection 推导
  isEdited?: number | null // 1 / 0
  editReasons?: string | null // JSON 数组
  originalPhotoId?: string | null
  portfolioPick?: number | null // 1 手动加入 / -1 手动排除 / null 自动
  isFinal?: number // 1 / 0，是不是成片（计算列，只读）
  rating?: number | null // 星级 1～5，null 没打星
  userTags?: string | null // 主人加的标签，JSON 字符串数组，null 没有
  placeGroupId?: number | null // 所属地点组
  placeOverride?: string | null // 单张手动地名
  manualLat?: number | null // 手动填的地点
  manualLng?: number | null
  manualName?: string | null
  manualCity?: string | null
  manualCountry?: string | null
  favoritePlaceId?: number | null
  placeOriginalName?: string | null
  geoLat?: number | null // 坐标（计算列，只读）
  geoLng?: number | null
}
