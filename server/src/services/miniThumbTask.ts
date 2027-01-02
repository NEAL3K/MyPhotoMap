import { resolveRootOpt } from './libraryRoot'
import { enqueueTask, findActiveTask, type TaskInfo } from './tasks'
import { countPendingMiniThumbs, getMiniThumbStatus, runMiniThumbBackfill, type MiniThumbBackfillMode } from './miniThumbBackfill'

/**
 * 把「迷你缩略图补生成 / 重新生成」登记成后台任务（从已有的 460px 缩略图生成，不读原图）。
 * 传 root 时只处理该图库（null 为未归属图库）；不传 root 时处理全库。
 * 与扫描、预览、thumbhash 补算共用读盘车道，一次只跑一个，其余排队；可随时取消，已生成的保留，再开始从没做的接着做。
 */
export async function startMiniThumbTask(
  root?: string | null,
  mode: MiniThumbBackfillMode = 'fill',
): Promise<{ started: boolean; pending: number; task?: TaskInfo; duplicate?: boolean; status?: Awaited<ReturnType<typeof getMiniThumbStatus>> }> {
  const normRoot = resolveRootOpt(root)
  const target = normRoot ?? null
  const existing = findActiveTask('mini-thumb', target)
  if (existing) {
    return { started: false, pending: await countPendingMiniThumbs(normRoot, mode), task: existing, duplicate: true }
  }

  const status = mode === 'fill' ? await getMiniThumbStatus(normRoot) : undefined
  const pending = status?.pending ?? await countPendingMiniThumbs(normRoot, mode)
  if (pending === 0) return { started: false, pending: 0, status }

  const { task, duplicate } = enqueueTask({
    kind: 'mini-thumb',
    target,
    run: async (ctx) => {
      ctx.report(0, pending)
      const run = await runMiniThumbBackfill({
        root: normRoot,
        mode,
        signal: ctx.signal,
        onProgress: (r) => ctx.report(r.processed, r.total),
      })
      const status = await getMiniThumbStatus(normRoot)
      if (!run.stopped && run.generated === 0 && run.failed > 0) {
        throw new Error(`迷你缩略图补生成失败：${run.lastError ?? '未知错误'}`)
      }
      return {
        mode,
        total: run.total,
        processed: run.processed,
        generated: run.generated,
        failed: run.failed,
        done: status.done,
        missing: status.missing,
        bytes: status.bytes,
        cancelled: run.stopped,
      }
    },
  })
  return { started: !duplicate, pending, task, duplicate }
}
