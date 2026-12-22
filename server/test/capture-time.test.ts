import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'

// 不依赖本机时区：测试里显式切换（Node 支持运行中改 process.env.TZ）
const ZONES = ['Australia/Sydney', 'Asia/Shanghai', 'America/Los_Angeles']
process.env.TZ = ZONES[0]

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const home = useTempHome()

const { getDB, prepareDB } = await import('../src/db')
const { listLibraries } = await import('../src/services/libraries')
const { listPlaceGroups, getPlaceGroup } = await import('../src/services/places')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const server = await import('../src/services/days')
const web = await import('../../web/src/utils/localDay')

function inZone<T>(tz: string, run: () => T): T {
  const old = process.env.TZ
  process.env.TZ = tz
  try {
    return run()
  } finally {
    process.env.TZ = old
  }
}

// 当地时间都是凌晨 00:30，按 UTC 或别的时区看会落到上个月、上一年
const withOffset = [
  { offset: '+08:00', dateTaken: '2024-12-31T16:30:00.000Z' },
  { offset: '+09:00', dateTaken: '2024-12-31T15:30:00.000Z' },
  { offset: '+10:00', dateTaken: '2024-12-31T14:30:00.000Z' },
  { offset: '+11:00', dateTaken: '2024-12-31T13:30:00.000Z' },
]

describe('拍摄时间与电脑时区无关', () => {
  before(() => {
    prepareDB()
    const db = getDB()
    const scanRoot = path.join(home.dir, 'lib').replace(/\\/g, '/')
    db.prepare("INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, startTime, endTime) VALUES (1, 0, 0, 0, 0, '2024-12-31T13:30:00.000Z', '2025-01-31T13:30:00.000Z')").run()
    const insert = db.prepare('INSERT INTO photos (id, scanRoot, dateTaken, exif, placeGroupId) VALUES (?, ?, ?, ?, 1)')
    insert.run('a', scanRoot, '2024-12-31T13:30:00.000Z', JSON.stringify({ OffsetTimeOriginal: '+11:00' })) // 当地 2025-01-01 00:30
    insert.run('b', scanRoot, '2025-01-31T13:30:00.000Z', JSON.stringify({ OffsetTime: '+11:00' })) // 当地 2025-02-01 00:30
  })
  after(() => home.cleanup())

  for (const tz of ZONES) {
    it(`${tz}：有时区记录的照片得到拍摄地的年月日时分`, () => {
      inZone(tz, () => {
        for (const s of withOffset) {
          assert.equal(web.localWallTime(s.dateTaken, s.offset)?.toISOString(), '2025-01-01T00:30:00.000Z', s.offset)
          assert.deepEqual(web.localDayParts(s.dateTaken, s.offset), [2025, 1, 1])
          assert.equal(server.dayKey(s.dateTaken, s.offset), '2025-01-01')
        }
      })
    })

    it(`${tz}：没有时区记录的照片按本机时区还原拍摄时的钟表时间`, () => {
      inZone(tz, () => {
        const dateTaken = new Date(2025, 0, 1, 0, 30).toISOString() // 扫描时的换算方式
        assert.equal(web.localWallTime(dateTaken, null)?.toISOString(), '2025-01-01T00:30:00.000Z')
        assert.equal(server.dayKey(dateTaken, null), '2025-01-01')
      })
    })

    it(`${tz}：图库日期范围、「地点」分组、同名地点组的时差`, async () => {
      const old = process.env.TZ
      process.env.TZ = tz
      try {
        const [lib] = await listLibraries()
        assert.equal(lib.dateFrom, '2025-01-01')
        assert.equal(lib.dateTo, '2025-02-01')
        assert.equal(listPlaceGroups()[0].startDay, '2025-01-01')
        assert.equal(getPlaceGroup(1)?.startDay, '2025-01-01')
        const [group] = computeAlbumFacets({}).placeGroups
        assert.equal(group.startOffsetMinutes, 660)
        assert.equal(group.endOffsetMinutes, 660)
      } finally {
        process.env.TZ = old
      }
    })
  }

  it('前后端两份日期规则对同一组样例结果相同', () => {
    const times = [...withOffset.map((s) => s.dateTaken), '2025-06-30T23:59:59.000Z', '', 'not a date', null]
    const offsets = ['+08:00', '-0330', '+14:00', '+15:00', '+09:60', ' +10:00 ', 'Z', '', null]
    for (const tz of ZONES) {
      inZone(tz, () => {
        for (const offset of offsets) {
          assert.equal(web.parseOffsetMinutes(offset), server.parseOffsetMinutes(offset), `offset ${offset}`)
          for (const t of times) {
            assert.equal(web.photoDayKey({ dateTaken: t as string, exif: { OffsetTimeOriginal: offset as string } }), server.rowDayKey({ dateTaken: t, exif: JSON.stringify({ OffsetTimeOriginal: offset }) }), `${tz} ${t} ${offset}`)
          }
          const exif = { OffsetTimeOriginal: offset as string, OffsetTime: '+05:00' }
          assert.equal(web.exifOffset(exif), server.exifOffset(exif), `exif ${offset}`)
          // /api/photos 直接返回的 exif 是字符串
          assert.equal(web.exifOffset(JSON.stringify(exif)), server.exifOffset(exif), `exif 字符串 ${offset}`)
        }
      })
    }
  })

  it('界面上的移出日期按本机时区算', () => {
    // 不传偏移时 localDayParts 给出本机日期
    assert.deepEqual(inZone('Australia/Sydney', () => web.localDayParts('2024-12-31T17:30:00.000Z')), [2025, 1, 1])
    assert.deepEqual(inZone('America/Los_Angeles', () => web.localDayParts('2024-12-31T17:30:00.000Z')), [2024, 12, 31])
  })

  it('命令行的操作时间按本机时区显示', async () => {
    const { localDateTime } = await import('../cli/lib/format.mjs')
    const removedAt = '2024-12-31T17:30:00.000Z'
    assert.equal(inZone('Australia/Sydney', () => localDateTime(removedAt)), '2025-01-01 04:30')
    assert.equal(inZone('America/Los_Angeles', () => localDateTime(removedAt)), '2024-12-31 09:30')
    assert.equal(localDateTime(null), '-')
  })
})

