import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import sharp from 'sharp'
import { rawBytes } from './rawFixture'
import { useTempHome } from './helpers'

const home = useTempHome()
const lib = path.join(home.dir, 'sample')
process.env.PHOTOMAP_HOME = path.join(home.dir, 'runtime')
process.env.PHOTOMAP_DATA_DIR = path.join(home.dir, 'data')
process.env.PHOTOS_BASE_PATH = lib
for (const k of ['THUMBS_BASE_PATH','MINI_THUMBS_BASE_PATH','PREVIEWS_BASE_PATH','SCREEN_PREVIEWS_BASE_PATH']) delete process.env[k]
const { prepareDB, getDB, closeDB } = await import('../src/db')
const { pickColumns, pickVersion, pickFolder, pickFolderInfo, pickDetails, verifiedPickTarget, pickStatus, planPicks, putPicks, pickScanFilter, setPickFolder } = await import('../src/services/picks')
const { pickStamp, safePickPath, windowsLinks } = await import('../src/services/pickWindows')
const { scanOnce } = await import('../src/services/scan')
const { applyRelocate } = await import('../src/services/libraryRelocate')
const { exiftool } = await import('exiftool-vendored')
after(async () => { await exiftool.end(); await home.cleanup() })

const image = await sharp({ create: { width: 90, height: 60, channels: 3, background: '#f89866' } }).jpeg().toBuffer()
const raw = rawBytes({ embedded: image })
const file = (p: string) => path.join(lib,p).replaceAll('\\','/')
function make(p: string) {
  fs.mkdirSync(path.dirname(file(p)), { recursive: true })
  fs.writeFileSync(file(p), /\.arw$/i.test(p) ? raw : image, { flag: 'wx' })
}
function rows() {
  return getDB().prepare('SELECT ' + pickColumns).all() as Parameters<typeof pickVersion>[0][]
}
function choose(...names: string[]) {
  const photos = names.map(n => {
    const p = rows().find(r => r.storageKey === file(n))!
    return { id: p.id, version: pickVersion(p) }
  })
  return { mode: 'raw', photos }
}
// 原图旁的去向
const beside = (p: string) => file(p).replace(/[^/]+$/, 'MyPhotoMap_picked/$&')
test('选片夹的格式看已核实的文件，不受当前偏好影响；画廊按照片去重', async () => {
  const { pickDetails, pickMode, pickFormat, picked, pickedLabel } = await import('../../web/src/composables/picks')
  const item = { id: 'one', key: 'a', raw: '001.ARW' }
  const other = { id: 'one', key: 'b', jpg: '001.JPG' }
  pickMode.value = 'jpeg'
  pickDetails.value = { hasRecords: true, groups: [{ folder: 'A', items: [item] }] }
  assert.equal(pickFormat(item), 'RAW')
  assert.match(pickedLabel('one'), /· RAW$/)
  pickMode.value = 'raw'
  pickDetails.value = { hasRecords: true, groups: [...pickDetails.value.groups, { folder: 'B', items: [other] }] }
  assert.equal(pickFormat(other), 'JPG')
  assert.equal(picked.value.size, 1)
  assert.match(pickedLabel('one'), /· JPG \+ RAW$/)
  pickDetails.value = { hasRecords: true, groups: [] }
  assert.equal(picked.value.size, 0)
})

test('拒绝不安全路径', () => {
  for (const p of ['//host/photos/x.jpg','C:/x/../a.jpg','C:/','c:/a.jpg','C:/aux.jpg',
    'C:/x./a.jpg','C:/x /a.jpg','C:/a.jpg:extra','C:/a?.jpg']) assert(!safePickPath(p),p)
})
test('中止后不启动文件操作，拒绝无效输入', async () => {
  const stop = new AbortController()
  stop.abort()
  await assert.rejects(windowsLinks([], true, () => assert.fail(), stop.signal), { name: 'AbortError' })
  await assert.rejects(windowsLinks([{ source: '../bad', target: '../bad', stamp: 'x' }], true, () => assert.fail()))
  // 去向换盘、改名都不接受
  for (const target of ['D:/a/1.jpg', 'C:/b/2.jpg'])
    await assert.rejects(windowsLinks([{ source: 'C:/a/1.jpg', target, stamp: '1' }], true, () => assert.fail()))
  assert.throws(() => planPicks({ photos: [], mode: 'both' }))
  assert.throws(() => planPicks({ photos: [{}], mode: 'other' }))
})

