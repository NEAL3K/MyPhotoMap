import type Database from 'better-sqlite3'

export const REASSIGN_DISTANCE = 400 // 米：已入组照片偏离组中心超过此值则重新分配

export function preparePlacePending(d: Database.Database, interrupted: boolean) {
  // 和照片在同一个事务记下待办。组号不能加外键，最后一张照片删除后还要清空组和原始响应。
  const first = !d.prepare("SELECT 1 FROM sqlite_master WHERE name='place_pending'").get()
  d.transaction(() => {
    d.exec(`CREATE TABLE IF NOT EXISTS place_pending (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS place_pending_groups (id INTEGER PRIMARY KEY);
      CREATE TRIGGER IF NOT EXISTS place_added AFTER INSERT ON photos
      WHEN NEW.latitude IS NOT NULL OR NEW.manualLat IS NOT NULL OR NEW.placeGroupId IS NOT NULL OR NEW.placeOverride IS NOT NULL BEGIN
        INSERT OR IGNORE INTO place_pending VALUES(NEW.id);
        INSERT OR IGNORE INTO place_pending_groups SELECT NEW.placeGroupId WHERE NEW.placeGroupId IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS place_changed AFTER UPDATE OF id, storageKey, latitude, longitude, manualLat, manualLng,
        dateTaken, tzOffset, placeGroupId, placeOverride, placeNameMode, manualName, manualCity, manualCountry ON photos BEGIN
        INSERT OR IGNORE INTO place_pending VALUES(NEW.id);
      END;
      CREATE TRIGGER IF NOT EXISTS place_members AFTER UPDATE OF latitude, longitude, manualLat, manualLng,
        dateTaken, tzOffset, placeGroupId ON photos
      BEGIN
        INSERT OR IGNORE INTO place_pending_groups SELECT OLD.placeGroupId WHERE OLD.placeGroupId IS NOT NULL;
        INSERT OR IGNORE INTO place_pending_groups SELECT NEW.placeGroupId WHERE NEW.placeGroupId IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS place_removed AFTER DELETE ON photos BEGIN
        DELETE FROM place_pending WHERE id=OLD.id;
        INSERT OR IGNORE INTO place_pending_groups SELECT OLD.placeGroupId WHERE OLD.placeGroupId IS NOT NULL;
      END;
      CREATE TRIGGER IF NOT EXISTS place_created AFTER INSERT ON place_groups BEGIN
        INSERT OR IGNORE INTO place_pending_groups VALUES(NEW.id);
      END;
      CREATE TRIGGER IF NOT EXISTS place_missing AFTER DELETE ON place_groups BEGIN
        INSERT OR IGNORE INTO place_pending SELECT id FROM photos WHERE placeGroupId=OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS place_renamed AFTER UPDATE OF overrideName, autoName, city, country ON place_groups
      WHEN OLD.overrideName IS NOT NEW.overrideName OR OLD.autoName IS NOT NEW.autoName
        OR OLD.city IS NOT NEW.city OR OLD.country IS NOT NEW.country BEGIN
        INSERT OR IGNORE INTO place_pending SELECT id FROM photos WHERE placeGroupId=NEW.id;
      END;`)
    if (first) {
      // 旧版中断时只有全局标记，无法还原改过哪些行。
      if (interrupted) d.exec(`INSERT INTO place_pending SELECT id FROM photos;
        INSERT INTO place_pending_groups SELECT id FROM place_groups`)
      else d.exec(`INSERT INTO place_pending SELECT p.id FROM photos p LEFT JOIN place_groups g ON g.id=p.placeGroupId
        WHERE (p.geoLat IS NOT NULL AND g.id IS NULL) OR (p.placeGroupId IS NOT NULL AND p.geoLat IS NULL)
          OR dist_m(g.lat,g.lng,p.geoLat,p.geoLng) > ${REASSIGN_DISTANCE}`)
    }
  })()
}
