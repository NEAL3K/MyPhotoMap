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

// 钟点都是凌晨 00:30，按 UTC 或别的时区看会落到上个月、上一年
describe('拍摄时间与电脑时区无关', () => {
  before(() => {
    prepareDB()
    const db = getDB()
    const scanRoot = path.join(home.dir, 'lib').replace(/\\/g, '/')
    db.prepare("INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, startTime, endTime) VALUES (1, 0, 0, 0, 0, '2024-12-31T13:30:00.000Z', '2025-01-31T13:30:00.000Z')").run()
    const insert = db.prepare('INSERT INTO photos (id, scanRoot, dateTaken, tzOffset, placeGroupId) VALUES (?, ?, ?, ?, 1)')
    insert.run('a', scanRoot, '2025-01-01T00:30:00.000', '+11:00')
    insert.run('b', scanRoot, '2025-02-01T00:30:00.000', '+11:00')
  })
  after(() => home.cleanup())

  for (const tz of ZONES) {
    it(`${tz}：年月日时分直接来自钟点`, () => {
      inZone(tz, () => {
        const dateTaken = '2025-01-01T00:30:00.000'
        assert.equal(web.localWallTime(dateTaken)?.toISOString(), '2025-01-01T00:30:00.000Z')
        assert.equal(web.photoDayKey({ dateTaken }), '2025-01-01')
        assert.equal(web.photoHour({ dateTaken }), 0)
        assert.equal(server.dayKey(dateTaken), '2025-01-01')
        assert.equal(server.hourOf(dateTaken), 0)
      })
    })

    it(`${tz}：图库日期范围、「地点」分组、同名地点组的起止钟点`, async () => {
      const old = process.env.TZ
      process.env.TZ = tz
      try {
        const [lib] = await listLibraries()
        assert.equal(lib.dateFrom, '2025-01-01')
        assert.equal(lib.dateTo, '2025-02-01')
        assert.equal(listPlaceGroups()[0].startDay, '2025-01-01')
        assert.equal(getPlaceGroup(1)?.startDay, '2025-01-01')
        const [group] = computeAlbumFacets({}).placeGroups
        assert.equal(group.startTime, '2025-01-01T00:30:00.000')
        assert.equal(group.endTime, '2025-02-01T00:30:00.000')
      } finally {
        process.env.TZ = old
      }
    })
  }

  it('前后端两份规则对同一组样例结果相同', () => {
    const times = ['2025-01-01T00:30:00.000', '2025-06-30T23:59:59.000', '2024-10-06T02:30:00.000', '', 'not a date', null]
    const offsets = ['+08:00', '-0330', '+14:00', '+15:00', '+09:60', ' +10:00 ', 'Z', '', null]
    for (const tz of ZONES) {
      inZone(tz, () => {
        for (const offset of offsets) {
          assert.equal(web.parseOffsetMinutes(offset), server.parseOffsetMinutes(offset), `offset ${offset}`)
          for (const t of times) {
            assert.equal(web.takenMs({ dateTaken: t as string, tzOffset: offset }), server.takenMs(t, offset), `${tz} ${t} ${offset}`)
            assert.equal(web.photoDayKey({ dateTaken: t as string }), server.dayKey(t), `${tz} ${t}`)
            assert.equal(web.photoHour({ dateTaken: t as string }), server.hourOf(t), `${tz} ${t}`)
          }
        }
      })
    }
  })

  it('界面上的移出日期按本机时区算', () => {
    const day = (tz: string) => inZone(tz, () => web.instantWallTime('2024-12-31T17:30:00.000Z')?.toISOString().slice(0, 10))
    assert.equal(day('Australia/Sydney'), '2025-01-01')
    assert.equal(day('America/Los_Angeles'), '2024-12-31')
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
    // 直接把拍摄钟点当时刻解析：比较先后要用 takenMs，显示要用 localWallTime
    /(new Date|Date\.parse)\([^;\n)]*\bdateTaken\b(?! \+ 'Z')/g,
  ]
  const allowed: Record<string, number> = {
    'server/cli/lib/format.mjs': 5, // localDateTime：操作时间
    'server/src/services/captureTime.ts': 1, // 认不出写法的日期按本机时间解释
    'server/src/services/captureTimeUpgrade.ts': 1, // 旧数据里的 UTC 时刻
    'server/src/services/days.ts': 8, // 唯一的换算：takenMs、wallFromDate
    'server/src/services/libraries.ts': 1, // 图库封面挑选按钟点日期区分
    'web/src/components/album/filter/DateHeatmapPopover.vue': 8, // 日历本身和“今天”
    'web/src/components/gallery/PhotoHeatmap.vue': 6, // 日历本身
    'web/src/components/library/types.ts': 20, // “上次扫描”：操作时间
    'web/src/components/settings/panes/ApiPane.vue': 4, // 额度重置时间：操作时间
    'web/src/utils/filterSummary.ts': 2, // “今年”
    'web/src/utils/localDay.ts': 8, // takenMs 与操作时间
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