test('只在同一卷的文件号也一致时认作同一文件，收到中止后不再发送下一项', { skip: process.platform !== 'win32' }, async () => {
  const source = file('abort/a.JPG')
  make('abort/a.JPG')
  make('abort/b.JPG')
  const stamp = pickStamp(fs.statSync(source, { bigint: true }))
  const target = beside('abort/a.JPG'), keep = file('abort').split('/').length - 1
  const stop = new AbortController()
  const seen: string[] = []
  await assert.rejects(windowsLinks([
    { source, target, keep, stamp: stamp.replace(/^[0-9]+/, '0') },
    { source, target, keep, stamp: stamp.replace(/:[0-9]+:/, ':0:') },
    { source: file('abort/missing.JPG'), target: beside('abort/missing.JPG'), keep, stamp },
    { source, target, keep, stamp },
    { source: file('abort/b.JPG'), target: beside('abort/b.JPG'), keep, stamp: pickStamp(fs.statSync(file('abort/b.JPG'), { bigint: true })) },
  ], true, (i, s) => {
    seen.push(s)
    if (i === 3) stop.abort()
  }, stop.signal))
  assert.deepEqual(seen, ['changed', 'changed', 'changed', 'new'])
  assert.deepEqual(fs.readdirSync(file('abort/MyPhotoMap_picked')), ['a.JPG'])
  assert.deepEqual(fs.readFileSync(source), image)
})

