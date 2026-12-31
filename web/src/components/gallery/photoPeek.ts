import { matches, peekStep } from '../../composables/shortcuts'
import type { Photo } from '../../stores/photos'
import type { RowsLayout } from './galleryRows'

/** 同一张照片可以出现在不同的搜索结果段或选片夹目录。 */
export interface PeekItem {
  photo: Photo
  part?: string
}

/** 按实际排版翻看，包括屏幕外的行，跳过折叠的部分。连拍只占一格。 */
export function peekItems(layout: RowsLayout): PeekItem[] {
  return layout.rows.flatMap(row => row.cells.map(({ card, part }) => ({ photo: card.photo, part })))
}

export function findPhotoCard(host: HTMLElement | null, id: string, part?: string) {
  const section = part === undefined ? '' : `[data-part="${CSS.escape(part)}"]`
  return host?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(id)}"]${section}`) ?? null
}

interface PeekState {
  open: boolean
  blocked: boolean
  tabbing: boolean
  overPhoto: boolean
}

function keyAction(e: KeyboardEvent, state: PeekState) {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return 'pass'
  const toggle = matches(e, 'gallery.peek') && !(e.key === ' ' && e.shiftKey)
  if (state.open) {
    if (toggle || e.key === 'Escape') return e.repeat ? 'consume' : 'close'
    return peekStep(e.key) || 'consume'
  }
  const target = e.target as HTMLElement | null
  if (state.blocked || target?.isContentEditable || target?.closest('input:not([type=checkbox],[type=radio],[type=button]), textarea, select, [role=textbox]')) return 'pass'
  if (state.tabbing && target?.closest('button, input, [role=button], [role=checkbox], [role=switch]')) return 'pass'
  if (toggle && state.overPhoto) return e.repeat ? 'consume' : 'open'
  return e.key === ' ' ? 'consume' : 'pass'
}

/** 只要接管了按键，就不能再让网页翻页、点击按钮或改变勾选。 */
export function peekKey(e: KeyboardEvent, state: PeekState) {
  const action = keyAction(e, state)
  if (action !== 'pass') {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  return action
}

const HINT_KEY = 'gallery-peek-hints'
const LIMIT = 3
function readCount() {
  try { return Number(localStorage.getItem(HINT_KEY)) || 0 } catch { return 0 }
}
let count = readCount()
export const canHint = () => count < LIMIT
export function countHint(used = false) {
  count = used ? LIMIT : count + 1
  try { localStorage.setItem(HINT_KEY, String(count)) } catch { /* 本次打开仍生效 */ }
}
