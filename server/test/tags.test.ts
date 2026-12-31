import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import Database from 'better-sqlite3'
import sharp from 'sharp'
import { useTempHome } from './helpers'
import type { PhotoFilter } from '../src/services/photoFilter'
import * as web from '../../web/src/utils/photoTags'
import { patchPhotos } from '../../web/src/utils/photoSync'
import { applyFilter, computeFacets, emptyFilter, pruneFilter } from '../../web/src/utils/albumFilter'
import { decodeFilterQuery, encodeFilterQuery, mergeFilterIntoQuery } from '../../web/src/utils/galleryFilterUrl'
import { cleanFilter, filterSignature, isFilterEmpty, removeCondition } from '../../web/src/utils/filterSummary'
import { filterConditions } from '../../web/src/utils/galleryConditions'
import { computeZeroAdvice } from '../../web/src/utils/galleryZeroAdvice'

const home = useTempHome()

// 先造一个没有标签的旧库。旧列 tags 里留着早期版本写的内容，不能当成主人加的标签
fs.mkdirSync(path.join(home.dir, 'data'), { recursive: true })
const { PATHS } = await import('../src/config')
{
  const old = new Database(path.resolve(PATHS.DB_PATH))
  old.exec(`CREATE TABLE photos (id TEXT PRIMARY KEY UNIQUE, title TEXT, description TEXT, width INTEGER, height INTEGER,
    aspectRatio REAL, dateTaken TEXT, storageKey TEXT, thumbnailKey TEXT, fileSize INTEGER, lastModified TEXT, originalUrl TEXT,
    thumbnailUrl TEXT, thumbnailHash TEXT, tags TEXT, exif TEXT, latitude REAL, longitude REAL, country TEXT, city TEXT,
    locationName TEXT, isLivePhoto INTEGER DEFAULT 0 NOT NULL, livePhotoVideoUrl TEXT, livePhotoVideoKey TEXT, mimeType TEXT,
    isEdited INTEGER, portfolioPick INTEGER, rating INTEGER);
    CREATE TABLE deleted_photos (photoId TEXT PRIMARY KEY, portfolioPick INTEGER, rating INTEGER, placeOverride TEXT, placeGroupId INTEGER, groupName TEXT, deletedAt TEXT NOT NULL)`)
  old.prepare("INSERT INTO photos (id, title, tags, rating) VALUES ('old', '旧照片', '[\"dog\"]', 3)").run()
  old.prepare("INSERT INTO deleted_photos (photoId, rating, deletedAt) VALUES ('gone', 2, '2026-01-01')").run()
  old.close()
}

const { getDB, prepareDB } = await import('../src/db')
const { setTag, restoreTags, tagKey, cleanTag, parseTags, MAX_TAG_LENGTH } = await import('../src/services/tags')
const { queryPhotos } = await import('../src/services/photoQuery')
const { createAlbum, getAlbum, listAlbumPhotos } = await import('../src/services/albums')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { validateFilter } = await import('../src/services/photoFilter')
const { scanOnce } = await import('../src/services/scan')
const { exiftool } = await import('exiftool-vendored')
prepareDB()
prepareDB() // 重复启动不能重复加列
const db = getDB()
const upgraded = db.prepare('SELECT title, tags, rating, userTags FROM photos').all()
const kept = db.prepare('SELECT photoId, rating, userTags FROM deleted_photos').all()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})
const tags = (id: string) => parseTags(db.prepare('SELECT userTags FROM photos WHERE id = ?').pluck().get(id))
const all = () => ['a', 'b', 'c', 'd'].map(tags)
const ids = (f: PhotoFilter) => queryPhotos(f).photos.map((p) => p.id).sort()

