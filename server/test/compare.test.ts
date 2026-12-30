import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()
const { closeDB, getDB, prepareDB } = await import('../src/db')
const compare = await import('../src/services/compare')
const { findIdentical, sameBytes, digestOf } = await import('../src/services/fileContent')
const { matchPairs, similarGroups, MAX_PAIRS, TOP_PER_PHOTO } = await import('../src/services/similarPairs')
const { similarState } = await import('../src/services/similarModel')
const { cancelTask, getTask, hasActiveTask } = await import('../src/services/tasks')
const { purgeDeletedPhotos } = await import('../src/services/deletedPhotos')

prepareDB()
after(home.cleanup)

const root = path.join(home.dir, 'lib').replace(/\\/g, '/')
const file = (name: string) => `${root}/${name}`
const sha = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest('hex')

function put(name: string, data: Buffer | string): string {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true })
  fs.writeFileSync(file(name), data)
  return file(name)
}
function addPhoto(id: string, name: string, date = '2026-05-01 10:00:00') {
  const { size } = fs.statSync(file(name))
  getDB().prepare('INSERT OR REPLACE INTO photos (id, storageKey, scanRoot, dateTaken, fileSize, isEdited) VALUES (?, ?, ?, ?, ?, 0)').run(id, file(name), root, date, size)
}
const picture = (r: number, g: number, b: number, size = 60) =>
  sharp({ create: { width: size, height: 40, channels: 3, background: { r, g, b } } }).png().toBuffer()

async function run(body: { folders?: string[]; anchor?: string }) {
  const { id } = compare.startCompare(body)
  while (hasActiveTask('compare')) await new Promise((r) => setTimeout(r, 5))
  return getTask(id)!
}
const browse = async () => (await compare.compareView('browse'))
const single = async (id: string) => (await compare.compareView('single', id))
// 用可选成员和已忽略关系还原测试中明确列出的可选项，实际界面无需枚举。
function available(result: NonNullable<import('../src/services/compare').CompareView['run']>, type: 'exact' | 'similar') {
  const key = (a: string, b: string) => [a, b].sort().join('-')
  const hidden = new Set(result.excluded.map(([a, b]) => key(a, b)))
  return result[type].flatMap((ids) => ids.flatMap((id, i) =>
    i && result.anchor ? [] : ids.slice(i + 1).flatMap((other) => {
      const pair = key(id, other)
      return hidden.has(pair) || (type === 'similar' && result.files[id].digest === result.files[other].digest) ? [] : [pair]
    }))).sort()
}

// 假模型：向量按平均颜色算，颜色接近的就相似
let embedded = 0
const fakeModel = async (images: { data: Uint8Array }[]) => images.map(({ data }) => {
  embedded++
  const v = new Float32Array(768)
  for (let i = 0; i < data.length; i++) v[i % 3] += data[i]
  const norm = Math.hypot(...v.subarray(0, 3))
  return v.map((x) => x / norm)
})

beforeEach(() => {
  getDB().exec('DELETE FROM photos; DELETE FROM trash; DELETE FROM compare_ignored; DELETE FROM compare_runs; DELETE FROM file_digests; DELETE FROM image_vectors')
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(root, { recursive: true })
  compare.model.state = async () => 'off'
  compare.model.embed = fakeModel
  embedded = 0
})

