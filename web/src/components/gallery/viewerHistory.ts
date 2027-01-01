import { nextTick } from 'vue'
import type { NoticeAction, useNotice } from '../../composables/useNotice'
import type { PairIds } from '../../utils/compareApi'
import { ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'

export type Side = 0 | 1
export type ComparisonPosition = { pair: PairIds; end: Side | null; side: Side }
type Position = { key: string; comparison?: ComparisonPosition }
type Notify = ReturnType<typeof useNotice>['notify']
type Undo = () => Promise<boolean | NoticeAction>
type Step = { at: Position; ready: Promise<Undo | null>; claimed: boolean }
type NoticeUndo<T> = (value: T, again: RecordNotice, notify: Notify) => Promise<void | NoticeAction>
export type RecordNotice = <T>(request: Promise<T>, back: NoticeUndo<T>) => () => Promise<void>

function expired(e: unknown) {
  const error = e as { status?: number; name?: string }
  return error?.status === 409 || error?.status === 412 || error?.name === 'AbortError'
}

/** 按操作顺序占位。按键和提示按钮立即认领步骤，等待保存及撤销期间不移动它，便于失败后原位重试。 */
export function viewerHistory(owner?: Notify) {
  const steps: Step[] = []
  let generation = 0
  let queue = Promise.resolve()
  let comparison: Notify | undefined
  const feedback: Notify = (...args) => (comparison ?? owner)?.(...args)

  function latest(before = steps.length) {
    for (let i = before - 1; i >= 0; i--) if (!steps[i].claimed) return steps[i]
  }

  function clear() {
    generation++
    steps.length = 0
    queue = Promise.resolve()
  }

  function add<T>(at: Position, request: Promise<T>, inverse: (result: T) => Undo | null) {
    const step = { at, ready: request.then(inverse, () => null), claimed: false }
    steps.push(step)
    return step
  }

  function forget(step: Step) {
    const i = steps.indexOf(step)
    if (i >= 0) steps.splice(i, 1)
  }

  function record<T>(at: Position, request: Promise<T>, inverse: (result: T) => Undo | null) {
    const step = add(at, request, inverse)
    return () => forget(step)
  }

  function recordNotice<T>(key: string, request: Promise<T>, back: NoticeUndo<T>) {
    // 重做沿用原来的照片，即使此时正在对照，或已经翻到了另一张。
    const again: RecordNotice = (saving, inverse) => recordNotice(key, saving, inverse)
    const step = add({ key }, request, value => async () => (await back(value, again, feedback)) || true)
    return () => run(step)
  }

  function run(first: Step, show?: (at: Position) => void, fallback?: Notify) {
    if (first.claimed || !steps.includes(first)) return Promise.resolve()
    first.claimed = true
    const mine = generation
    const notify: Notify = (...args) => (comparison ?? owner ?? fallback)?.(...args)
    const work = queue.then(async () => {
      let step = first
      while (mine === generation) {
        const back = await step.ready
        if (mine !== generation || !steps.includes(step)) return
        if (!back) {
          // 保存未成功或没有改动，只能继续找按键之前的步骤。
          const earlier = show && latest(steps.indexOf(step))
          forget(step)
          if (!earlier) return
          step = earlier
          step.claimed = true
          continue
        }
        let result: boolean | NoticeAction
        try {
          result = await back()
        } catch (e) {
          if (mine !== generation) return
          if (expired(e)) forget(step)
          else step.claimed = false
          if (!show) throw e
          const error = e as Error
          notify(error.name === 'AbortError' ? ui('撤销失败，照片已更改或移出图库')
            : ui('撤销失败：{0}', displayError(error.message)), true)
          return
        }
        if (mine !== generation) return
        forget(step)
        if (!result) return notify(ui('撤销失败，照片已更改或移出图库'), true)
        show?.(step.at)
        // 跳转时会清理上一张照片的提示。等新照片和当前窗口就位再显示「重做」。
        await nextTick()
        if (mine === generation) notify(ui('已撤销'), false, result === true ? undefined : result)
        return
      }
    })
    // 提示按钮由调用方显示错误，不能让它的失败打断后续撤销。
    queue = work.catch(() => {})
    return work
  }

  function undo(blocked: () => boolean, show: (at: Position) => void, notify?: Notify) {
    const step = !blocked() && latest()
    return step ? run(step, show, notify) : Promise.resolve()
  }

  function setComparisonNotify(notify?: Notify) { comparison = notify }
  return { record, recordNotice, undo, clear, setComparisonNotify }
}
export type ViewerHistory = ReturnType<typeof viewerHistory>
export type RecordEdit = ViewerHistory['record']
