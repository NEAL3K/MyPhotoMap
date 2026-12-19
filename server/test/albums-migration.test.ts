import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import Database from 'better-sqlite3'
import { useTempHome } from './helpers'

const home = useTempHome()

/** 旧库：albums 表还没有 sourcePresetIds 列，里面已经有相册 */
function writeOldDb() {
  fs.mkdirSync(path.join(home.dir, 'data'), { recursive: true })
  const old = new Database(path.join(home.dir, 'data', 'app.sqlite3'))
  old.exec(`
    CREATE TABLE albums (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT, coverPhotoId TEXT,
      filter TEXT, position INTEGER, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
    );
    INSERT INTO albums (name, description, filter, position, createdAt, updatedAt)
      VALUES ('老相册 A', '旧说明', '{"dateFrom":"2025-01-01","dateTo":"2025-01-05"}', 3, '2025-02-01T00:00:00.000Z', '2025-02-02T00:00:00.000Z'),
             ('老相册 B', NULL, NULL, NULL, '2025-03-01T00:00:00.000Z', '2025-03-01T00:00:00.000Z');
  `)
  old.close()
}

describe('albums 表迁移', () => {
  after(() => home.cleanup())

  it('旧库补上来源列，老相册的数据原样保留、来源为空；重复运行安全', async () => {
    writeOldDb()
    const { getDB, prepareDB } = await import('../src/db')
    const cols = () => (getDB().prepare('PRAGMA table_info(albums)').all() as { name: string }[]).map((c) => c.name)
    assert.ok(!cols().includes('sourcePresetIds'))

    prepareDB()
    assert.ok(cols().includes('sourcePresetIds'))
    const rows = getDB().prepare('SELECT * FROM albums ORDER BY id').all() as Record<string, unknown>[]
    assert.equal(rows.length, 2)
    assert.equal(rows[0].name, '老相册 A')
    assert.equal(rows[0].description, '旧说明')
    assert.equal(rows[0].filter, '{"dateFrom":"2025-01-01","dateTo":"2025-01-05"}')
    assert.equal(rows[0].position, 3)
    assert.equal(rows[0].sourcePresetIds, null)
    assert.equal(rows[1].sourcePresetIds, null)

    // 再跑几次不报错、不重复加列、不动数据；用户之后记下的来源也不会被冲掉
    getDB().prepare("UPDATE albums SET sourcePresetIds = '[\"trip\"]' WHERE id = 1").run()
    prepareDB()
    prepareDB()
    assert.equal(cols().filter((c) => c === 'sourcePresetIds').length, 1)
    const again = getDB().prepare('SELECT id, sourcePresetIds FROM albums ORDER BY id').all() as { id: number; sourcePresetIds: string | null }[]
    assert.deepEqual(again, [
      { id: 1, sourcePresetIds: '["trip"]' },
      { id: 2, sourcePresetIds: null },
    ])

    // 老相册读出来来源为 null
    const { getAlbum } = await import('../src/services/albums')
    assert.equal(getAlbum(2).sourcePresetIds, null)
  })

  it('全新的库也有来源列', async () => {
    // 同一进程里数据库已经建好；这里只确认新建相册能写入、读出来源
    const { createAlbum, getAlbum } = await import('../src/services/albums')
    const a = createAlbum({ name: '新相册' }, ['event', 'trip', 'event'])
    assert.deepEqual(getAlbum(a.id).sourcePresetIds, ['event', 'trip'])
    assert.equal(createAlbum({ name: '手动' }, []).sourcePresetIds, null)
  })
})
