import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import Database from 'better-sqlite3'
import { useTempHome } from './helpers'

const home = useTempHome()

/** 旧库：还没有 album_moves 表，里面已经有相册和手动记录 */
function writeOldDb() {
  fs.mkdirSync(path.join(home.dir, 'data'), { recursive: true })
  const old = new Database(path.join(home.dir, 'data', 'app.sqlite3'))
  old.exec(`
    CREATE TABLE albums (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT, coverPhotoId TEXT,
      filter TEXT, position INTEGER, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
    );
    CREATE TABLE album_photos (
      albumId INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE, photoId TEXT NOT NULL, mode INTEGER NOT NULL, addedAt TEXT NOT NULL,
      PRIMARY KEY (albumId, photoId)
    );
    INSERT INTO albums (name, createdAt, updatedAt) VALUES ('老相册', '2025-02-01T00:00:00.000Z', '2025-02-01T00:00:00.000Z');
    INSERT INTO album_photos VALUES (1, 'a', 1, '2025-02-02T00:00:00.000Z'), (1, 'b', -1, '2025-02-03T00:00:00.000Z');
  `)
  old.close()
}

describe('album_moves 表迁移', () => {
  after(() => home.cleanup())

  it('旧库补上移动记录表，已有相册和手动记录原样保留、不回填；重复运行安全', async () => {
    writeOldDb()
    const { getDB, prepareDB } = await import('../src/db')
    const tables = () => (getDB().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name)
    assert.ok(!tables().includes('album_moves'))

    prepareDB()
    assert.ok(tables().includes('album_moves'))
    const cols = (getDB().prepare('PRAGMA table_info(album_moves)').all() as { name: string }[]).map((c) => c.name)
    assert.deepEqual(cols, ['id', 'photoId', 'fromAlbumId', 'toAlbumId', 'fromPrevMode', 'fromPrevAddedAt', 'toPrevMode', 'toPrevAddedAt', 'movedAt', 'batchId'])
    assert.equal((getDB().prepare('SELECT COUNT(*) AS n FROM album_moves').get() as { n: number }).n, 0)
    assert.deepEqual(getDB().prepare('SELECT albumId, photoId, mode FROM album_photos ORDER BY photoId').all(), [
      { albumId: 1, photoId: 'a', mode: 1 },
      { albumId: 1, photoId: 'b', mode: -1 },
    ])

    // 再跑几次不报错；已有的移动记录不会被冲掉
    getDB().prepare("INSERT INTO album_moves (photoId, fromAlbumId, toAlbumId, movedAt) VALUES ('a', 1, 2, 't')").run()
    prepareDB()
    prepareDB()
    assert.equal((getDB().prepare('SELECT COUNT(*) AS n FROM album_moves').get() as { n: number }).n, 1)
  })

  it('已有逐张移动记录的旧库，升级中断时回滚，重试后不推断批次', async () => {
    const { getDB, prepareDB } = await import('../src/db')
    prepareDB()
    const db = getDB()
    db.exec(`
      DROP TABLE album_move_items;
      DROP TABLE album_moves;
      DROP TABLE album_move_batches;
      CREATE TABLE album_moves (
        id INTEGER PRIMARY KEY AUTOINCREMENT, photoId TEXT NOT NULL, fromAlbumId INTEGER NOT NULL,
        toAlbumId INTEGER NOT NULL, fromPrevMode INTEGER, fromPrevAddedAt TEXT,
        toPrevMode INTEGER, toPrevAddedAt TEXT, movedAt TEXT NOT NULL
      );
      INSERT INTO album_moves (photoId,fromAlbumId,toAlbumId,movedAt) VALUES ('a',1,2,'t'),('b',1,2,'t');
      CREATE TABLE moves_batch (id INTEGER);
    `)
    assert.throws(() => prepareDB(), /moves_batch/)
    assert.equal(db.prepare("SELECT 1 FROM pragma_table_info('album_moves') WHERE name='batchId'").get(), undefined)
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='album_move_items'").get(), undefined)
    db.exec('DROP TABLE moves_batch')
    prepareDB()
    prepareDB()
    assert.deepEqual(db.prepare('SELECT photoId,batchId FROM album_moves ORDER BY id').all(),
      [{ photoId: 'a', batchId: null }, { photoId: 'b', batchId: null }])
    assert.equal(db.prepare('SELECT count(*) FROM album_move_batches').pluck().get(), 0)
  })
})
