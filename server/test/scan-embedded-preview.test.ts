import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import sharp from 'sharp'
import { useTempHome } from './helpers'

const home = useTempHome()

// 动态加载：等工作目录切到临时目录后，数据库和缓存路径才会指向临时目录
const { getDB, prepareDB } = await import('../src/db')
const { PATHS } = await import('../src/config')
const { scanOnce, normalizeKey } = await import('../src/services/scan')
const { withOrientation } = await import('../src/services/raw')
const { fitsThumbnail, mpfPreviews } = await import('../src/services/embeddedPreview')
const { exiftool } = await import('exiftool-vendored')

prepareDB()

after(async () => {
  await exiftool.end()
  await home.cleanup()
})

const RED = '#c00000'
const BLUE = '#0000c0'
const solid = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } })

// 上半和下半颜色不同，看得出方向
async function split(width: number, height: number, top: string, bottom: string): Promise<Buffer> {
  const half = await solid(width, height / 2, bottom).png().toBuffer()
  return solid(width, height, top).composite([{ input: half, left: 0, top: height / 2 }]).jpeg().toBuffer()
}

/** 照相机的写法把小图接在照片后面，并在 MPF 段里登记类型和位置 */
function withMpf(main: Buffer, preview: Buffer, type = 0x010002): Buffer {
  const mpf = Buffer.alloc(8 + 2 + 12 + 4 + 32)
  mpf.write('MM\0*', 0, 'latin1')
  mpf.writeUInt32BE(8, 4)
  mpf.writeUInt16BE(1, 8)
  mpf.writeUInt16BE(0xb002, 10)
  mpf.writeUInt16BE(7, 12)
  mpf.writeUInt32BE(32, 14)
  mpf.writeUInt32BE(26, 18)
  const app2 = Buffer.concat([Buffer.from([0xff, 0xe2, 0, 2 + 4 + mpf.length]), Buffer.from('MPF\0', 'latin1'), mpf])
  // 放在 APP0 / APP1 之后，和相机一致
  const at = 4 + main.readUInt16BE(4)
  const out = Buffer.concat([main.subarray(0, at), app2, main.subarray(at), preview])
  const base = at + 8
  out.writeUInt32BE(0x030000, base + 26)
  out.writeUInt32BE(main.length + app2.length, base + 30)
  out.writeUInt32BE(type, base + 42)
  out.writeUInt32BE(preview.length, base + 46)
  out.writeUInt32BE(main.length + app2.length - base, base + 50)
  return out
}

/** 索尼格式的 RAW：IFD0 放小预览，IFD2 放全尺寸那张。不含真实传感器数据 */
function rawWith(small: Buffer, full: Buffer, orientation: number): Buffer {
  const ifds = [
    [[0x100, 3000], [0x101, 2000], [0x10f, 0], [0x112, orientation], [0x201, 1], [0x202, small.length]],
    [[0x100, 160], [0x101, 120]],
    [[0x100, 3000], [0x101, 2000], [0x201, 2], [0x202, full.length]],
  ]
  const at = ifds.map((_, i) => 8 + ifds.slice(0, i).reduce((sum, e) => sum + 6 + e.length * 12, 0))
  const makeAt = at[2] + 6 + ifds[2].length * 12
  const dataAt = makeAt + 6
  const head = Buffer.alloc(dataAt)
  head.write('II*\0', 0, 'latin1')
  head.writeUInt32LE(8, 4)
  head.write('SONY\0', makeAt, 'latin1')
  ifds.forEach((entries, i) => {
    head.writeUInt16LE(entries.length, at[i])
    entries.forEach(([tag, v], k) => {
      const o = at[i] + 2 + k * 12
      head.writeUInt16LE(tag, o)
      head.writeUInt16LE(tag === 0x10f ? 2 : tag === 0x112 ? 3 : 4, o + 2)
      head.writeUInt32LE(tag === 0x10f ? 5 : 1, o + 4)
      head.writeUInt32LE(tag === 0x10f ? makeAt : tag === 0x201 ? (v === 1 ? dataAt : dataAt + small.length) : v, o + 8)
    })
    head.writeUInt32LE(at[i + 1] ?? 0, at[i] + 2 + entries.length * 12)
  })
  return Buffer.concat([head, small, full])
}

let n = 0
/** 扫描一张照片，返回记录和缩略图 */
async function scanImage(data: Buffer, fileName: string) {
  const lib = path.join(home.dir, `lib${n++}`)
  fs.mkdirSync(lib)
  fs.writeFileSync(path.join(lib, fileName), data)
  const r = await scanOnce(lib, undefined, 1)
  return { lib, r }
}