describe('标签', () => {
  beforeEach(() => {
    db.exec('DELETE FROM album_photos; DELETE FROM albums; DELETE FROM photos; DELETE FROM deleted_photos')
    const ins = db.prepare('INSERT INTO photos (id, dateTaken, city, rating, userTags) VALUES (?, ?, ?, ?, ?)')
    for (const [id, city, stars, list] of [['a', '东京', 5, ['海边', 'Cat']], ['b', '东京', 4, ['海边']], ['c', '京都', 3, ['日落']], ['d', '东京', null, null]] as const) {
      ins.run(id, '2026-01-01T10:00:00.000', city, stars, list && JSON.stringify(list))
    }
  })

  it('旧库打开后多出标签，原来的数据不变；旧列 tags 的内容不算', () => {
    assert.deepEqual(upgraded, [{ title: '旧照片', tags: '["dog"]', rating: 3, userTags: null }])
    assert.deepEqual(kept, [{ photoId: 'gone', rating: 2, userTags: null }])
  })

  it('加、去掉；不认的值不写', () => {
    assert.deepEqual(setTag(['d'], ' 夜景 ', true), { changed: [{ id: 'd', userTags: ['夜景'] }], previous: [{ tag: '夜景', tags: [], ids: ['d'] }] })
    assert.deepEqual(setTag(['d'], '夜景', true), { changed: [], previous: [] })
    assert.deepEqual(setTag(['d'], '夜景', false), { changed: [{ id: 'd', userTags: [] }], previous: [{ tag: '夜景', tags: ['夜景'], ids: ['d'] }] })
    assert.equal(db.prepare("SELECT userTags FROM photos WHERE id = 'd'").pluck().get(), null)
    for (const bad of ['', '  ', 'x'.repeat(31), 3, null]) assert.throws(() => setTag(['a'], bad, true), { status: 400 })
    assert.throws(() => setTag([], '海边', true), { status: 400 })
    assert.throws(() => setTag(['a'], '海边', 1), { status: 400 })
    assert.throws(() => setTag(['missing'], '海边', true), { status: 404 })
    assert.equal(cleanTag('字'.repeat(30)), '字'.repeat(30))
  })

  it('只差大小写或空格时用原来的那个，界面和服务端认法一样', () => {
    setTag(['d'], 'cAT', true)
    setTag(['d'], '海 边', true)
    assert.deepEqual(tags('d'), ['Cat', '海边'])
    setTag(['a'], 'CAT', false)
    assert.deepEqual(tags('a'), ['海边'])
    // 刚删除、还能还原的照片用过的也认，还原后不会多出一个只差大小写的
    db.prepare("INSERT INTO deleted_photos (photoId, userTags, deletedAt) VALUES ('gone', '[\"New York\"]', '2026-01-01')").run()
    setTag(['d'], 'newyork', true)
    assert.deepEqual(tags('d'), ['Cat', '海边', 'New York'])
    assert.equal(web.MAX_TAG_LENGTH, MAX_TAG_LENGTH)
    for (const t of ['New York', ' 海　边 ', 'Café', 'Cafe\u0301', 'ＡＢ']) assert.equal(web.tagKey(t), tagKey(t))
  })

  it('一次改很多张：只算改了的，撤销后各自回到原来的标签和先后', () => {
    const before = all()
    const { changed, previous } = setTag(['a', 'b', 'c', 'd', 'd', 'missing'], '日落', true)
    assert.deepEqual(changed.map((p) => p.id), ['a', 'b', 'd'])
    assert.deepEqual(all(), [['海边', 'Cat', '日落'], ['海边', '日落'], ['日落'], ['日落']])
    restoreTags(previous)
    assert.deepEqual(all(), before)
    restoreTags(setTag(['a', 'b', 'c', 'd'], '海边', false).previous)
    assert.deepEqual(all(), before)
  })

  it('撤销加标签只去掉这一次加的，保留另一窗口的增删，跳过已去掉的照片', () => {
    const first = setTag(['a', 'b', 'c'], 'Print', true)
    setTag(['a'], 'Cat', false)
    setTag(['a', 'b'], 'Share', true)
    setTag(['b'], 'print', false)
    assert.deepEqual(restoreTags(first.previous).changed.map(p => p.id), ['a', 'c'])
    assert.deepEqual(all(), [['海边', 'Share'], ['海边', 'Share'], ['日落'], []])
    assert.deepEqual(restoreTags(first.previous).changed, [])
  })

  it('撤销去掉标签时保留后来加的标签及顺序，跳过另一窗口已重新加上的', () => {
    setTag(['a', 'b'], 'Print', true)
    setTag(['a'], 'Share', true)
    const first = setTag(['a', 'b'], 'PRINT', false)
    setTag(['a'], '海边', false)
    setTag(['a', 'b'], 'New', true)
    setTag(['b'], 'print', true)
    assert.deepEqual(restoreTags(first.previous).changed.map(p => p.id), ['a'])
    assert.deepEqual(all(), [['Cat', 'print', 'Share', 'New'], ['海边', 'New', 'print'], ['日落'], []])
  })

  it('撤销不移除换了写法重新加的标签，照片已不在库里也只跳过', () => {
    const first = setTag(['d'], 'Print', true)
    setTag(['d'], 'Print', false)
    setTag(['d'], 'print', true)
    assert.deepEqual(restoreTags(first.previous).changed, [])
    assert.deepEqual(tags('d'), ['print'])
    db.exec("DELETE FROM photos WHERE id = 'd'")
    assert.deepEqual(restoreTags(first.previous), { changed: [], previous: [] })
  })

  it('一次改很多张：中途出错或有一项不对时一张都不改', () => {
    const before = all()
    assert.throws(() => restoreTags([{ tags: ['x'], ids: ['a'] }]), { status: 400 })
    assert.throws(() => restoreTags([{ tag: 'x', tags: ['x'], ids: ['a'] }, { tag: 'x', tags: [''], ids: ['b'] }]), { status: 400 })
    assert.throws(() => restoreTags([{ tag: 'x', tags: ['x'], ids: ['a'] }, { tag: 'x', tags: ['y'], ids: ['a'] }]), { status: 400 })
    db.exec("CREATE TEMP TRIGGER stop BEFORE UPDATE ON photos WHEN OLD.id = 'c' BEGIN SELECT RAISE(ABORT, 'stop'); END")
    try {
      assert.throws(() => setTag(['a', 'b', 'c'], '夜景', true), /stop/)
    } finally {
      db.exec('DROP TRIGGER stop')
    }
    assert.deepEqual(all(), before)
  })

  it('用过的标签：用得多的排前面，没有照片在用的不再出现', () => {
    const used = () => web.countTags(queryPhotos({}).photos).map((t) => [t.name, t.count])
    assert.deepEqual(used(), [['海边', 2], ['日落', 1], ['Cat', 1]])
    setTag(['a'], 'Cat', false)
    assert.deepEqual(used(), [['海边', 2], ['日落', 1]])
  })

  it('同一次改动的回执和通知只算一次变化', () => {
    const items = [{ id: 'a', userTags: ['海边'] }]
    assert.equal(patchPhotos(items, [{ id: 'a', userTags: ['海边', '日落'] }]), true)
    assert.equal(patchPhotos(items, [{ id: 'a', userTags: ['海边', '日落'] }]), false)
  })

  it('有其中任意一个就留下，和别的条件一起用时要全部满足；画廊和相册结果一样', () => {
    const photos = queryPhotos({}).photos as any[]
    for (const [list, expected] of [[['海边'], ['a', 'b']], [['Cat', '日落'], ['a', 'c']], [['没用过'], []]] as const) {
      assert.deepEqual(ids({ tags: [...list] }), expected)
      assert.deepEqual(applyFilter(photos, { ...emptyFilter(), tags: [...list] }).map((p) => p.id).sort(), expected)
    }
    assert.deepEqual(ids({ tags: ['海边', '日落'], rating: 4 }), ['a', 'b'])
    assert.deepEqual(ids({ tags: ['海边', '日落'], cities: ['京都'] }), ['c'])
    assert.throws(() => validateFilter({ tags: [3] }))
    const facets = computeFacets(photos)
    assert.deepEqual(facets.tags.map((t) => [t.key, t.count]), [['海边', 2], ['日落', 1], ['Cat', 1]])
    assert.deepEqual(pruneFilter({ ...emptyFilter(), tags: ['海边', '没用过'] }, facets).tags, ['海边'])
  })

  it('按标签收录的相册跟着标签变', () => {
    const { id } = createAlbum({ name: '海', filter: { tags: ['海边'] } })
    assert.deepEqual(getAlbum(id).filter, { tags: ['海边'] })
    const members = () => listAlbumPhotos(id).photos.map((p) => p.id).sort()
    assert.deepEqual(members(), ['a', 'b'])
    setTag(['b'], '海边', false)
    setTag(['d'], '海边', true)
    assert.deepEqual(members(), ['a', 'd'])
  })

  it('最后一张去掉 Print 后再加 print，原条件仍能在自动相册、画廊、相册内页和网址匹配', () => {
    setTag(['a'], 'Print', true)
    const { id } = createAlbum({ name: '冲印', filter: { tags: ['Print'] } })
    setTag(['a'], 'Print', false)
    assert.equal(listAlbumPhotos(id).photos.length, 0)
    setTag(['d'], 'print', true)
    assert.deepEqual(tags('d'), ['print'])
    assert.deepEqual(listAlbumPhotos(id).photos.map(p => p.id), ['d'])
    assert.deepEqual(getAlbum(id).filter, { tags: ['Print'] })
    assert.deepEqual(ids({ tags: ['P rint'] }), ['d'])
    const photos = queryPhotos({}).photos as any[]
    const filter = { ...emptyFilter(), tags: ['Print'] }
    assert.deepEqual(applyFilter(photos, filter).map(p => p.id), ['d'])
    assert.deepEqual(pruneFilter(filter, computeFacets(photos)).tags, ['print'])
  })

  it('同义标签条件只留第一个写法，网址往返、判等和计数一致', () => {
    const tags = ['Print', ' print ', 'P RINT', 'Café', 'Cafe\u0301']
    const filter = { tags: ['Print', 'Café'] }
    assert.deepEqual(validateFilter({ tags }), filter)
    assert.deepEqual(web.uniqueTags(tags), filter.tags)
    assert.deepEqual(decodeFilterQuery({ tag: tags }), filter)
    assert.deepEqual(encodeFilterQuery({ tags }).tag, filter.tags)
    assert.equal(filterSignature({ tags: ['p rint'] }), filterSignature({ tags: ['Print'] }))
    assert.deepEqual(web.countTags([{ userTags: ['Print'] }, { userTags: ['p rint'] }]), [{ name: 'Print', count: 2 }])
  })

  it('网址、条件标签、没有结果时的建议和命令行用同一个条件', async () => {
    const f: PhotoFilter = { tags: ['海边', '日落'] }
    const q = encodeFilterQuery(f)
    assert.deepEqual(q.tag, ['海边', '日落'])
    assert.equal(filterSignature(decodeFilterQuery(q)), filterSignature(f))
    assert.deepEqual(mergeFilterIntoQuery({ ...q, photo: 'x' }, {}), { photo: 'x' })
    assert.deepEqual(filterConditions(f, null).map((c) => c.label), ['标签：海边、日落'])
    assert.ok(!isFilterEmpty(f))
    assert.deepEqual(removeCondition(cleanFilter(f), 'tag'), {})

    const none: PhotoFilter = { tags: ['日落'], cities: ['东京'] }
    const advice = computeZeroAdvice(none, computeAlbumFacets(none) as any)
    assert.ok(advice.kind === 'one')
    assert.deepEqual(advice.items.map((i) => [i.label, i.count]).sort(), [['东京', 1], ['标签：日落', 3]])

    const { buildFilter } = await import('../cli/lib/filters.mjs')
    const { describeFilter } = await import('../cli/lib/format.mjs')
    assert.deepEqual(buildFilter({ tag: ['海边', '日落'] }), f)
    assert.match(describeFilter(f), /标签 海边\/日落/)
  })

  it('不改原图；文件改过、重新扫描后标签还在', async () => {
    db.exec('DELETE FROM photos')
    const lib = path.join(home.dir, 'lib')
    const file = path.join(lib, 'a.jpg')
    fs.mkdirSync(lib)
    const jpeg = (r: number) => sharp({ create: { width: 90, height: 60, channels: 3, background: { r, g: 90, b: 90 } } }).jpeg().toBuffer()
    fs.writeFileSync(file, await jpeg(40))
    await scanOnce(lib, undefined, 1)
    const id = db.prepare('SELECT id FROM photos').pluck().get() as string
    const before = [fs.readFileSync(file).toString('hex'), fs.statSync(file).mtimeMs]
    setTag([id], '海边', true)
    assert.deepEqual([fs.readFileSync(file).toString('hex'), fs.statSync(file).mtimeMs], before)
    assert.deepEqual(fs.readdirSync(lib), ['a.jpg'])
    fs.writeFileSync(file, await jpeg(200))
    fs.utimesSync(file, new Date('2026-02-01'), new Date('2026-02-01'))
    const again = await scanOnce(lib, undefined, 1)
    assert.equal(again.updated, 1)
    assert.deepEqual(tags(id), ['海边'])
  })
})
