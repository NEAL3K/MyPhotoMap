import { resolveRootOpt } from './libraryRoot'
import { enqueueTask, findActiveTask, type TaskInfo } from './tasks'
import { countPendingThumbhashes, getThumbhashStatus, runThumbhashBackfill, type ThumbhashBackfillMode } from './thumbhashBackfill'

/**
 * 把「thumbhash 补算 / 重新生成」登记成后台任务（从已有的 460px 缩略图计算，不读原图）。
 * 传 root 时只处理该图库（null 为未归属图库）；不传 root 时处理全库。
 * 与扫描、预览补生成共用读盘车道，一次只跑一个，其余排队；可随时取消，已算出的保留，再开始从没做的接着做。
 */
export async function startThumbhashTask(
  root?: string | null,
  mode: ThumbhashBackfillMode = 'fill',
): Promise<{ started: boolean; pending: number; task?: TaskInfo; duplicate?: boolean; status?: Awaited<ReturnType<typeof getThumbhashStatus>> }> {
  const normRoot = resolveRootOpt(root)
  const target = normRoot ?? null
  const existing = findActiveTask('thumbhash', target)
  if (existing) {
    return { started: false, pending: await countPendingThumbhashes(normRoot, mode), task: existing, duplicate: true }
  }

  const status = mode === 'fill' ? await getThumbhashStatus(normRoot) : undefined
  const pending = status?.pending ?? await countPendingThumbhashes(normRoot, mode)
  if (pending === 0) return { started: false, pending: 0, status }

  const { task, duplicate } = enqueueTask({
    kind: 'thumbhash',
    target,
    run: async (ctx) => {
      ctx.report(0, pending)
      const run = await runThumbhashBackfill({
        root: normRoot,
        mode,
        signal: ctx.signal,
        onProgress: (r) => ctx.report(r.processed, r.total),
      })
      const status = await getThumbhashStatus(normRoot)
      if (!run.stopped && run.generated === 0 && run.failed > 0) {
        throw new Error(`thumbhash 补算失败：${run.lastError ?? '未知错误'}`)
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
