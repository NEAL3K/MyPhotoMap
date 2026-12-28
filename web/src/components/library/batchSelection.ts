import { ui, isEnglish } from '../../composables/uiText'
import { PREVIEW_MODE_COPY } from './libraryCachePlan'
import type { EvictionCopy } from './previewEviction'
import { keyOf, nameOf, type LibraryInfo, type PreviewMode } from './types'

/** 全部图库批量表的勾选规则。勾选的是图库键；默认一个都不勾 */

export type RowModePlan = {
  targets: LibraryInfo[]
  /** 会连带改到其他勾选图库，要先确认 */
  confirm: boolean
}

/**
 * 点某一行的高像素预览方式时改哪些图库：
 * - 这一行没勾选，或只勾了它：只改这一行
 * - 这一行在勾选里且勾了多个：改勾选中方式不同的图库，先确认；都已是该方式返回 null
 */
export function planRowMode(libs: LibraryInfo[], picked: ReadonlySet<string>, clicked: LibraryInfo, mode: PreviewMode): RowModePlan | null {
  const pickedLibs = libs.filter((l) => picked.has(keyOf(l)))
  if (!picked.has(keyOf(clicked)) || pickedLibs.length <= 1) return { targets: [clicked], confirm: false }
  const targets = pickedLibs.filter((l) => l.previewMode !== mode)
  return targets.length ? { targets, confirm: true } : null
}

export type ModeConfirm = { title: string; paragraphs: string[]; confirmText: string; danger: boolean }

const NAMES_SHOWN = 5

/** 批量改方式的确认框；需要清理预览时写在同一个框里 */
export function rowModeConfirm(targets: LibraryInfo[], mode: PreviewMode, eviction: EvictionCopy | null): ModeConfirm {
  const label = PREVIEW_MODE_COPY[mode].label
  const names = targets.slice(0, NAMES_SHOWN).map(nameOf).join(isEnglish.value ? ', ' : '、')
  const rest = targets.length > NAMES_SHOWN ? ui(' 等 {0} 个', targets.length) : ''
  return {
    title: ui('把 {0} 个图库改成{1}？', targets.length, label),
    paragraphs: [...(eviction ? [`${eviction.title}。${eviction.body}`] : []), ui('修改的图库：{0}{1}。', names, rest)],
    confirmText: ui('改成{0}', label),
    danger: !!eviction,
  }
}
