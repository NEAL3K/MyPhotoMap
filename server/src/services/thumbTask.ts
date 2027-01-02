import { resolveRootOpt } from './libraryRoot'
import { enqueueTask, findActiveTask, type TaskInfo } from './tasks'
import { countPendingThumbs, getThumbStatus, runThumbBackfill, type ThumbBackfillMode } from './thumbBackfill'

/**
 * 把「缩略图补齐 / 重新生成」登记成后台任务（disk 车道，排队、进度、取消统一管理）。
 */
export async function startThumbTask(
  root?: string | null,
  mode: ThumbBackfillMode = 'fill',
): Promise<{ started: boolean; pending: number; task?: TaskInfo; duplicate?: boolean; status?: Awaited<ReturnType<typeof getThumbStatus>> }> {
  const normRoot = resolveRootOpt(root)
  const target = normRoot ?? null
  const existing = findActiveTask('thumb', target)
  if (existing) {
    return { started: false, pending: await countPendingThumbs(normRoot, mode), task: existing, duplicate: true }
  }

  const status = mode === 'fill' ? await getThumbStatus(normRoot) : undefined
  const pending = status?.pending ?? await countPendingThumbs(normRoot, mode)
  if (pending === 0) return { started: false, pending: 0, status }

  const { task, duplicate } = enqueueTask({
    kind: 'thumb',
    target,
    run: async (ctx) => {
      ctx.report(0, pending)
      const run = await runThumbBackfill({
        root: normRoot,
        mode,
        signal: ctx.signal,
        onProgress: (r) => ctx.report(r.processed, r.total),
      })
      const status = await getThumbStatus(normRoot)
      if (!run.stopped && run.generated === 0 && run.failed > 0) {
        throw new Error(`缩略图生成失败：${run.lastError ?? '未知错误'}`)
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
