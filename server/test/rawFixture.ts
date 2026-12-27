import sharp from 'sharp'

// 左红右蓝，看得出方向
export async function twoTone(width: number, height: number): Promise<Buffer> {
  const right = await sharp({ create: { width: width / 2, height, channels: 3, background: '#0000ff' } }).png().toBuffer()
  return sharp({ create: { width, height, channels: 3, background: '#ff0000' } }).composite([{ input: right, left: width / 2, top: 0 }]).jpeg().toBuffer()
}

/** 拼一个最小的索尼格式 RAW：TIFF 头加一个 IFD，内嵌数据放在末尾。不含真实传感器数据 */
export function rawBytes(opts: { embedded?: Buffer; orientation?: number; width?: number; height?: number } = {}): Buffer {
  const { embedded, orientation = 1, width = 600, height = 400 } = opts
  const strings = Buffer.from('SONY\0\0TEST-1\0\0', 'latin1')
  const entries: [number, number, number, number][] = [
    [0x100, 4, 1, width],
    [0x101, 4, 1, height],
    [0x10f, 2, 5, -1],
    [0x110, 2, 7, -2],
    [0x112, 3, 1, orientation],
  ]
  if (embedded) entries.push([0x201, 4, 1, -3], [0x202, 4, 1, embedded.length])
  const dataAt = 8 + 2 + entries.length * 12 + 4
  const ifd = Buffer.alloc(dataAt)
  ifd.write('II*\0', 0, 'latin1')
  ifd.writeUInt32LE(8, 4)
  ifd.writeUInt16LE(entries.length, 8)
  entries.forEach(([tag, type, count, value], i) => {
    const o = 10 + i * 12
    ifd.writeUInt16LE(tag, o)
    ifd.writeUInt16LE(type, o + 2)
    ifd.writeUInt32LE(count, o + 4)
    ifd.writeUInt32LE(value === -1 ? dataAt : value === -2 ? dataAt + 6 : value === -3 ? dataAt + strings.length : value, o + 8)
  })
  return Buffer.concat([ifd, strings, embedded ?? Buffer.alloc(0)])
}
