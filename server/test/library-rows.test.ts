import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { useTempHome } from './helpers'
// 界面的纯函数：什么时候重读、哪些行播插入动画
import { addScanNotice, finishedScanIds, insertedRows, listOutOfDate, rowScanStatus, unreadScans } from '../../web/src/components/library/libraryRows'

const home = useTempHome()
const { getDB, prepareDB } = await import('../src/db')
const { listLibraries } = await import('../src/services/libraries')
const { cancelTask, enqueueTask } = await import('../src/services/tasks')
const { libraryKeyOf } = await import('../src/services/scanTask')

prepareDB()
const db = getDB()
after(async () => {
  await home.cleanup()
})

const dir = (name: string) => {
  const p = path.join(home.dir, name)
  fs.mkdirSync(p, { recursive: true })
  return libraryKeyOf(p)
}
const addPhoto = (root: string, id: string) =>
  db.prepare("INSERT INTO photos (id, storageKey, width, height, mimeType, scanRoot) VALUES (?, ?, 10, 10, 'image/jpeg', ?)").run(id, `${root}/${id}.jpg`, root)

/** 登记一个由测试控制什么时候结束的扫描任务 */
function scan(root: string) {
  let finish!: (error?: Error) => void
  const done = new Promise<void>((resolve, reject) => {
    finish = (error) => (error ? reject(error) : resolve())
  })
  const { task } = enqueueTask({ kind: 'scan', target: root, run: () => done })
  return { task, finish: async (error?: Error) => (finish(error), await new Promise((r) => setTimeout(r, 10))) }
}
const rows = async () => (await listLibraries()).map((l) => [path.basename(l.root!), l.pending, l.photoCount])

describe('扫描中的新图库占位行', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(dir)

  it('按最终位置排进列表，第一张照片入库后原位换成真实数据，扫描结束也不消失', async () => {
    addPhoto(a, 'a1')
    addPhoto(c, 'c1')
    const s = scan(b)
    assert.deepEqual(await rows(), [['a', false, 1], ['b', true, 0], ['c', false, 1]])
    addPhoto(b, 'b1')
    assert.deepEqual(await rows(), [['a', false, 1], ['b', false, 1], ['c', false, 1]])
    await s.finish()
    assert.deepEqual(await rows(), [['a', false, 1], ['b', false, 1], ['c', false, 1]])
  })

  it('没扫到照片、失败、取消：占位行撤掉；排队中的也有占位行', async () => {
    const [d, e, f] = ['d', 'e', 'f'].map(dir)
    const s1 = scan(d)
    const s2 = scan(e)
    const s3 = scan(f)
    const pending = async () => (await listLibraries()).filter((l) => l.pending).map((l) => path.basename(l.root!))
    assert.deepEqual(await pending(), ['d', 'e', 'f'])
    cancelTask(s3.task.id)
    assert.deepEqual(await pending(), ['d', 'e'])
    await s1.finish()
    assert.deepEqual(await pending(), ['e'])
    await s2.finish(new Error('读不了'))
    assert.deepEqual(await pending(), [])
  })
})

describe('界面什么时候重读图库列表', () => {
  const real = { root: 'D:/a' }
  const placeholder = { root: 'D:/b', pending: true }

  it('扫描中的文件夹还没有行，或占位行的扫描已结束时重读；读到新列表前占位行不撤', () => {
    assert.equal(listOutOfDate([real], ['D:/b']), true)
    assert.equal(listOutOfDate([real, placeholder], ['d:\\b']), false)
    assert.equal(listOutOfDate([real, placeholder], []), true)
    assert.equal(listOutOfDate([real], ['D:/a']), false)
    assert.equal(listOutOfDate([real], []), false)
  })

  it('只有因扫描新出现的行播插入动画，原位替换和别的变化不播', () => {
    assert.deepEqual(insertedRows([real], [real, placeholder], ['D:/b']), [placeholder])
    assert.deepEqual(insertedRows([real, placeholder], [real, { root: 'D:/b' }], ['D:/b']), [])
    // 重新指定位置之类换了根，没有扫描
    assert.deepEqual(insertedRows([real], [{ root: 'E:/a' }], []), [])
  })
})

describe('扫描结束到读到新列表之间', () => {
  // 扫描途中读到过一次：48 张。任务结束后、下一次列表回来前，不能把这个旧张数露出来
  const row = { root: 'D:/b' }
  const running = [{ id: 't1', kind: 'scan', target: 'D:/b', status: 'running' }]
  const done = [{ id: 't1', kind: 'scan', target: 'D:/b', status: 'done' }]

  it('结束后没读过列表时仍显示「正在扫描」，读到结束之后的列表才换成张数（新图库和重新扫描一样）', () => {
    let settled = new Set<string>()
    // 扫描中开始的读取，回来时不算数
    const early = finishedScanIds(running)
    settled = new Set([...settled, ...early])
    assert.equal(rowScanStatus(row, unreadScans(done, settled), 0), '正在扫描')
    assert.equal(rowScanStatus({ ...row, pending: true }, unreadScans(done, settled), 0), '正在扫描')
    // 别的图库不受影响
    assert.equal(rowScanStatus({ root: 'D:/a' }, unreadScans(done, settled), 0), null)
    settled = new Set([...settled, ...finishedScanIds(done)])
    assert.equal(rowScanStatus(row, unreadScans(done, settled), 0), null)
  })

  it('取消、失败的扫描同样处理；别的任务不算', () => {
    for (const status of ['cancelled', 'failed']) assert.equal(unreadScans([{ ...done[0], status }], new Set()).length, 1)
    assert.equal(unreadScans([{ ...done[0], kind: 'thumb' }], new Set()).length, 0)
  })

  it('列表一直读不到时不停在「正在扫描」', () => {
    const unread = unreadScans(done, new Set())
    assert.equal(rowScanStatus(row, unread, 2), '正在扫描')
    assert.equal(rowScanStatus(row, unread, 3), null)
    assert.equal(rowScanStatus({ ...row, pending: true }, unread, 3), '读取失败')
  })
})

describe('添加图库的扫描结束后、列表里没有它时的提示', () => {
  const task = (status: string, error?: string) => ({ id: 't9', kind: 'scan', target: 'D:/空', status, error })
  const other = [{ root: 'D:/a' }]

  it('扫描中、结束后列表还没读到：先不提示', () => {
    for (const s of ['queued', 'running']) assert.equal(addScanNotice(task(s), [], other, null).settled, false)
    assert.equal(addScanNotice(task('done'), [task('done')], other, '扫描完成：没有新照片').settled, false)
  })

  it('没有照片：用扫描结果原文；取消时不说成没有新照片；失败时给原因', () => {
    assert.deepEqual(addScanNotice(task('done'), [], other, '扫描完成：没有新照片'), { settled: true, text: '扫描完成：没有新照片' })
    assert.equal(addScanNotice(task('cancelled'), [], other, '扫描已停止').text, '扫描已停止')
    assert.equal(addScanNotice(task('failed', '文件夹读不了'), [], other, null).text, '扫描失败：文件夹读不了')
    assert.equal(addScanNotice(task('failed'), [], other, null).text, '扫描失败：未知错误')
  })

  it('列表里有这个图库时不提示', () => {
    assert.deepEqual(addScanNotice(task('done'), [], [{ root: 'd:\\空' }], '扫描完成：新增 3 张'), { settled: true, text: null })
  })
})
