import { stat } from 'node:fs/promises'
import os from 'node:os'
import sharp from 'sharp'
import { screenPreviewFileName } from '../../utils/cacheNames'
import { mapInOrder } from '../../utils/concurrency'
import { ANALYSIS_EDGE, analysisJpeg, readAnalysisInput } from '../faceTask'
import { getCpuThreadInfo, getScanThreads } from '../librarySettings'
import { AiError } from './client'
import type { AiPicture } from './contracts'
import type { Photo } from './store'

/** 系统报告的是扣除硬件保留后的内存，给标称 8 / 16 GB 各留半个 / 一个 GiB 余量。
 * 扫描线程调低时只收紧张数，解码像素预算仍取硬件档位。每页重新读取设置。 */
export function preparationLimits(cores = getCpuThreadInfo().physicalCores, bytes = os.totalmem(), threads = getScanThreads()) {
  const gib = bytes / 1024 ** 3
  const tier = cores >= 8 && gib >= 15 ? 8 : cores >= 4 && gib >= 7.5 ? 4 : 2
  return { photos: Math.min(threads, tier), pixels: tier * 12_000_000 }
}

/** 按实际送进 sharp 的文件头估算解码像素，预览图和 RAW 内嵌 JPEG 也一样。
 * 与 sharp 的 fastShrinkOnLoad 一致：缩放比取整恰好为 2、4、8 时，退一档避免舍入误差。 */
export function decodedPixels({ format, width, height }: Pick<sharp.Metadata, 'format' | 'width' | 'height'>) {
  const ratio = Math.min(Math.max(width, height) / ANALYSIS_EDGE, width, height)
  const shrink = format !== 'jpeg' ? 1 : ratio >= 9 ? 8 : ratio >= 5 ? 4 : ratio >= 3 ? 2 : 1
  return Math.ceil(width / shrink) * Math.ceil(height / shrink)
}

/** 先到先解码。超大图等到没有其他图解码时独占，失败也归还额度。 */
export function pixelBudget(max: number) {
  let used = 0
  const waiting: { pixels: number; start: () => void }[] = []
  function pump() {
    while (waiting.length && (!used || used + waiting[0].pixels <= max)) {
      const next = waiting.shift()!
      used += next.pixels
      next.start()
    }
  }
  return async function decode<T>(pixels: number, run: () => Promise<T>) {
    await new Promise<void>(start => {
      waiting.push({ pixels, start })
      pump()
    })
    try { return await run() } finally {
      used -= pixels
      pump()
    }
  }
}

export async function checkFile(p: Photo) {
  const file = await stat(p.storageKey).catch(() => null)
  if (!file?.isFile() || file.size !== p.fileSize || file.mtime.toISOString() !== p.lastModified) throw new AiError('image')
}

export async function preparePicture(p: Photo, signal: AbortSignal, decode?: ReturnType<typeof pixelBudget>): Promise<AiPicture> {
  try {
    if (/[\\/]/.test(p.id)) throw new AiError('image')
    await checkFile(p)
    signal.throwIfAborted()
    const { bytes, source } = await readAnalysisInput({ ...p, previewKey: p.previewKey === screenPreviewFileName(p.id) ? p.previewKey : null })
    signal.throwIfAborted()
    const resize = () => {
      signal.throwIfAborted()
      return analysisJpeg(bytes, source)
    }
    return await (decode ? decode(decodedPixels(await sharp(bytes).metadata()), resize) : resize())
  } catch {
    throw new AiError(signal.aborted ? 'cancelled' : 'image')
  }
}

/** 一页只提前准备有限张，按原顺序交给唯一的推理通道。退出时等本页的解码收尾，避免下一页叠加。 */
export function preparePage(ids: string[], lookup: (id: string) => Photo | undefined, signal: AbortSignal) {
  const limits = preparationLimits()
  const decode = pixelBudget(limits.pixels)
  return mapInOrder(ids, limits.photos, async id => {
    const p = lookup(id)
    if (!p) return
    // 坏图也按原顺序交回，沿用服务校验、图库离线和逐张失败处理。
    const picture = await preparePicture(p, signal, decode).catch(error => {
      if (signal.aborted) throw error
      return null
    })
    return { p, picture }
  }, { ahead: limits.photos + 1, stop: () => signal.aborted })
}
