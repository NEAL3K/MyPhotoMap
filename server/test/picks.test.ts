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
const { pickColumns, pickVersion, pickStatus, previewPicks, putPicks, pickScanFilter } = await import('../src/services/picks')
const { pickStamp, safePickPath, windowsLinks } = await import('../src/services/pickWindows')
const { scanOnce } = await import('../src/services/scan')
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
test('拒绝不安全路径', () => {
  for (const p of ['//host/photos/x.jpg','C:/x/../a.jpg','C:/picked/a.jpg','C:/Picked/1.arw','C:/aux.jpg',
    'C:/x./a.jpg','C:/x /a.jpg','C:/a.jpg:extra','C:/a?.jpg']) assert(!safePickPath(p),p)
})
test('中止后不启动文件操作，拒绝无效输入', async () => {
  const stop = new AbortController()
  stop.abort()
  await assert.rejects(windowsLinks([], true, () => assert.fail(), stop.signal), { name: 'AbortError' })
  await assert.rejects(windowsLinks([{ source: '../bad', stamp: 'x' }], true, () => assert.fail()))
  assert.throws(() => previewPicks({ photos: [], mode: 'both' }))
  assert.throws(() => previewPicks({ photos: [{}], mode: 'other' }))
})

test('只在同一卷的文件号也一致时认作同一文件，收到中止后不再发送下一项', { skip: process.platform !== 'win32' }, async () => {
  const source = file('abort/a.JPG')
  make('abort/a.JPG')
  make('abort/b.JPG')
  const stamp = pickStamp(fs.statSync(source, { bigint: true }))
  const stop = new AbortController()
  const seen: string[] = []
  await assert.rejects(windowsLinks([
    { source, stamp: stamp.replace(/^[0-9]+/, '0') },
    { source, stamp: stamp.replace(/:[0-9]+:/, ':0:') },
    { source: file('abort/missing.JPG'), stamp },
    { source, stamp },
    { source: file('abort/b.JPG'), stamp: pickStamp(fs.statSync(file('abort/b.JPG'), { bigint: true })) },
  ], true, (i, s) => {
    seen.push(s)
    if (i === 3) stop.abort()
  }, stop.signal))
  assert.deepEqual(seen, ['changed', 'changed', 'changed', 'new'])
  assert.deepEqual(fs.readdirSync(file('abort/picked')), ['a.JPG'])
  assert.deepEqual(fs.readFileSync(source), image)
})

