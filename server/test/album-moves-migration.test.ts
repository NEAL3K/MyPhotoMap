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
    assert.deepEqual(cols, ['id', 'photoId', 'fromAlbumId', 'toAlbumId', 'fromPrevMode', 'fromPrevAddedAt', 'toPrevMode', 'toPrevAddedAt', 'movedAt'])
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
})
