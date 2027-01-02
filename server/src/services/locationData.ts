import { randomUUID } from 'node:crypto'
import { getDB } from '../db'
import { miniThumbFileName } from '../utils/cacheNames'
import { DAY_SQL } from './photoFilter'

// 每个数据库连接独立记录变化。连接重建或日志截断后客户端重新取完整范围。
let active: { db: ReturnType<typeof getDB>; key: string } | undefined
export function locationData(since: string) {
  const db = getDB()
  if (active?.db !== db) {
    db.exec(`CREATE TEMP TABLE map_changes (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT);
      CREATE TEMP TRIGGER map_add AFTER INSERT ON photos WHEN NEW.geoLat IS NOT NULL
        BEGIN INSERT INTO map_changes(id) VALUES(NEW.id); END;
      CREATE TEMP TRIGGER map_remove AFTER DELETE ON photos WHEN OLD.geoLat IS NOT NULL
        BEGIN INSERT INTO map_changes(id) VALUES(OLD.id); END;
      CREATE TEMP TRIGGER map_change AFTER UPDATE OF id,rowid,latitude,longitude,manualLat,manualLng,
        isEdited,portfolioPick,thumbnailUrl,miniThumbnailUrl,dateTaken,tzOffset,country,city,locationName ON photos
        WHEN (OLD.geoLat IS NOT NULL OR NEW.geoLat IS NOT NULL) AND
        (${['id','rowid','geoLat','geoLng','isFinal','thumbnailUrl','miniThumbnailUrl','dateTaken','tzOffset','country','city','locationName']
          .map(k => 'OLD.' + k + ' IS NOT NEW.' + k).join(' OR ')})
        BEGIN
          INSERT INTO map_changes(id) VALUES(NEW.id);
          INSERT INTO map_changes(id) SELECT OLD.id WHERE OLD.id<>NEW.id;
        END;`)
    active = { db, key: randomUUID() }
  }
  const n = Number(db.prepare('SELECT max(n) FROM map_changes').pluck().get())
  // 其他连接的写入不经过本连接的临时触发器，无法知道变了哪些点。
  const source = active.key + ':' + db.pragma('data_version', { simple: true })
  const version = source + '/' + n
  const [key, value] = since.split('/')
  const start = Number(value)
  const full = key !== source || !Number.isSafeInteger(start) || start > n || start < n - 10000
  if (n > 10000) db.prepare('DELETE FROM map_changes WHERE n <= ?').run(n - 10000)
  const removed = new Set<string>(full || start === n ? [] :
    db.prepare('SELECT DISTINCT id FROM map_changes WHERE n > ?').pluck().all(start) as string[])
  const names: (string | null)[] = []
  const indexes = new Map<string | null, number>()
  function intern(name: string | null) {
    if (!indexes.has(name)) indexes.set(name, names.push(name) - 1)
    return indexes.get(name)!
  }
  const rows: (string | number | null)[][] = []
  if (full || removed.size) {
    const sql = `SELECT rowid,id,isFinal,geoLat,geoLng,dateTaken,tzOffset,${DAY_SQL('photos')},country,city,locationName,thumbnailUrl,miniThumbnailUrl
      FROM photos WHERE geoLat IS NOT NULL AND geoLng IS NOT NULL
      ${full ? '' : 'AND id IN (SELECT value FROM json_each(?))'} ORDER BY rowid`
    const data = db.prepare(sql).raw().all(...(full ? [] : [JSON.stringify([...removed])])) as [number,string,number,number,number,string,string,string,string,string,string,string,string | null][]
    for (const [seq,id,final,lat,lng,date,tz,day,country,city,name,thumb,mini] of data) {
      removed.delete(id)
      // 与网页 mergeLocations 约定：标准地址只传版本，旧文件名用字典下标。
      const prefix = mini && `/mini-thumb/${miniThumbFileName(id)}?v=`
      const miniRef = mini && prefix ? (mini.startsWith(prefix) ? mini.slice(prefix.length) : intern(mini)) : null
      rows.push([seq,id,final,lat,lng,date,intern(tz),intern(day),intern(country),intern(city),intern(name),intern(thumb),miniRef])
    }
  }
  return { full, version, names, rows, removed: [...removed] }
}
