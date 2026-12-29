import { isEnglish, ui } from '../../composables/uiText'
import { instantWallTime } from '../../utils/localDay'
import type { HistoryOp } from '../../utils/peopleApi'

/** 这一步做了什么 */
export function whatText({ kind, detail: d }: HistoryOp): string {
  const n = d?.from.length ?? 0
  switch (kind) {
    case 'split': return d && !n && d.to ? ui('设为新人物') : ui('拆成新人物')
    case 'assign': return d?.made ? ui('移到新人物') : d?.photos && !d.faces ? ui('添加人物') : ui('移动人脸')
    case 'reject': return d?.to ? ui('不是同一人') : ui('移出')
    case 'allow': return ui('取消排除')
    case 'rename': return !d?.names ? ui('改名') : !d.names[0] ? ui('添加名字') : !d.names[1] ? ui('去掉名字') : ui('改名')
    case 'merge': return n ? ui('合并 {0} 位人物', n + 1) : ui('合并人物')
    case 'unmerge': return ui('撤销合并')
    case 'hide': return n > 1 ? ui('隐藏 {0} 位人物', n) : ui('隐藏人物')
    case 'show': return n > 1 ? ui('取消隐藏 {0} 位人物', n) : ui('取消隐藏人物')
    case 'keep': return ui('保留人物')
    default: return ui('去掉人物')
  }
}

/** 撤销、重做一次的说法：一步写明是哪一步，几步一起的写步数 */
export const undoText = (ops: HistoryOp[]) => (ops.length === 1 ? ui('撤销「{0}」', whatText(ops[0])) : ui('撤销 {0} 步', ops.length))
export const redoText = (ops: HistoryOp[]) => (ops.length === 1 ? ui('重做「{0}」', whatText(ops[0])) : ui('重做 {0} 步', ops.length))

const thisYear = instantWallTime(new Date().toISOString())?.getUTCFullYear()
export function timeText(at: string): string {
  const d = instantWallTime(at)
  if (!d) return ''
  const en = isEnglish.value
  return d.toLocaleString(en ? 'en-US' : 'zh-CN', {
    timeZone: 'UTC', ...(d.getUTCFullYear() === thisYear ? {} : { year: 'numeric' }), month: en ? 'short' : 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
}
