import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { useTempHome } from './helpers'
import { placeTotals } from '../../web/src/components/library/placeTotals'

test('选中几个图库时，跨图库的地点只算一次', async () => {
  const home = useTempHome()
  try {
    const { prepareDB, getDB } = await import('../src/db')
    const { listLibraries } = await import('../src/services/libraries')
    const { listPlaceGroups } = await import('../src/services/places')

    prepareDB()
    const db = getDB()
    const group = db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, geocodedAt, geocodeError) VALUES (?, 30, 120, 30, 120, ?, ?)')
    group.run(1, '2026-12-01', null) // A、B 共有，已有地名
    group.run(2, null, null) // B、C 共有，待取
    group.run(3, '2026-12-01', null) // 只在 A
    group.run(4, '2026-12-01', '失败') // A、B、C 共有，待取
    group.run(5, '2026-12-01', null) // 没有照片，不算

    const photo = db.prepare('INSERT INTO photos (id, title, scanRoot, placeGroupId) VALUES (?, ?, ?, ?)')
    let n = 0
    const add = (root: string | null, groupId: number | null) => photo.run(`p${++n}`, 't', root, groupId)
    add('/a', 1); add('/a', 1); add('/b', 1)
    add('/b', 2); add('/c', 2)
    add('/a', 3)
    add('/a', 4); add('/b', 4); add('/c', 4)
    add(null, 3); add('/c', null)

    const libs = await listLibraries()
    const pick = (...roots: (string | null)[]) => placeTotals(libs.filter((l) => roots.includes(l.root)))
    const counts = (t: ReturnType<typeof placeTotals>) => [t.groups, t.named, t.pending]

    const all = placeTotals(libs)
    assert.equal(all.groups, listPlaceGroups().length)
    assert.deepEqual(counts(all), [4, 2, 2])
    assert.equal(all.overlapped, true)
    assert.deepEqual(counts(pick('/a', '/b')), [4, 2, 2])
    assert.deepEqual(counts(pick('/b', '/c')), [3, 1, 2])
    assert.deepEqual(counts(pick('/a', null)), [3, 2, 1])
    assert.deepEqual(counts(pick()), [0, 0, 0])

    // 单个图库仍是这个图库里有多少个地点
    assert.deepEqual(counts(pick('/a')), [3, 2, 1])
    assert.deepEqual(counts(pick('/b')), [3, 1, 2])
    assert.equal(pick('/a').overlapped, false)
    for (const l of libs) assert.deepEqual(counts(placeTotals([l])), [l.placeGroups, l.namedGroups, l.pendingGroups])
  } finally {
    home.cleanup()
  }
})

test('关系图地名卡片沿用列表的地点统计，不能用自带 GPS 数量判断空态', () => {
  const card = fs.readFileSync(path.resolve(import.meta.dirname, '../../web/src/components/library/LibraryGraphCard.vue'), 'utf8')
  const branch = card.match(/if \(props\.nodeKey === 'geocode'\) \{([\s\S]*?)\n  \}/)?.[1]
  assert.ok(branch)
  assert.match(branch, /singleRow\.value\?\.desc/)
  assert.doesNotMatch(branch, /gpsCount/)
})

test('界面不把各图库的地点数直接相加', () => {
  const dir = path.resolve(import.meta.dirname, '../../web/src')
  const files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(ts|vue)$/.test(f))
  const hits = files.filter((f) => /\+=?\s*\w+\.(placeGroups|namedGroups|pendingGroups)\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')))
    .map((f) => f.replace(/\\/g, '/'))
    .filter((f) => !f.endsWith('library/placeTotals.ts'))
  assert.deepEqual(hits, [], '多个图库的地点数用 components/library/placeTotals.ts 的 placeTotals')
})