describe('内容相同的文件', () => {
  it('大小相同、内容不同的不算；三份相同的归一组', async () => {
    const names = { a: 'same!', b: 'same!', c: 'other', d: 'same!', e: 'longer one' }
    const files = Object.entries(names).map(([id, data]) => ({ id, path: put(`${id}.jpg`, data) }))
    const { groups, unchecked } = await findIdentical(files)
    assert.deepEqual(groups.map((g) => g.map((f) => f.id)), [['a', 'b', 'd']])
    assert.deepEqual(unchecked, [])
  })

  it('摘要相同但内容不同，逐字节核对后分开', async () => {
    const files = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, path: put(`${id}.jpg`, i % 2 ? 'odd' : 'evn') }))
    const { groups } = await findIdentical(files, { digest: async () => 'collision' })
    assert.deepEqual(groups.map((g) => g.map((f) => f.id)), [['a', 'c'], ['b', 'd']])
  })

  it('硬链接是同一个文件的另一条路径，不算两份', async () => {
    const a = put('a.jpg', 'pixels')
    fs.linkSync(a, file('link.jpg'))
    const only = [{ id: 'a', path: a }, { id: 'link', path: file('link.jpg') }]
    assert.deepEqual((await findIdentical(only)).groups, [])
    const { groups } = await findIdentical([...only, { id: 'copy', path: put('copy.jpg', 'pixels') }])
    assert.deepEqual(groups, [[{ id: 'a', aliases: ['link'] }, { id: 'copy', aliases: [] }]])
  })

  it('读不到的、核对时被改的列为未核对，其余照常', async () => {
    const files = ['a', 'b', 'c'].map((id) => ({ id, path: put(`${id}.jpg`, 'pixels') }))
    const { groups, unchecked } = await findIdentical([...files, { id: 'gone', path: file('gone.jpg') }], {
      same: async (x, y, signal) => {
        const equal = await sameBytes(x, y, signal)
        if (y.endsWith('b.jpg')) fs.writeFileSync(y, 'edited')
        return equal
      },
    })
    assert.deepEqual(groups.map((g) => g.map((f) => f.id)), [['a', 'c']])
    assert.deepEqual(unchecked, [{ id: 'gone', reason: 'unreadable' }, { id: 'b', reason: 'changed' }])
  })

  it('跨过一次读取长度的大文件，最后一个字节不同也能分出来', async () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 7, 1)
    const a = put('a.jpg', big)
    const b = put('b.jpg', big)
    assert.equal(await sameBytes(a, b), true)
    big[big.length - 1] = 2
    fs.writeFileSync(b, big)
    assert.equal(await sameBytes(a, b), false)
  })

  it('修改时间改回原样也能发现内容变了', async () => {
    const a = put('a.jpg', 'before')
    const { atime, mtime } = fs.statSync(a)
    assert.equal(await digestOf(a), sha('before'))
    await new Promise((r) => setTimeout(r, 20))
    fs.writeFileSync(a, 'after!')
    fs.utimesSync(a, atime, mtime)
    assert.equal(await digestOf(a), sha('after!'))
  })
})

describe('画面相似的照片对', () => {
  const unit = (angle: number) => {
    const v = new Float32Array(768)
    v[0] = Math.cos(angle)
    v[1] = Math.sin(angle)
    return v
  }

  it('分数不够的不列，分数高的在前', async () => {
    const pairs = await matchPairs([unit(0), unit(0.3), unit(0.1), unit(2)])
    assert.deepEqual(pairs.map((p) => [p.i, p.j]), [[0, 2], [1, 2], [0, 1]])
  })

  it('一大批都相似时，每张只留最像的几张，总数有上限', async () => {
    const pairs = await matchPairs(Array.from({ length: 1500 }, (_, i) => unit(i * 1e-4)))
    assert.ok(pairs.length <= MAX_PAIRS)
    const few = await matchPairs(Array.from({ length: 60 }, (_, i) => unit(i * 1e-3)))
    assert.ok(few.length <= 60 * TOP_PER_PHOTO)
  })

  it('已忽略的不占名额', async () => {
    const list = Array.from({ length: 12 }, (_, i) => unit(i * 0.01))
    const before = await matchPairs(list)
    const after = await matchPairs(list, { keep: (i, j) => i === 0 && j === 1 })
    assert.ok(after.some((p) => p.i === 0 && p.j === 1))
    const has = (p: { i: number; j: number }) => after.some((q) => q.i === p.i && q.j === p.j)
    assert.ok(before.every(has))
  })
})

