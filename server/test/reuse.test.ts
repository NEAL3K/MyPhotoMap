import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { useTempHome } from './helpers'

const home = useTempHome()
after(home.cleanup)
const { prepareDB, getDB, closeDB, currentDatabaseId, setSetting } = await import('../src/db')
const { assignPlaceGroups, resolvePhotos, settlePlaces } = await import('../src/services/places')
const { listLibraries, listLibraryMaintSummary } = await import('../src/services/libraries')
const { locationData } = await import('../src/services/locationData')
const { readPage } = await import('../src/services/albumRead')
const { listAlbums, getLoose } = await import('../src/services/albums')
const { listPeople } = await import('../src/services/people')
const { unplacedSummary } = await import('../src/services/placeSuggest')
const { previewFind, createFinder } = await import('../src/services/ai/findPhotos')
const { aiLibrary } = await import('../src/services/ai')
const { galleryText } = await import('../src/services/ocr/gallery')
const { librarySnapshot } = await import('../src/services/compareLibrary')
const { photoIndex, invalidatePhotoIndex, unpackIndex } = await import('../src/services/photoIndex')
const { countByRoot, loadFeature } = await import('../src/services/ai/store')
const { faceCounts } = await import('../src/services/faceTask')
const { modelKey } = await import('../src/services/ai/client')
const { previewModel } = await import('../src/services/scenes/rules')
const { fingerprint } = await import('../src/services/ai/schema')
const { createFavorite, listFavorites } = await import('../src/services/favoritePlaces')
const { setPreviewMode } = await import('../src/services/librarySettings')
const { flushLibraryStorage } = await import('../src/services/libraryStorage')
const box = [0, 0, 1, 0, 1, 1, 0, 1]
const anchor = createHash('sha256')
  .update(JSON.stringify(['公园', box]))
  .digest('hex')
const root = home.dir.replaceAll('\\', '/')
const signal = new AbortController().signal
// 只替换需要外部服务的编码，仍走真实的排序线程和复用逻辑。
const vector = new Float32Array(768)
vector[0] = 1
const find = createFinder({ ...aiLibrary, encodeText: async () => vector })
prepareDB()
// 测试库仅活到本进程结束，无需每次提交都等待磁盘落盘。
getDB().pragma('synchronous=OFF')

function seed() {
  const db = getDB()
  db.transaction(() => {
    db.exec(`DELETE FROM photos; DELETE FROM place_groups; DELETE FROM favorite_places;
 DELETE FROM trash; DELETE FROM albums; DELETE FROM people; DELETE FROM faces;
 DELETE FROM face_scans; DELETE FROM ai_results; DELETE FROM ocr_corrections;
 DELETE FROM compare_runs; DELETE FROM auto_covers;
 INSERT INTO favorite_places(id,name,lat,lng,radius,createdAt,updatedAt) VALUES(1,'远处',10,20,300,'','');
 INSERT INTO albums(id,name,filter,createdAt,updatedAt) VALUES(1,'测试','{"dateFrom":"2020-01-01"}','','');
 INSERT INTO people(id,name,rootId,createdAt) VALUES(1,'人物',1,'');
 INSERT INTO faces(photoId,model,x,y,w,h,score,personId,embedding) VALUES('a','face',0,0,1,1,1,1,x'00');`)
    setSetting('faceModel', 'face')
    setPreviewMode(root, 'off')
    const add =
      db.prepare(`INSERT INTO photos(id,scanRoot,storageKey,dateTaken,width,height,thumbnailUrl,latitude,longitude,fileSize,lastModified,mimeType)
 VALUES(?,?,?,'2025-01-01T12:00:00',6000,4000,'/thumb/a',?,?,10,'2025-01-01','image/jpeg')`)
    add.run('a', root, root + '/a.jpg', 1, 2)
    add.run('b', root, root + '/b.jpg', null, null)
    settlePlaces()
    const fp = db
      .prepare('SELECT ' + fingerprint('p') + " FROM photos p WHERE id='a'")
      .pluck()
      .get()
    db.prepare("INSERT INTO face_scans(photoId,model,fingerprint,scannedAt) VALUES('a','face',?,'')").run(fp)
    for (const task of ['clip', 'ocr'] as const) {
      const model = task === 'clip' ? previewModel : { ...previewModel, task, modelName: 'text', dimension: null }
      const payload =
        task === 'clip'
          ? Buffer.from(vector.buffer)
          : Buffer.from(JSON.stringify({ text: ['公园'], box, boxScore: [1], textScore: [1] }))
      db.prepare('INSERT OR REPLACE INTO ai_features(task,model,active) VALUES(?,?,?)').run(
        task,
        JSON.stringify(model),
        JSON.stringify(model),
      )
      db.prepare("INSERT INTO ai_results(task,model,photoId,fingerprint,payload) VALUES(?,?,'a',?,?)").run(
        task,
        modelKey(model),
        fp,
        payload,
      )
    }
    const checked = [
      {
        id: 'a',
        path: root + '/a.jpg',
        root,
        version: JSON.stringify([root + '/a.jpg', 10, '2025-01-01']),
        digest: 'x',
      },
    ]
    const save = db.prepare('INSERT INTO compare_runs(mode,data) VALUES(?,?)')
    save.run('library-index-v1', JSON.stringify({ checked, exact: [] }))
    save.run('library-v1', JSON.stringify({ files: {}, exact: [], similar: [], unchecked: [] }))
  })()
}