test('只放入选择的文件，重扫、重启和冲突后不覆盖、不改选、不吞掉已有照片', { skip: process.platform !== 'win32' }, async () => {
  prepareDB()
  for (const p of ['A/1.JPG','A/1.ARW','A/2.JPG','A/2.ARW','B/1.JPG','B/1.ARW','B/3.JPG','B/4.ARW',
    'C/1.JPG','A/Picked/mine.JPG','D/1.JPG','D/1.ARW','D/MyPhotoMap_picked/1.arw','E/2.JPG','F/3.JPG']) make(p)
  const prior = file('E/MyPhotoMap_picked/2.JPG')
  fs.mkdirSync(path.dirname(prior))
  fs.linkSync(file('E/2.JPG'),prior)
  fs.utimesSync(file('C/1.JPG'), 1700000000, 1700000000.0008)
  const scanned = await scanOnce(lib, undefined, 2)
  assert.equal(scanned.errors,0)
  assert.equal(rows().find(r => r.storageKey === file('C/1.JPG'))!.lastModified, fs.statSync(file('C/1.JPG')).mtime.toISOString())
  const before = rows().map(p=>p.id).sort()
  const request = choose('A/1.JPG','A/2.JPG','B/1.JPG','B/3.JPG','B/4.ARW')
  assert.throws(()=>planPicks({ ...request, photos: [] }))
  assert.throws(()=>planPicks({ ...request, path:'unknown' }))
  assert.throws(()=>planPicks({ ...request, photos:[request.photos[0],request.photos[0]] }))
  assert.throws(()=>planPicks({ ...request, photos:[{...request.photos[0],version:'old'}] }))
  // 仅在隔离库中改变归属，验证旧页面、越界原片和垃圾桶中的照片都不能写入。
  const c = choose('C/1.JPG')
  const cid = c.photos[0].id
  const root = rows().find(r=>r.id===cid)!.scanRoot
  const setRoot = getDB().prepare('UPDATE photos SET scanRoot=? WHERE id=?')
  setRoot.run(file('A'),cid)
  await assert.rejects(putPicks(c),/已变化/)
  assert.equal(planPicks(choose('C/1.JPG')).files.length,0)
  setRoot.run(root,cid)
  const stale = getDB().prepare('DELETE FROM pick_sources WHERE photoId=?')
  stale.run(cid)
  const oldScan = planPicks(choose('C/1.JPG'))
  assert.equal(oldScan.files.length,0)
  assert.match(oldScan.problems[0].reason,/重新扫描/)
  getDB().prepare('INSERT INTO trash(photoId,addedAt) VALUES(?,?)').run(cid,new Date().toISOString())
  assert.match((await putPicks(choose('C/1.JPG'))).problems[0].reason,/垃圾桶/)
  assert(!fs.existsSync(file('C/MyPhotoMap_picked')))
  assert.match(planPicks(choose('A/Picked/mine.JPG')).problems[0].reason,/选片夹/)
  for (const [mode,n,count] of [['raw',5,4],['jpeg',5,1],['both',8,4]] as const) {
    const {files} = planPicks({ ...request, mode })
    assert.equal(files.length,n)
    assert.equal(files.filter(f=>f.source.endsWith('.ARW')).length,count)
  }
  assert.deepEqual(await putPicks(request),{added:5,existing:0,problems:[]})
  assert.deepEqual(await putPicks(request),{added:0,existing:5,problems:[]})
  assert.deepEqual(await putPicks({...request,mode:'jpeg'}),{added:3,existing:2,problems:[]})
  assert.deepEqual(await putPicks({...request,mode:'both'}),{added:0,existing:8,problems:[]})
  for (const {source,target} of planPicks({...request,mode:'both'}).files) {
    const s = fs.statSync(source,{bigint:true})
    assert.equal(target,source.replace(/[^/]+$/,'MyPhotoMap_picked/$&'))
    assert.equal(s.nlink,2n)
    assert.equal(pickStamp(s),pickStamp(fs.statSync(target,{bigint:true})))
    assert.deepEqual(fs.readFileSync(source), source.endsWith('.ARW') ? raw : image)
  }
  assert(!fs.existsSync(file('C/MyPhotoMap_picked')))
  const conflict = await putPicks(choose('D/1.JPG'))
  assert.match(conflict.problems[0].reason,/同名/)
  assert(!fs.existsSync(file('D/MyPhotoMap_picked/1.JPG')))
  const partial = await putPicks(choose('D/1.JPG','B/1.JPG'))
  assert.equal(partial.problems.length,1)
  assert.equal(partial.existing,1)
  assert.equal(partial.added,0)
  assert.equal((await putPicks(choose('E/2.JPG'))).existing,1)
  // 即使登记改成自产，已经收录的用户照片也必须可见。
  getDB().prepare('UPDATE pick_links SET managed=1 WHERE source=?').run(file('E/2.JPG'))
  assert.equal((await pickScanFilter([prior])).skip.size,0)
  fs.mkdirSync(file('unused'))
  fs.symlinkSync(file('unused'),file('F/MyPhotoMap_picked'),'junction')
  assert.equal((await putPicks(choose('F/3.JPG'))).problems.length,1)
  assert.deepEqual(fs.readdirSync(file('unused')),[])
  const f = file('C/1.JPG')
  await windowsLinks([{source:f,target:beside('C/1.JPG'),stamp:'1:2:3:4'}],true,(_,s)=>assert.equal(s,'changed'))
  assert(!fs.existsSync(file('C/MyPhotoMap_picked')))
  // 在临时库中模拟早期目录，保留自建文件夹里的其他文件。
  for (const dir of ['A','B','E']) {
    const old = file(dir + '/picked')
    if (!fs.existsSync(old)) fs.mkdirSync(old)
    const current = file(dir + '/MyPhotoMap_picked')
    for (const entry of fs.readdirSync(current)) fs.renameSync(path.join(current, entry), path.join(old, entry))
  }
  getDB().prepare('UPDATE photos SET storageKey=? WHERE storageKey=?').run(file('E/picked/2.JPG'), prior)
  // 早期登记没有去向：升级后补成原图旁的 picked，标记和重扫去重照旧
  getDB().exec(`ALTER TABLE pick_links RENAME TO recent;
    CREATE TABLE pick_links (source TEXT PRIMARY KEY, identity TEXT NOT NULL, managed INTEGER NOT NULL);
    INSERT INTO pick_links SELECT source,identity,managed FROM recent; DROP TABLE recent`)
  closeDB()
  prepareDB()
  // 5 张选中的加上 E/2。两种格式都放入的只算一张
  assert.equal((await pickStatus()).length,6)
  assert.equal((await putPicks(choose('A/1.JPG'))).existing, 1)
  assert.equal(fs.readdirSync(file('A/MyPhotoMap_picked')).length, 0)
  const again = await scanOnce(lib,undefined,2)
  assert.deepEqual([again.added,again.moved,again.cleaned,again.errors],[0,0,0,0])
  assert.deepEqual(rows().map(p=>p.id).sort(),before)
  const third = await scanOnce(lib,undefined,2)
  assert.deepEqual([third.added,third.moved,third.cleaned,third.errors],[0,0,0,0])
  assert.deepEqual(rows().map(p=>p.id).sort(),before)
  // 模拟原片身份变化，只改测试库中的登记，完全不改磁盘原片。
  getDB().prepare('UPDATE pick_links SET identity=? WHERE source=?').run('1:2',file('B/4.ARW'))
  assert.equal((await pickStatus()).length,5)
  const orphan=file('B/picked/4.ARW')
  const scan = await pickScanFilter([orphan])
  assert(!scan.skip.has(orphan) && scan.noMove.has(orphan))
  // 模拟扫描后源路径失效和换上另一份同名文件，不移动或改写样片。
  const missing = file('gone/4.ARW'), leftover = file('gone/picked/4.ARW')
  fs.mkdirSync(path.dirname(leftover), { recursive: true })
  fs.linkSync(orphan,leftover)
  const id = choose('B/4.ARW').photos[0].id
  getDB().prepare('UPDATE photos SET storageKey=? WHERE id=?').run(missing,id)
  getDB().prepare('UPDATE pick_links SET source=?,target=?,identity=? WHERE source=?')
    .run(missing,leftover,pickStamp(fs.statSync(orphan,{bigint:true})).split(':',2).join(':'),file('B/4.ARW'))
  for (const exists of [false,true]) {
    if (exists) make('gone/4.ARW')
    const protectedLink = await pickScanFilter([leftover])
    assert(!protectedLink.skip.has(leftover) && protectedLink.noMove.has(leftover))
    assert(!(await pickStatus()).includes(id))
    assert.match((await putPicks(choose('gone/4.ARW'))).problems[0].reason,/已变化/)
  }
  const originalSystemRoot = process.env.SystemRoot!
  try {
    process.env.SystemRoot = path.join(home.dir,'unavailable')
    await assert.rejects(putPicks(choose('A/1.JPG')),/未能核实结果/)
  } finally { process.env.SystemRoot = originalSystemRoot }
})

