import type { PairIds } from '../../utils/compareApi'
import { ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'

export type Side = 0 | 1
export type ComparisonPosition = { pair: PairIds; end: Side | null; side: Side }
type Position = { key: string; comparison?: ComparisonPosition }
type Undo = () => Promise<boolean | 'notified'>

/**
 * 按操作顺序占位，不按网络返回顺序入栈。没有真正改动、写入失败的步骤跳过。
 * 撤销动作只保留当时的原值和 store，不依赖操作时的组件仍然打开。
 */
export function viewerHistory() {
  const steps: { at: Position; ready: Promise<Undo | null> }[] = []
  let generation = 0
  let queue = Promise.resolve()
  function clear() {
    generation++
    steps.length = 0
    queue = Promise.resolve()
  }

  function record<T>(at: Position, request: Promise<T>, inverse: (result: T) => Undo | null) {
    const step = { at, ready: request.then(inverse, () => null) }
    steps.push(step)
    // 已有的撤销按钮用掉同一步时，快捷键就不再撤第二次。
    function forget() {
      const i = steps.indexOf(step)
      if (i < 0) return false
      steps.splice(i, 1)
      return true
    }
    return forget
  }

  // 提示和快捷键共用同一步。按钮只撤自己的操作，快捷键则从最新一步开始。
  function recordNotice<T>(key: string, request: Promise<T>, back: (result: T) => Promise<void>) {
    const forget = record({ key }, request, result => async () => {
      await back(result)
      return 'notified' as const
    })
    return async () => {
      if (forget()) await back(await request)
    }
  }

  function undo(blocked: () => boolean, show: (at: Position) => void, notify: (text: string, error?: boolean) => void) {
    const mine = generation
    queue = queue.then(async () => {
      while (mine === generation && steps.length && !blocked()) {
        const step = steps.at(-1)!
        const back = await step.ready
        if (mine !== generation || blocked() || steps.at(-1) !== step) return
        steps.pop()
        if (!back) continue
        try {
          const changed = await back()
          if (mine !== generation) return
          if (changed) {
            show(step.at)
            if (changed !== 'notified') notify(ui('已撤销'))
          } else notify(ui('撤销失败，照片已更改或移出图库'), true)
        } catch (e) {
          if (mine !== generation) return
          steps.push(step)
          notify(ui('撤销失败：{0}', displayError((e as Error).message)), true)
        }
        return
      }
    })
    return queue
  }
  return { record, recordNotice, undo, clear }
}
export type ViewerHistory = ReturnType<typeof viewerHistory>
export type RecordNotice = <T>(request: Promise<T>, back: (result: T) => Promise<void>) => () => Promise<void>
export type RecordEdit = ViewerHistory['record']
