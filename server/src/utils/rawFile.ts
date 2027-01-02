import { promises as fsp } from 'node:fs'

/**
 * 哪些文件是相机 RAW 的唯一定义：扫描、配对、读取、筛选、界面标记都用这里，别处不再列后缀。
 * 以随包 ExifTool 能识别的相机 RAW 为准；读取是通用的（services/raw.ts），加格式只改这一行。
 * 不收 .raw（只有早期相机用，里面没有能直接显示的图，同后缀的无关文件又多），
 * 也不收 .mos、.dcr（自带的小图用的是厂商专门的压缩，取不出来）
 */
// 改 RAW 后缀清单时同步提高 services/layoutCache.ts 的 version。
const RAW_EXTS = [
  '3fr', 'arq', 'arw', 'cr2', 'cr3', 'crw', 'dng', 'erf', 'fff', 'gpr', 'iiq', 'kdc', 'mef', 'mrw',
  'nef', 'nrw', 'orf', 'ori', 'pef', 'raf', 'rw2', 'rwl', 'sr2', 'srf', 'srw', 'x3f',
]
export const RAW_EXT = new RegExp(`\\.(${RAW_EXTS.join('|')})$`, 'i')

export const isRawPath = (p: string | null | undefined): boolean => !!p && RAW_EXT.test(p)

/** 这张照片有哪些文件：'jpg+raw' 两个都有，'raw' 只有 RAW；没有 RAW 文件为 null */
export type RawKind = 'jpg+raw' | 'raw' | null
export const rawKindOf = (storageKey: string | null | undefined, rawKey: string | null | undefined): RawKind =>
  rawKey ? 'jpg+raw' : isRawPath(storageKey) ? 'raw' : null

// 这几个后缀也常被无关的软件使用（热像仪、备份文件等）
const SHARED_EXT = /\.(fff|ori|srf)$/i

/**
 * 后缀和 RAW 相同、其实不是照片的文件，扫描时当作没看见，不报错。
 * 用这几个后缀的相机都写 TIFF 类文件，开头两个字节是 II 或 MM；读不出开头的按普通文件处理（照常报错）
 */
export async function isUnrelatedFile(file: string): Promise<boolean> {
  if (!SHARED_EXT.test(file)) return false
  try {
    const handle = await fsp.open(file, 'r')
    try {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(2), 0, 2, 0)
      return !/^(II|MM)$/.test(buffer.toString('latin1', 0, bytesRead))
    } finally {
      await handle.close()
    }
  } catch {
    return false
  }
}
