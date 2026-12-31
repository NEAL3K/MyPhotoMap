import Database from 'better-sqlite3'
import { filterToSql, validateFilter } from './photoFilter'

// 把改动记在受影响的批次上。即使后来改回原值，也不把之前的操作当成现在的选择。
export const movePhotoVersion = ['scanRoot', 'fileSize', 'lastModified', 'mimeType', 'width', 'height', 'thumbnailUrl']
const version = ['id', ...movePhotoVersion]
const changed = (columns: string[]) => columns.map(c => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')

export function prepareMoveHistory(db: Database.Database, upgrade: () => void) {
  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM pragma_table_info('album_moves') WHERE name='batchId'").get()) {
      // 旧记录只有每张的时间，没有整次操作的边界，保留 NULL。
      db.exec('ALTER TABLE album_moves ADD COLUMN batchId INTEGER')
    }
    const upgrading = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='album_move_items'").get()
    if (upgrading) {
      // 旧触发器在任意一张变化后停用整次。升级与替换触发器同一事务完成。
      for (const event of ['UPDATE', 'DELETE']) {
        for (const kind of ['member', 'photo', 'row']) db.exec(`DROP TRIGGER IF EXISTS move_${kind}_${event}`)
      }
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS album_move_batches (
        firstId INTEGER PRIMARY KEY,
        fromAlbumId INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
        toAlbumId INTEGER NOT NULL,
        movedAt TEXT NOT NULL,
        count INTEGER NOT NULL,
        kept INTEGER NOT NULL,
        digest TEXT NOT NULL,
        invalid TEXT
      );
      CREATE TABLE IF NOT EXISTS album_move_items (
        moveId INTEGER PRIMARY KEY,
        batchId INTEGER NOT NULL REFERENCES album_move_batches(firstId) ON DELETE CASCADE,
        photoId TEXT NOT NULL,
        digest TEXT NOT NULL,
        invalid TEXT,
        UNIQUE(batchId, photoId)
      );
      CREATE INDEX IF NOT EXISTS move_items_photo ON album_move_items(photoId);
      CREATE INDEX IF NOT EXISTS move_batches_source ON album_move_batches(fromAlbumId, firstId);
      CREATE INDEX IF NOT EXISTS move_batches_target ON album_move_batches(toAlbumId);
      CREATE INDEX IF NOT EXISTS moves_batch ON album_moves(batchId) WHERE batchId IS NOT NULL;
      CREATE INDEX IF NOT EXISTS moves_photo ON album_moves(photoId);

      CREATE TRIGGER IF NOT EXISTS move_filter AFTER UPDATE OF filter ON albums
      WHEN OLD.filter IS NOT NEW.filter BEGIN
        UPDATE album_move_batches SET invalid='filter'
        WHERE invalid IS NULL AND (fromAlbumId=OLD.id OR toAlbumId=OLD.id);
      END;
      CREATE TRIGGER IF NOT EXISTS move_target AFTER DELETE ON albums BEGIN
        UPDATE album_move_batches SET invalid='target' WHERE toAlbumId=OLD.id;
      END;
      ${['UPDATE', 'DELETE'].map(event => `
        CREATE TRIGGER IF NOT EXISTS move_member_${event} AFTER ${event} ON album_photos BEGIN
          UPDATE album_move_items SET invalid='member' WHERE invalid IS NULL AND moveId IN (
            SELECT id FROM album_moves WHERE photoId=OLD.photoId AND OLD.albumId IN (fromAlbumId,toAlbumId)
          );
        END;
        CREATE TRIGGER IF NOT EXISTS move_photo_${event} AFTER ${event === 'UPDATE' ? 'UPDATE OF ' + version.join(', ') : event} ON photos
        ${event === 'UPDATE' ? 'WHEN ' + changed(version) : ''} BEGIN
          UPDATE album_move_items SET invalid='photo' WHERE photoId=OLD.id;
        END;
        CREATE TRIGGER IF NOT EXISTS move_row_${event} AFTER ${event} ON album_moves
        WHEN OLD.batchId IS NOT NULL BEGIN
          UPDATE album_move_items SET invalid='record' WHERE moveId=OLD.id;
          DELETE FROM album_move_batches WHERE firstId=OLD.batchId
            AND NOT EXISTS (SELECT 1 FROM album_move_items WHERE batchId=OLD.batchId)
            AND NOT EXISTS (SELECT 1 FROM album_moves WHERE batchId=OLD.batchId);
        END;
      `).join('')}
    `)
    if (upgrading) upgrade()
  })()
}

// 只比较实际匹配结果。相同规则下换目录、修改日期等不改变收录时，不影响撤销。
// 连接内的临时触发器复用查询规则，不把应用注册的函数写成旧版本也必须加载的库结构。
const fields = ['id', 'dateTaken', 'country', 'city', 'locationName', 'placeOriginalName', 'placeGroupId',
  'isFinal', 'rating', 'userTags', 'exif', 'width', 'height', 'aspectRatio', 'storageKey', 'rawKey']

// 同一事务内，地点与引用它的条件可能先后更新。仅在指定的系统改写中暂存中间差异，
// 由调用方按最终结果核实；无法计算的匹配仍由触发器立即保护。
const pending = new WeakMap<Database.Database, Set<number>>()
export function collectMatchChanges<T>(db: Database.Database, changes: Set<number>, run: () => T) {
  if (pending.has(db)) throw new Error('不能嵌套改写相册条件')
  pending.set(db, changes)
  try { return run() } finally { pending.delete(db) }
}

export function watchRuleMatches(db: Database.Database, register: (db: Database.Database) => void) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='album_move_items'").get()) return
  if (db.prepare("SELECT 1 FROM sqlite_temp_master WHERE name='move_match'").get()) return
  const columns = db.pragma('table_xinfo(photos)') as { name: string }[]
  if (!fields.every(field => columns.some(c => c.name === field))) return // 先完成旧库补列
  // 原连接正在写入，不能重入。在惰性创建的内存连接上只计算两行参数，不读写图库。
  let evaluator: Database.Database | undefined
  const expressions = new Map<string, (row: unknown[]) => unknown>()
  const row = fields.map(c => `? AS ${c}`).join(', ')
  db.function('move_matches', { varargs: true }, (json, ...values) => {
    try {
      if (!evaluator) {
        evaluator = new Database(':memory:')
        register(evaluator)
      }
      const key = String(json)
      let matches = expressions.get(key)
      if (!matches) {
        const rule = filterToSql(validateFilter(JSON.parse(key)))
        const sql = evaluator.prepare(`SELECT CASE WHEN ${rule.where} THEN 1 ELSE 0 END FROM (SELECT ${row}) p`).pluck()
        matches = args => sql.get(...rule.params, ...args)
        if (expressions.size >= 32) expressions.clear()
        expressions.set(key, matches)
      }
      return matches(values) as number
    } catch {
      return null // 条件损坏不能阻止普通扫描，也不能允许撤销
    }
  })
  db.function('move_changed', (id, before, after) => {
    if (before == null || after == null) return 1
    if (before === after) return 0
    const changes = pending.get(db)
    if (!changes) return 1
    changes.add(Number(id))
    return 0
  })
  const matches = (row: string) => `move_matches(a.filter, ${fields.map(c => row + '.' + c).join(', ')})`
  db.exec(`
    -- isFinal 是生成列，不会直接出现在 UPDATE OF 中。只检查筛选实际使用的列是否变化。
    CREATE TEMP TRIGGER move_match AFTER UPDATE ON photos WHEN ${changed(fields)} BEGIN
      UPDATE album_move_items SET invalid='match' WHERE invalid IS NULL AND moveId IN (
        SELECT m.id FROM album_moves m JOIN album_move_batches b ON b.firstId=m.batchId
        JOIN albums a ON a.id IN (m.fromAlbumId,m.toAlbumId)
        WHERE m.photoId=OLD.id AND b.invalid IS NULL AND a.filter IS NOT NULL
          AND move_changed(m.id, ${matches('OLD')}, ${matches('NEW')})
      );
    END;
  `)
}
