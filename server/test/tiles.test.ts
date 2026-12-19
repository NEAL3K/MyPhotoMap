import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, beforeEach, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

// Windows 上 sharp 的文件缓存会占着刚读过的文件
sharp.cache(false)

const home = useTempHome()

// 动态加载：必须等工作目录切到临时目录之后，数据库才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const tiles = await import('../src/services/tiles')
const { exiftool } = await import('exiftool-vendored')

prepareDB()
const db = getDB()

const photosDir = path.join(home.dir, 'photos')
fs.mkdirSync(photosDir, { recursive: true })

const W = 4200 // 4200×3000 = 12.6MP，刚好超过预览的像素门槛
const H = 3000

// 每个像素的颜色由坐标决定（横向红色渐变、纵向绿色渐变、蓝色按 256 像素一格的棋盘），裁出来的块能对回原图位置。
// 用 PNG：无损，可以逐像素对照
async function patternPng(file: string, width = W, height = H) {
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      raw[i] = Math.floor((x / width) * 255)
      raw[i + 1] = Math.floor((y / height) * 255)
      raw[i + 2] = ((x >> 8) + (y >> 8)) % 2 ? 230 : 25
    }
  }
  await sharp(raw, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 1 }).toFile(file)
}

function seed(id: string, file: string, width: number, height: number, mime = 'image/png') {
  db.prepare('INSERT INTO photos (id, storageKey, width, height, mimeType, dateTaken) VALUES (?, ?, ?, ?, ?, ?)').run(
    id, file.replace(/\\/g, '/'), width, height, mime, '2025-01-01T12:00:00.000Z',
  )
}

const bigFile = path.join(photosDir, 'big.png')
const otherFile = path.join(photosDir, 'other.png')
await patternPng(bigFile)
await patternPng(otherFile, 4500, 2800)

beforeEach(() => {
  db.exec('DELETE FROM photos')
  tiles.releaseTileSource()
  tiles.setTileIdleMs(60_000)
  tiles.TILE_LIMITS.maxPixels = 200_000_000
  seed('big', bigFile, W, H)
  seed('other', otherFile, 4500, 2800)
})
after(async () => {
  tiles.releaseTileSource()
  await exiftool.end()
  await home.cleanup()
})

describe('瓦片几何', () => {
  const src = { width: W, height: H }

  it('一级瓦片取 512 像素，右边和下边多取一格与相邻瓦片重叠', () => {
    assert.deepEqual(tiles.tileGeometry(src, 0, 0, 0), { left: 0, top: 0, srcW: 513, srcH: 513, outW: 513, outH: 513 })
    assert.deepEqual(tiles.tileGeometry(src, 0, 3, 2), { left: 1536, top: 1024, srcW: 513, srcH: 513, outW: 513, outH: 513 })
  })

  it('图边缘的瓦片只取到图边：不越界，也不再多取', () => {
    // 4200 = 8×512 + 104，3000 = 5×512 + 440
    assert.deepEqual(tiles.tileGeometry(src, 0, 8, 5), { left: 4096, top: 2560, srcW: 104, srcH: 440, outW: 104, outH: 440 })
    // 倒数第二块的重叠格正好落在最后一块的第一列
    assert.deepEqual(tiles.tileGeometry(src, 0, 7, 0), { left: 3584, top: 0, srcW: 513, srcH: 513, outW: 513, outH: 513 })
  })

  it('图宽恰好是 512 的整数倍时，最后一块贴着右边，不会多出一块', () => {
    const even = { width: 1024, height: 512 }
    assert.deepEqual(tiles.tileGeometry(even, 0, 1, 0), { left: 512, top: 0, srcW: 512, srcH: 512, outW: 512, outH: 512 })
    assert.equal(tiles.tileGeometry(even, 0, 2, 0), null)
    assert.equal(tiles.tileGeometry(even, 0, 0, 1), null)
  })

  it('缩小一级：取 1024 原图像素缩成 512，重叠格是 2 个原图像素', () => {
    assert.deepEqual(tiles.tileGeometry(src, 1, 1, 1), { left: 1024, top: 1024, srcW: 1026, srcH: 1026, outW: 513, outH: 513 })
    assert.deepEqual(tiles.tileGeometry(src, 2, 1, 0), { left: 2048, top: 0, srcW: 2052, srcH: 2052, outW: 513, outH: 513 })
    // 缩小后图边缘的瓦片
    const g = tiles.tileGeometry(src, 2, 2, 1)!
    assert.equal(g.left, 4096)
    assert.equal(g.srcW, 104)
    assert.equal(g.outW, 26)
  })

  it('坐标不合法返回 null', () => {
    assert.equal(tiles.tileGeometry(src, 0, -1, 0), null)
    assert.equal(tiles.tileGeometry(src, 0, 9, 0), null)
    assert.equal(tiles.tileGeometry(src, 0, 0, 6), null)
    assert.equal(tiles.tileGeometry(src, -1, 0, 0), null)
    assert.equal(tiles.tileGeometry(src, 0.5, 0, 0), null)
    assert.equal(tiles.tileGeometry(src, 0, Number.NaN, 0), null)
  })
})

