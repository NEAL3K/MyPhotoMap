import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { after, beforeEach, describe, it } from 'node:test'
import type { AiModel } from '../src/services/ai/contracts'
import type { AppEvent } from '../src/services/websocket'
import type { TaskInfo } from '../src/services/tasks'
import { useTempHome } from './helpers'

const home = useTempHome()
const { closeDB, getDB, prepareDB } = await import('../src/db')
const { compareView, ignoredPairs, ignorePair, restorePair } = await import('../src/services/compare')
const { comparisonStatus, updateComparison, pace, pauseComparison, watchComparison } = await import('../src/services/compareLibrary')
const { findIdentical, sameBytes, digestOf } = await import('../src/services/fileContent')
const { similarGroups } = await import('../src/services/similarPairs')
const { aiLibrary } = await import('../src/services/ai')
const { loadFeature, photo, saveFeature, saveSwitches, writeResult } = await import('../src/services/ai/store')
const { setBackgroundRecognition, enqueueTask, cancelTask, listTasks, onTaskChange } = await import('../src/services/tasks')
const { broadcastEvent } = await import('../src/services/websocket')
const { purgeDeletedPhotos } = await import('../src/services/deletedPhotos')

prepareDB()
Object.assign(pace, { scan: 1, ai: 1 })
let unwatch = watchComparison()
after(async () => {
  await pauseComparison()
  await home.cleanup()
})

const root = path.join(home.dir, 'lib').replace(/\\/g, '/')
const file = (name: string) => `${root}/${name}`
const sha = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest('hex')

function put(name: string, data: Buffer | string): string {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true })
  fs.writeFileSync(file(name), data)
  return file(name)
}
function addPhoto(id: string, name: string, library = root) {
  getDB().prepare('INSERT OR REPLACE INTO photos (id, storageKey, scanRoot, dateTaken, fileSize, isEdited) VALUES (?, ?, ?, ?, ?, 0)')
    .run(id, file(name), library, '2026-05-01 10:00:00', fs.statSync(file(name)).size)
}

// 搜图的识别结果直接写进库里：夹角小的画面相似，不调用识别服务
const model: AiModel = { task: 'clip', modelName: 'test', revision: '1', preprocessing: 'rgb', dimension: 2, normalization: 'l2', device: 'cpu', ready: true }
const use = (m: AiModel) => saveFeature({ ...loadFeature('clip'), model: m, active: m })
const see = (id: string, angle: number, m = model) =>
  writeResult(m, photo(id)!, Buffer.from(new Float32Array([Math.cos(angle), Math.sin(angle)]).buffer), null)
/** 写好文件、照片记录和识别结果。angle 不传是还没识别 */
function add(id: string, data: string, angle?: number, name = `${id}.jpg`, library = root) {
  put(name, data)
  addPhoto(id, name, library)
  if (angle !== undefined) see(id, angle)
}

/** 等这次变化引起的分组更新做完 */
async function update(event: AppEvent = { type: 'photos-changed' }, status: TaskInfo['status'] = 'done') {
  const done = new Promise<TaskInfo>((resolve) => {
    const off = onTaskChange((t) => {
      if (t.kind !== 'compare' || !t.finishedAt) return
      off()
      resolve(t)
    })
  })
  broadcastEvent(event)
  assert.equal((await done).status, status)
}
/** 分组更新执行到这条查询时，先做 act，只做一次 */
function when(sql: string, act: () => void) {
  const db = getDB()
  const prepare = db.prepare
  db.prepare = ((text: string) => {
    if (text.startsWith(sql)) {
      db.prepare = prepare
      act()
    }
    return prepare.call(db, text)
  }) as typeof prepare
}
const READ_VECTOR = 'SELECT payload FROM ai_results'
const FILES_CHECKED = 'SELECT 1 FROM photos p'
const sorted = (groups: string[][]) => groups.map((g) => [...g].sort()).sort()
const run = () => compareView().run!
const pending = () => !!getDB().prepare("SELECT 1 FROM compare_runs WHERE mode LIKE 'pending-%'").get()
async function complete(action: () => void, status = 'done') {
  const done = Promise.withResolvers<TaskInfo>()
  const stop = onTaskChange(t => { if (t.kind === 'compare' && t.finishedAt && t.status === status) done.resolve(t) })
  const timeout = setTimeout(() => done.reject(Error('核对没有结束')), 3000)
  try { action(); return await done.promise } finally { clearTimeout(timeout); stop() }
}
// 用可选成员和已忽略关系还原测试中明确列出的可选项，实际界面无需枚举。
function available(type: 'exact' | 'similar') {
  const result = run()
  const key = (a: string, b: string) => [a, b].sort().join('-')
  const hidden = new Set(result.excluded.map(([a, b]) => key(a, b)))
  return result[type].flatMap((ids) => ids.flatMap((id, i) => ids.slice(i + 1).flatMap((other) => {
    const pair = key(id, other)
    return hidden.has(pair) || (type === 'similar' && result.files[id].digest === result.files[other].digest) ? [] : [pair]
  }))).sort()
}

beforeEach(() => {
  getDB().exec('DELETE FROM photos; DELETE FROM trash; DELETE FROM compare_ignored; DELETE FROM compare_runs; DELETE FROM file_digests; DELETE FROM ai_results; DELETE FROM ai_switches')
  fs.rmSync(root, { recursive: true, force: true })
  fs.mkdirSync(root, { recursive: true })
  use(model)
})