test('指定同盘文件夹：按原层级分开存放，不覆盖、不越界，换位置和重扫都不影响已加入的', { skip: process.platform !== 'win32' }, async () => {
  prepareDB()
  getDB().exec('DELETE FROM pick_links; DELETE FROM photos')
  fs.rmSync(lib, { recursive: true, force: true })
  for (const p of ['A/Trip/1.JPG','B/Trip/1.JPG','B/Trip/1.ARW','A/Trip/2.JPG','A/dir/3.JPG','A/name/4.JPG','A/linked/5.JPG','selects/mine.JPG']) make(p)
  const folder = file('selects')
  const inFolder = (p: string) => `${folder}/${file(p).slice(3)}`
  await scanOnce(lib, undefined, 2)

  assert.deepEqual(await pickDetails(), { groups: [], hasRecords: false })
  // 只接受本机普通文件夹，不能是图库本身、上级、数据文件夹、经目录联接的路径
  fs.symlinkSync(folder, file('A/junction'), 'junction')
  for (const bad of [undefined, 3, '', 'selects', '//host/share/x', lib, home.dir, path.parse(lib).root, path.join(home.dir,'data'),
    path.join(home.dir,'data','x'), file('A/junction'), file('A/Trip/1.JPG'), file('none'), folder + ':x'])
    await assert.rejects(setPickFolder(bad), { status: 400 }, String(bad))
  assert.equal(pickFolder(), null)

  assert.equal((await putPicks(choose('A/Trip/1.JPG'))).added, 1)
  assert.equal(await setPickFolder(folder.toUpperCase().replaceAll('/','\\') + '\\'), folder)

  // 换了位置，以前加入的仍算；再加入时放进新位置，旧链接不动
  assert.equal((await pickStatus()).length, 1)
  const both = { ...choose('A/Trip/1.JPG','B/Trip/1.JPG'), mode: 'both' }
  assert.deepEqual(await putPicks(both), { added: 3, existing: 0, problems: [] })
  assert.deepEqual(await putPicks(both), { added: 0, existing: 3, problems: [] })
  assert(fs.existsSync(beside('A/Trip/1.JPG')) && !fs.existsSync(file('B/Trip/MyPhotoMap_picked')))
  for (const p of ['A/Trip/1.JPG','B/Trip/1.JPG','B/Trip/1.ARW'])
    assert.equal(fs.statSync(file(p)).ino, fs.statSync(inFolder(p)).ino, p)
  assert.equal((await pickStatus()).length, 2)

  // 两个来源同名，同一张分别在原图旁和指定位置，两种格式只占一格。
  const { groups } = await pickDetails()
  assert.equal(groups.length, 3)
  const entries = groups.flatMap(g => g.items)
  assert.equal(entries.length, 3)
  const pair = groups.find(g => g.folder === path.posix.dirname(inFolder('B/Trip/1.JPG')))!.items[0]
  assert.equal(pair.id, both.photos[1].id)
  assert.deepEqual([pair.jpg, pair.raw], ['1.JPG', '1.ARW'])
  assert.equal(entries.filter(e => e.id === both.photos[0].id && e.jpg && !e.raw).length, 2)
  const { id, key } = pair
  const selected = await verifiedPickTarget({ id, key })
  assert.equal(selected, inFolder('B/Trip/1.ARW'))
  await assert.rejects(verifiedPickTarget({ id: both.photos[0].id, key }), { status: 409 })
  await assert.rejects(verifiedPickTarget({ id, key, ...{ path: selected } }), { status: 400 })
  await assert.rejects(verifiedPickTarget({ id, key: selected }), { status: 400 })
  fs.renameSync(selected, selected + '.saved')
  fs.writeFileSync(selected, raw)
  await assert.rejects(verifiedPickTarget({ id, key }), { status: 409 })
  const now = (await pickDetails()).groups.flatMap(g => g.items).find(e => e.id === id)!
  assert(now.jpg && !now.raw)
  fs.rmSync(selected)
  fs.renameSync(selected + '.saved', selected)
  const { example } = pickFolderInfo()
  assert.equal(example.target, folder + '/' + example.source.slice(3))

  // 同名文件、同名文件夹、挡在路上的文件都不覆盖；去向里有目录联接时不跟过去
  fs.writeFileSync(inFolder('A/Trip/2.JPG'), 'mine')
  fs.mkdirSync(inFolder('A/dir/3.JPG'), { recursive: true })
  fs.writeFileSync(inFolder('A/name'), 'mine')
  fs.mkdirSync(file('unused'))
  fs.symlinkSync(file('unused'), inFolder('A/linked'), 'junction')
  const blocked = await putPicks(choose('A/Trip/2.JPG','A/dir/3.JPG','A/name/4.JPG','A/linked/5.JPG','selects/mine.JPG'))
  assert.equal(blocked.added + blocked.existing, 0)
  const reason = (name: string) => blocked.problems.find(p => p.name.endsWith(name))!.reason
  for (const name of ['2.JPG','3.JPG','4.JPG']) assert.match(reason(name), /同名/, name)
  assert.match(reason('5.JPG'), /无法核实/)
  assert.match(reason('mine.JPG'), /本来就在/)
  assert.equal(fs.readFileSync(inFolder('A/Trip/2.JPG'), 'utf8'), 'mine')
  assert.deepEqual(fs.readdirSync(file('unused')), [])
  fs.rmSync(inFolder('A/Trip/2.JPG'))
  fs.rmdirSync(inFolder('A/dir/3.JPG'))

  // 不在同一个磁盘：不复制，也不改放到原图旁
  const setting = getDB().prepare("UPDATE settings SET value=? WHERE key='pickFolder'")
  setting.run((folder[0] === 'C' ? 'D' : 'C') + folder.slice(1))
  assert.match((await putPicks(choose('A/Trip/2.JPG'))).problems[0].reason, /同一个磁盘/)
  assert(!fs.existsSync(beside('A/Trip/2.JPG')))
  setting.run(file('gone'))
  assert.match((await putPicks(choose('A/Trip/2.JPG'))).problems[0].reason, /找不到选片夹/)
  assert(!fs.existsSync(file('gone')))
  setting.run(folder)

  // 选片夹在图库里：自己建的链接不重复入库，用户放进去的文件照常入库
  fs.writeFileSync(`${folder}/new.JPG`, image)
  fs.writeFileSync(inFolder('A/Trip/own.JPG'), image)
  const ids = rows().map(p => p.id).sort()
  const scan = await scanOnce(lib, undefined, 2)
  assert.deepEqual([scan.added, scan.moved, scan.cleaned], [2, 0, 0])
  assert(ids.every(id => rows().some(p => p.id === id)))
  assert(rows().some(p => p.storageKey === inFolder('A/Trip/own.JPG')))
  // 移除图库后重新添加，也不把链接当成新照片
  const count = rows().length
  getDB().exec('DELETE FROM photos')
  assert.deepEqual(await pickDetails(), { groups: [], hasRecords: true })
  await scanOnce(lib, undefined, 2)
  assert.equal(rows().length, count)
  assert.equal((await pickStatus()).length, 2)

  // 图库整个搬到同一磁盘的新位置
  const moved = path.join(home.dir, 'moved').replaceAll('\\','/')
  fs.renameSync(lib, moved)
  await applyRelocate(lib, moved)
  assert.equal(pickFolder(), moved + '/selects')
  assert.equal((await pickStatus()).length, 2)
  const after = await scanOnce(moved, undefined, 2)
  assert.deepEqual([after.added, after.moved, after.cleaned], [0, 0, 0])
  const repeat = rows().filter(p => both.photos.some(q => q.id === p.id)).map(p => ({ id: p.id, version: pickVersion(p) }))
  assert.deepEqual(await putPicks({ mode: 'both', photos: repeat }), { added: 0, existing: 3, problems: [] })
  assert.equal(await setPickFolder(null), null)
})

