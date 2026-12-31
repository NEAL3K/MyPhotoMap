import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { useTempHome } from './helpers'
import { ref } from 'vue'
import { usePickedRating } from '../../web/src/components/rating/usePickedRating'
import type { PhotoFilter } from '../src/services/photoFilter'
import { decodeFilterQuery, encodeFilterQuery, mergeFilterIntoQuery } from '../../web/src/utils/galleryFilterUrl'
import { cleanFilter, filterSignature, isFilterEmpty, removeCondition } from '../../web/src/utils/filterSummary'
import { filterConditions } from '../../web/src/utils/galleryConditions'
import { computeZeroAdvice } from '../../web/src/utils/galleryZeroAdvice'

const home = useTempHome()

// 先造一个没有星级的旧库
fs.mkdirSync(path.join(home.dir, 'data'), { recursive: true })
const { PATHS } = await import('../src/config')
{
  const old = new Database(path.resolve(PATHS.DB_PATH))
  old.exec(`CREATE TABLE photos (id TEXT PRIMARY KEY UNIQUE, title TEXT, description TEXT, width INTEGER, height INTEGER,
    aspectRatio REAL, dateTaken TEXT, storageKey TEXT, thumbnailKey TEXT, fileSize INTEGER, lastModified TEXT, originalUrl TEXT,
    thumbnailUrl TEXT, thumbnailHash TEXT, tags TEXT, exif TEXT, latitude REAL, longitude REAL, country TEXT, city TEXT,
    locationName TEXT, isLivePhoto INTEGER DEFAULT 0 NOT NULL, livePhotoVideoUrl TEXT, livePhotoVideoKey TEXT, mimeType TEXT,
    isEdited INTEGER, portfolioPick INTEGER);
    CREATE TABLE deleted_photos (photoId TEXT PRIMARY KEY, portfolioPick INTEGER, placeOverride TEXT, placeGroupId INTEGER, groupName TEXT, deletedAt TEXT NOT NULL)`)
  old.prepare("INSERT INTO photos (id, title, portfolioPick) VALUES ('old', '旧照片', 1)").run()
  old.prepare("INSERT INTO deleted_photos (photoId, portfolioPick, deletedAt) VALUES ('gone', 1, '2026-01-01')").run()
  old.close()
}

const { getDB, prepareDB } = await import('../src/db')
const { setRatings } = await import('../src/routes/photos')
const { queryPhotos } = await import('../src/services/photoQuery')
const { createAlbum, getAlbum, listAlbumPhotos } = await import('../src/services/albums')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { validateFilter } = await import('../src/services/photoFilter')
const { scanOnce } = await import('../src/services/scan')
const { exiftool } = await import('exiftool-vendored')
prepareDB()
prepareDB() // 重复启动不能重复加列
const db = getDB()
const upgraded = db.prepare('SELECT title, portfolioPick, rating FROM photos').all()
const kept = db.prepare('SELECT photoId, portfolioPick, rating FROM deleted_photos').all()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})
const setRating = (id: string, rating: unknown) => setRatings([{ rating, ids: [id] }])
const rating = (id: string) => db.prepare('SELECT rating FROM photos WHERE id = ?').pluck().get(id)
const ids = (f: PhotoFilter) => queryPhotos(f).photos.map((p) => p.id).sort()