describe('查找', () => {
  it('没选文件夹不能开始，不会默认查整个图库', () => {
    assert.throws(() => compare.startCompare({}), /请先选择文件夹/)
    assert.throws(() => compare.startCompare({ folders: [] }), /请先选择文件夹/)
  })

  it('只查选定的文件夹；垃圾桶里的不查；文件不变', async () => {
    for (const [id, name] of [['a', 'one/a.jpg'], ['b', 'one/b.jpg'], ['c', 'two/c.jpg'], ['t', 'one/t.jpg']]) {
      put(name, 'pixels')
      addPhoto(id, name)
    }
    getDB().prepare("INSERT INTO trash (photoId, addedAt) VALUES ('t', '')").run()
    const before = fs.statSync(file('one/a.jpg'), { bigint: true })
    await run({ folders: [file('one')] })
    const { run: r, similar } = await browse()
    assert.equal(similar, 'off')
    assert.deepEqual(r!.exact, [['a', 'b']])
    assert.equal(r!.seen, null)
    const now = fs.statSync(file('one/a.jpg'), { bigint: true })
    assert.deepEqual([now.mtimeNs, now.ctimeNs, now.size], [before.mtimeNs, before.ctimeNs, before.size])
  })

  it('画面相近：同一内容只算一次向量，组内仍可任选每份副本', async () => {
    compare.model.state = async () => 'ready'
    const red = await picture(200, 20, 20)
    put('a.png', red)
    put('copy.png', red)
    put('b.png', await picture(190, 30, 20, 80))
    put('blue.png', await picture(10, 10, 220))
    put('bad.png', 'not an image')
    for (const id of ['a', 'copy', 'b', 'blue', 'bad']) addPhoto(id, `${id}.png`)
    await run({ folders: [root] })
    const { run: r } = await browse()
    assert.deepEqual(r!.exact.map((ids) => [...ids].sort()), [['a', 'copy']])
    assert.deepEqual(available(r!, 'similar'), ['a-b', 'b-copy'])
    assert.deepEqual(r!.seen, { done: 4, total: 5, skipped: 0 })
    assert.deepEqual(r!.unchecked, [{ id: 'bad', reason: 'unreadable' }])
    assert.equal(embedded, 3)
    await run({ folders: [root] })
    assert.equal(embedded, 3)
  })

  it('从单张查找：相同文件不限文件夹，画面相似只在选定的文件夹里', async () => {
    compare.model.state = async () => 'ready'
    const red = await picture(200, 20, 20)
    put('one/a.png', red)
    put('one/near.png', await picture(195, 25, 20, 80))
    put('two/copy.png', red)
    put('two/far.png', await picture(190, 30, 20, 90))
    for (const [id, name] of [['a', 'one/a.png'], ['near', 'one/near.png'], ['copy', 'two/copy.png'], ['far', 'two/far.png']]) addPhoto(id, name)
    await run({ anchor: 'a', folders: [file('one')] })
    const { run: r } = await single('a')
    assert.deepEqual(r!.exact, [['a', 'copy']])
    assert.deepEqual(r!.similar, [['a', 'near']])
    assert.deepEqual(r!.seen, { done: 1, total: 1, skipped: 0 })
    assert.equal((await single('near')).run, null)
    assert.equal((await browse()).run, null)
  })

  it('模型出错时相同文件的结果照样留下', async () => {
    compare.model.state = async () => 'ready'
    compare.model.embed = async () => { throw new Error('模型进程意外结束') }
    const red = await picture(200, 20, 20)
    for (const id of ['a', 'b']) {
      put(`${id}.png`, red)
      addPhoto(id, `${id}.png`)
    }
    const log = console.error
    console.error = () => {}
    await run({ folders: [root] }).finally(() => { console.error = log })
    const { run: r } = await browse()
    assert.equal(r!.similarFailed, true)
    assert.equal(r!.exact.length, 1)
  })

  it('中途停止：相同文件和已看过的留下，写明看了几张', async () => {
    compare.model.state = async () => 'ready'
    for (let i = 0; i < 24; i++) {
      put(`p${i}.png`, await picture(200, i, 20))
      addPhoto(`p${i}`, `p${i}.png`)
    }
    let task = ''
    compare.model.embed = async (images) => {
      if (embedded >= 8) cancelTask(task)
      return fakeModel(images)
    }
    task = compare.startCompare({ folders: [root] }).id
    while (hasActiveTask('compare')) await new Promise((r) => setTimeout(r, 5))
    assert.equal(getTask(task)!.status, 'cancelled')
    const { run: r } = await browse()
    assert.ok(r!.seen!.done >= 8 && r!.seen!.done < 24, String(r!.seen!.done))
    assert.equal(r!.seen!.total, 24)
    assert.ok(r!.similar.length > 0)
  })

  it('没有配置时说明是没启用，配置的文件夹不对时说明是哪个', async () => {
    assert.equal(await similarState({ MODEL_DIR: '', RUNTIME_DIR: '' }), 'off')
    assert.equal(await similarState({ MODEL_DIR: root, RUNTIME_DIR: root }), 'model')
  })
})

