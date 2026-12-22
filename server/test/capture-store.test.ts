import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'

// Node 支持运行中改 process.env.TZ
const ZONES = ['Australia/Sydney', 'Asia/Shanghai', 'UTC', 'America/Los_Angeles']
process.env.TZ = 'Australia/Sydney'

const home = useTempHome()
const { getDB, prepareDB, closeDB } = await import('../src/db')
const { scanOnce } = await import('../src/services/scan')
const { exiftool } = await import('exiftool-vendored')
const sharp = (await import('sharp')).default
const { queryPhotos } = await import('../src/services/photoQuery')
const { backupBeforeUpgrade, refreshPendingCaptureTimes, UpgradeBlockedError } = await import('../src/services/captureTimeUpgrade')
const { takenMs, wallText } = await import('../src/services/days')
const { readCaptureTime } = await import('../src/services/captureTime')
const { readExifTags } = await import('../src/services/exif')
const web = await import('../../web/src/utils/localDay')

const lib = path.join(home.dir, 'lib')
const backups = () => {
  const dir = path.join(home.dir, 'data', 'backups')
  return fs.existsSync(dir) ? fs.readdirSync(dir) : []
}
const row = (title: string) =>
  getDB().prepare('SELECT * FROM photos WHERE title = ?').get(title) as Record<string, any>
const timeOf = (title: string) => {
  const r = row(title)
  return [r.dateTaken, r.tzOffset, r.tzInferred]
}

async function photo(name: string, tags: Record<string, unknown> = {}) {
  const file = path.join(lib, `${name}.jpg`)
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#468' } }).jpeg().toFile(file)
  if (Object.keys(tags).length) await exiftool.write(file, tags as any, ['-overwrite_original'])
  return file
}

