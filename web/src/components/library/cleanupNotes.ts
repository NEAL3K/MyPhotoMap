import { ui } from '../../composables/uiText'
/**
 * 清理缓存确认框里「清理之后会怎样」的文字，只在这里写：单个图库、批量表、关系图卡片共用。
 * 说法跟着所选图库现在的方式走（会不会再生成见 libraryCachePlan.ts 的 skipReasonOf）
 */
import { skipReasonOf, type PreviewScope } from './libraryCachePlan'
import type { LibraryInfo } from './types'

type CleanKind = 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
type Lib = Pick<LibraryInfo, 'previewMode' | 'disabledFeatures' | 'cacheSkip'>

/** libs 是这次实际会被清理的图库。「原图不受影响」由确认框自己写在前后 */
export function cleanupNote(kind: CleanKind, libs: Lib[]): string {
  const closed = libs.filter((l) => skipReasonOf(kind, l) === (kind === 'preview' ? 'off' : 'disabled')).length
  const all = closed > 0 && closed === libs.length
  const mixed = closed > 0 && !all
  if (kind === 'preview') {
    if (all) return ui('高像素预览已关闭，不会再生成，打开照片时直接用原图。')
    return ui('高像素预览会在打开照片时重新生成{0}。', mixed ? ui('；已关闭的图库不再生成，直接用原图') : '')
  }
  if (kind === 'heic') {
    if (all) return ui('HEIC 转换已关闭，清理后查看器无法显示这些 HEIC 照片。')
    return ui('查看器在重新转换或扫描前无法显示这些 HEIC 照片{0}。', mixed ? ui('；已关闭的图库需先开启') : '')
  }
  const fallback = kind === 'mini-thumb' ? ui('相册内页全貌视图会改用常规缩略图') : ui('画廊、相册内页和查看器背景会改用平均色')
  if (all) return ui('{0}。{1}已关闭，不会再生成。', fallback, kind === 'mini-thumb' ? ui('迷你缩略图') : ui('占位图'))
  return ui('{0}，可随时补齐{1}。', fallback, mixed ? ui('；已关闭的图库不再生成') : '')
}

/** 高像素预览清理确认框的标题（关系图卡片和批量表共用） */
export function previewCleanupTitle(libs: Lib[], scope: PreviewScope): string {
  const n = libs.length
  if (scope === 'eager') return ui('清理 {0} 个常驻图库的高像素预览？', n)
  if (scope === 'on-demand') return ui('清理 {0} 个按需图库的高像素预览？', n)
  const off = libs.filter((l) => l.previewMode === 'off').length
  if (off === n) return ui('清理 {0} 个已关闭图库的高像素预览？', n)
  if (off) return ui('清理全部 {0} 个图库的高像素预览？', n)
  return ui('清理全部 {0} 个图库的高像素预览？常驻和按需都会清。', n)
}
