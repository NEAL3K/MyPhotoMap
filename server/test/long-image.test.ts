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
const { generateThumbnail } = await import('../src/services/thumbnail')
const { PATHS } = await import('../src/config')
const { exiftool } = await import('exiftool-vendored')

prepareDB()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

const image = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 90, g: 120, b: 160 } } })

const titles = () => (getDB().prepare('SELECT title FROM photos ORDER BY title').all() as { title: string }[]).map((r) => r.title)

describe('超长图和超宽图', () => {
  it('能入库，缩略图各边不超过 WebP 上限', async () => {
    const lib = path.join(home.dir, 'long')
    fs.mkdirSync(lib, { recursive: true })
    await image(780, 41453).png().toFile(path.join(lib, 'long.png'))
    await image(300, 20000).png().toFile(path.join(lib, 'narrow.png'))
    await image(41453, 780).png().toFile(path.join(lib, 'wide.png'))

    const r = await scanOnce(lib, undefined, 1)
    assert.equal(r.errors, 0)
    assert.equal(r.added, 3)

    const rows = getDB().prepare('SELECT title, width, height, thumbnailKey, miniThumbnailKey, thumbhash FROM photos ORDER BY title').all() as any[]
    for (const row of rows) {
      const meta = await sharp(fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, row.thumbnailKey))).metadata()
      assert.ok(meta.width! <= 16383 && meta.height! <= 16383)
      // 比例与原图一致（取整误差在 1px 内）
      const k = row.width > row.height ? meta.width! / row.width : meta.height! / row.height // 按原图长边算缩放比例
      assert.ok(Math.abs(meta.width! - row.width * k) <= 1 && Math.abs(meta.height! - row.height * k) <= 1, `${row.title} ${meta.width}x${meta.height}`)
      assert.ok(fs.existsSync(path.join(PATHS.MINI_THUMBS_BASE_PATH, row.miniThumbnailKey)))
      assert.ok(row.thumbhash)
    }
  })

  it('普通图片和刚好不超限的长图，缩略图尺寸不变', async () => {
    for (const [w, h, tw, th] of [[4000, 3000, 460, 345], [3000, 4000, 460, 613], [200, 100, 200, 100], [460, 16383, 460, 16383]]) {
      const { thumbnailBuffer } = await generateThumbnail(await image(w, h).png().toBuffer())
      const meta = await sharp(thumbnailBuffer).metadata()
      assert.deepEqual([meta.width, meta.height], [tw, th])
    }
  })
})