for (const scenario of ['原图旁', '原图旁移选片', '库外移原图', '库外移选片', '库外双移先扫描', '库外双移先重选', '库内移原图', '库内移选片', '共同移动']) {
  test('保留原图与选片登记：' + scenario, { skip: process.platform !== 'win32' }, async () => {
    prepareDB()
    let db = getDB()
    db.exec('DELETE FROM pick_links; DELETE FROM photos')
    const root = file(scenario), original = root + '/trip'
    const outside = scenario.startsWith('库外')
    const beside = scenario.startsWith('原图旁')
    const moveSource = !scenario.endsWith('移选片')
    const moveTarget = scenario.endsWith('移选片')
    const folder = (outside ? home.dir.replaceAll('\\','/') + '/' + scenario : original) + '/selected'
    for (const ext of ['JPG', 'ARW']) make(scenario + '/trip/album/a.' + ext)
    if (!beside) fs.mkdirSync(folder, { recursive: true })
    await scanOnce(root, undefined, 1)
    await setPickFolder(beside ? null : folder)
    const id = rows()[0].id
    const now = new Date().toISOString()
    const album = db.prepare('INSERT INTO albums(name,coverPhotoId,createdAt,updatedAt) VALUES(?,?,?,?)').run('旅行',id,now,now).lastInsertRowid
    db.prepare('INSERT INTO album_photos(albumId,photoId,mode,addedAt) VALUES(?,?,1,?)').run(album,id,now)
    db.prepare('UPDATE photos SET portfolioPick=1,placeOverride=? WHERE id=?').run('湖畔',id)
    const add = () => putPicks({ mode: 'both', photos: [{ id, version: pickVersion(rows()[0]) }] })
    assert.equal((await add()).added, 2)
    const old = scenario === '共同移动' ? original : moveTarget ? (beside ? original + '/album/MyPhotoMap_picked' : folder) : original + '/album'
    fs.renameSync(old, old + '2')
    const next = (value: string) => value.startsWith(old + '/') || value === old ? old + '2' + value.slice(old.length) : value
    const dual = scenario.startsWith('库外双移')
    const registrations = () => db.prepare('SELECT * FROM pick_links ORDER BY source').all()
    const before = registrations()
    async function waiting() {
      assert.deepEqual(await pickDetails(), { groups: [], hasRecords: true })
      assert.deepEqual(registrations(), before)
      closeDB()
      prepareDB()
      db = getDB()
    }
    if (dual) {
      fs.renameSync(folder, folder + '2')
      if (scenario.endsWith('先重选')) {
        await setPickFolder(folder + '2')
        await waiting()
      }
    }
    const first = await scanOnce(root, undefined, 1)
    assert.deepEqual([first.moved,first.added,first.removed,first.errors], [Number(moveSource),0,0,0])
    if (outside && moveTarget) {
      assert.equal((await pickDetails()).groups.length, 0)
      assert.equal((await add()).problems.length, 2)
      await setPickFolder(next(folder))
    }
    if (dual && scenario.endsWith('先扫描')) {
      await waiting()
      await setPickFolder(folder + '2')
    }
    assert.equal(pickFolder(), beside ? null : dual ? folder + '2' : next(folder))
    if (dual) assert.equal((await pickDetails()).groups.length, 1)
    const again = await scanOnce(root, undefined, 1)
    assert.deepEqual([again.moved,again.added,again.removed,again.errors], [0,0,0,0])
    const src = next(original + '/album/a.JPG')
    assert.deepEqual(rows().map(p => [p.id,p.storageKey,p.rawKey]), [[id,src,src.replace('.JPG','.ARW')]])
    assert.ok(db.prepare(`SELECT 1 FROM albums a JOIN album_photos ap ON ap.albumId=a.id
      JOIN photos p ON ap.photoId=p.id WHERE a.id=? AND p.id=? AND a.coverPhotoId=p.id AND ap.mode=1
      AND p.portfolioPick=1 AND p.placeOverride='湖畔'`).get(album,id))
    const { groups } = await pickDetails()
    assert.equal(groups.length, 1)
    assert.deepEqual(groups[0].items.map(i => [i.id,i.jpg,i.raw]), [[id,'a.JPG','a.ARW']])
    assert.deepEqual(await add(), { added:0, existing:2, problems:[] })
    for (const [ext,bytes] of [['JPG',image],['ARW',raw]] as const) {
      const file = src.replace('JPG',ext)
      const target = groups[0].folder + '/a.' + ext
      assert.equal(fs.statSync(file).nlink, 2)
      assert.equal(fs.statSync(file,{bigint:true}).ino, fs.statSync(target,{bigint:true}).ino)
      assert.deepEqual(fs.readFileSync(file),bytes)
    }
    assert.equal(db.prepare('SELECT COUNT(*) FROM pick_links').pluck().get(),2)
  })
}

