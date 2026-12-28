import type { FocalBandKey, FocalHistBin } from '../../../utils/suggestionsApi'
import type { FocalRange } from '../../../utils/focalRanges'

// 直方图的柱可能跨常用档边界。选档时按柱的归属，手填时按区间交集。
export function isBinActive(bin: FocalHistBin, bands: FocalBandKey[] | undefined, ranges: FocalRange[]) {
  if (bands?.length) return bands.includes(bin.band)
  return ranges.some(r => (r.max ?? Infinity) >= bin.min && (r.min ?? 0) <= (bin.max ?? Infinity))
}

type Click = Pick<MouseEvent, 'detail' | 'clientX' | 'clientY' | 'timeStamp'>

// 删除后下一行会移到原位。只挡住原位置的连点，键盘激活没有点击次数。
export function repeatedRemoval(last: Click | undefined, event: Click) {
  return !!last?.detail && !!event.detail && event.timeStamp - last.timeStamp < 400 &&
    Math.abs(event.clientX - last.clientX) <= 12 && Math.abs(event.clientY - last.clientY) <= 12
}

// 应用会重建输入行、禁用应用按钮。只在焦点还停在原处或因重绘丢失时恢复。
export function rememberFocalFocus(editor: HTMLElement) {
  const doc = editor.ownerDocument
  const active = doc.activeElement
  const index = active === editor.querySelector('.fc-apply') ? 0 :
    Array.from(editor.querySelectorAll('input')).findIndex(el => el === active)
  return () => {
    if (index < 0 || (doc.activeElement !== active && doc.activeElement !== doc.body)) return
    const fields = editor.querySelectorAll('input')
    // 重复行合并后，保留最小 / 最大端，退回最后一行。
    const field = fields[index] ?? fields[fields.length - 2 + index % 2]
    field?.focus()
  }
}
