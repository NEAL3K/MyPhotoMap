import { getDisabledFeatures, getPreviewMode } from './librarySettings'

/**
 * 批量补齐 / 重新生成各类缓存时「哪些图库、哪些项要跳过」的统一规则，后端所有补齐入口共用，
 * 前端不论怎么调用都越不过（界面上显示的张数与按钮也按同一套规则算，见 web 的 libraryCachePlan.ts）。
 *
 * - 迷你缩略图、占位图、HEIC 转换：该图库把这一项停用后，补齐和重新生成一律跳过
 * - 高像素预览：只有「预先生成」的图库才会被补齐 / 重新生成；
 *   「查看时生成」的图库等打开照片时才生成，「停用」的图库永远不生成（包括重新生成，不能强制）
 * - 缩略图不能停用，不受影响
 */

export type RuleKind = 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
export type SkipReason = 'disabled' | 'on-demand' | 'off'

/** 这个图库的这一项为什么会被批量补齐 / 重新生成跳过；不跳过返回 null */
export function cacheSkipReason(kind: RuleKind, root: string | null): SkipReason | null {
  if (kind === 'preview') {
    const mode = getPreviewMode(root)
    return mode === 'eager' ? null : mode
  }
  return getDisabledFeatures(root)[kind] ? 'disabled' : null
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