it('启动和识别通知不补跑全库核对，主动扫描结束才核对', async () => {
  broadcastEvent({ type: 'photos-changed', captureTimesOnly: true })
  broadcastEvent({ type: 'ai-changed' })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(listTasks().some(t => t.kind === 'compare'), false)
  const { enqueueTask } = await import('../src/services/tasks')
  const done = Promise.withResolvers<void>()
  const off = onTaskChange(t => { if (t.kind === 'compare' && t.finishedAt) done.resolve() })
  try {
    enqueueTask({ kind: 'scan', target: root, run: async () => {} })
    await Promise.race([done.promise, new Promise(resolve => setTimeout(resolve, 100))])
    assert(listTasks().some(t => t.kind === 'compare' && t.status === 'done'))
  } finally { off() }
})

it('重开保留扫描和搜图待办，启动通知不更新，下次扫描才替换完整结果', async () => {
  add('a', 'one', 0)
  add('b', 'two')
  await update()
  const old = run().at
  see('b', 0)
  assert.equal(comparisonStatus()[0].changed, true)
  add('c', 'one')
  broadcastEvent({ type: 'photos-changed' })
  unwatch()
  closeDB()
  prepareDB()
  unwatch = watchComparison()
  broadcastEvent({ type: 'ai-changed' })
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(run().at, old)
  assert.equal(pending(), true)
  assert.deepEqual([run().checked, run().total], [2, 3])
  await update()
  assert.equal(pending(), false)
  assert.equal(run().total, 3)
  assert.equal(run().analysed, 2)
  see('c', 0)
  broadcastEvent({ type: 'ai-changed', clipFinished: true })
  assert(listTasks().some(t => t.kind === 'compare' && t.status === 'running'))
  await new Promise(resolve => setTimeout(resolve, 40))
  assert.equal(pending(), false)
})