describe('裁瓦片', () => {
  it('第一个瓦片的像素与原图对得上，尺寸含重叠格', async () => {
    const buf = await tiles.renderTile('big', 0, 3, 2)
    assert.ok(buf)
    const out = await sharp(buf).raw().toBuffer({ resolveWithObject: true })
    assert.equal(out.info.width, 513)
    assert.equal(out.info.height, 513)
    const ref = await sharp(bigFile).extract({ left: 1536, top: 1024, width: 513, height: 513 }).removeAlpha().raw().toBuffer()
    // JPEG 有损：平均误差很小即可，位置错了的话误差会大得多（渐变和棋盘都会对不上）
    let sum = 0
    for (let i = 0; i < ref.length; i++) sum += Math.abs(ref[i] - out.data[i])
    assert.ok(sum / ref.length < 3, `平均误差 ${sum / ref.length}`)
  })

  it('图边缘的瓦片只有剩下的那一小块', async () => {
    const m = await sharp((await tiles.renderTile('big', 0, 8, 5))!).metadata()
    assert.equal(m.width, 104)
    assert.equal(m.height, 440)
  })

  it('缩小一级的瓦片是 513×513，内容是对应区域缩小的结果', async () => {
    const buf = (await tiles.renderTile('big', 1, 1, 1))!
    const out = await sharp(buf).raw().toBuffer({ resolveWithObject: true })
    assert.equal(out.info.width, 513)
    // 取这块区域里一点：原图 (1024+400, 1024+400)，红色按横向渐变，绿色按纵向渐变
    // 避开 256 像素一格的棋盘边界（边界上 JPEG 的色度抽样会让颜色串到相邻通道）
    const c = (200 * 513 + 200) * 3
    const x = 1024 + 400
    const y = 1024 + 400
    assert.ok(Math.abs(out.data[c] - Math.floor((x / W) * 255)) < 6)
    assert.ok(Math.abs(out.data[c + 1] - Math.floor((y / H) * 255)) < 6)
  })

  it('坐标在图外、级别超过上限返回 null', async () => {
    assert.equal(await tiles.renderTile('big', 0, 9, 0), null)
    assert.equal(await tiles.renderTile('big', 0, 0, 6), null)
    const src = await tiles.acquireTileSource('big')
    assert.equal(await tiles.renderTile('big', src.maxLevel + 1, 0, 0), null)
  })

  it('请求已被放弃时不再裁', async () => {
    assert.equal(await tiles.renderTile('big', 0, 0, 0, { isCancelled: () => true }), null)
  })

  it('不需要瓦片的照片（小图、HEIC）、不存在的照片、原图文件不在了，都报错', async () => {
    seed('small', path.join(photosDir, 'small.png'), 1920, 1080)
    seed('heic', path.join(photosDir, 'x.heic'), 6000, 4000, 'image/heic')
    seed('gone', path.join(photosDir, 'gone.png'), W, H)
    for (const [id, status] of [['small', 404], ['heic', 404], ['nope', 404], ['gone', 404]] as const) {
      await assert.rejects(tiles.acquireTileSource(id), (e: any) => e instanceof tiles.TileError && e.status === status, id)
    }
    assert.equal(tiles.getTileCacheInfo().photoId, null)
  })

  it('损坏的原图返回 500，不留下半成品', async () => {
    const bad = path.join(photosDir, 'bad.png')
    fs.writeFileSync(bad, Buffer.from('not an image'))
    seed('bad', bad, W, H)
    await assert.rejects(tiles.acquireTileSource('bad'), (e: any) => e instanceof tiles.TileError && e.status === 500)
    assert.equal(tiles.getTileCacheInfo().bytes, 0)
  })

  it('像素太多的不解码，返回 413', async () => {
    tiles.TILE_LIMITS.maxPixels = 10_000_000
    await assert.rejects(tiles.acquireTileSource('big'), (e: any) => e instanceof tiles.TileError && e.status === 413)
    assert.equal(tiles.getTileCacheInfo().bytes, 0)
  })

  it('按 EXIF 方向转正后的尺寸：4200×3000、方向 6 的 JPEG 是 3000×4200', async () => {
    const f = path.join(photosDir, 'rot.jpg')
    fs.writeFileSync(f, await sharp({ create: { width: 4200, height: 3000, channels: 3, background: { r: 90, g: 120, b: 160 } } }).jpeg({ quality: 70 }).withMetadata({ orientation: 6 }).toBuffer())
    seed('rot', f, 3000, 4200, 'image/jpeg')
    const src = await tiles.acquireTileSource('rot')
    assert.equal(src.width, 3000)
    assert.equal(src.height, 4200)
  })
})

