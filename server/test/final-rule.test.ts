import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, beforeEach, describe, it } from 'node:test'
import express from 'express'
import Database from 'better-sqlite3'
import { useTempHome } from './helpers'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const home = useTempHome()

// 先造一个升级前的旧库：有 photos 表和手动标记，没有计算列
fs.mkdirSync(path.join(home.dir, 'data'), { recursive: true })
const { PATHS } = await import('../src/config')
{
  const old = new Database(path.resolve(PATHS.DB_PATH))
  old.exec(`CREATE TABLE photos (id TEXT PRIMARY KEY UNIQUE, title TEXT, description TEXT, width INTEGER, height INTEGER,
    aspectRatio REAL, dateTaken TEXT, storageKey TEXT, thumbnailKey TEXT, fileSize INTEGER, lastModified TEXT, originalUrl TEXT,
    thumbnailUrl TEXT, thumbnailHash TEXT, tags TEXT, exif TEXT, latitude REAL, longitude REAL, country TEXT, city TEXT,
    locationName TEXT, isLivePhoto INTEGER DEFAULT 0 NOT NULL, livePhotoVideoUrl TEXT, livePhotoVideoKey TEXT, mimeType TEXT,
    isEdited INTEGER, portfolioPick INTEGER)`)
  old.prepare("INSERT INTO photos (id, isEdited, portfolioPick) VALUES ('old', 0, 1)").run()
  old.close()
}

const { getDB, prepareDB } = await import('../src/db')
const { setPortfolioPick, photosRouter } = await import('../src/routes/photos')
const { createAlbum, getAlbum, getLoose, listAlbumPhotos, listLoosePhotos, previewFilter } = await import('../src/services/albums')
const { queryPhotos, photoStats } = await import('../src/services/photoQuery')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { listLibraries } = await import('../src/services/libraries')
const { recomputeEditDetection } = await import('../src/services/editDetection')

prepareDB()
prepareDB() // 重复启动不能重复加列
const db = getDB()
const upgraded = db.prepare("SELECT isFinal, portfolioPick FROM photos WHERE id = 'old'").get()

const row = (id: string) => db.prepare('SELECT isEdited, portfolioPick, isFinal FROM photos WHERE id = ?').get(id) as { isEdited: number | null; portfolioPick: number | null; isFinal: number }

describe('成片判断', () => {
  beforeEach(() => {
    db.exec('DELETE FROM album_photos; DELETE FROM albums; DELETE FROM photos')
    const ins = db.prepare('INSERT INTO photos (id, dateTaken, city, isEdited, portfolioPick, thumbnailUrl) VALUES (?, ?, ?, ?, ?, ?)')
    ins.run('auto', '2025-01-01T10:00:00.000', '东京', 1, null, '/t/1')
    ins.run('added', '2025-01-01T11:00:00.000', '东京', 0, 1, '/t/2')
    ins.run('excluded', '2025-01-01T12:00:00.000', '东京', 1, -1, '/t/3')
    ins.run('plain', '2025-01-01T13:00:00.000', '东京', null, null, '/t/4')
  })
  after(() => home.cleanup())

  it('位置接口返回统一的成片结果，包括手动加入与排除', async () => {
    db.exec('UPDATE photos SET latitude = 10, longitude = 20')
    const app = express()
    app.use('/api/photos', photosRouter)
    const server = app.listen(0, '127.0.0.1')
    try {
      await new Promise<void>(resolve => server.once('listening', resolve))
      const address = server.address()
      assert.ok(address && typeof address !== 'string')
      const response = await fetch(`http://127.0.0.1:${address.port}/api/photos/locations`)
      assert.equal(response.status, 200)
      const rows = await response.json() as { id: string; isFinal: number }[]
      assert.deepEqual(Object.fromEntries(rows.map(p => [p.id, p.isFinal])), {
        auto: 1, added: 1, excluded: 0, plain: 0,
      })
    } finally {
      server.close()
    }
  })

  it('旧库升级后带上计算列，手动标记原样保留', () => {
    assert.deepEqual(upgraded, { isFinal: 1, portfolioPick: 1 })
  })

  it('手动标记在相册、散页、筛选、分面、统计、图库里都生效', async () => {
    const ids = (list: { id: string }[]) => list.map((p) => p.id)
    const want = ['auto', 'added']
    assert.equal(getLoose().photoCount, 2)
    assert.deepEqual(ids(listLoosePhotos().photos), want)
    assert.deepEqual(ids(queryPhotos({ edited: true }).photos), want)
    assert.deepEqual(ids(queryPhotos({ edited: false }).photos), ['excluded', 'plain'])
    assert.equal(computeAlbumFacets({}).edited.yes, 2)
    assert.equal(photoStats('edited', {}).find((s) => s.key === true)?.count, 2)
    assert.equal((await listLibraries())[0].editedCount, 2)
    assert.equal(previewFilter({ filter: { cities: ['东京'] } }).editedCount, 2)

    const a = createAlbum({ name: '东京', filter: { cities: ['东京'] } })
    assert.equal(a.editedCount, 2)
    assert.deepEqual(ids(listAlbumPhotos(a.id, { editedOnly: true }).photos), want)

    setPortfolioPick('plain', 'add')
    const after3 = getAlbum(a.id)
    assert.equal(after3.editedCount, 3)
    // 成片变化只影响新相册的选图，旧册相纸保持原样。
    assert.deepEqual(after3.previewPhotoIds, a.previewPhotoIds)
    const fresh = createAlbum({ name: '新相册', filter: { cities: ['东京'] } })
    assert.deepEqual([...fresh.previewPhotoIds].sort(), ['added', 'auto', 'plain'])
  })

  it('结果和自动识别一致时清除手动标记，不一致时才记', () => {
    setPortfolioPick('auto', 'exclude')
    assert.deepEqual(row('auto'), { isEdited: 1, portfolioPick: -1, isFinal: 0 })
    setPortfolioPick('auto', 'add')
    assert.deepEqual(row('auto'), { isEdited: 1, portfolioPick: null, isFinal: 1 })
    setPortfolioPick('plain', 'add')
    assert.deepEqual(row('plain'), { isEdited: null, portfolioPick: 1, isFinal: 1 })
    const r = setPortfolioPick('plain', 'exclude')
    assert.deepEqual(row('plain'), { isEdited: null, portfolioPick: null, isFinal: 0 })
    assert.deepEqual(r.body, { id: 'plain', portfolioPick: null, isFinal: 0 })
    assert.equal(setPortfolioPick('missing', 'add').status, 404)
  })

  it('成片写入只在当前状态和 expected 一致时生效', () => {
    assert.equal(setPortfolioPick('plain', 'add', 0).status, 200)
    assert.equal(setPortfolioPick('plain', 'exclude', 0).status, 409)
    assert.equal(row('plain').isFinal, 1)
    assert.equal(setPortfolioPick('plain', 'exclude', 1).status, 200)
  })

  it('重算成片判定不丢手动标记', () => {
    recomputeEditDetection() // 测试数据没有任何编辑线索，自动结果全部变成 0
    assert.deepEqual(row('added'), { isEdited: 0, portfolioPick: 1, isFinal: 1 })
    assert.deepEqual(row('excluded'), { isEdited: 0, portfolioPick: -1, isFinal: 0 })
    assert.equal(row('auto').isFinal, 0)
  })
})

