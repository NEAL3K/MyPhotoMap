import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()
const { getDB, prepareDB, closeDB, getSetting, setSetting } = await import('../src/db')
const { getPreviewMode, setPreviewMode } = await import('../src/services/librarySettings')
const { scanOnce } = await import('../src/services/scan')
const { removeLibrary } = await import('../src/services/libraries')
const { exiftool } = await import('exiftool-vendored')

prepareDB()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

/** 模拟升级前的库：有照片、有部分记录、没有默认值迁移标记，然后重新打开数据库 */
function reopen() {
  closeDB()
  prepareDB()
}
const addPhoto = (id: string, scanRoot: string | null) =>
  getDB().prepare('INSERT INTO photos (id, storageKey, scanRoot) VALUES (?, ?, ?)').run(id, `${scanRoot ?? '/loose'}/${id}.jpg`, scanRoot)

describe('高像素预览默认按需', () => {
  it('升级时已有图库补写常驻，已有记录不动，之后新增的图库是按需', () => {
    addPhoto('a', 'C:/Photos/Old')
    addPhoto('b', null)
    addPhoto('c', 'C:/Photos/Lazy')
    addPhoto('d', 'C:/Photos/Off')
    setSetting('libraryPreviewModes', JSON.stringify({ 'c:/photos/lazy': 'on-demand', 'c:/photos/off': 'off' }))
    getDB().prepare("DELETE FROM settings WHERE key = 'libraryPreviewDefault'").run()
    reopen()

    assert.equal(getPreviewMode('C:/Photos/Old'), 'eager')
    assert.equal(getPreviewMode(null), 'eager')
    assert.equal(getPreviewMode('C:/Photos/Lazy'), 'on-demand')
    assert.equal(getPreviewMode('C:/Photos/Off'), 'off')

    // 只迁移一次：之后添加的图库重启后仍是按需
    addPhoto('e', 'C:/Photos/New')
    reopen()
    assert.equal(getPreviewMode('C:/Photos/New'), 'on-demand')
    assert.ok(getSetting('libraryPreviewModes'))
  })

  it('新图库扫描时不生成高像素预览；改成常驻后生成；移除后重新添加回到按需', async () => {
    const dir = path.join(home.dir, 'lib')
    fs.mkdirSync(dir, { recursive: true })
    await sharp({ create: { width: 4200, height: 3000, channels: 3, background: '#345' } }).jpeg().toFile(path.join(dir, 'big.jpg'))
    const previews = () =>
      (getDB().prepare("SELECT COUNT(*) AS n FROM photos WHERE storageKey LIKE '%big.jpg' AND previewKey IS NOT NULL").get() as { n: number }).n
    const rootOf = () => (getDB().prepare("SELECT scanRoot FROM photos WHERE storageKey LIKE '%big.jpg'").get() as { scanRoot: string }).scanRoot

    await scanOnce(dir)
    const root = rootOf()
    assert.equal(getPreviewMode(root), 'on-demand')
    assert.equal(previews(), 0)

    setPreviewMode(root, 'eager')
    reopen()
    assert.equal(getPreviewMode(root), 'eager')

    await removeLibrary(root)
    assert.equal(getPreviewMode(root), 'on-demand')
    await scanOnce(dir)
    assert.equal(previews(), 0)
  })
})
