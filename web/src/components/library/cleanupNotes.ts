/**
 * 清理缓存确认框里「清理之后会怎样」的文字，只在这里写：单个图库、批量表、关系图卡片共用。
 * 说法跟着所选图库现在的方式走（会不会再生成见 libraryCachePlan.ts 的 skipReasonOf）
 */
import { skipReasonOf, type PreviewScope } from './libraryCachePlan'
import type { LibraryInfo } from './types'

type CleanKind = 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'
type Lib = Pick<LibraryInfo, 'previewMode' | 'disabledFeatures'>

/** libs 是这次实际会被清理的图库。「原图不受影响」由确认框自己写在前后 */
export function cleanupNote(kind: CleanKind, libs: Lib[]): string {
  const closed = libs.filter((l) => skipReasonOf(kind, l as LibraryInfo) === (kind === 'preview' ? 'off' : 'disabled')).length
  const all = closed > 0 && closed === libs.length
  const mixed = closed > 0 && !all
  if (kind === 'preview') {
    if (all) return '高像素预览已关闭，不会再生成，打开照片时直接用原图。'
    return `高像素预览会在打开照片时重新生成${mixed ? '；已关闭的图库不再生成，直接用原图' : ''}。`
  }
  if (kind === 'heic') {
    if (all) return 'HEIC 转换已关闭，清理后查看器无法显示这些 HEIC 照片。'
    return `查看器在重新转换或扫描前无法显示这些 HEIC 照片${mixed ? '；已关闭的图库需先开启' : ''}。`
  }
  const fallback = kind === 'mini-thumb' ? '相册内页全貌视图会改用常规缩略图' : '画廊、相册内页和查看器背景会改用平均色'
  if (all) return `${fallback}。${kind === 'mini-thumb' ? '迷你缩略图' : '占位图'}已关闭，不会再生成。`
  return `${fallback}，可随时补齐${mixed ? '；已关闭的图库不再生成' : ''}。`
}

/** 高像素预览清理确认框的标题（关系图卡片和批量表共用） */
export function previewCleanupTitle(libs: Lib[], scope: PreviewScope): string {
  const n = libs.length
  if (scope === 'eager') return `清理 ${n} 个常驻图库的高像素预览？`
  if (scope === 'on-demand') return `清理 ${n} 个按需图库的高像素预览？`
  const off = libs.filter((l) => l.previewMode === 'off').length
  if (off === n) return `清理 ${n} 个已关闭图库的高像素预览？`
  if (off) return `清理全部 ${n} 个图库的高像素预览？`
  return `清理全部 ${n} 个图库的高像素预览？常驻和按需都会清。`
}
