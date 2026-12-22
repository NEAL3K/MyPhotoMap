/**
 * 「这个图库的这一项会不会被批量补齐 / 重新生成跳过」的规则，只在这里写。
 * 不引用数据库：后端各补齐入口经 cacheRules.ts 用它，图库列表接口把结果随每个图库给界面（cacheSkip），界面只显示。
 *
 * - 迷你缩略图、占位图、HEIC 转换：该图库把这一项停用后，补齐和重新生成一律跳过
 * - 高像素预览：只有「预先生成」的图库才会被补齐 / 重新生成；
 *   「查看时生成」的图库等打开照片时才生成，「停用」的图库永远不生成（包括重新生成，不能强制）
 * - 缩略图不能停用，不受影响
 */
import type { DisabledFeaturesMap, PreviewMode } from './librarySettings'

export type RuleKind = 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
export type SkipReason = 'disabled' | 'on-demand' | 'off'
export type CacheSkip = Record<RuleKind, SkipReason | null>

export function skipReasonFor(kind: RuleKind, previewMode: PreviewMode, disabled: DisabledFeaturesMap): SkipReason | null {
  if (kind === 'preview') return previewMode === 'eager' ? null : previewMode
  return disabled[kind] ? 'disabled' : null
}

export function cacheSkipOf(previewMode: PreviewMode, disabled: DisabledFeaturesMap): CacheSkip {
  return {
    'mini-thumb': skipReasonFor('mini-thumb', previewMode, disabled),
    thumbhash: skipReasonFor('thumbhash', previewMode, disabled),
    heic: skipReasonFor('heic', previewMode, disabled),
    preview: skipReasonFor('preview', previewMode, disabled),
  }
}
