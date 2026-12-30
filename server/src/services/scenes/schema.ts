import type Database from 'better-sqlite3'

export function prepareScenes(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS scene_prompts (
      identity TEXT NOT NULL, prompt TEXT NOT NULL, vector BLOB NOT NULL, PRIMARY KEY(identity, prompt)
    );
    CREATE TABLE IF NOT EXISTS scene_rules (
      version TEXT PRIMARY KEY, model TEXT NOT NULL, device TEXT NOT NULL, prompts TEXT NOT NULL, threshold REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scene_scores (
      photoId TEXT NOT NULL, category TEXT NOT NULL, version TEXT NOT NULL, score REAL NOT NULL, evidence TEXT NOT NULL,
      PRIMARY KEY(photoId, category)
    );
    CREATE TABLE IF NOT EXISTS scene_exclusions (
      photoId TEXT NOT NULL, category TEXT NOT NULL, PRIMARY KEY(photoId, category)
    );
    -- 覆盖向量（INSERT OR REPLACE 默认不发 DELETE 触发器）和清除向量均使对应评分失效。
    CREATE TRIGGER IF NOT EXISTS scene_replace AFTER INSERT ON ai_results WHEN NEW.task='clip' BEGIN
      DELETE FROM scene_scores WHERE photoId=NEW.photoId AND version IN (SELECT version FROM scene_rules WHERE model=NEW.model);
    END;
    CREATE TRIGGER IF NOT EXISTS scene_clear AFTER DELETE ON ai_results WHEN OLD.task='clip' BEGIN
      DELETE FROM scene_scores WHERE photoId=OLD.photoId AND version IN (SELECT version FROM scene_rules WHERE model=OLD.model);
    END;
  `)
}