test('只放入选择的文件，重扫、重启和冲突后不覆盖、不改选、不吞掉已有照片', { skip: process.platform !== 'win32' }, async () => {
  prepareDB()
  for (const p of ['A/1.JPG','A/1.ARW','A/2.JPG','A/2.ARW','B/1.JPG','B/1.ARW','B/3.JPG','B/4.ARW',
    'C/1.JPG','A/Picked/mine.JPG','D/1.JPG','D/1.ARW','D/picked/1.arw','E/2.JPG','F/3.JPG']) make(p)
  const prior = file('E/picked/2.JPG')
  fs.mkdirSync(path.dirname(prior))
  fs.linkSync(file('E/2.JPG'),prior)
  fs.utimesSync(file('C/1.JPG'), 1700000000, 1700000000.0008)
  const scanned = await scanOnce(lib, undefined, 2)
  assert.equal(scanned.errors,0)
  assert.equal(rows().find(r => r.storageKey === file('C/1.JPG'))!.lastModified, fs.statSync(file('C/1.JPG')).mtime.toISOString())
  const before = rows().map(p=>p.id).sort()
  const request = choose('A/1.JPG','A/2.JPG','B/1.JPG','B/3.JPG','B/4.ARW')
  assert.throws(()=>previewPicks({ ...request, photos: [] }))
  assert.throws(()=>previewPicks({ ...request, path:'unknown' }))
  assert.throws(()=>previewPicks({ ...request, photos:[request.photos[0],request.photos[0]] }))
  assert.throws(()=>previewPicks({ ...request, photos:[{...request.photos[0],version:'old'}] }))
  // 仅在隔离库中改变归属，验证旧页面、越界原片和垃圾桶中的照片都不能写入。
  const c = choose('C/1.JPG')
  const cid = c.photos[0].id
  const root = rows().find(r=>r.id===cid)!.scanRoot
  const setRoot = getDB().prepare('UPDATE photos SET scanRoot=? WHERE id=?')
  setRoot.run(file('A'),cid)
  await assert.rejects(putPicks(c),/已变化/)
  assert.equal(previewPicks(choose('C/1.JPG')).files.length,0)
  setRoot.run(root,cid)
  const stale = getDB().prepare('DELETE FROM pick_sources WHERE photoId=?')
  stale.run(cid)
  const oldScan = previewPicks(choose('C/1.JPG'))
  assert.equal(oldScan.files.length,0)
  assert.match(oldScan.problems[0].reason,/重新扫描/)
  getDB().prepare('INSERT INTO trash(photoId,addedAt) VALUES(?,?)').run(cid,new Date().toISOString())
  await assert.rejects(putPicks(choose('C/1.JPG')),/已变化/)
  assert(!fs.existsSync(file('C/picked')))
  assert.equal(previewPicks(choose('A/Picked/mine.JPG')).files.length,0)
  for (const [mode,n,count] of [['raw',5,4],['jpeg',5,1],['both',8,4]] as const) {
    const {files} = previewPicks({ ...request, mode })
    assert.equal(files.length,n)
    assert.equal(files.filter(f=>f.kind==='RAW').length,count)
  }
  assert.deepEqual(await putPicks(request),{added:5,existing:0,problems:[]})
  assert.deepEqual(await putPicks(request),{added:0,existing:5,problems:[]})
  assert.deepEqual(await putPicks({...request,mode:'jpeg'}),{added:3,existing:2,problems:[]})
  assert.deepEqual(await putPicks({...request,mode:'both'}),{added:0,existing:8,problems:[]})
  for (const {name} of previewPicks({...request,mode:'both'}).files) {
    const dest = name.replace('/','/picked/')
    const s = fs.statSync(file(name),{bigint:true})
    assert.equal(s.nlink,2n)
    assert.equal(pickStamp(s),pickStamp(fs.statSync(file(dest),{bigint:true})))
    assert.deepEqual(fs.readFileSync(file(name)), name.endsWith('.ARW') ? raw : image)
  }
  assert(!fs.existsSync(file('C/picked')))
  const conflict = await putPicks(choose('D/1.JPG'))
  assert.match(conflict.problems[0].reason,/同名/)
  assert(!fs.existsSync(file('D/picked/1.JPG')))
  const partial = await putPicks(choose('D/1.JPG','B/1.JPG'))
  assert.equal(partial.problems.length,1)
  assert.equal(partial.existing,1)
  assert.equal(partial.added,0)
  assert.equal((await putPicks(choose('E/2.JPG'))).existing,1)
  // 即使登记改成自产，已经收录的用户照片也必须可见。
  getDB().prepare('UPDATE pick_links SET managed=1 WHERE source=?').run(file('E/2.JPG'))
  assert.equal((await pickScanFilter([prior])).skip.size,0)
  fs.mkdirSync(file('unused'))
  fs.symlinkSync(file('unused'),file('F/picked'),'junction')
  assert.equal((await putPicks(choose('F/3.JPG'))).problems.length,1)
  assert.deepEqual(fs.readdirSync(file('unused')),[])
  const f = file('C/1.JPG')
  await windowsLinks([{source:f,stamp:'1:2:3:4'}],true,(_,s)=>assert.equal(s,'changed'))
  assert(!fs.existsSync(file('C/picked')))
  closeDB()
  prepareDB()
  assert.equal((await pickStatus()).length,9)
  const again = await scanOnce(lib,undefined,2)
  assert.deepEqual([again.added,again.moved,again.cleaned,again.errors],[0,0,0,0])
  assert.deepEqual(rows().map(p=>p.id).sort(),before)
  const third = await scanOnce(lib,undefined,2)
  assert.deepEqual([third.added,third.moved,third.cleaned,third.errors],[0,0,0,0])
  assert.deepEqual(rows().map(p=>p.id).sort(),before)
  // 模拟原片身份变化，只改测试库中的登记，完全不改磁盘原片。
  getDB().prepare('UPDATE pick_links SET identity=? WHERE source=?').run('1:2',file('B/4.ARW'))
  assert.equal((await pickStatus()).length,8)
  const orphan=file('B/picked/4.ARW')
  const scan = await pickScanFilter([orphan])
  assert(!scan.skip.has(orphan) && scan.noMove.has(orphan))
  // 模拟扫描后源路径失效和换上另一份同名文件，不移动或改写样片。
  const missing = file('gone/4.ARW'), leftover = file('gone/picked/4.ARW')
  fs.mkdirSync(path.dirname(leftover), { recursive: true })
  fs.linkSync(orphan,leftover)
  const id = choose('B/4.ARW').photos[0].id
  getDB().prepare('UPDATE photos SET storageKey=? WHERE id=?').run(missing,id)
  getDB().prepare('UPDATE pick_links SET source=?,identity=? WHERE source=?')
    .run(missing,pickStamp(fs.statSync(orphan,{bigint:true})).split(':',2).join(':'),file('B/4.ARW'))
  for (const exists of [false,true]) {
    if (exists) make('gone/4.ARW')
    const protectedLink = await pickScanFilter([leftover])
    assert(!protectedLink.skip.has(leftover) && protectedLink.noMove.has(leftover))
    assert(!(await pickStatus()).some(p => p.id === id))
    assert.match((await putPicks(choose('gone/4.ARW'))).problems[0].reason,/已变化/)
  }
  const originalSystemRoot = process.env.SystemRoot!
  try {
    process.env.SystemRoot = path.join(home.dir,'unavailable')
    await assert.rejects(putPicks(choose('A/1.JPG')),/未能核实放入结果/)
  } finally { process.env.SystemRoot = originalSystemRoot }
})