describe('忽略与移回', () => {
  /** a、b、c 三份相同，d 与它们画面相似 */
  async function seed() {
    compare.model.state = async () => 'ready'
    const red = await picture(200, 20, 20)
    for (const id of ['a', 'b', 'c']) put(`${id}.png`, red)
    put('d.png', await picture(195, 25, 20, 80))
    for (const id of ['a', 'b', 'c', 'd']) addPhoto(id, `${id}.png`)
    await run({ folders: [root] })
  }
  async function ignore(a: string, b: string) {
    const digests = (name: string) => sha(fs.readFileSync(file(`${name}.png`)))
    await compare.ignorePair({ a, b, digestA: digests(a), digestB: digests(b) })
  }
  const exactPairs = async () => available((await browse()).run!, 'exact')

  it('只隐藏这一对，从任一端找都隐藏，移回后都回来', async () => {
    await seed()
    await ignore('b', 'a')
    assert.deepEqual(await exactPairs(), ['a-c', 'b-c'])
    await ignore('d', 'a')
    assert.deepEqual(available((await browse()).run!, 'similar'), ['b-d', 'c-d'])
    for (const [anchor, rest] of [['a', []], ['d', ['b-d', 'c-d']], ['b', ['b-d']]] as const) {
      await run({ anchor, folders: [root] })
      assert.deepEqual(available((await single(anchor)).run!, 'similar'), rest, anchor)
    }
    assert.deepEqual((await compare.ignoredPairs()).map((p) => [p.a, p.b, p.exact]), [['a', 'd', false], ['a', 'b', true]])
    compare.restorePair({ a: 'd', b: 'a' })
    compare.restorePair({ a: 'a', b: 'b' })
    assert.deepEqual(available((await browse()).run!, 'similar'), ['a-d', 'b-d', 'c-d'])
    assert.deepEqual(await exactPairs(), ['a-b', 'a-c', 'b-c'])
    assert.equal((await browse()).ignoredCount, 0)
    assert.throws(() => compare.restorePair({ a: 'a', b: 'b' }), /不在已忽略里/)
  })

  it('重启、重新查找后仍是忽略', async () => {
    await seed()
    await ignore('a', 'b')
    closeDB()
    prepareDB()
    assert.deepEqual(await exactPairs(), ['a-c', 'b-c'])
    await run({ folders: [root] })
    assert.deepEqual(await exactPairs(), ['a-c', 'b-c'])
  })

  it('内容变了，旧的忽略和旧结果都不再用；改回来又生效', async () => {
    await seed()
    await ignore('a', 'd')
    const old = fs.readFileSync(file('d.png'))
    fs.writeFileSync(file('d.png'), await picture(198, 22, 20, 90))
    let view = await browse()
    assert.equal(view.ignoredCount, 0)
    assert.deepEqual(view.run!.similar, [])
    assert.deepEqual(view.run!.unchecked, [{ id: 'd', reason: 'changed' }])
    await run({ folders: [root] })
    view = await browse()
    assert.deepEqual(view.run!.unchecked, [])
    assert.deepEqual(available(view.run!, 'similar'), ['a-d', 'b-d', 'c-d'])
    fs.writeFileSync(file('d.png'), old)
    assert.equal((await browse()).ignoredCount, 1)
  })

  it('界面上的结果过时后不能忽略', async () => {
    await seed()
    const digest = sha(fs.readFileSync(file('a.png')))
    fs.writeFileSync(file('b.png'), 'changed')
    await assert.rejects(compare.ignorePair({ a: 'a', b: 'b', digestA: digest, digestB: digest }), /重新查找/)
    await assert.rejects(compare.ignorePair({ a: 'a', b: 'a', digestA: digest, digestB: digest }))
    await assert.rejects(compare.ignorePair({ a: 'a', b: 'none', digestA: digest, digestB: digest }), /照片不存在/)
    assert.equal((await browse()).ignoredCount, 0)
  })

  it('删掉的照片不再列；同一个 id 换成别的内容，忽略不生效；到期后清除', async () => {
    await seed()
    await ignore('a', 'b')
    const row = getDB().prepare("SELECT * FROM photos WHERE id = 'b'").get() as Record<string, unknown>
    getDB().prepare("DELETE FROM photos WHERE id = 'b'").run()
    assert.deepEqual(await exactPairs(), ['a-c'])
    assert.equal((await browse()).ignoredCount, 0)
    put('b.png', await picture(195, 25, 20, 70))
    addPhoto('b', 'b.png')
    assert.equal((await browse()).ignoredCount, 0)
    assert.deepEqual(await exactPairs(), ['a-c'])

    assert.ok(row)
    getDB().prepare("DELETE FROM photos WHERE id = 'b'").run()
    getDB().prepare("INSERT INTO deleted_photos (photoId, deletedAt) VALUES ('b', '2020-01-01')").run()
    purgeDeletedPhotos()
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM compare_ignored').pluck().get(), 0)
  })

  it('硬链接：忽略其中一条路径，同一个文件的其他路径不再列出这一对', async () => {
    put('a.png', 'pixels')
    fs.linkSync(file('a.png'), file('link.png'))
    put('b.png', 'pixels')
    for (const id of ['a', 'link', 'b']) addPhoto(id, `${id}.png`)
    await run({ folders: [root] })
    const { run: r } = await browse()
    assert.deepEqual(r!.exact, [['a', 'b']])
    assert.deepEqual(r!.files.a.aliases, ['link'])
    await ignore('a', 'b')
    assert.deepEqual((await browse()).run!.exact, [])
    await run({ anchor: 'link' })
    assert.deepEqual((await single('link')).run!.exact, [])
  })
})

it('相近照片只归入一个组，链式命中不能推断两端也相近', () => {
  assert.deepEqual(similarGroups([['a', 'b'], ['b', 'c'], ['c', 'd']]), [['a', 'b'], ['c', 'd']])
  assert.deepEqual(similarGroups([['a', 'b'], ['b', 'c'], ['a', 'c'], ['x', 'y']]), [['a', 'b', 'c'], ['x', 'y']])
})

it('超过 40 份的相同文件也能选择末尾两份', async () => {
  for (let i = 0; i < 42; i++) {
    put(i + '.jpg', 'pixels')
    addPhoto(String(i), i + '.jpg')
  }
  await run({ folders: [root] })
  const result = (await browse()).run!
  assert.equal(result.exact[0].length, 42)
  assert.deepEqual(result.excluded, [])
})
