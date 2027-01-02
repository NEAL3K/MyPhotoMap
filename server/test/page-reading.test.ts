import assert from 'node:assert/strict'
import test from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, prepareDB } = await import('../src/db')
const { readPage } = await import('../src/services/albumRead')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { previewFilter } = await import('../src/services/albums')
const { listPlaceGroups, nameOnlyGroups } = await import('../src/services/places')
const { yearBookCovers } = await import('../src/services/yearBook')

test('相册、地点与年度封面逐项对照，复用和失效不改变字段与顺序', async t => {
  t.after(home.cleanup)
  prepareDB()
  const db = getDB()
  db.exec(`INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng,autoName) VALUES (1,20,100,20,100,'山谷');
    INSERT INTO photos(id,dateTaken,city,placeGroupId,rating,isEdited) VALUES
    ('a','2026-01-01T12:00:00','山城',1,4,1),('b','2026-02-01T12:00:00','海城',1,3,0),
    ('c','2025-04-01T12:00:00','山城',NULL,1,0);
    UPDATE photos SET placeOverride='码头' WHERE id='c'`)
  const filter = { cities: ['山城'], dateFrom: '2026-01-01' }
  const years = '2026,2025'
  const { signal } = new AbortController()
  async function compare(request: Parameters<typeof readPage>[0], direct: unknown) {
    const result = await readPage(request, signal)
    assert.deepEqual(result, direct)
    assert.equal(await readPage(request, signal), result)
  }
  async function all() {
    await compare({ kind: 'facets', filter }, computeAlbumFacets(filter))
    await compare({ kind: 'filterPreview', body: { filter } }, previewFilter({ filter }))
    await compare({ kind: 'places', names: true }, [...listPlaceGroups(), ...nameOnlyGroups()])
    await compare({ kind: 'years', years }, yearBookCovers(years))
  }
  await all()
  const { setPreviewMode } = await import('../src/services/librarySettings')
  const preview = { kind: 'filterPreview' as const, body: { filter } }
  db.exec(`INSERT INTO photos(id,dateTaken,width,height,mimeType,exif) VALUES
    ('large','2024-01-01T12:00:00',6000,4000,'image/jpeg',NULL),
    ('camera','2024-01-01T12:00:00',1200,800,'image/jpeg','{"Model":"Test Camera"}')`)
  const cover = { kind: 'years' as const, years: '2024' }
  await compare(cover, { 2024: 'large' })
  const before = await readPage(preview, signal)
  setPreviewMode(null, 'off')
  await compare(cover, { 2024: 'camera' })
  assert.notEqual(await readPage(preview, signal), before)
  await all()
  db.exec("UPDATE place_groups SET overrideName='新地名'; UPDATE photos SET rating=5,portfolioPick=1,city='山城' WHERE id='b'")
  await all()
  db.exec("INSERT INTO trash(photoId,addedAt) VALUES ('a','2026-03-01'),('b','2026-03-01')")
  await all()
  const pending = readPage({ kind: 'places', names: false }, signal)
  db.exec("DELETE FROM photos WHERE id='b'")
  await pending
  await compare({ kind: 'places', names: false }, listPlaceGroups())
  await all()
  const controller = new AbortController()
  const cancelled = readPage({ kind: 'years', years: '2025' }, controller.signal)
  controller.abort()
  assert.equal(await cancelled, undefined)
})
