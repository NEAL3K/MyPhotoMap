import assert from 'node:assert/strict'
import test from 'node:test'
import { useTempHome } from './helpers'

test('选片登记从两个路径索引查照片，无关照片翻倍不增加检查行数', async t => {
  const home = useTempHome()
  t.after(home.cleanup)
  const { prepareDB, getDB } = await import('../src/db')
  const { registeredLinks } = await import('../src/services/picks')
  prepareDB()
  const db = getDB()
  db.exec(`INSERT INTO photos(id,scanRoot,storageKey,rawKey) VALUES
    ('pair','C:/sample','C:/sample/a.jpg','C:/sample/a.dng'),
    ('same','C:/sample','C:/sample/s.jpg','C:/sample/s.jpg'),
    ('raw','C:/sample','C:/sample/r.jpg','C:/sample/r.dng');
    INSERT INTO pick_links(source,target,identity,managed) VALUES
    ('C:/sample/a.jpg','C:/out/b.jpg','1',1),
    ('C:/sample/a.dng','C:/out/b.jpg','2',1),
    ('C:/sample/s.jpg','C:/out/a.jpg','3',1),
    ('C:/sample/r.dng','C:/out/b.jpg','4',1),
    ('C:/sample/missing.jpg','C:/out/c.jpg','5',1)`)
  const original = db.prepare(`SELECT p.id,p.scanRoot,l.* FROM photos p
    JOIN pick_links l ON l.source IN (p.storageKey,p.rawKey) ORDER BY l.target`).all()
  assert.equal(original.length, 4)
  assert.deepEqual(registeredLinks(), original)
  for (const id of ['pair','raw','same','missing']) {
    assert.deepEqual(registeredLinks(id), original.filter(row => (row as { id: string }).id === id))
  }

  // 视图展开后仍用真实索引，在每条候选照片上调用计数函数。
  let visits = 0
  db.function('visit_photo', (_row: number) => { visits++; return 1 })
  db.exec('CREATE TEMP VIEW photos AS SELECT rowid AS rowid,* FROM main.photos WHERE visit_photo(rowid)')
  const add = db.prepare("INSERT INTO main.photos(id,storageKey) VALUES(?,?)")
  for (let i = 0; i < 200; i++) {
    add.run(String(i), 'C:/sample/' + i + '.jpg')
    if (i === 99 || i === 199) {
      visits = 0
      assert.deepEqual(registeredLinks(), original)
      assert.equal(visits, original.length)
    }
  }
})
