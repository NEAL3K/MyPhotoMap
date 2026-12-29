import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { readGalleryFilter, InvalidPlaceScopeError } from '../../web/src/utils/galleryFilterUrl'
import { useTempHome } from './helpers'

test('清库后地点组编号从头分配，旧请求即使晚到也不能收进新组成员', async t => {
  const home = useTempHome()
  t.after(home.cleanup)
  const { PATHS } = await import('../src/config')
  for (const dir of [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]) {
    assert.ok(dir.startsWith(home.dir + path.sep))
  }
  const { getDB, closeDB, prepareDB } = await import('../src/db')
  const { resetDatabase } = await import('../src/services/reset')
  const { updateConfirms } = await import('../src/services/confirmSkip')
  const { listAlbumPhotos, listAlbums } = await import('../src/services/albums')
  const { albumsRouter } = await import('../src/routes/albums')
  const { photosRouter } = await import('../src/routes/photos')
  const { getToken } = await import('../src/services/runtime')

  // 直接调用进程内路由，沿用本次测试进程的临时令牌，不监听端口。
  function request(database?: string) {
    const headers = new Headers({ 'X-PhotoMap-Token': getToken() })
    if (database) headers.set('X-PhotoMap-Database', database)
    const req = {
      method: database ? 'POST' : 'GET', url: '/', path: '/', query: {}, header: (key: string) => headers.get(key) ?? undefined,
      body: { name: '示例', filter: { placeGroupIds: [1] } },
    }
    return new Promise<{ status: number; id: number; database: string }>((resolve, reject) => {
      const res = {
        statusCode: 200, on() {},
        status(code: number) { this.statusCode = code; return this },
        set(key: string, value: string) { headers.set(key, value); return this },
        json(value: any) { resolve({ status: this.statusCode, id: value.id, database: headers.get('X-PhotoMap-Database')! }) },
      }
      const router = database ? albumsRouter : photosRouter
      router(req as any, res as any, reject)
    })
  }
  function seed(city: string) {
    const db = getDB()
    const add = db.prepare('INSERT INTO place_groups (city, lat, lng, anchorLat, anchorLng) VALUES (?, 0, 0, 0, 0)')
    assert.equal(add.run(city).lastInsertRowid, 1)
    add.run('其他')
    const photo = db.prepare('INSERT INTO photos (id, city, placeGroupId, isEdited) VALUES (?, ?, ?, ?)')
    photo.run(city, city, 1, 0)
    if (city === '甲') photo.run('待删除', city, 1, 1)
    photo.run('相邻组', '其他', 2, 0)
  }
  const members = (id: number) => listAlbumPhotos(id).photos.map(p => p.id)
  prepareDB()
  seed('甲')
  const old = (await request()).database
  assert.ok(old)
  updateConfirms(null, undefined)
  getDB().exec("DELETE FROM photos WHERE id = '待删除'")
  closeDB()
  prepareDB()
  assert.equal((await request()).database, old)
  assert.deepEqual(members((await request(old)).id), ['甲'])
  assert.equal((await resetDatabase()).success, true)
  seed('乙')
  const current = (await request()).database
  assert.ok(current && current !== old)
  assert.equal((await request(old)).status, 412)
  assert.equal(listAlbums().length, 0)
  const result = await request(current)
  assert.equal(result.status, 201)
  assert.deepEqual(members(result.id), ['乙'])
})

test('后退到旧库地点组时，撤下组号和收录范围，其他条件及同库历史不变', () => {
  const query = { pg: '1', pgs: '{"1":["a"]}', ori: 'portrait' }
  const valid = { placeGroupIds: [1], placeGroupScopes: { 1: ['a'] }, orientations: ['portrait'] }
  assert.deepEqual(readGalleryFilter(query, '甲', '甲'), valid)
  assert.deepEqual(readGalleryFilter(query, '甲'), valid)
  assert.deepEqual(readGalleryFilter(query, '乙', '甲'), { orientations: ['portrait'] })
  assert.ok(readGalleryFilter({ ...query, pgs: '[]' }, '乙', '甲') instanceof InvalidPlaceScopeError)
})