// 位置字典是每次响应各自编号的，先解码，再按照片编号合并增量。
function points(previous?: ReturnType<typeof locationData>) {
  const result = new Map()
  const apply = (page: ReturnType<typeof locationData>) => {
    if (page.full) result.clear()
    for (const id of page.removed) result.delete(id)
    for (const row of page.rows)
      result.set(
        row[1],
        row.map((v, i) => (i < 6 ? v : page.names[Number(v)])),
      )
  }
  if (previous) apply(previous)
  apply(locationData(previous?.version ?? ''))
  return result
}
async function read(previous?: ReturnType<typeof locationData>) {
  const database = currentDatabaseId()!
  const clip = previewFind(database, {})
  // 每次搜索生成的临时引用不同，只比对搜索结果。
  const ranked = clip.identity ? await find(database, {}, { kind: 'text', text: '公园' }) : null
  // SQL 直接写入没有应用通知。丢掉内存副本，让实际读取走持久排版缓存。
  invalidatePhotoIndex()
  const layout = JSON.parse((await unpackIndex((await photoIndex()).compressed)).toString())
  return {
    layout,
    points: points(previous),
    albums: listAlbums(),
    loose: getLoose(),
    preview: await readPage(
      { kind: 'filterPreview', body: { albumId: 1, filter: { dateFrom: '2020-01-01' } } },
      signal,
    ),
    places: await readPage({ kind: 'places', names: true }, signal),
    years: await readPage({ kind: 'years', years: '2025' }, signal),
    facets: await readPage({ kind: 'facets', filter: {} }, signal),
    favorites: listFavorites(),
    people: listPeople(),
    clip,
    ranked: ranked && { ...ranked, key: undefined },
    ocr: await galleryText({ query: '公园' }),
    compare: librarySnapshot(),
    unplaced: unplacedSummary([]),
    libraries: await listLibraries(false),
    maintenance: listLibraryMaintSummary(false),
    images: countByRoot('clip', loadFeature('clip').active),
    text: countByRoot('ocr', loadFeature('ocr').active),
    faces: faceCounts(),
  }
}

function checkPlaces(column: string) {
  const db = getDB()
  const state = () => [
    db.prepare('SELECT * FROM place_groups ORDER BY id').all(),
    db.prepare('SELECT * FROM photos ORDER BY id').all(),
  ]
  // 这五列是 resolvePhotos 的输出。直接改写它们不会产生地点待办，完整解析则会覆盖写入。
  // 只跳过产生它们的步骤。地点列表、相册条件、常用地点等读取仍逐列比对。
  if (['locationName', 'country', 'city', 'placeOriginalName', 'favoritePlaceId'].includes(column)) return
  db.exec('SAVEPOINT reference')
  assignPlaceGroups()
  resolvePhotos()
  const expected = state()
  db.exec('ROLLBACK TO reference; RELEASE reference')
  settlePlaces()
  assert.deepEqual(state(), expected, column)
}