/**
 * 防止以后又按电脑时区显示拍摄时间：直接取本机时区字段、不带 timeZone 的格式化、从 ISO 时间串里截日期，
 * 只允许出现在下面列出的地方
 */
describe('时间的换算与显示只在约定的地方', () => {
  const patterns = [
    /\.get(FullYear|Month|Date|Day|Hours|Minutes|Seconds)\(\)/g,
    /toLocale(Date|Time)String\((?![^;]{0,160}?timeZone)/g,
    /new Date\([^;\n]*\)\.toLocaleString\((?![^;]{0,160}?timeZone)/g,
    /\.toLocaleString\([^)]{0,40}\{(?![^}]*timeZone)[^}]*(year|month|hour)/g,
    /Intl\.DateTimeFormat\((?![^;]{0,160}?timeZone)/g,
    /(dateTaken|startTime|endTime|removedAt|dismissedAt|startedAt)\b[!?)]*\.(slice|substring|substr)\(/g,
  ]
  const allowed: Record<string, number> = {
    'server/cli/lib/format.mjs': 5, // localDateTime：操作时间
    'server/src/services/albumFacets.ts': 1, // 时段：无时区记录时按本机
    'server/src/services/days.ts': 3, // 「一天」：无时区记录时按本机
    'server/src/services/exif.ts': 4, // 扫描时解析与校验时间
    'server/src/services/filterDefs.ts': 1, // 时段
    'server/src/services/libraries.ts': 1, // 图库封面挑选（不显示日期）
    'web/src/components/album/filter/DateHeatmapPopover.vue': 8, // 日历本身和“今天”
    'web/src/components/gallery/PhotoHeatmap.vue': 6, // 日历本身
    'web/src/components/library/types.ts': 20, // “上次扫描”：操作时间
    'web/src/components/settings/panes/ApiPane.vue': 4, // 额度重置时间：操作时间
    'web/src/utils/albumFilter.ts': 1, // 时段
    'web/src/utils/dayNight.ts': 5, // 自动日夜：按电脑现在几点
    'web/src/utils/filterSummary.ts': 2, // “今年”
    'web/src/utils/localDay.ts': 6, // 唯一的拍摄时间换算
  }

  const walk = (dir: string): string[] =>
    fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
      const p = `${dir}/${e.name}`
      if (e.isDirectory()) return walk(p)
      return /\.(ts|vue|mjs|js)$/.test(e.name) ? [p] : []
    })

  it('没有新的绕过', () => {
    const found: Record<string, number> = {}
    for (const f of ['server/src', 'server/cli', 'web/src'].flatMap(walk)) {
      const source = fs.readFileSync(path.join(root, f), 'utf8')
      const n = patterns.reduce((sum, re) => sum + (source.match(re)?.length ?? 0), 0)
      if (n) found[f] = n
    }
    assert.deepEqual(found, allowed, '拍摄时间用 web/src/utils/localDay.ts 的 localWallTime（显示时带 timeZone: \'UTC\'）或服务端 days.ts；操作时间按本机时区的写法要在这里登记')
  })
})