// 北京天安门：没写时区时，ExifTool 按坐标推断为 +08:00
const GPS = { GPSLatitude: 39.91, GPSLongitude: 116.40, GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' }

describe('拍摄时间存钟点', () => {
  before(async () => {
    fs.mkdirSync(lib, { recursive: true })
    prepareDB()
    await photo('inferred', { ...GPS, DateTimeOriginal: '2018:09:30 20:18:53' })
    await photo('recorded', { DateTimeOriginal: '2024:12:31 23:30:00', OffsetTimeOriginal: '+09:00' })
    await photo('unknown', { DateTimeOriginal: '2024:03:05 06:07:08' })
    // 悉尼这一天没有 02:30（夏令时拨快），钟点照原样存
    await photo('2024_10_06_02_30_name')
    // 没有任何拍摄日期、但记了时区：日期分别来自文件名和修改时间
    await photo('2025_04_15_00_36_offset', { OffsetTimeOriginal: '+08:00' })
    const byMtime = await photo('mtime_offset', { OffsetTimeOriginal: '+10:00' })
    fs.utimesSync(byMtime, new Date(2025, 4, 9, 2, 53, 29), new Date(2025, 4, 9, 2, 53, 29))
    await scanOnce(lib)
  })
  after(async () => {
    await exiftool.end()
    await home.cleanup()
  })

  it('扫描：钟点照文件里写的存，时区单独存，推断的标明', () => {
    assert.deepEqual(timeOf('inferred'), ['2018-09-30T20:18:53.000', '+08:00', 1])
    assert.deepEqual(timeOf('recorded'), ['2024-12-31T23:30:00.000', '+09:00', 0])
    assert.deepEqual(timeOf('unknown'), ['2024-03-05T06:07:08.000', null, 0])
    assert.deepEqual(timeOf('2024_10_06_02_30_name'), ['2024-10-06T02:30:00.000', null, 0])
    // exif 里不再另存一份换算过的时间
    assert.ok(!/DateTimeOriginal"|CreateDate/.test(row('recorded').exif))
  })

  for (const tz of ZONES) {
    it(`${tz}：显示、分天、时段、日期筛选只看钟点`, () => {
      const old = process.env.TZ
      process.env.TZ = tz
      try {
        const r = row('recorded')
        assert.equal(web.localWallTime(r.dateTaken)?.toISOString(), '2024-12-31T23:30:00.000Z')
        assert.equal(web.photoDayKey(r), '2024-12-31')
        assert.equal(web.photoHour(r), 23)
        const q = queryPhotos({ dateFrom: '2024-12-31', dateTo: '2024-12-31', timeSlots: ['night'] }, {}).photos
        assert.deepEqual(q.map((p) => [p.title, p.localDay]), [['recorded', '2024-12-31']])
        assert.deepEqual(queryPhotos({ timeSlots: ['dusk'] }, {}).photos, [])
        assert.equal(web.localWallTime(row('2024_10_06_02_30_name').dateTaken)?.getUTCHours(), 2)
      } finally {
        process.env.TZ = old
      }
    })
  }

  it('比较先后按时区换算，前后端结果一样', () => {
    for (const tz of ZONES) {
      process.env.TZ = tz
      for (const [dateTaken, tzOffset] of [['2024-05-01T10:00:00.000', '+09:00'], ['2024-05-01T10:00:00.000', null], ['2024-10-06T02:30:00.000', null], [null, null]] as const) {
        assert.equal(web.takenMs({ dateTaken: dateTaken ?? undefined, tzOffset }), takenMs(dateTaken, tzOffset), `${tz} ${dateTaken} ${tzOffset}`)
      }
    }
    process.env.TZ = 'Australia/Sydney'
    // 钟点靠后、时区更靠东的照片可以更早
    getDB().prepare("INSERT INTO photos (id, title, dateTaken, tzOffset) VALUES ('t1', 'tokyo', '2030-01-01T10:00:00.000', '+09:00'), ('t2', 'berlin', '2030-01-01T09:00:00.000', '+01:00')").run()
    assert.deepEqual(queryPhotos({ dateFrom: '2030-01-01' }, { order: 'asc' }).photos.map((p) => p.title), ['tokyo', 'berlin'])
    getDB().prepare("DELETE FROM photos WHERE id IN ('t1', 't2')").run()
    assert.equal(wallText(2024, 2, 30), undefined)
  })

  // 把扫出来的行改回升级前的样子：UTC 时刻，exif 里另有一份，没有时区列
  function downgrade() {
    const db = getDB()
    const set = db.prepare('UPDATE photos SET dateTaken = ?, tzOffset = NULL, tzInferred = NULL, timePending = NULL, exif = ? WHERE title = ?')
    const exif = (title: string, extra: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(row(title).exif), ...extra })
    // 以前按坐标推断时区换算、但没把时区存下来：在悉尼显示成 22:18
    set.run('2018-09-30T12:18:53.000Z', exif('inferred', { DateTimeOriginal: '2018-09-30T12:18:53.000Z' }), 'inferred')
    set.run('2024-12-31T14:30:00.000Z', exif('recorded', { OffsetTimeOriginal: '+09:00', DateTimeOriginal: '2024-12-31T14:30:00.000Z' }), 'recorded')
    set.run('2024-03-04T19:07:08.000Z', exif('unknown', {}), 'unknown')
    set.run('2024-10-05T16:30:00.000Z', exif('2024_10_06_02_30_name', {}), '2024_10_06_02_30_name')
    // 旧版把文件名、修改时间按电脑时区换算，时区标签原样留在 exif 里
    set.run(new Date(2025, 3, 15, 0, 36).toISOString(), exif('2025_04_15_00_36_offset', { OffsetTimeOriginal: '+08:00' }), '2025_04_15_00_36_offset')
    set.run(new Date(2025, 4, 9, 2, 53, 29).toISOString(), exif('mtime_offset', { OffsetTimeOriginal: '+10:00' }), 'mtime_offset')
    db.prepare("UPDATE photos SET portfolioPick = 1, placeOverride = '手动地名' WHERE title = 'inferred'").run()
  }

  it('磁盘不够：不升级，数据原样', () => {
    downgrade()
    const before = getDB().prepare('SELECT dateTaken FROM photos ORDER BY id').all()
    assert.throws(
      () => backupBeforeUpgrade(getDB(), path.join(home.dir, 'data', 'app.sqlite3'), () => 1024),
      (e: any) => e instanceof UpgradeBlockedError && /磁盘空间不足/.test(e.message) && /照片数据没有改动/.test(e.message),
    )
    assert.deepEqual(getDB().prepare('SELECT dateTaken FROM photos ORDER BY id').all(), before)
    assert.deepEqual(backups(), [])
  })

  it('备份写不成：不升级', () => {
    const dir = path.join(home.dir, 'data', 'backups')
    fs.rmSync(dir, { recursive: true, force: true })
    fs.writeFileSync(dir, '') // 同名文件挡住文件夹
    try {
      assert.throws(() => prepareDB(), UpgradeBlockedError)
      assert.match(row('inferred').dateTaken, /Z$/)
    } finally {
      fs.rmSync(dir)
    }
  })

  it('升级并补读后，每张都和现在重新读原图的结果一样', async () => {
    closeDB()
    prepareDB()
    await refreshPendingCaptureTimes()
    for (const r of getDB().prepare('SELECT * FROM photos ORDER BY title').all() as Record<string, any>[]) {
      const fresh = await readCaptureTime(r.storageKey, await readExifTags(r.storageKey), fs.statSync(r.storageKey).mtime)
      assert.deepEqual([r.title, r.dateTaken, r.tzOffset, r.tzInferred, r.timePending], [r.title, fresh.dateTaken, fresh.tzOffset, fresh.tzInferred, 0])
    }
    assert.deepEqual(timeOf('2025_04_15_00_36_offset'), ['2025-04-15T00:36:00.000', null, 0])
    assert.deepEqual(timeOf('mtime_offset'), ['2025-05-09T02:53:29.000', null, 0])
    // 换回旧格式，接着测分步的行为
    fs.rmSync(path.join(home.dir, 'data', 'backups'), { recursive: true, force: true })
    downgrade()
  })

  it('升级：先备份；记录了时区的直接算出钟点，其余保持现在显示的时间并待补读；重复运行不再改', async () => {
    closeDB()
    prepareDB()
    assert.equal(backups().length, 1)
    assert.deepEqual(timeOf('recorded'), ['2024-12-31T23:30:00.000', '+09:00', 0])
    assert.equal(row('recorded').timePending, 0)
    assert.equal(row('inferred').dateTaken, '2018-09-30T22:18:53.000')
    assert.equal(row('inferred').timePending, 1)
    assert.equal(row('unknown').dateTaken, '2024-03-05T06:07:08.000')
    assert.ok(!/DateTimeOriginal"/.test(row('inferred').exif))
    const snapshot = getDB().prepare('SELECT * FROM photos ORDER BY id').all()
    prepareDB()
    assert.equal(backups().length, 1)
    assert.deepEqual(getDB().prepare('SELECT * FROM photos ORDER BY id').all(), snapshot)
  })

  it('补读原图：硬盘没连上的保持不变，连上后（扫描或启动时）接着补；手动数据不动', async () => {
    const file = row('inferred').storageKey as string
    fs.renameSync(file, `${file}.off`)
    const first = await refreshPendingCaptureTimes()
    assert.equal(first.left, 1) // 其余连得上的都补完了
    assert.equal(row('inferred').dateTaken, '2018-09-30T22:18:53.000')
    assert.equal(row('inferred').timePending, 1)
    fs.renameSync(`${file}.off`, file)
    // 扫描时文件没变也要补上
    await scanOnce(lib)
    assert.deepEqual(timeOf('inferred'), ['2018-09-30T20:18:53.000', '+08:00', 1])
    assert.equal(row('inferred').timePending, 0)
    assert.equal(row('inferred').portfolioPick, 1)
    assert.equal(row('inferred').placeOverride, '手动地名')
    assert.deepEqual(await refreshPendingCaptureTimes(), { done: 0, left: 0, changed: 0 })
  })
})
