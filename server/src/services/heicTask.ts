import { normalizeKey } from '../utils/keys'
import { enqueueTask, findActiveTask, type TaskInfo } from './tasks'
import { countPendingHeic, getHeicStatus, runHeicBackfill, type HeicBackfillMode } from './heicBackfill'

/**
 * 把「HEIC 转换补齐 / 重新生成」登记成后台任务（disk 车道，排队、进度、取消统一管理）。
 */
export function startHeicTask(
  root?: string | null,
  mode: HeicBackfillMode = 'fill',
): { started: boolean; pending: number; task?: TaskInfo; duplicate?: boolean } {
  const normRoot = root === undefined ? undefined : root === null ? null : normalizeKey(root)
  const target = normRoot ?? null
  const existing = findActiveTask('heic', target)
  if (existing) {
    return { started: false, pending: countPendingHeic(normRoot, mode), task: existing, duplicate: true }
  }

  const pending = countPendingHeic(normRoot, mode)
  if (pending === 0) return { started: false, pending: 0 }

  const { task, duplicate } = enqueueTask({
    kind: 'heic',
    target,
    run: async (ctx) => {
      ctx.report(0, countPendingHeic(normRoot, mode))
      const run = await runHeicBackfill({
        root: normRoot,
        mode,
        signal: ctx.signal,
        onProgress: (r) => ctx.report(r.processed, r.total),
      })
      const status = getHeicStatus(normRoot)
      if (!run.stopped && run.generated === 0 && run.failed > 0) {
        throw new Error(`HEIC 转换失败：${run.lastError ?? '未知错误'}`)
      }
      return {
        mode,
        total: run.total,
        processed: run.processed,
        generated: run.generated,
        failed: run.failed,
        done: status.done,
        missingSource: status.missingSource,
        bytes: status.bytes,
        cancelled: run.stopped,
      }
    },
  })
  return { started: !duplicate, pending, task, duplicate }
}
