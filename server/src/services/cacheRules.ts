import { getPreviewMode } from './librarySettings'

/**
 * 批量补齐 / 重新生成各类缓存时「哪些图库要跳过」的统一规则，后端所有补齐入口共用，
 * 前端不论怎么调用都越不过（界面上显示的张数与按钮也按同一套规则算，见 web 的 libraryCachePlan.ts）。
 *
 * - 高像素预览：只有「预先生成」的图库才会被批量补齐 / 重新生成；
 *   「查看时生成」的图库等打开照片时才生成，批量操作一律跳过
 * - 缩略图不受影响
 */

export type RuleKind = 'preview'
export type SkipReason = 'on-demand'

/** 这个图库的这一项为什么会被批量补齐 / 重新生成跳过；不跳过返回 null */
export function cacheSkipReason(kind: RuleKind, root: string | null): SkipReason | null {
  if (kind === 'preview') {
    return getPreviewMode(root) === 'on-demand' ? 'on-demand' : null
  }
  return null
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

/** 状态接口用：指定了某个图库时返回它被跳过的原因；全库范围返回 null */
export function scopeSkipReason(kind: RuleKind, root: string | null | undefined): SkipReason | null {
  return root === undefined ? null : cacheSkipReason(kind, root)
}
