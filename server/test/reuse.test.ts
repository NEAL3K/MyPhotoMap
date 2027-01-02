import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createHash } from 'node:crypto'
import { useTempHome } from './helpers'

const home = useTempHome()
after(home.cleanup)
const { prepareDB, getDB, closeDB, currentDatabaseId, setSetting } = await import('../src/db')
const { assignPlaceGroups, resolvePhotos, settlePlaces } = await import('../src/services/places')
const { listLibraries, listLibraryMaintSummary } = await import('../src/services/libraries')
const { pictureSource } = await import('../src/services/comparePictures')
const { keyOf } = await import('../src/services/librarySettings')
const { locationData } = await import('../src/services/locationData')
const { ApiError } = await import('../src/utils/apiError')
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
    db.exec(`DELETE FROM face_marks; DELETE FROM photos; DELETE FROM place_groups; DELETE FROM favorite_places;
 DELETE FROM trash; DELETE FROM albums; DELETE FROM people; DELETE FROM faces;
 DELETE FROM face_scans; DELETE FROM ai_results; DELETE FROM ocr_corrections;
 DELETE FROM place_pending; DELETE FROM place_pending_groups; DELETE FROM compare_runs; DELETE FROM auto_covers;
 INSERT INTO favorite_places(id,name,lat,lng,radius,createdAt,updatedAt) VALUES(1,'远处',10,20,300,'','');
 INSERT INTO albums(id,name,filter,createdAt,updatedAt) VALUES(1,'测试','{"dateFrom":"2020-01-01"}','','');
 INSERT INTO people(id,name,rootId,createdAt) VALUES(1,'人物',1,'');
 INSERT INTO faces(photoId,model,x,y,w,h,score,personId,embedding) VALUES('a','face',0,0,1,1,1,1,x'00');`)
    setSetting('faceModel', 'face')
    setPreviewMode(root, 'off')
    const add =
      db.prepare(`INSERT INTO photos(id,scanRoot,storageKey,dateTaken,width,height,thumbnailUrl,latitude,longitude,
        fileSize,lastModified,mimeType,tzOffset,bodySerial,exif,aspectRatio,previewKey,previewSize)
      VALUES(?,?,?,?,6000,4000,?,?,?,10,'2025-01-01','image/jpeg',?,?,'{"Make":"M","Model":"Camera"}',1.5,'preview',10)`)
    // 每对一张有 GPS、一张未标地点。分天使推荐互不干扰，时区不同可区分同机身与跨机身。
    for (const [i, id] of [...'abcdefghij'].entries()) {
      const gps = i % 2 === 0
      add.run(
        id,
        root,
        root + '/' + id + '.jpg',
        '2025-01-0' + (1 + Math.floor(i / 2)) + 'T12:00:00',
        '/thumb/' + id,
        gps ? 1 : null,
        gps ? 2 : null,
        gps ? '+08:00' : '+09:00',
        i < 2 ? 'body' : null,
      )
    }
    db.exec(`UPDATE photos SET portfolioPick=1,dateTaken='2018-01-01T12:00:00' WHERE id='j';
      UPDATE photos SET portfolioPick=1 WHERE id='a';
      UPDATE photos SET manualLat=1,manualLng=2,manualName='手填' WHERE id='g'`)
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
    db.prepare("INSERT INTO library_covers VALUES(?,0,'a')").run(keyOf(root))
    const checked = [...'abcd'].map((id) => ({
      id,
      path: root + '/' + id + '.jpg',
      root,
      version: JSON.stringify([root + '/' + id + '.jpg', 10, '2025-01-01']),
      digest: id === 'b' ? 'a' : id,
    }))
    const files = Object.fromEntries(checked.map((row) => [row.id, { ...row, aliases: [] }]))
    const exact = [['a', 'b']],
      similar = [['c', 'd']],
      model = pictureSource()!.key
    const save = db.prepare('INSERT INTO compare_runs(mode,data) VALUES(?,?)')
    save.run('library-index-v1', JSON.stringify({ checked, exact, graph: { model, nodes: {} } }))
    save.run('library-v1', JSON.stringify({ files, exact, similar, model, unchecked: [] }))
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
    ).catch((error) => {
      if (error instanceof ApiError && error.status === 404) return { status: 404 }
      throw error
    }),
    places: await readPage({ kind: 'places', names: true }, signal),
    years: await readPage({ kind: 'years', years: '2025,2024' }, signal),
    facets: await readPage({ kind: 'facets', filter: {} }, signal),
    favorites: listFavorites(),
    people: listPeople(),
    clip,
    ranked: ranked && { ...ranked, key: undefined },
    ocr: await galleryText({ query: '公园' }),
    compare: librarySnapshot(),
    unplaced: unplacedSummary([]),
    libraries: await listLibraries(false),
    // 维护汇总按根目录取用，内部 Map 的插入顺序不影响结果。
    maintenance: listLibraryMaintSummary(false).sort((a, b) => String(a.root).localeCompare(String(b.root))),
    images: countByRoot('clip', loadFeature('clip').active),
    text: countByRoot('ocr', loadFeature('ocr').active),
    faces: faceCounts(),
  }
}