describe('打星', () => {
  beforeEach(() => {
    db.exec('DELETE FROM album_photos; DELETE FROM albums; DELETE FROM photos')
    const ins = db.prepare('INSERT INTO photos (id, dateTaken, city, rating) VALUES (?, ?, ?, ?)')
    for (const [id, city, stars] of [['a', '东京', 5], ['b', '东京', 4], ['c', '京都', 3], ['d', '东京', null]] as const) ins.run(id, '2026-01-01T10:00:00.000', city, stars)
  })

  it('旧库打开后多出星级，原来的数据不变', () => {
    assert.deepEqual(upgraded, [{ title: '旧照片', portfolioPick: 1, rating: null }])
    assert.deepEqual(kept, [{ photoId: 'gone', portfolioPick: 1, rating: null }])
  })

  it('打星、改星、清除；不认的值不写', () => {
    assert.deepEqual(setRating('d', 3), { changed: [{ id: 'd', rating: 3 }], previous: [{ rating: 0, expected: 3, ids: ['d'] }] })
    assert.deepEqual(setRating('d', 5), { changed: [{ id: 'd', rating: 5 }], previous: [{ rating: 3, expected: 5, ids: ['d'] }] })
    assert.deepEqual(setRating('d', 0), { changed: [{ id: 'd', rating: null }], previous: [{ rating: 5, expected: 0, ids: ['d'] }] })
    assert.throws(() => setRatings([{ rating: 3, expected: null, ids: ['d'] }]), { status: 400 })
    assert.equal(rating('d'), null)
    for (const bad of [6, -1, 2.5, '3', null, undefined]) assert.throws(() => setRating('a', bad), { status: 400 })
    assert.equal(rating('a'), 5)
    assert.throws(() => setRating('missing', 3), { status: 404 })
  })

  it('一次改很多张：只算改了的，撤销后各自回到原来的星级', () => {
    const { changed, previous } = setRatings([{ rating: 4, ids: ['a', 'b', 'c', 'd', 'd', 'missing'] }])
    assert.deepEqual(changed.map((p) => p.id), ['a', 'c', 'd'])
    assert.deepEqual(['a', 'b', 'c', 'd'].map(rating), [4, 4, 4, 4])
    setRatings(previous)
    assert.deepEqual(['a', 'b', 'c', 'd'].map(rating), [5, 4, 3, null])
  })

  it('另一窗口改过星级的照片跳过，其他照片逐张撤销，清除星级也要核对', () => {
    const first = setRatings([{ rating: 3, ids: ['b', 'd'] }])
    setRating('b', 5)
    assert.deepEqual(setRatings(first.previous).changed, [{ id: 'd', rating: null }])
    assert.deepEqual(['b', 'd'].map(rating), [5, null])
    const clear = setRatings([{ rating: 0, ids: ['a', 'b'] }])
    setRating('a', 1)
    assert.deepEqual(setRatings(clear.previous).changed, [{ id: 'b', rating: 5 }])
    assert.deepEqual(setRatings(clear.previous).changed, [])
    assert.equal(rating('a'), 1)
    db.exec('DELETE FROM photos')
    assert.deepEqual(setRatings(clear.previous), { changed: [], previous: [] })
  })

  it('同一批中原星级相同、打的星级不同，撤销分别核对各自的值', () => {
    setRating('b', 5)
    const result = setRatings([{ rating: 1, ids: ['a'] }, { rating: 2, ids: ['b'] }])
    setRating('a', 2)
    assert.deepEqual(setRatings(result.previous).changed, [{ id: 'b', rating: 5 }])
    assert.equal(rating('a'), 2)
  })

  it('一次改很多张：中途出错或有一项不对时一张都不改', () => {
    assert.throws(() => setRatings([{ rating: 1, ids: ['a'] }, { rating: 9, ids: ['b'] }]), { status: 400 })
    assert.throws(() => setRatings([{ rating: 1, ids: ['a'] }, { rating: 2, ids: ['a'] }]), { status: 400 })
    db.exec("CREATE TEMP TRIGGER stop BEFORE UPDATE ON photos WHEN OLD.id = 'c' BEGIN SELECT RAISE(ABORT, 'stop'); END")
    try {
      assert.throws(() => setRatings([{ rating: 1, ids: ['a', 'b', 'c'] }]), /stop/)
    } finally {
      db.exec('DROP TRIGGER stop')
    }
    assert.deepEqual(['a', 'b', 'c', 'd'].map(rating), [5, 4, 3, null])
  })

  it('选中多张时星星亮几颗，和停上去写的张数', () => {
    const picked = ref(['a', 'b', 'c', 'd'])
    const items = [{ id: 'a', rating: 5 }, { id: 'b', rating: 4 }, { id: 'c', rating: 3 }, { id: 'd', rating: null }, { id: 'e', rating: 3 }]
    const { value, target, say } = usePickedRating(picked, () => items)
    assert.equal(value.value, 0)
    assert.equal(say(3), '3 张改成 3 星，其中 2 张比原来低')
    assert.equal(say(5), '3 张改成 5 星')
    picked.value = ['c', 'e']
    assert.equal(value.value, 3)
    assert.equal(target(3), 0)
    assert.equal(say(3), '清除 2 张的星级')
    picked.value = ['d']
    assert.equal(value.value, 0)
    assert.equal(say(1), '1 张改成 1 星')
  })

  it('几星及以上、没打星，和别的条件一起用时要全部满足', () => {
    assert.deepEqual(ids({ rating: 4 }), ['a', 'b'])
    assert.deepEqual(ids({ rating: 5 }), ['a'])
    assert.deepEqual(ids({ rating: 0 }), ['d'])
    assert.deepEqual(ids({ rating: 3, cities: ['京都'] }), ['c'])
    assert.deepEqual(validateFilter({ rating: 0 }), { rating: 0 })
    for (const bad of [6, -1, 1.5, '4', true]) assert.throws(() => validateFilter({ rating: bad }))
  })

  it('按星级收录的相册跟着星级变', () => {
    const { id } = createAlbum({ name: '四星', filter: { rating: 4 } })
    assert.deepEqual(getAlbum(id).filter, { rating: 4 })
    const members = () => listAlbumPhotos(id).photos.map((p) => p.id).sort()
    assert.deepEqual(members(), ['a', 'b'])
    setRating('b', 2)
    setRating('d', 4)
    assert.deepEqual(members(), ['a', 'd'])
  })

  it('网址、条件标签、没有结果时的建议和命令行用同一个条件', async () => {
    for (const [f, label] of [[{ rating: 0 }, '没打星'], [{ rating: 4 }, '4 星及以上'], [{ rating: 5 }, '5 星']] as const) {
      const q = encodeFilterQuery(f)
      assert.equal(q.star, String(f.rating))
      assert.equal(filterSignature(decodeFilterQuery(q)), filterSignature(f))
      assert.deepEqual(mergeFilterIntoQuery({ ...q, photo: 'x' }, {}), { photo: 'x' })
      assert.deepEqual(filterConditions(f, null).map((c) => c.label), [label])
      assert.ok(!isFilterEmpty(f))
      assert.deepEqual(removeCondition(cleanFilter(f), 'rating'), {})
    }
    assert.deepEqual(decodeFilterQuery({ star: '6' }), {})

    const none: PhotoFilter = { rating: 5, cities: ['京都'] }
    const advice = computeZeroAdvice(none, computeAlbumFacets(none) as any)
    assert.ok(advice.kind === 'one')
    assert.deepEqual(advice.items.map((i) => [i.label, i.count]).sort(), [['5 星', 1], ['京都', 1]])

    const { buildFilter } = await import('../cli/lib/filters.mjs')
    const { describeFilter } = await import('../cli/lib/format.mjs')
    assert.deepEqual(buildFilter({ rating: '4' }), { rating: 4 })
    assert.deepEqual(buildFilter({ rating: '0' }), { rating: 0 })
    assert.throws(() => buildFilter({ rating: '6' }))
    assert.match(describeFilter({ rating: 4 }), /4 星及以上/)
    assert.match(describeFilter({ rating: 0 }), /没打星/)
  })

  it('不改原图；文件改过、重新扫描后星级还在', async () => {
    db.exec('DELETE FROM photos')
    const lib = path.join(home.dir, 'lib')
    const file = path.join(lib, 'a.jpg')
    fs.mkdirSync(lib)
    const jpeg = (r: number) => sharp({ create: { width: 90, height: 60, channels: 3, background: { r, g: 90, b: 90 } } }).jpeg().toBuffer()
    fs.writeFileSync(file, await jpeg(40))
    await scanOnce(lib, undefined, 1)
    const id = db.prepare('SELECT id FROM photos').pluck().get() as string
    const before = [fs.readFileSync(file).toString('hex'), fs.statSync(file).mtimeMs]
    setRating(id, 4)
    assert.deepEqual([fs.readFileSync(file).toString('hex'), fs.statSync(file).mtimeMs], before)
    assert.deepEqual(fs.readdirSync(lib), ['a.jpg'])
    fs.writeFileSync(file, await jpeg(200))
    fs.utimesSync(file, new Date('2026-02-01'), new Date('2026-02-01'))
    const again = await scanOnce(lib, undefined, 1)
    assert.equal(again.updated, 1)
    assert.equal(rating(id), 4)
  })

  // 三种角标共用 trashMark.css，它排在卡片自己的样式后面。只写一个类名会被它盖掉，角标从左拉到右，挡住垃圾桶标记
  it('卡片左下角的角标不被共用的垃圾桶标记样式盖掉', () => {
    const card = fs.readFileSync(new URL('../../web/src/components/gallery/GalleryCard.vue', import.meta.url), 'utf8')
    for (const tag of ['star-tag', 'picked-tag']) {
      assert.match(card, new RegExp(`^\\.trash-tag\\.${tag} \\{[^}]*left: 8px;\\s*right: auto;`, 'm'))
      assert.doesNotMatch(card, new RegExp(`^\\.${tag} \\{`, 'm'))
    }
  })
})
