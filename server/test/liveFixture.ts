import sharp from 'sharp'

/** 实况照片的样片，全部由代码拼出，不含真实照片。编号写在和 iPhone 相同的位置 */

/** JPG：编号在 Exif 的苹果厂商信息里 */
export async function liveJpeg(id: string | null, r = 100): Promise<Buffer> {
  const jpeg = await sharp({ create: { width: 90, height: 60, channels: 3, background: { r, g: 90, b: 90 } } }).jpeg().toBuffer()
  if (!id) return jpeg
  const text = Buffer.from(id + '\0', 'latin1')
  // 厂商信息：固定开头，加一个 IFD，只有 0x0011（编号）一项，位置从这一段的开头算
  const note = Buffer.alloc(14 + 2 + 12 + 4)
  note.write('Apple iOS\0\0\x01MM', 0, 'latin1')
  note.writeUInt16BE(1, 14)
  note.writeUInt16BE(0x11, 16)
  note.writeUInt16BE(2, 18)
  note.writeUInt32BE(text.length, 20)
  note.writeUInt32BE(note.length, 24)
  const maker = Buffer.concat([note, text])
  const entry = (tag: number, type: number, count: number, value: number) => {
    const b = Buffer.alloc(12)
    b.writeUInt16BE(tag, 0)
    b.writeUInt16BE(type, 2)
    b.writeUInt32BE(count, 4)
    b.writeUInt32BE(value, 8)
    return b
  }
  const one = Buffer.from([0, 1])
  const end = Buffer.alloc(4)
  const make = Buffer.from('Apple\0', 'latin1')
  // 头 8，IFD0 两项 30，Make 6，ExifIFD 一项 18，之后是厂商信息
  const ifd0 = Buffer.concat([Buffer.from([0, 2]), entry(0x10f, 2, make.length, 38), entry(0x8769, 4, 1, 44), end])
  const exif = Buffer.concat([one, entry(0x927c, 7, maker.length, 62), end])
  const tiff = Buffer.concat([Buffer.from('MM\0*\0\0\0\b', 'latin1'), ifd0, make, exif, maker])
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)])
}

/** MOV：只有文件头和写着编号的信息，没有画面。extra 用来做出大小不同的另一段 */
export function liveMov(id: string | null, extra = 0): Buffer {
  const box = (type: string, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts)
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length + 8, 0)
    head.write(type, 4, 'latin1')
    return Buffer.concat([head, body])
  }
  const u32 = (...values: number[]) => {
    const b = Buffer.alloc(values.length * 4)
    values.forEach((v, i) => b.writeUInt32BE(v, i * 4))
    return b
  }
  const ftyp = box('ftyp', Buffer.from('qt  \0\0\0\0qt  ', 'latin1'))
  const mdat = box('mdat', Buffer.alloc(16 + extra))
  if (!id) return Buffer.concat([ftyp, mdat, box('moov', box('mvhd', Buffer.alloc(100)))])
  const hdlr = box('hdlr', u32(0, 0), Buffer.from('mdta', 'latin1'), Buffer.alloc(13))
  const keys = box('keys', u32(0, 1), box('mdta', Buffer.from('com.apple.quicktime.content.identifier', 'latin1')))
  const data = box('data', u32(1, 0), Buffer.from(id, 'latin1'))
  const item = Buffer.concat([u32(data.length + 8, 1), data])
  return Buffer.concat([ftyp, mdat, box('moov', box('mvhd', Buffer.alloc(100)), box('meta', hdlr, keys, box('ilst', item)))])
}
