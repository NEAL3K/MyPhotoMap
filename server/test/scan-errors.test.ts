import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缓存路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { scanOnce, normalizeKey } = await import('../src/services/scan')
const errorsModule = await import('../src/services/scanErrors')
const { listScanErrors, getScanErrorCount, classifyScanError, recordScanErrors, revealScanError, SCAN_ERRORS_MAX } = errorsModule
const { removeLibrary } = await import('../src/services/libraries')
const { applyRelocate } = await import('../src/services/libraryRelocate')
const { exiftool } = await import('exiftool-vendored')

prepareDB()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

beforeEach(() => {
  getDB().exec("DELETE FROM photos; DELETE FROM settings")
})

async function makeLibrary(name: string) {
  const lib = normalizeKey(path.join(home.dir, name))
  fs.rmSync(lib, { recursive: true, force: true })
  fs.mkdirSync(`${lib}/sub`, { recursive: true })
  await sharp({ create: { width: 32, height: 24, channels: 3, background: '#789' } }).jpeg().toFile(`${lib}/ok.jpg`)
  return lib
}
const bad = (file: string) => fs.writeFileSync(file, 'not an image')
const rels = (root: string) => listScanErrors(root).items.map((i) => i.rel).sort()

describe('扫描出错明细', () => {
  it('保存、下次扫描按新结果更新、全部修好后清除', async () => {
    const lib = await makeLibrary('a')
    bad(`${lib}/broken.jpg`)
    bad(`${lib}/sub/broken2.jpg`)
    const r = await scanOnce(lib, undefined, 1)
    assert.equal(r.errors, 2)
    assert.equal(getScanErrorCount(lib), r.errors)
    assert.deepEqual(rels(lib), ['broken.jpg', 'sub/broken2.jpg'])
    assert.equal(listScanErrors(lib).items[0].reason, '不是图片，或格式不支持')

    fs.rmSync(`${lib}/broken.jpg`)
    await scanOnce(lib, undefined, 1)
    assert.deepEqual(rels(lib), ['sub/broken2.jpg'])

    // 只扫子文件夹：记在外层图库名下，只更新子文件夹里的
    bad(`${lib}/broken3.jpg`)
    await scanOnce(lib, undefined, 1)
    fs.rmSync(`${lib}/sub/broken2.jpg`)
    await scanOnce(`${lib}/sub`, undefined, 1)
    assert.deepEqual(rels(lib), ['broken3.jpg'])

    fs.rmSync(`${lib}/broken3.jpg`)
    await scanOnce(lib, undefined, 1)
    assert.equal(getScanErrorCount(lib), 0)
  })

  it('停止扫描：保留已遇到和还没处理到的错误', async () => {
    const lib = await makeLibrary('b')
    bad(`${lib}/a-broken.jpg`)
    bad(`${lib}/z-broken.jpg`)
    await scanOnce(lib, undefined, 1)
    let processed = 0
    const r = await scanOnce(lib, (p) => { processed = p.processed }, 1, () => processed >= 1)
    assert.equal(r.cancelled, true)
    assert.deepEqual(rels(lib), ['a-broken.jpg', 'z-broken.jpg'])
  })

  it('超过上限只存前面的，总数照实', () => {
    const root = 'D:/big'
    const errors = Array.from({ length: SCAN_ERRORS_MAX + 100 }, (_, i) => ({ file: `${root}/${i}.jpg`, reason: 'corrupt' as const }))
    const input = { scanRoot: root, errors, processed: new Set(errors.map((e) => e.file)), unreadableDirs: new Set<string>(), partial: false }
    recordScanErrors(input)
    assert.equal(listScanErrors(root).items.length, SCAN_ERRORS_MAX)
    assert.equal(getScanErrorCount(root), SCAN_ERRORS_MAX + 100)
    // 什么都没来得及处理就停了：总数不能变少
    recordScanErrors({ ...input, errors: [], processed: new Set(), partial: true })
    assert.equal(getScanErrorCount(root), SCAN_ERRORS_MAX + 100)
  })

  it('重新指定位置后路径跟着走，移除图库时清掉', async () => {
    const lib = await makeLibrary('c')
    bad(`${lib}/broken.jpg`)
    await scanOnce(lib, undefined, 1)
    const next = `${lib}-moved`
    fs.renameSync(lib, next)
    await applyRelocate(lib, next)
    assert.equal(listScanErrors(next).items[0].path, `${next}/broken.jpg`)
    assert.equal(getScanErrorCount(lib), 0)
    await removeLibrary(next)
    assert.equal(getScanErrorCount(next), 0)
  })

  it('只能打开明细里记着的文件', async () => {
    const lib = await makeLibrary('d')
    bad(`${lib}/broken.jpg`)
    await scanOnce(lib, undefined, 1)
    assert.equal(revealScanError(lib, 'ok.jpg'), 'not-found')
    assert.equal(revealScanError(lib, '../x.jpg'), 'not-found')
    fs.rmSync(`${lib}/broken.jpg`)
    assert.equal(revealScanError(lib, 'broken.jpg'), 'inaccessible')
  })

  it('底层报错归类', () => {
    const fsError = (code: string) => Object.assign(new Error('x'), { code })
    assert.equal(classifyScanError(fsError('EACCES')), 'permission')
    assert.equal(classifyScanError(fsError('EBUSY')), 'busy')
    assert.equal(classifyScanError(new Error('Input file contains unsupported image format')), 'unsupported')
    assert.equal(classifyScanError(new Error('VipsJpeg: premature end of JPEG image')), 'corrupt')
    assert.equal(classifyScanError(new Error('Input image exceeds pixel limit')), 'too-large')
    assert.equal(classifyScanError(new Error('something else')), 'unknown')
  })
})
