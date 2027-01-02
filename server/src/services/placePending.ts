import type Database from 'better-sqlite3'

export const REASSIGN_DISTANCE = 400 // 米：已入组照片偏离组中心超过此值则重新分配

// SQLite 保存定义时会去掉 IF NOT EXISTS 和末尾分号。直接用它保存的形式，换行统一成 LF。
const triggers = [
  `CREATE TRIGGER place_added AFTER INSERT ON photos
      WHEN NEW.latitude IS NOT NULL OR NEW.manualLat IS NOT NULL OR NEW.placeGroupId IS NOT NULL OR NEW.placeOverride IS NOT NULL BEGIN
        INSERT OR IGNORE INTO place_pending VALUES(NEW.id);
        INSERT OR IGNORE INTO place_pending_groups SELECT NEW.placeGroupId WHERE NEW.placeGroupId IS NOT NULL;
      END`,
  `CREATE TRIGGER place_changed AFTER UPDATE OF id, latitude, longitude, manualLat, manualLng,
        dateTaken, tzOffset, placeGroupId, placeOverride, placeNameMode, manualName, manualCity, manualCountry ON photos BEGIN
        INSERT OR IGNORE INTO place_pending VALUES(NEW.id);
      END`,
  `CREATE TRIGGER place_members AFTER UPDATE OF latitude, longitude, manualLat, manualLng,
        dateTaken, tzOffset, placeGroupId ON photos
      BEGIN
        INSERT OR IGNORE INTO place_pending_groups SELECT OLD.placeGroupId WHERE OLD.placeGroupId IS NOT NULL;
        INSERT OR IGNORE INTO place_pending_groups SELECT NEW.placeGroupId WHERE NEW.placeGroupId IS NOT NULL;
      END`,
  `CREATE TRIGGER place_removed AFTER DELETE ON photos BEGIN
        DELETE FROM place_pending WHERE id=OLD.id;
        INSERT OR IGNORE INTO place_pending_groups SELECT OLD.placeGroupId WHERE OLD.placeGroupId IS NOT NULL;
      END`,
  `CREATE TRIGGER place_created AFTER INSERT ON place_groups BEGIN
        INSERT OR IGNORE INTO place_pending_groups VALUES(NEW.id);
      END`,
  `CREATE TRIGGER place_missing AFTER DELETE ON place_groups BEGIN
        INSERT OR IGNORE INTO place_pending SELECT id FROM photos WHERE placeGroupId=OLD.id;
      END`,
  `CREATE TRIGGER place_renamed AFTER UPDATE OF overrideName, autoName, city, country ON place_groups
      WHEN OLD.overrideName IS NOT NEW.overrideName OR OLD.autoName IS NOT NEW.autoName
        OR OLD.city IS NOT NEW.city OR OLD.country IS NOT NEW.country BEGIN
        INSERT OR IGNORE INTO place_pending SELECT id FROM photos WHERE placeGroupId=NEW.id;
      END`,
].map(sql => sql.replaceAll('\r\n', '\n'))

export function preparePlacePending(d: Database.Database) {
  const saved = d.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name GLOB 'place_*'").all() as { name: string; sql: string }[]
  const tables = d.prepare("SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('place_pending','place_pending_groups')").pluck().get()
  if (tables === 2 && saved.length === triggers.length && saved.every(t => triggers.includes(t.sql.replaceAll('\r\n', '\n')))) return

  // 旧定义漏掉的变化无法从现有待办推断。换定义和补登记必须同时提交，保留已删除组的待办。
  d.transaction(() => {
    for (const { name } of saved) d.exec('DROP TRIGGER main."' + name.replaceAll('"', '""') + '"')
    d.exec(`CREATE TABLE IF NOT EXISTS place_pending (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS place_pending_groups (id INTEGER PRIMARY KEY);`)
    for (const sql of triggers) d.exec(sql)
    d.exec(`INSERT OR IGNORE INTO place_pending SELECT id FROM photos;
      INSERT OR IGNORE INTO place_pending_groups SELECT id FROM place_groups`)
  })()
}