it('人物主项共享写入按图库合并，关闭扫描后更新仍可手动跨库核对', async () => {
  const { setBackgroundRecognition, enqueueTask } = await import('../src/services/tasks')
  const { comparisonStatus, updateComparison } = await import('../src/services/compareLibrary')
  const { setFeatureDisabled } = await import('../src/services/librarySettings')
  const other = file('second')
  const events: TaskInfo[] = []
  const off = onTaskChange(t => { if (t.kind === 'compare' && t.status === 'queued') events.push(t) })
  try {
    add('a', 'same')
    add('b', 'second')
    add('c', 'same', undefined, 'second/c.jpg', other)
    assert(comparisonStatus().every(l => l.auto))
    setFeatureDisabled(other, 'compare', true)
    enqueueTask({ kind: 'scan', target: other, run: async () => ({ added: 1 }) })
    await complete(() => { enqueueTask({ kind: 'scan', target: root, run: async () => ({ added: 2 }) }) })
    assert.deepEqual(events.map(t => t.target), [root])
    assert.deepEqual([run().checked, run().total], [2, 3])
    assert.equal(pending(), true)
    setBackgroundRecognition('facial-recognition')
    for (const id of ['a', 'b']) {
      see(id, 0)
      broadcastEvent({ type: 'ai-changed' })
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(events.length, 1)
    await complete(() => {
      broadcastEvent({ type: 'ai-changed', completedRoot: root })
      assert.equal(events.length, 2)
      assert.equal(run().analysed, 0)
      setBackgroundRecognition(undefined)
    })
    assert.equal(run().analysed, 2)
    assert.deepEqual(comparisonStatus().map(l => [l.exact, l.similar]), [[2, 2], [0, 0]])
    await complete(() => { updateComparison(other) })
    assert.deepEqual(sorted(run().exact), [['a', 'c']])
    assert.equal(pending(), false)
    assert.equal(comparisonStatus().find(l => l.root === other)?.auto, false)
  } finally {
    off()
    setBackgroundRecognition(undefined)
    setFeatureDisabled(other, 'compare', false)
  }
})

describe('内容相同的文件', () => {
  it('按字节数筛选，两个冷候选首块不同即停，相同只读一遍，相似组另补摘要', async t => {
    const chunk = 1024 * 1024
    const data = Buffer.alloc(2 * chunk + 7, 1)
    for (const name of ['one/a.jpg', 'two/b.jpg', 'c.jpg', 'd.jpg']) {
      const id = path.basename(name, '.jpg')
      const bytes = id === 'c' || id === 'd' ? Buffer.alloc(3 * chunk, id.charCodeAt(0)) : data
      put(name, bytes)
      if (id === 'b') fs.utimesSync(file(name), 1, 1)
      addPhoto(id, name)
    }
    add('e', 'unique')
    add('f', 'similar')
    add('g', 'also similar')
    const reads = new Map<string, number>()
    const count = (name: string, n: number) => reads.set(path.basename(name), (reads.get(path.basename(name)) ?? 0) + n)
    const open = fs.promises.open
    t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
      const handle = await open(...args)
      const read = handle.read.bind(handle)
      t.mock.method(handle, 'read', async (...params: Parameters<typeof read>) => {
        const result = await read(...params)
        count(String(args[0]), result.bytesRead)
        return result
      })
      return handle
    })
    const stream = fs.createReadStream
    t.mock.method(fs, 'createReadStream', (...args: Parameters<typeof stream>) => {
      const input = stream(...args)
      input.on('end', () => count(String(args[0]), input.bytesRead))
      return input
    })
    await update()
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    assert.equal(run().files.a.digest, sha(data))
    assert.deepEqual(Object.fromEntries(reads), { 'a.jpg': data.length, 'b.jpg': data.length, 'c.jpg': chunk, 'd.jpg': chunk })
    reads.clear()
    await update()
    assert.equal(reads.size, 0)
    see('f', 0)
    see('g', 0.01)
    await update({ type: 'ai-changed' })
    assert.deepEqual(Object.fromEntries(reads), { 'f.jpg': 7, 'g.jpg': 12 })
    reads.clear()
    await update()
    assert.equal(reads.size, 0)
  })

  it('库中大小不同，外部改写后按当前大小重新纳入候选', async () => {
    add('a', 'first')
    add('b', 'second')
    await update()
    fs.writeFileSync(file('b.jpg'), 'first')
    await update()
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
  })

  it('外部改写后再加入另一图库的同内容文件，旧大小不影响查重', async () => {
    add('b', 'original', undefined, 'two/b.jpg', file('two'))
    await update()
    fs.writeFileSync(file('two/b.jpg'), 'new')
    await update()
    add('a', 'new', undefined, 'one/a.jpg', file('one'))
    add('c', 'xyz', undefined, 'one/c.jpg', file('one'))
    await update()
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    assert.deepEqual(run().unchecked, [])
  })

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

describe('后台分组', () => {
  it('跨文件夹的相近画面归一组，无关的不列，文件相同的另外成组；垃圾桶里的不算，文件不变', async () => {
    add('a', 'red', 0, 'one/a.jpg')
    add('copy', 'red', 0, 'two/copy.jpg')
    add('edited', 'red, cropped', 0.1, 'three/edited.jpg')
    add('other', 'blue', 1.5, 'one/other.jpg')
    add('gone', 'red', 0, 'one/gone.jpg')
    getDB().prepare("INSERT INTO trash (photoId, addedAt) VALUES ('gone', '')").run()
    const before = fs.statSync(file('one/a.jpg'), { bigint: true })
    await update()
    const r = run()
    assert.deepEqual(sorted(r.exact), [['a', 'copy']])
    assert.deepEqual(sorted(r.similar), [['a', 'copy', 'edited']])
    assert.deepEqual([r.total, r.checked, r.analysed], [4, 4, 4])
    const now = fs.statSync(file('one/a.jpg'), { bigint: true })
    assert.deepEqual([now.mtimeNs, now.ctimeNs, now.size], [before.mtimeNs, before.ctimeNs, before.size])
  })

  it('打开只读已存的结果，不启动更新；还没更新时，移走的照片也不再列出', async () => {
    for (const id of ['a', 'b', 'c']) add(id, 'same', 0)
    await update()
    const tasks = listTasks().length
    getDB().prepare("DELETE FROM photos WHERE id = 'c'").run()
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    assert.equal(listTasks().length, tasks)
  })

  it('新增照片后只补新的，和从头分组的结果一样', async () => {
    add('a', 'a', 0)
    add('b', 'b', 0.1)
    add('x', 'x', 1.4)
    await update()
    assert.deepEqual(sorted(run().similar), [['a', 'b']])
    add('c', 'c', 0.05)
    add('y', 'y', 1.45)
    add('x2', 'x', 1.4)
    await update({ type: 'photos-changed' })
    const added = run()
    assert.deepEqual(sorted(added.similar), [['a', 'b', 'c'], ['x', 'x2', 'y']])
    assert.deepEqual(sorted(added.exact), [['x', 'x2']])
    getDB().exec('DELETE FROM compare_runs')
    await update()
    assert.deepEqual([sorted(run().similar), sorted(run().exact)], [sorted(added.similar), sorted(added.exact)])
  })

  it('没识别的照片不算已核对；识别好以后自动更新', async () => {
    add('a', 'a', 0)
    add('b', 'b')
    await update()
    assert.deepEqual([run().analysed, run().total, run().similar], [1, 2, []])
    see('b', 0.1)
    await update({ type: 'ai-changed' })
    assert.deepEqual([run().analysed, sorted(run().similar)], [2, [['a', 'b']]])
  })

  it('图库的搜图关闭后，已有的结果和分组保留；清除识别结果后只剩相同的文件', async () => {
    add('a', 'a', 0)
    add('a2', 'a', 0)
    add('b', 'b', 0.1, 'other/b.jpg', file('other'))
    await update()
    saveSwitches('clip', [root, file('other')], false)
    await update()
    assert.deepEqual([run().analysed, sorted(run().similar)], [3, [['a', 'a2', 'b']]])
    await aiLibrary.clear('clip', [root, file('other')])
    await update({ type: 'ai-changed' })
    assert.deepEqual([run().analysed, run().similar, sorted(run().exact)], [0, [], [['a', 'a2']]])
  })

  it('换成另一款模型后，不拿原来模型的画面分组充数', async () => {
    add('a', 'a', 0)
    add('b', 'b', 0.1)
    await update()
    const next = { ...model, modelName: 'next' }
    use(next)
    assert.deepEqual([run().analysed, run().similar], [0, []])
    see('a', 0, next)
    see('b', 1.2, next)
    await update({ type: 'ai-changed' })
    assert.deepEqual([run().analysed, run().similar], [2, []])
  })

  it('读不到的文件列为未核对，其余照常分组', async () => {
    for (const id of ['a', 'b', 'c']) add(id, 'same')
    fs.rmSync(file('c.jpg'))
    await update()
    const r = run()
    assert.deepEqual([sorted(r.exact), r.unchecked, r.checked, r.total], [[['a', 'b']], [{ id: 'c', reason: 'unreadable' }], 2, 3])
  })

  it('有配套 RAW 的照片只比较 JPG：JPG 相同就归一组，不管 RAW 有没有另一份', async () => {
    add('a', 'jpg')
    add('b', 'jpg', undefined, 'backup/b.jpg')
    put('a.cr3', 'the only raw')
    getDB().prepare("UPDATE photos SET rawKey = ? WHERE id = 'a'").run(file('a.cr3'))
    await update()
    assert.deepEqual([sorted(run().exact), run().checked, run().total], [[['a', 'b']], 2, 2])
    assert.equal(run().files.a.digest, sha('jpg'))
    assert.deepEqual(getDB().prepare('SELECT path FROM file_digests ORDER BY path').pluck().all(), [file('a.jpg'), file('backup/b.jpg')])
  })

  it('超过 40 份的相同文件也能选择末尾两份', async () => {
    for (let i = 0; i < 42; i++) add(String(i), 'pixels')
    await update()
    assert.equal(run().exact[0].length, 42)
    assert.deepEqual(run().excluded, [])
  })

  it('相近照片只归入一个组，链式命中不能推断两端也相近', () => {
    assert.deepEqual(similarGroups([['a', 'b'], ['b', 'c'], ['c', 'd']]), [['a', 'b'], ['c', 'd']])
    assert.deepEqual(similarGroups([['a', 'b'], ['b', 'c'], ['a', 'c'], ['x', 'y']]), [['a', 'b', 'c'], ['x', 'y']])
  })
})

describe('更新中途出问题', () => {
  /** a、b 相同且已经分好组，又扫描到相同的 c */
  async function seed() {
    add('a', 'same', 0)
    add('b', 'same', 0)
    add('near', 'near', 0.1)
    await update()
    add('c', 'same', 0)
  }
  const all = [['a', 'b', 'c']]

  it('无效的识别结果只跳过那一张，不算已核对，新文件照常查重；重新识别后补上', async () => {
    await seed()
    add('d', 'zero')
    add('e', 'not a number')
    for (const [id, x] of [['d', 0], ['e', NaN]] as const) writeResult(model, photo(id)!, Buffer.from(new Float32Array([x, 0]).buffer), null)
    await update({ type: 'photos-changed' })
    for (let i = 0; i < 2; i++) {
      assert.deepEqual([sorted(run().exact), sorted(run().similar)], [all, [['a', 'b', 'c', 'near']]])
      assert.deepEqual([run().checked, run().analysed, run().total], [6, 4, 6])
      see('c', 0)
      await update({ type: 'ai-changed' })
    }
    see('d', 0.05)
    await update({ type: 'ai-changed' })
    assert.deepEqual([sorted(run().similar), run().analysed], [[['a', 'b', 'c', 'd', 'near']], 5])
  })

  it('几份相同的文件里，一份的识别结果无效时用另一份的', async () => {
    add('a', 'same')
    writeResult(model, photo('a')!, Buffer.alloc(8), null)
    add('b', 'same', 0)
    add('near', 'near', 0.1)
    await update()
    assert.deepEqual([sorted(run().similar), run().analysed, run().total], [[['a', 'b', 'near']], 2, 3])
  })

  it('算到一半识别结果被清除：不报错，新文件照常查重，画面分组不留旧的', async () => {
    await seed()
    when(READ_VECTOR, () => aiLibrary.clear('clip', [root]))
    await update({ type: 'photos-changed' })
    assert.deepEqual(sorted(run().exact), all)
    await update({ type: 'ai-changed' })
    assert.deepEqual([sorted(run().exact), run().similar, run().analysed], [all, [], 0])
    for (const id of ['a', 'near']) see(id, 0)
    await update({ type: 'ai-changed' })
    assert.deepEqual([sorted(run().similar), run().analysed], [[['a', 'b', 'c', 'near']], 2])
  })

  it('算到一半换了模型：新文件照常查重，不混入旧模型的分组，下次更新按新模型分', async () => {
    await seed()
    const next = { ...model, modelName: 'next' }
    when(READ_VECTOR, () => use(next))
    await update({ type: 'photos-changed' })
    assert.deepEqual([sorted(run().exact), run().similar, run().analysed], [all, [], 0])
    see('a', 0, next)
    see('near', 1.2, next)
    await update({ type: 'ai-changed' })
    assert.deepEqual([sorted(run().exact), run().similar, run().analysed], [all, [], 2])
  })

  it('画面比较失败：新文件照常查重，原来的画面分组还在；不自己重试，下次更新补上', async () => {
    await seed()
    when(READ_VECTOR, () => { throw new Error('test') })
    await update({ type: 'photos-changed' }, 'failed')
    assert.deepEqual([sorted(run().exact), sorted(run().similar)], [all, [['a', 'b', 'near']]])
    const tasks = listTasks().length
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(listTasks().length, tasks)
    broadcastEvent({ type: 'ai-changed', clipFinished: true })
    assert.equal(listTasks().length, tasks)
    await update()
    assert.deepEqual([sorted(run().similar), run().analysed], [[['a', 'b', 'c', 'near']], 4])
  })

  it('还没存下就失败或停止的，识别结果没变化也会在下次更新时补上', async () => {
    await seed()
    when(FILES_CHECKED, () => { throw new Error('test') })
    await update({ type: 'photos-changed' }, 'failed')
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    const off = onTaskChange((t) => {
      if (t.kind !== 'compare' || t.status !== 'running') return
      off()
      cancelTask(t.id)
    })
    await update({ type: 'photos-changed' }, 'cancelled')
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    const stopped = listTasks()[0].id
    broadcastEvent({ type: 'ai-changed', clipFinished: true })
    assert.equal(listTasks()[0].id, stopped)
    await update()
    assert.deepEqual([sorted(run().exact), run().analysed], [all, 4])
  })

  it('核对后又被改动的文件只算一份未核对，反复更新张数不变；重新扫描后恢复', async () => {
    add('a', 'a', 0)
    add('b', 'b')
    fs.linkSync(file('b.jpg'), file('link.jpg'))
    addPhoto('link', 'link.jpg')
    add('c', 'c', 1.4)
    await update()
    assert.deepEqual([run().checked, run().total], [3, 3])
    fs.writeFileSync(file('b.jpg'), 'overwritten')
    see('b', 0.1)
    for (let i = 0; i < 3; i++) {
      await update({ type: 'ai-changed' })
      assert.deepEqual([run().checked, run().total, run().analysed, run().unchecked], [2, 3, 2, [{ id: 'b', reason: 'changed' }]])
      assert.deepEqual(run().similar, [])
      see('c', 1.4)
    }
    await update()
    assert.deepEqual([run().checked, run().total, run().unchecked, sorted(run().similar)], [3, 3, [], [['a', 'b']]])
  })

  it('未核对的照片不在图库里以后，不再占张数', async () => {
    add('a', 'a', 0)
    add('b', 'b')
    await update()
    fs.writeFileSync(file('b.jpg'), 'overwritten')
    see('b', 0.1)
    await update({ type: 'ai-changed' })
    assert.deepEqual([run().checked, run().total], [1, 2])
    getDB().prepare("INSERT INTO trash (photoId, addedAt) VALUES ('b', '')").run()
    see('a', 0)
    await update({ type: 'ai-changed' })
    assert.deepEqual([run().checked, run().total, run().unchecked], [1, 1, []])
  })

  it('同一个文件的几条路径都读不到，只算一份未核对', async () => {
    add('a', 'a')
    add('b', 'b')
    fs.linkSync(file('b.jpg'), file('link.jpg'))
    addPhoto('link', 'link.jpg')
    await update()
    for (const name of ['b.jpg', 'link.jpg']) fs.rmSync(file(name))
    for (let i = 0; i < 2; i++) {
      await update()
      assert.deepEqual([run().checked, run().total, run().unchecked], [1, 2, [{ id: 'b', reason: 'unreadable' }]])
    }
  })
})

describe('忽略与找回', () => {
  /** a、b、c 三份相同，d 与它们画面相似 */
  async function seed() {
    for (const id of ['a', 'b', 'c']) add(id, 'same', 0)
    add('d', 'near', 0.1)
    await update()
  }
  const ignore = (a: string, b: string) => {
    const digest = (id: string) => sha(fs.readFileSync(file(`${id}.jpg`)))
    return ignorePair({ a, b, digestA: digest(a), digestB: digest(b) })
  }

  it('只隐藏这一对，不影响其他配对；找回后都回来', async () => {
    await seed()
    await ignore('b', 'a')
    assert.deepEqual(available('exact'), ['a-c', 'b-c'])
    // 两次操作可能在同一毫秒完成。固定第一条的时间，明确验证按忽略时间倒序返回。
    getDB().prepare('UPDATE compare_ignored SET ignoredAt = ? WHERE photoA = ? AND photoB = ?')
      .run('2000-01-01T00:00:00.000Z', 'a', 'b')
    await ignore('d', 'a')
    assert.deepEqual(available('similar'), ['b-d', 'c-d'])
    assert.deepEqual((await ignoredPairs()).map((p) => [p.a, p.b, p.exact]), [['a', 'd', false], ['a', 'b', true]])
    restorePair({ a: 'd', b: 'a' })
    restorePair({ a: 'a', b: 'b' })
    assert.deepEqual(available('similar'), ['a-d', 'b-d', 'c-d'])
    assert.deepEqual(available('exact'), ['a-b', 'a-c', 'b-c'])
    assert.equal(compareView().ignoredCount, 0)
    assert.throws(() => restorePair({ a: 'a', b: 'b' }), /不在已忽略里/)
  })

  it('重启、重新分组后仍是忽略；两张的组忽略后不再列出', async () => {
    await seed()
    add('x', 'x', 1.4)
    add('y', 'y', 1.45)
    await update()
    await ignore('a', 'b')
    await ignore('x', 'y')
    closeDB()
    prepareDB()
    await update()
    assert.deepEqual(available('exact'), ['a-c', 'b-c'])
    assert.deepEqual(available('similar'), ['a-d', 'b-d', 'c-d'])
    assert.equal(run().similar.length, 1)
  })

  it('内容变了，旧的忽略不再用；改回来又生效', async () => {
    await seed()
    await ignore('a', 'd')
    fs.writeFileSync(file('d.jpg'), 'edited')
    assert.deepEqual(await ignoredPairs(), [])
    await update()
    assert.equal(compareView().ignoredCount, 0)
    assert.deepEqual(available('similar'), ['a-d', 'b-d', 'c-d'])
    fs.writeFileSync(file('d.jpg'), 'near')
    await update()
    assert.equal(compareView().ignoredCount, 1)
  })

  it('界面上的结果过时后不能忽略', async () => {
    await seed()
    const digest = sha('same')
    fs.writeFileSync(file('b.jpg'), 'changed')
    await assert.rejects(ignorePair({ a: 'a', b: 'b', digestA: digest, digestB: digest }), /请等待图库更新/)
    await assert.rejects(ignorePair({ a: 'a', b: 'a', digestA: digest, digestB: digest }))
    await assert.rejects(ignorePair({ a: 'a', b: 'none', digestA: digest, digestB: digest }), /照片不存在/)
    assert.equal(compareView().ignoredCount, 0)
  })

  it('删掉的照片不再列；到期后清除忽略记录', async () => {
    await seed()
    await ignore('a', 'b')
    getDB().prepare("DELETE FROM photos WHERE id = 'b'").run()
    assert.deepEqual(available('exact'), ['a-c'])
    assert.equal(compareView().ignoredCount, 0)
    getDB().prepare("INSERT INTO deleted_photos (photoId, deletedAt) VALUES ('b', '2020-01-01')").run()
    purgeDeletedPhotos()
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM compare_ignored').pluck().get(), 0)
  })

  it('硬链接：同一个文件的几条路径合成一份，忽略其中一条路径就是忽略这份文件', async () => {
    add('a', 'pixels')
    fs.linkSync(file('a.jpg'), file('link.jpg'))
    addPhoto('link', 'link.jpg')
    add('b', 'pixels')
    await update()
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    assert.deepEqual(run().files.a.aliases, ['link'])
    assert.equal(run().total, 2)
    await ignore('link', 'b')
    assert.deepEqual(run().exact, [])
  })
})

it('旧索引没有图库路径时按当前归属补入向量，清除不受其他库开关或后台识别影响', async () => {
  const { setFeatureDisabled } = await import('../src/services/librarySettings')
  const other = file('other')
  add('a', 'one')
  add('b', 'two', 0, 'other/b.jpg', other)
  await update()
  getDB().exec("UPDATE compare_runs SET data=json_remove(data,'$.checked[0].root','$.checked[1].root') WHERE mode='library-index-v1'")
  see('a', 0)
  await complete(() => broadcastEvent({ type: 'ai-changed', completedRoot: root }))
  assert.deepEqual(sorted(run().similar), [['a', 'b']])
  setFeatureDisabled(other, 'compare', true)
  try {
    saveSwitches('clip', [other], false) // 保持另一库关闭，避免真的派发识别
    setBackgroundRecognition('ocr')
    await aiLibrary.clear('clip', [root])
    await new Promise(r => setTimeout(r, 15))
    await complete(() => setBackgroundRecognition(undefined))
    assert.deepEqual([run().similar, run().analysed], [[], 1])
  } finally { setBackgroundRecognition(undefined); setFeatureDisabled(other, 'compare', false) }
})

it('跨库文件大小在盘上改变后用实测大小比较，读取结果不再统计搜图签名', async () => {
  const other = file('other')
  add('b', 'shorter', undefined, 'other/b.jpg', other)
  await update()
  put('other/b.jpg', 'same')
  await complete(() => updateComparison(other))
  add('a', 'same')
  await complete(() => updateComparison(root))
  const db = getDB()
  const prepare = db.prepare
  try {
    db.prepare = ((sql: string) => {
      assert.doesNotMatch(sql, /FROM ai_results/i)
      return prepare.call(db, sql)
    }) as typeof prepare
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    assert.equal(run().checked, 2)
  } finally { db.prepare = prepare }
})

it('单库画面比较失败仍发布文件，停止后相同通知不会重试', async () => {
  add('a', 'a', 0)
  add('b', 'b', 0)
  await update()
  add('c', 'a', 0)
  when(READ_VECTOR, () => { throw Error('test') })
  await complete(() => updateComparison(root), 'failed')
  assert.deepEqual(sorted(run().exact), [['a', 'c']])
  assert.deepEqual(sorted(run().similar), [['a', 'b']])
  const seen: string[] = []
  const off = onTaskChange(t => { if (t.kind === 'compare' && t.status === 'queued') seen.push(t.id) })
  try {
    broadcastEvent({ type: 'ai-changed', clipFinished: true })
    await complete(() => cancelTask(updateComparison(root).id), 'cancelled')
    broadcastEvent({ type: 'ai-changed', clipFinished: true })
    assert.equal(seen.length, 1)
  } finally { off() }
})

it('扫描子目录后更新父图库，停止扫描也恢复因让路中断的手动任务', async () => {
  const { setFeatureDisabled } = await import('../src/services/librarySettings')
  add('a', 'same', undefined, 'sub/a.jpg')
  add('b', 'same')
  await complete(() => enqueueTask({ kind: 'scan', target: file('sub'), run: async () => {} }))
  assert.deepEqual(sorted(run().exact), [['a', 'b']])
  setFeatureDisabled(root, 'compare', true)
  try {
    add('c', 'same')
    await complete(() => {
      const manual = updateComparison(root)
      enqueueTask({ kind: 'scan', target: root, run: async ctx => {
        broadcastEvent({ type: 'trash-changed' })
        cancelTask(listTasks().find(t => t.kind === 'scan' && t.status === 'running')!.id)
        return { cancelled: ctx.cancelled() }
      } })
      assert(listTasks().find(t => t.id === manual.id)?.cancelling)
    })
    assert.deepEqual(sorted(run().exact), [['a', 'b', 'c']])
  } finally { setFeatureDisabled(root, 'compare', false) }
})

it('扫描期间从垃圾桶恢复另一库的照片，扫描失败后也更新跨库分组', async () => {
  add('a', 'same')
  add('b', 'same', undefined, 'second/b.jpg', file('second'))
  getDB().exec("INSERT INTO trash (photoId, addedAt) VALUES ('b', '')")
  await update()
  assert.equal(run().total, 1)
  await complete(() => enqueueTask({ kind: 'scan', target: root, run: async () => {
    getDB().exec('DELETE FROM trash')
    broadcastEvent({ type: 'trash-changed' })
    throw Error('test')
  } }))
  assert.deepEqual(sorted(run().exact), [['a', 'b']])
  assert.equal(run().total, 2)
})

it('单库待办跟随目录迁移，移除图库时清理', async () => {
  const { moveLibrarySettings, deleteLibrarySettings, pendingKey } = await import('../src/services/librarySettings')
  const next = file('moved')
  getDB().prepare('INSERT INTO compare_runs VALUES (?, ?)').run(pendingKey(root), 'true')
  moveLibrarySettings(root, next)
  assert.deepEqual(getDB().prepare('SELECT mode FROM compare_runs').pluck().all(), [pendingKey(next)])
  deleteLibrarySettings(next)
  assert.equal(pending(), false)
})

it('另一库的扫描优先于排队的分组，扫描被取消后按原范围恢复', async () => {
  add('a', 'same')
  add('b', 'same')
  const other = file('other')
  setBackgroundRecognition('ocr')
  try {
    const queued = updateComparison(root)
    assert.equal(queued.status, 'queued')
    const scan = enqueueTask({ kind: 'scan', target: other, run: async () => {} }).task
    assert.equal(listTasks().find(t => t.id === queued.id)?.status, 'cancelled')
    const resumed = await complete(() => {
      cancelTask(scan.id)
      setBackgroundRecognition(undefined)
    })
    assert.equal(resumed.target, root)
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
  } finally { setBackgroundRecognition(undefined) }
})

it('垃圾桶变更中断已关闭自动更新的手动核对后，仍按原范围完成', async () => {
  const { setFeatureDisabled } = await import('../src/services/librarySettings')
  add('a', 'same')
  add('b', 'same')
  setFeatureDisabled(root, 'compare', true)
  try {
    const resumed = await complete(() => {
      const first = updateComparison(root)
      broadcastEvent({ type: 'trash-changed' })
      assert.equal(listTasks().find(t => t.id === first.id)?.cancelling, true)
    })
    assert.equal(resumed.target, root)
    assert.deepEqual(sorted(run().exact), [['a', 'b']])
    assert.equal(pending(), false)
  } finally { setFeatureDisabled(root, 'compare', false) }
})

it('隔离数据库重置后重新扫描，重新发布文件分组', async () => {
  const { PATHS } = await import('../src/config')
  const { resetDatabase } = await import('../src/services/reset')
  const { scanOnce } = await import('../src/services/scan')
  const { default: sharp } = await import('sharp')
  for (const dir of [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH]) assert.match(dir, /photomap-test-/)
  const jpg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#abcdef' } }).jpeg().toBuffer()
  put('a.jpg', jpg)
  put('b.jpg', jpg)
  assert.equal((await resetDatabase()).success, true)
  await complete(() => enqueueTask({ kind: 'scan', target: root, run: async () => {
    const result = await scanOnce(root, () => {}, 1)
    return { added: result.added }
  } }))
  assert.deepEqual([run().total, run().checked, run().exact[0]?.length], [2, 2, 2])
})

it('向量缓存按保存的上限生效，低内存分块增量保留同分顺序和分组', async t => {
  const resume = await pauseComparison()
  t.after(resume)
  const { pictureSource, updatePictures } = await import('../src/services/comparePictures')
  const { pictureMemoryLimit, setPictureMemoryLimit } = await import('../src/services/librarySettings')
  const { modelKey } = await import('../src/services/ai/client')
  const db = getDB()
  const source = pictureSource()!
  const insert = db.prepare("INSERT INTO ai_results(task,model,photoId,fingerprint,payload) VALUES ('clip',?,?,?,?)")
  const rows = Array.from({ length: 600 }, (_, i) => {
    const id = String(i).padStart(4, '0')
    const payload = Buffer.from(new Float32Array([1, (i % 7) / 100]).buffer)
    const row = Number(insert.run(modelKey(model), id, 'v', payload).lastInsertRowid)
    return { id, root, row, version: 'v' }
  })
  const ctx = { signal: new AbortController().signal, cancelled: () => false, report() {} }
  const previous = await updatePictures(source, rows.filter((_, i) => i % 3 === 0), id => id, undefined, ctx)
  const free = t.mock.method(os, 'freemem', () => 1500000)
  const prepare = db.prepare
  let reads = 0
  db.prepare = ((sql: string) => {
    const statement = prepare.call(db, sql)
    if (sql.startsWith(READ_VECTOR)) {
      const get = statement.get.bind(statement)
      statement.get = (...args: unknown[]) => { reads++; return get(...args) }
    }
    return statement
  }) as typeof prepare
  try {
    setPictureMemoryLimit(32)
    assert.equal(pictureMemoryLimit(), 32)
    const all = await updatePictures(source, rows, id => id, previous.graph, ctx)
    assert.equal(reads, rows.length)
    assert.equal(free.mock.callCount(), 0)
    reads = 0
    setPictureMemoryLimit(0)
    const progress: [number, number, string?][] = []
    const limited = await updatePictures(source, rows, id => id, previous.graph, {
      ...ctx, report: (done, total, phase) => progress.push([done, total, phase]),
    })
    const split = progress.findIndex(([, , phase]) => phase === 'similar')
    for (const [phase, events, total] of [
      ['vectors', progress.slice(0, split), rows.length],
      ['similar', progress.slice(split), 400 * rows.length],
    ] as const) {
      assert.deepEqual(events[0], [0, total, phase])
      assert.deepEqual(events.at(-1), [total, total, phase])
      for (const [i, [done, count, stage]] of events.entries()) {
        assert.equal(stage, phase)
        assert.equal(count, total)
        if (i) assert.ok(done >= events[i - 1][0])
      }
    }
    assert.equal(free.mock.callCount(), 1)
    assert.ok(reads > rows.length)
    assert.deepEqual(limited, all)
  } finally {
    db.prepare = prepare
    setPictureMemoryLimit(0)
  }
})

it('只新增一张时，已比较的旧向量共用临时空间，不再申请第二片缓存', async t => {
  const resume = await pauseComparison()
  t.after(resume)
  const { pictureSource, updatePictures } = await import('../src/services/comparePictures')
  const { modelKey } = await import('../src/services/ai/client')
  const wide = { ...model, dimension: 768 }
  use(wide)
  const source = pictureSource()!
  const insert = getDB().prepare("INSERT INTO ai_results(task,model,photoId,fingerprint,payload) VALUES ('clip',?,?,?,?)")
  const rows = Array.from({ length: 400 }, (_, i) => {
    const id = String(i).padStart(4, '0')
    const vector = new Float32Array(wide.dimension!)
    vector[i % 100] = 1
    const row = Number(insert.run(modelKey(wide), id, 'v', Buffer.from(vector.buffer)).lastInsertRowid)
    return { id, root, row, version: 'v' }
  })
  const ctx = { signal: new AbortController().signal, cancelled: () => false, report() {} }
  const previous = await updatePictures(source, rows.slice(0, -1), id => id, undefined, ctx)
  const expected = await updatePictures(source, rows, id => id, undefined, ctx)
  t.mock.method(os, 'freemem', () => 1024 ** 3)
  const views = t.mock.method(Float32Array.prototype, 'subarray')
  const actual = await updatePictures(source, rows, id => id, previous.graph, ctx)
  const slabs = new Set(views.mock.calls.map(call => call.this.buffer))
  assert.equal(slabs.size, 1)
  assert.deepEqual(actual, expected)
})

it('分批读取图库分组状态与同步结果一致，跨页排除错误尺寸、垃圾桶和无预览照片', async () => {
  const { libraryComparisonStatus } = await import('../src/services/compareLibrary')
  const { picturePages, pictureSource } = await import('../src/services/comparePictures')
  const { modelKey } = await import('../src/services/ai/client')
  const db = getDB()
  const putPhoto = db.prepare('INSERT INTO photos(id, storageKey, scanRoot, rawNoPreview) VALUES(?,?,?,?)')
  const insert = db.prepare("INSERT INTO ai_results(task,model,photoId,fingerprint,payload) VALUES ('clip',?,?,?,?)")
  const key = modelKey(model)
  db.transaction(() => {
    for (let i = 0; i < 520; i++) {
      const id = String(i).padStart(4, '0')
      putPhoto.run(id, file(id + '.jpg'), root, i === 3 ? 1 : null)
      insert.run(key, id, 'v', i === 0 ? null : Buffer.alloc(i === 1 ? 4 : 8))
    }
    db.exec("INSERT INTO trash(photoId,addedAt) VALUES('0002',datetime('now'))")
  })()
  const rows = [...picturePages(pictureSource())].flat()
  assert.equal(rows.length, 516)
  assert.equal(rows[0].id, '0004')
  assert.equal(rows.at(-1)?.id, '0519')
  const [a, b] = await Promise.all([libraryComparisonStatus(), libraryComparisonStatus()])
  assert.equal(a, b)
  db.exec("UPDATE photos SET rating=3 WHERE id='0010'")
  assert.deepEqual(a, comparisonStatus())
})

it('分组只带实际成员，增加无关照片不增加查询次数', async () => {
  add('a', 'same')
  add('b', 'same')
  await update()
  const expected = run()
  const db = getDB()
  function measure(start: number) {
    for (let i = start; i < start + 40; i++) add('other' + i, String(i))
    const prepare = db.prepare
    let calls = 0
    db.prepare = new Proxy(prepare, { apply(target, self, args) {
      const stmt = Reflect.apply(target, self, args)
      for (const key of ['get', 'all', 'iterate']) {
        stmt[key] = new Proxy(stmt[key], { apply(fn, ctx, values) {
          calls++
          return Reflect.apply(fn, ctx, values)
        } })
      }
      return stmt
    } })
    try {
      assert.deepEqual(run(), { ...expected, total: expected.total + start + 40 })
      return calls
    } finally { db.prepare = prepare }
  }
  assert.equal(measure(0), measure(40))
})

it('其他连接改动比较索引后，核对数按新索引统计', async () => {
  const { default: Database } = await import('better-sqlite3')
  add('a', 'same')
  add('b', 'same')
  await update()
  assert.equal(run().checked, 2)
  const other = new Database(getDB().name)
  try {
    other.exec("UPDATE compare_runs SET data=json_remove(data,'$.checked[0]') WHERE mode='library-index-v1'")
    assert.equal(run().checked, 1)
  } finally { other.close() }
})