const outputs = ['locationName', 'country', 'city', 'placeOriginalName', 'favoritePlaceId']
function checkPlaces(column: string) {
  const db = getDB()
  const state = () => [
    db.prepare('SELECT * FROM place_groups ORDER BY id').all(),
    db.prepare('SELECT * FROM photos ORDER BY id').all(),
  ]
  // 这五列是 resolvePhotos 的输出。直接改写它们不会产生地点待办，完整解析则会覆盖写入。
  // 只跳过产生它们的步骤。地点列表、相册条件、常用地点等读取仍逐列比对。
  if (outputs.includes(column)) return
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
  const samples: Record<string, [string | number, string | number]> = {
    dateTaken: ['2024-03-01T12:00:00', '2017-02-03T10:00:00'],
    tzOffset: ['+08:00', '+07:00'],
    lastModified: ['2025-01-01', '2026-01-01'],
    scanRoot: [root, root + '/other'],
    exif: ['{"Make":"M","Model":"Camera"}', '{"Model":"Other","Orientation":6}'],
    userTags: ['["甲"]', '["乙"]'],
    tags: ['[]', '["乙"]'],
    mimeType: ['image/jpeg', 'image/heic'],
    latitude: [1, 3],
    longitude: [2, 4],
    manualLat: [1, 5],
    manualLng: [2, 6],
    seqKind: ['burst', 'bracket'],
    portfolioPick: [-1, 1],
    placeNameMode: ['auto', 'group'],
    previewSize: [10, 20],
    width: [6000, 50],
    height: [4000, 60],
    fileSize: [10, 20],
  }
  const changes = new Map<string, () => void>()
  const setup = new Map<string, () => void>()
  type Column = { name: string; type: string; notnull: number; pk: number }
  for (const { name, type, notnull, pk } of db.pragma('table_info(photos)') as Column[]) {
    const column = '"' + name.replaceAll('"', '""') + '"'
    const nullable = !notnull && !pk
    const [first, second] = samples[name] ?? (type === 'TEXT' ? ['before', 'after'] : [0, 1])
    function write(before: boolean) {
      const d = getDB()
      const update = d.prepare(`UPDATE photos SET ${column}=? WHERE id=?`)
      // a/b 改成另一个值，c/d 和 g/h 从空变有值，e/f 从有值变空。数量不对称，避免汇总相抵。
      for (const [i, id] of [...'abcdefgh'].entries()) {
        let value: string | number | null = before ? first : second
        if (nullable && (before ? i === 2 || i === 3 || i >= 6 : i === 4 || i === 5)) value = null
        if (name === 'bodySerial' && i === 1) value = before ? 'body' : 'changed'
        if (name === 'bodySerial' && i === 0) value = before ? 'body' : 'other'
        if (name === 'exif' && i === 1 && !before) value = '{"Model":"Third"}'
        if (name === 'tzOffset' && i === 1) value = before ? '+09:00' : '+06:00'
        if (name === 'id') {
          if (before) continue
          value = 'new-' + id
        }
        if (name === 'storageKey' && value !== null) value = root + '/' + value + '-' + id + '.jpg'
        if (name === 'placeGroupId' && value !== null)
          value = before ? (d.prepare('SELECT id FROM place_groups LIMIT 1').pluck().get() as number) : 99999
        assert.equal(update.run(value, id).changes, 1, name)
      }
    }
    setup.set(name, () => {
      // 坐标另一半已有值，单改一列也能使整对坐标生效或失效。
      const paired: Record<string, string> = {
        latitude: 'longitude=2',
        longitude: 'latitude=1',
        manualLat: 'manualLng=2',
        manualLng: 'manualLat=1',
      }
      if (name === 'placeNameMode') getDB().exec("UPDATE place_groups SET overrideName='组名'")
      if (name === 'tzOffset') getDB().exec("UPDATE photos SET bodySerial='different' WHERE id='b'")
      if (name === 'exif') getDB().exec("UPDATE photos SET bodySerial=NULL WHERE id='b'")
      if (paired[name]) getDB().exec('UPDATE photos SET ' + paired[name])
      getDB().transaction(() => write(true))()
      if (!outputs.includes(name) && name !== 'placeGroupId') settlePlaces()
      // 旧编号已有待办，改号后必须按新编号继续整理。
      if (name === 'id') getDB().exec("UPDATE photos SET placeOverride='待整理' WHERE id='a'")
      // 准备一个坐标相同的目标组。改组后须更新两组统计，不能靠分组时再次写入组号补登记。
      if (name === 'placeGroupId')
        getDB()
          .exec(`DELETE FROM place_groups WHERE id NOT IN (SELECT placeGroupId FROM photos WHERE placeGroupId IS NOT NULL);
        INSERT INTO place_groups(id,lat,lng,anchorLat,anchorLng) VALUES(99999,1,2,1,2);
        DELETE FROM place_pending; DELETE FROM place_pending_groups`)
    })
    changes.set(name, () => {
      getDB().transaction(() => write(false))()
    })
  }
  const other: Record<string, string> = {
    rowid: "UPDATE photos SET rowid=100 WHERE id='a'",
    autoCover: "UPDATE auto_covers SET photoId='b' WHERE kind='library' AND slot=1",
    favoriteName: "UPDATE favorite_places SET name='改名' WHERE id=2",
    moveTrash: "UPDATE trash SET photoId='i' WHERE photoId='a'",
    moveAi: "UPDATE ai_results SET photoId='j' WHERE photoId='a'",
    moveFace: "UPDATE face_scans SET photoId='j' WHERE photoId='a'",
    aiTask: "UPDATE ai_results SET task='ocr' WHERE task='clip'",
    aiModel: "UPDATE ai_results SET model='other'",
    aiError: "UPDATE ai_results SET error='failed'",
    scanModel: "UPDATE face_scans SET model='other'",
    scanError: "UPDATE face_scans SET error='failed'",
    scanVersion: "UPDATE face_scans SET fingerprint='old'",
    manual: "UPDATE photos SET manualLat=5,manualLng=6 WHERE id='b'",
    gps: "UPDATE photos SET latitude=3,longitude=4 WHERE id='b'",
    ungroup: 'UPDATE photos SET placeGroupId=NULL WHERE placeGroupId IS NOT NULL',
    groupDelete: 'DELETE FROM place_groups',
    groupAdd: 'INSERT INTO place_groups(lat,lng,anchorLat,anchorLng) VALUES(5,6,5,6)',
    groupCity: "UPDATE place_groups SET city='新城'",
    groupCountry: "UPDATE place_groups SET country='新国家'",
    groupOverride: "UPDATE place_groups SET overrideName='组名'",
    group: "UPDATE place_groups SET autoName='新地名'",
    compareMode: "UPDATE compare_runs SET mode='old' WHERE mode='library-index-v1'",
    personName: "UPDATE people SET name='新名字'",
    mark: "INSERT INTO face_marks(photoId,personId) VALUES('b',1)",
    add: "INSERT INTO photos(id,latitude,longitude) VALUES('added',3,4)",
    remove: "DELETE FROM photos WHERE id='a'",
    unplaced: "UPDATE photos SET thumbnailUrl='/thumb/new' WHERE id='b'",
    trash: "INSERT INTO trash(photoId,addedAt) VALUES('a','')",
    member: "INSERT INTO album_photos(albumId,photoId,mode,addedAt) VALUES(1,'a',-1,'')",
    filter: 'UPDATE albums SET filter=NULL',
    deleteAlbum: 'DELETE FROM albums',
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
  changes.set('extra:cover', () => getDB().prepare("INSERT INTO library_covers VALUES(?,1,'b')").run(keyOf(root)))
  changes.set('extra:favorite', () => createFavorite({ name: '公园', lat: 1, lng: 2, radius: 300 }))
  changes.set('extra:previewMode', () => setPreviewMode(root, 'on-demand'))
  for (const [key, change] of changes) {
    // 先让各功能都读过同一份样本，再只改一个输入。事务内有些读取主动跳过缓存，不能用回滚代替换连接。
    seed()
    setup.get(key)?.()
    if (key === 'extra:moveTrash') getDB().exec("INSERT INTO trash(photoId,addedAt) VALUES('a','')")
    if (key === 'extra:moveAi' || key === 'extra:moveFace')
      getDB()
        .prepare("UPDATE photos SET scanRoot=? WHERE id='j'")
        .run(root + '/other')
    if (key === 'extra:favoriteName') createFavorite({ id: 2, name: '近处', lat: 1, lng: 2, radius: 300 })
    if (key === 'extra:previewMode')
      getDB().exec(`UPDATE photos SET dateTaken='2024-01-01T12:00:00',portfolioPick=NULL WHERE id IN ('a','b');
       UPDATE photos SET width=1200,height=800 WHERE id='a'; UPDATE photos SET exif=NULL WHERE id='b'`)
    if (key === 'extra:autoCover')
      getDB().prepare("INSERT INTO auto_covers VALUES('library',?,1,0,'c')").run(keyOf(root))
    if (key === 'extra:cover') getDB().exec('DELETE FROM library_covers')
    // 首次读取会补写自动封面，第二次才会消费这次写入留下的刷新标记。
    await read()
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
    // 单独改常用地点名称只核对读取。实际编辑由 favoritePlaces.change 写回地名，不走地点待办。
    if (key !== 'extra:favoriteName') checkPlaces(key)
    // 测试直接换掉比较索引，不走发布入口更新内存映射。下一轮重新建样本前丢弃这份映射。
    if (key === 'extra:compareMode') {
      closeDB()
      getDB().pragma('synchronous=OFF')
    }
  }
})