describe('别处不直接读自动识别结果和手动标记', () => {
  // 只有确实需要这两个原始字段的文件可以出现，并限定出现次数；判断是不是成片一律用 isFinal。
  // 新增用法时先确认它要的是「自动识别」本身（识别过程、原片配对、修图信息、连拍挑重复文件），再改这里
  const allowed: Record<string, Record<string, number>> = {
    isEdited: {
      'server/src/services/layoutCache.ts': 1, // 触发器监听计算列的输入变化，不读取字段值
      'server/src/services/locationData.ts': 1, // 仅监听写入，按 isFinal 判断是否变化
      'server/src/db.ts': 3, // 列定义、计算列表达式、行类型
      'server/src/routes/photos.ts': 1, // 判断想要的结果是否等于自动识别
      'server/src/services/editDetection.ts': 12, // 识别过程与原片配对
      'server/src/services/scanMatching.ts': 8, // 比对并写回自动识别结果，连拍挑重复文件也用这次的自动结果
      'server/src/services/sequenceGroups.ts': 4, // 连拍分组挑重复文件
      'server/src/scripts/recompute-edit-detection.ts': 1,
      'web/src/stores/photos.ts': 1, // 类型声明
      'web/src/components/gallery/PhotoViewer.vue': 1, // 修图信息与原片卡片
    },
    portfolioPick: {
      'server/src/services/layoutCache.ts': 1, // 触发器监听计算列的输入变化，不读取字段值
      'server/src/services/locationData.ts': 1, // 仅监听写入，按 isFinal 判断是否变化
      'server/src/services/scan.ts': 5, // 同名 JPG 和 RAW 的两条记录合成一条时搬运手动标记
      'server/src/db.ts': 4, // 另有已删除照片的保留记录
      'server/src/services/deletedPhotos.ts': 4, // 删除照片时留一份手动标记，还原时写回
      'server/src/routes/photos.ts': 3,
      'server/src/services/websocket.ts': 1, // 广播里的结果类型
      'web/src/composables/appEvents.ts': 1, // 同上
      'web/src/stores/photos.ts': 1, // 类型声明
    },
  }

  const walk = (dir: string): string[] =>
    fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
      const p = `${dir}/${e.name}`
      if (e.isDirectory()) return walk(p)
      return /\.(ts|vue|mjs|js)$/.test(e.name) ? [p] : []
    })
  const files = ['server/src', 'server/cli', 'web/src'].flatMap(walk)

  for (const [field, expected] of Object.entries(allowed)) {
    it(field, () => {
      const found: Record<string, number> = {}
      for (const f of files) {
        const n = fs.readFileSync(path.join(root, f), 'utf8').match(new RegExp(`\\b${field}\\b`, 'g'))?.length
        if (n) found[f] = n
      }
      assert.deepEqual(found, expected, `${field} 的用法变了：判断是不是成片请用 isFinal`)
    })
  }
})
