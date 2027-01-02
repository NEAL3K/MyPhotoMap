import type Database from 'better-sqlite3'

// 与扫描的文件版本一致，并区分同 id 的 RAW/JPEG、转正方向和画面版本。路径与图库不是画面身份。
export const fingerprint = (p: string) => `json_array(${p}.fileSize,${p}.lastModified,${p}.mimeType,${p}.width,${p}.height,
  CASE WHEN json_valid(${p}.exif) THEN json_extract(${p}.exif,'$.Orientation') END,${p}.thumbnailUrl)`

export function prepareAi(db: Database.Database) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all() as string[])
  db.transaction(() => {
    db.exec(`
      CREATE INDEX IF NOT EXISTS ai_root_photo ON photos(COALESCE(scanRoot,''),id,rawNoPreview,storageKey);
      CREATE INDEX IF NOT EXISTS ai_root_list ON photos(COALESCE(scanRoot,''));
      CREATE TABLE IF NOT EXISTS ai_features (
        task TEXT PRIMARY KEY, model TEXT, active TEXT, chosen TEXT, error TEXT
      );
      -- 每个图库每一项一行，root 空串是没有归属文件夹的照片。enabled=0 只在用户手动关闭时写入
      CREATE TABLE IF NOT EXISTS ai_switches (
        task TEXT NOT NULL, root TEXT NOT NULL, enabled INTEGER NOT NULL, PRIMARY KEY (task, root)
      );
      CREATE TABLE IF NOT EXISTS ai_results (
        task TEXT NOT NULL, model TEXT NOT NULL, photoId TEXT NOT NULL, fingerprint TEXT NOT NULL,
        payload BLOB, error TEXT, PRIMARY KEY (task, model, photoId)
      );
      -- 重复与相似只核对有效搜图结果的行号、长度和版本，避免读向量正文。
      CREATE INDEX IF NOT EXISTS ai_clip_valid ON ai_results(task,model,photoId,length(payload),fingerprint)
        WHERE task='clip' AND payload IS NOT NULL;
      CREATE INDEX IF NOT EXISTS ai_photo ON ai_results(photoId);
      CREATE INDEX IF NOT EXISTS ai_missing ON ai_results(task,model,photoId,error) WHERE payload IS NULL;
      CREATE TRIGGER IF NOT EXISTS ai_drop_photo AFTER DELETE ON photos BEGIN
        DELETE FROM ai_results WHERE photoId=OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS ai_version AFTER UPDATE OF fileSize,lastModified,mimeType,width,height,exif,thumbnailUrl ON photos
      WHEN EXISTS (SELECT 1 FROM ai_results WHERE photoId=OLD.id) AND ${fingerprint('OLD')} IS NOT ${fingerprint('NEW')} BEGIN
        DELETE FROM ai_results WHERE photoId=OLD.id;
      END;
    `)
    if (!db.prepare("SELECT 1 FROM pragma_table_info('ai_results') WHERE name='device'").get()) {
      db.exec('ALTER TABLE ai_results ADD COLUMN device TEXT')
    }
    if (tables.has('ai_features') || !tables.has('ai_jobs')) return
    // 按相册和按需识别的旧设置（ai_jobs、ai_scopes）只取用过的模型，识别结果靠它找回。范围不转换，开关按新规则重新判断。
    // 旧表留着不删，之后不再读写。人物仍在用 MT Photos AI 时不带过来，来源不能因为升级而改变。
    db.exec(`INSERT INTO ai_features(task,model,active)
      SELECT task, NULLIF(model,'null'), NULLIF(active,'null') FROM ai_jobs
      WHERE task<>'facial-recognition' OR mode<>'off'
        OR EXISTS (SELECT 1 FROM settings WHERE key='faceModel' AND value LIKE 'ai:%')`)
  })()
}

/** 移除图库时去掉它的开关，更改图库位置时跟着换。next 不传是移除 */
export function changeAiRoot(db: Database.Database, root: string | null, next?: string) {
  if (next === undefined) db.prepare('DELETE FROM ai_switches WHERE root=?').run(root ?? '')
  else db.prepare('UPDATE OR REPLACE ai_switches SET root=? WHERE root=?').run(next, root ?? '')
}