describe('内存里的整图：只留一张，会释放', () => {
  it('第一次要时解码并留在内存里，后续瓦片复用，不再解码', async () => {
    assert.equal(tiles.getTileCacheInfo().photoId, null)
    const a = await tiles.acquireTileSource('big')
    assert.equal(a.width, W)
    assert.equal(a.height, H)
    assert.equal(a.tileSize, 512)
    assert.equal(tiles.getTileCacheInfo().bytes, W * H * 3)
    const b = await tiles.acquireTileSource('big')
    assert.equal(a.data, b.data) // 同一块内存
    await tiles.renderTile('big', 0, 1, 1)
    assert.equal((await tiles.acquireTileSource('big')).data, a.data)
  })

  it('同一张同时来很多请求，只解码一次', async () => {
    const all = await Promise.all(Array.from({ length: 8 }, () => tiles.acquireTileSource('big')))
    assert.ok(all.every((e) => e.data === all[0].data))
  })

  it('换一张：旧的丢掉，内存里始终只有当前这一张', async () => {
    await tiles.acquireTileSource('big')
    const other = await tiles.acquireTileSource('other')
    const info = tiles.getTileCacheInfo()
    assert.equal(info.photoId, 'other')
    assert.equal(info.bytes, 4500 * 2800 * 3)
    assert.equal(other.width, 4500)
  })

  it('两张几乎同时来：只留最后要的那一张，不会两张都留下', async () => {
    const first = tiles.acquireTileSource('big')
    const second = tiles.acquireTileSource('other')
    await Promise.allSettled([first, second])
    assert.equal(tiles.getTileCacheInfo().photoId, 'other')
    assert.equal(tiles.getTileCacheInfo().bytes, 4500 * 2800 * 3)
  })

  it('主动释放：不是当前这张的不动，是当前这张的释放', async () => {
    await tiles.acquireTileSource('big')
    assert.equal(tiles.releaseTileSource('other'), false)
    assert.equal(tiles.getTileCacheInfo().photoId, 'big')
    assert.equal(tiles.releaseTileSource('big'), true)
    assert.deepEqual(tiles.getTileCacheInfo(), { photoId: null, width: 0, height: 0, bytes: 0 })
    assert.equal(tiles.releaseTileSource('big'), false) // 重复释放没关系
  })

  it('解码进行到一半被释放：等着的请求仍拿到结果，但整图不会留在内存里', async () => {
    const p = tiles.acquireTileSource('big')
    await new Promise((r) => setTimeout(r, 10)) // 让解码真正开始
    tiles.releaseTileSource('big')
    const e = await p
    assert.equal(e.width, W)
    assert.equal(tiles.getTileCacheInfo().photoId, null)
  })

  it('还没开始解码就被释放：这次请求作废，不白白解码', async () => {
    const p = tiles.acquireTileSource('big')
    tiles.releaseTileSource('big')
    await assert.rejects(p, tiles.TileError)
    assert.equal(tiles.getTileCacheInfo().photoId, null)
  })

  it('闲置超时自动释放；有人在用就一直留着', async () => {
    tiles.setTileIdleMs(200)
    await tiles.acquireTileSource('big')
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 120))
      await tiles.renderTile('big', 0, 0, 0) // 每次裁瓦片都算在用
    }
    assert.equal(tiles.getTileCacheInfo().photoId, 'big')
    await new Promise((r) => setTimeout(r, 500))
    assert.equal(tiles.getTileCacheInfo().photoId, null)
    // 释放之后再要，重新解码
    assert.ok(await tiles.renderTile('big', 0, 0, 0))
    assert.equal(tiles.getTileCacheInfo().photoId, 'big')
  })
})