async function thumbOf(data: Buffer, fileName = 'a.jpg') {
  const { lib, r } = await scanImage(data, fileName)
  assert.deepEqual([r.added, r.errors], [1, 0], JSON.stringify(r))
  const row = getDB().prepare('SELECT * FROM photos WHERE storageKey = ?').get(normalizeKey(path.join(lib, fileName))) as any
  // 先读进内存：Windows 上 sharp 会占着打开的文件
  const thumb = fs.readFileSync(path.join(PATHS.THUMBS_BASE_PATH, row.thumbnailKey))
  const { width, height } = await sharp(thumb).metadata()
  const px = async (y: number) => [...(await sharp(thumb).extract({ left: 5, top: y, width: 1, height: 1 }).raw().toBuffer())]
  const top = await px(5)
  const bottom = await px(height! - 6)
  const name = (p: number[]) => (p[0] > p[2] + 60 ? 'red' : p[2] > p[0] + 60 ? 'blue' : 'other')
  return { row, lib, width, height, top: name(top), bottom: name(bottom) }
}

describe('用自带预览图做缩略图', () => {
  it('尺寸、比例合适时采用；照片宽高仍是原图的', async () => {
    const t = await thumbOf(withMpf(await solid(3000, 2000, RED).jpeg().toBuffer(), await solid(1616, 1080, BLUE).jpeg().toBuffer()))
    assert.equal(t.top, 'blue')
    assert.deepEqual([t.row.width, t.row.height, t.width], [3000, 2000, 460])
  })

  it('竖拍照片按原图的方向转正', async () => {
    const main = withOrientation(await split(3000, 2000, RED, RED), 6)
    const t = await thumbOf(withMpf(main, await split(1616, 1080, BLUE, BLUE)))
    assert.equal(t.top, 'blue')
    assert.deepEqual([t.row.width, t.row.height], [2000, 3000])
    assert.ok(t.height! > t.width!)
    const flipped = await thumbOf(withMpf(withOrientation(await solid(3000, 2000, RED).jpeg().toBuffer(), 3), await split(1616, 1080, BLUE, RED)))
    assert.deepEqual([flipped.top, flipped.bottom], ['red', 'blue'])
  })

  async function tagged(tags: Record<string, string>) {
    const file = path.join(home.dir, 'tagged.jpg')
    await solid(1500, 1000, RED).jpeg().toFile(file)
    const exif = Object.fromEntries(Object.entries(tags).map(([key, value]) => [`EXIF:${key}`, value]))
    await exiftool.write(file, exif, { writeArgs: ['-overwrite_original'] })
    const main = fs.readFileSync(file)
    return thumbOf(withMpf(main, await solid(900, 600, BLUE).jpeg().toBuffer()))
  }

  it('只在两项 EXIF 时间相差超过一分钟时读原图', async () => {
    const DateTimeOriginal = '2024:01:01 00:00:00'
    assert.equal((await tagged({ DateTimeOriginal, ModifyDate: '2024:01:01 00:01:00' })).top, 'blue')
    assert.equal((await tagged({ DateTimeOriginal, ModifyDate: '2024:01:01 00:01:01' })).top, 'red')
    assert.equal((await tagged({ DateTimeOriginal, ModifyDate: '2023:12:31 23:58:59' })).top, 'red')
    assert.equal((await tagged({ DateTimeOriginal })).top, 'blue')
    assert.equal((await tagged({ ModifyDate: DateTimeOriginal })).top, 'blue')
  })

  it('当地钟点相同，时区不同或只有一边带时区仍用小图', async () => {
    const date = '2024:01:01 12:00:00'
    for (const offsets of [{ OffsetTime: '+08:00' }, { OffsetTimeOriginal: '-05:00' }, { OffsetTime: '+08:00', OffsetTimeOriginal: '-05:00' }]) {
      assert.equal((await tagged({ DateTimeOriginal: date, ModifyDate: date, ...offsets })).top, 'blue')
    }
  })

  it('修图软件读原图，相机固件仍用小图', async () => {
    assert.equal((await tagged({ Software: 'Adobe Photoshop' })).top, 'red')
    for (const Software of ['ILCE-7CM2 v2.00', 'Ver.3.5', 'Digital Camera X-T50 Ver1.02']) {
      assert.equal((await tagged({ Software })).top, 'blue')
    }
  })

  it('读取照片信息失败时用原图，竖拍仍按原图方向转正', async (t) => {
    t.mock.method(exiftool, 'read', async () => { throw new Error('EXIF unavailable') })
    const main = withOrientation(await solid(1500, 1000, RED).jpeg().toBuffer(), 6)
    const result = await thumbOf(withMpf(main, await solid(900, 600, BLUE).jpeg().toBuffer()))
    assert.equal(result.top, 'red')
    assert.ok(result.height! > result.width!)
    assert.deepEqual([result.row.width, result.row.height], [1000, 1500])
  })

  it('太小、比例不同、不是大缩略图类型、位置失效、后期改过：都读原图', async () => {
    const main = await solid(3000, 2000, RED).jpeg().toBuffer()
    const good = await solid(1616, 1080, BLUE).jpeg().toBuffer()
    assert.equal((await thumbOf(withMpf(main, await solid(160, 120, BLUE).jpeg().toBuffer()))).top, 'red')
    assert.equal((await thumbOf(withMpf(main, await solid(1616, 910, BLUE).jpeg().toBuffer()))).top, 'red')
    // 手机把亮度增益图也登记在 MPF 里，类型是「未定义」
    assert.equal((await thumbOf(withMpf(main, good, 0))).top, 'red')
    assert.equal((await thumbOf(withMpf(main, good).subarray(0, -good.length))).top, 'red')
    const edited = path.join(home.dir, 'edited.jpg')
    fs.writeFileSync(edited, withMpf(main, good))
    await exiftool.write(edited, { CreatorTool: 'Test Editor' } as any, { writeArgs: ['-overwrite_original'] })
    assert.equal((await thumbOf(fs.readFileSync(edited))).top, 'red')
  })

  it('颜色配置文件和原图不一致时读原图，一致时采用', async () => {
    const main = await solid(3000, 2000, RED).withIccProfile('p3').jpeg().toBuffer()
    assert.equal((await thumbOf(withMpf(main, await solid(1616, 1080, BLUE).jpeg().toBuffer()))).top, 'red')
    assert.equal((await thumbOf(withMpf(main, await solid(1616, 1080, BLUE).withIccProfile('p3').jpeg().toBuffer()))).top, 'blue')
  })

  it('只有 RAW 的照片也用小预览做缩略图，照片宽高仍取全尺寸那张', async () => {
    const full = await solid(3000, 2000, RED).jpeg().toBuffer()
    const t = await thumbOf(rawWith(await split(1616, 1080, BLUE, BLUE), full, 6), 'a.ARW')
    assert.equal(t.top, 'blue')
    assert.deepEqual([t.row.width, t.row.height, t.row.rawNoPreview], [2000, 3000, 0])
    assert.ok(t.height! > t.width!)
    assert.equal((await thumbOf(rawWith(await solid(160, 120, BLUE).jpeg().toBuffer(), full, 1), 'a.ARW')).top, 'red')
  })

  it('RAW 小图尺寸可读但图头无法解析时改用最大画面', async () => {
    const full = await solid(1500, 1000, RED).jpeg().toBuffer()
    const small = await solid(900, 600, BLUE).jpeg().toBuffer()
    // 保留宽高，破坏 JPEG 帧头的采样精度。
    const frame = small.indexOf(Buffer.from([0xff, 0xc0]))
    assert.ok(frame > 0)
    small[frame + 4] = 0
    await assert.rejects(sharp(small).metadata())
    const t = await thumbOf(rawWith(small, full, 6), 'a.ARW')
    assert.equal(t.top, 'red')
    assert.ok(t.height! > t.width!)
  })

  for (const fileName of ['a.jpg', 'a.ARW']) {
    const pack = (small: Buffer, full: Buffer) => fileName.endsWith('.ARW')
      ? rawWith(small, full, 6)
      : withMpf(withOrientation(full, 6), small)

    it(`${fileName} 小图能读尺寸但解码失败时，用转正的大图入库`, async () => {
      const full = await solid(1500, 1000, RED).jpeg().toBuffer()
      const small = await solid(900, 600, BLUE).jpeg().toBuffer()
      const mid = Math.floor(small.length / 2)
      for (const broken of [small.subarray(0, mid), Buffer.from(small).fill(0, mid), Buffer.from(small).fill(0xff, mid, mid + 64)]) {
        assert.equal((await sharp(broken).metadata()).width, 900)
        const t = await thumbOf(pack(broken, full), fileName)
        assert.equal(t.top, 'red')
        assert.ok(t.height! > t.width!)
        assert.deepEqual([t.row.width, t.row.height], [1000, 1500])
      }
    })

    it(`${fileName} 小图和大图都解码失败时仍报错`, async () => {
      const full = await solid(1500, 1000, RED).jpeg().toBuffer()
      const small = await solid(900, 600, BLUE).jpeg().toBuffer()
      const { r } = await scanImage(pack(small.subarray(0, small.length / 2), full.subarray(0, full.length / 2)), fileName)
      assert.deepEqual([r.added, r.errors, r.fileDetails.errors.length], [0, 1, 1])
    })
  }

  it('没变的照片再扫不重做缩略图', async () => {
    const t = await thumbOf(withMpf(await solid(3000, 2000, RED).jpeg().toBuffer(), await solid(1616, 1080, BLUE).jpeg().toBuffer()))
    const file = path.join(PATHS.THUMBS_BASE_PATH, t.row.thumbnailKey)
    fs.writeFileSync(file, 'old')
    const r = await scanOnce(t.lib, undefined, 1)
    assert.deepEqual([r.existingPhotos, r.updated], [1, 0])
    assert.equal(fs.readFileSync(file, 'utf8'), 'old')
  })

  it('比例和尺寸的边界；损坏的 MPF 不报错', () => {
    const photo = { width: 6000, height: 4000 }
    assert.equal(fitsThumbnail({ width: 1616, height: 1080 }, photo), true)
    assert.equal(fitsThumbnail({ width: 690, height: 460 }, photo), true)
    assert.equal(fitsThumbnail({ width: 688, height: 459 }, photo), false)
    assert.equal(fitsThumbnail({ width: 1440, height: 1080 }, photo), false)
    assert.deepEqual(mpfPreviews(Buffer.from('ffd8ffe2000a4d50460049492a00', 'hex')), [])
  })
})
