import { getDisabledFeatures, getPreviewMode } from './librarySettings'
import { skipReasonFor, type RuleKind, type SkipReason } from './cacheSkip'

export type { RuleKind, SkipReason }

/**
 * 批量补齐 / 重新生成各类缓存时「哪些图库、哪些项要跳过」，后端所有补齐入口共用，前端不论怎么调用都越不过。
 * 规则本身写在 cacheSkip.ts，这里只是读出这个图库的设置套进去
 */

/** 这个图库的这一项为什么会被批量补齐 / 重新生成跳过；不跳过返回 null */
export function cacheSkipReason(kind: RuleKind, root: string | null): SkipReason | null {
  return skipReasonFor(kind, getPreviewMode(root), getDisabledFeatures(root))
}

/** 返回一个带缓存的判断函数：按照片所属图库判断这一项能不能被批量生成（一次扫描里同一个图库只读一次设置） */
export function makeCacheAllowed(kind: RuleKind): (root: string | null) => boolean {
  const seen = new Map<string, boolean>()
  return (root) => {
    const k = root ?? '__null__'
    let ok = seen.get(k)
    if (ok === undefined) {
      ok = cacheSkipReason(kind, root) === null
      seen.set(k, ok)
    }
    return ok
  }
}

/** 按 root 过滤范围给状态接口用：指定了某个图库时，返回它被跳过的原因；全库范围返回 null */
export function scopeSkipReason(kind: RuleKind, root: string | null | undefined): SkipReason | null {
  return root === undefined ? null : cacheSkipReason(kind, root)
}

/**
 * 生成缩略图要读哪个文件（补齐任务与张数统计共用）：普通照片读原图；HEIC 优先读已转换的图，
 * 没有时读原图顺手转换，图库停用了 HEIC 转换就读不了（null）。读原图的情况还要调用方确认原图在不在
 */
export function thumbSource(mimeType: string | null, hasHeicPreview: boolean, heicAllowed: boolean): 'heic-preview' | 'original' | null {
  if (mimeType !== 'image/heic') return 'original'
  if (hasHeicPreview) return 'heic-preview'
  return heicAllowed ? 'original' : null
}