test('库外双移后等待重选时，额外硬链接或替换的目录都不能接回', { skip: process.platform !== 'win32' }, async () => {
  prepareDB()
  const db = getDB()
  db.exec('DELETE FROM pick_links; DELETE FROM photos')
  const root = file('waiting'), folder = home.dir.replaceAll('\\\\','/') + '/outside'
  make('waiting/a/extra.JPG')
  make('waiting/b/replaced.JPG')
  fs.mkdirSync(folder)
  await scanOnce(root, undefined, 1)
  await setPickFolder(folder)
  assert.equal((await putPicks(choose('waiting/a/extra.JPG','waiting/b/replaced.JPG'))).added, 2)
  const registrations = () => db.prepare('SELECT * FROM pick_links ORDER BY source').all() as { target: string }[]
  const before = registrations()
  fs.renameSync(root + '/a', root + '/a2')
  fs.renameSync(root + '/b', root + '/b2')
  fs.renameSync(folder, folder + '2')
  assert.equal((await scanOnce(root, undefined, 1)).moved, 2)
  fs.linkSync(root + '/a2/extra.JPG', folder + '2/another.JPG')
  const target = folder + '2' + before[1].target.slice(folder.length)
  const parent = path.dirname(target)
  fs.renameSync(parent, parent + '-old')
  fs.mkdirSync(parent)
  fs.renameSync(parent + '-old/replaced.JPG', target)
  await setPickFolder(folder + '2')
  await scanOnce(root, undefined, 1)
  assert.deepEqual(await pickDetails(), { groups: [], hasRecords: true })
  assert.deepEqual(registrations(), before)
})
