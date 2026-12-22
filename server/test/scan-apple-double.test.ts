import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缓存路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { scanOnce } = await import('../src/services/scan')
const { exiftool } = await import('exiftool-vendored')

prepareDB()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

const image = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 90, g: 120, b: 160 } } })

const titles = () => (getDB().prepare('SELECT title FROM photos ORDER BY title').all() as { title: string }[]).map((r) => r.title)

// 苹果电脑生成的附属文件：4096 字节，文件头 00 05 16 07
const appleDouble = () => {
  const buf = Buffer.alloc(4096)
  buf.writeUInt32BE(0x00051607, 0)
  return buf
}

describe('扫描跳过 AppleDouble 附属文件', () => {
  it('不入库、不算错误、不计入总数；以 ._ 开头的真照片照常入库', async () => {
    const lib = path.join(home.dir, 'apple')
    fs.mkdirSync(path.join(lib, 'sub'), { recursive: true })
    await image(64, 48).jpeg().toFile(path.join(lib, 'a.jpg'))
    await image(64, 48).jpeg().toFile(path.join(lib, '._real.jpg'))
    fs.writeFileSync(path.join(lib, '._a.jpg'), appleDouble())
    fs.writeFileSync(path.join(lib, 'sub', '._b.JPG'), appleDouble())
    fs.writeFileSync(path.join(lib, 'sub', '._notes.txt'), appleDouble())

    let total = -1
    const r = await scanOnce(lib, (p) => { total = p.total }, 2)
    assert.equal(total, 2)
    assert.equal(r.added, 2)
    assert.equal(r.errors, 0)
    assert.equal(r.skippedFiles, 0)
    assert.deepEqual(titles(), ['._real', 'a'])
  })
})
