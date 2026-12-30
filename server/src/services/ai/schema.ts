import type Database from 'better-sqlite3'

// 与扫描的文件版本一致，并区分同 id 的 RAW/JPEG、转正方向和画面版本。路径与图库不是画面身份。
export const fingerprint = (p: string) => `json_array(${p}.fileSize,${p}.lastModified,${p}.mimeType,${p}.width,${p}.height,
  CASE WHEN json_valid(${p}.exif) THEN json_extract(${p}.exif,'$.Orientation') END,${p}.thumbnailUrl)`

export function prepareAi(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_jobs (
      task TEXT PRIMARY KEY, mode TEXT NOT NULL, model TEXT, active TEXT, paused INTEGER NOT NULL, error TEXT
    );
    CREATE TABLE IF NOT EXISTS ai_scopes (
      task TEXT NOT NULL, scope TEXT NOT NULL, PRIMARY KEY (task, scope)
    );
    CREATE TABLE IF NOT EXISTS ai_results (
      task TEXT NOT NULL, model TEXT NOT NULL, photoId TEXT NOT NULL, fingerprint TEXT NOT NULL,
      payload BLOB, error TEXT, PRIMARY KEY (task, model, photoId)
    );
    CREATE INDEX IF NOT EXISTS ai_photo ON ai_results(photoId);
    CREATE TRIGGER IF NOT EXISTS ai_drop_photo AFTER DELETE ON photos BEGIN
      DELETE FROM ai_results WHERE photoId=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS ai_version AFTER UPDATE OF fileSize,lastModified,mimeType,width,height,exif,thumbnailUrl ON photos
    WHEN EXISTS (SELECT 1 FROM ai_results WHERE photoId=OLD.id) AND ${fingerprint('OLD')} IS NOT ${fingerprint('NEW')} BEGIN
      DELETE FROM ai_results WHERE photoId=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS ai_drop_album AFTER DELETE ON albums BEGIN
      DELETE FROM ai_scopes WHERE json_extract(scope,'$.albumId')=OLD.id;
    END;
  `)
  if (!db.prepare("SELECT 1 FROM pragma_table_info('ai_results') WHERE name='device'").get()) {
    db.exec('ALTER TABLE ai_results ADD COLUMN device TEXT')
  }
  if (!db.prepare("SELECT 1 FROM pragma_table_info('ai_jobs') WHERE name='scopeLimited'").get()) {
    // 旧库不能区分从未限范围和最后一项已被移除。保留结果，待重新选择后再分析。
    db.exec('ALTER TABLE ai_jobs ADD COLUMN scopeLimited INTEGER NOT NULL DEFAULT 1')
  }
}

export function changeAiRoot(db: Database.Database, root: string | null, next?: string) {
  const scope = JSON.stringify({ kind: 'library', root })
  if (next === undefined) db.prepare('DELETE FROM ai_scopes WHERE scope=?').run(scope)
  else db.prepare('UPDATE OR REPLACE ai_scopes SET scope=? WHERE scope=?').run(JSON.stringify({ kind: 'library', root: next }), scope)
}