test('逐项改变输入，复用结果与新连接从头计算一致', async () => {
  const db = getDB()
  // table_info 只列可写列。虚拟列通过各自的输入列改变。主键用未占用编号，日期、JSON 和路径用合法样例。
  const samples: Record<string, string | number> = {
    id: 'moved',
    dateTaken: '2019-02-03T10:00:00',
    tzOffset: '+08:00',
    lastModified: '2026-01-01',
    storageKey: root + '/new.jpg',
    scanRoot: root + '/other',
    exif: '{"Orientation":6}',
    userTags: '["标签"]',
    tags: '[]',
    mimeType: 'image/png',
    latitude: 3,
    longitude: 4,
    manualLat: 5,
    manualLng: 6,
    placeGroupId: 99999,
    seqKind: 'burst',
  }
  const changes = new Map<string, () => void>()
  for (const { name, type } of db.pragma('table_info(photos)') as { name: string; type: string }[]) {
    changes.set(name, () => {
      const column = '"' + name.replaceAll('"', '""') + '"'
      const old = getDB().prepare(`SELECT ${column} FROM photos WHERE id='a'`).pluck().get()
      const value = samples[name] ?? (type === 'TEXT' ? (old === 'changed' ? 'other' : 'changed') : old === 1 ? 0 : 1)
      const sql = `UPDATE photos SET ${column}=? WHERE id=? AND ${column} IS NOT ?`
      assert.equal(getDB().prepare(sql).run(value, 'a', value).changes, 1, name)
    })
  }
  const other: Record<string, string> = {
    unplaced: "UPDATE photos SET thumbnailUrl='/thumb/new' WHERE id='b'",
    trash: "INSERT INTO trash(photoId,addedAt) VALUES('a','')",
    member: "INSERT INTO album_photos(albumId,photoId,mode,addedAt) VALUES(1,'a',-1,'')",
    filter: 'UPDATE albums SET filter=NULL',
    clip: "DELETE FROM ai_results WHERE task='clip'",
    ocr: "DELETE FROM ai_results WHERE task='ocr'",
    face: 'DELETE FROM face_scans',
    person: 'DELETE FROM faces',
    clipModel: "UPDATE ai_features SET active=NULL WHERE task='clip'",
    ocrModel: "UPDATE ai_features SET active=NULL WHERE task='ocr'",
    faceModel: "UPDATE settings SET value='other' WHERE key='faceModel'",
    correction: `INSERT INTO ocr_corrections SELECT photoId,fingerprint,'${anchor}','花园' FROM ai_results WHERE task='ocr'`,
    pick: "INSERT INTO pick_sources(photoId,mainStamp) VALUES('a','stamp')",
  }
  for (const [key, sql] of Object.entries(other))
    changes.set('extra:' + key, () => {
      getDB().exec(sql)
    })
  changes.set('extra:favorite', () => createFavorite({ name: '公园', lat: 1, lng: 2, radius: 300 }))
  changes.set('extra:previewMode', () => setPreviewMode(root, 'on-demand'))
  for (const [key, change] of changes) {
    // 先让各功能都读过同一份样本，再只改一个输入。事务内有些读取主动跳过缓存，不能用回滚代替换连接。
    seed()
    await read()
    const previous = locationData('')
    change()
    const reused = await read(previous)
    await flushLibraryStorage()
    closeDB()
    // 内存结果和临时触发器随连接丢弃。排版另有磁盘副本，也要删掉才会从头计算。
    getDB().exec('PRAGMA synchronous=OFF; DELETE FROM gallery_layout')
    const fresh = await read()
    for (const field of Object.keys(fresh) as (keyof typeof fresh)[])
      assert.deepEqual(reused[field], fresh[field], key + ' → ' + field)
    checkPlaces(key)
  }
})
