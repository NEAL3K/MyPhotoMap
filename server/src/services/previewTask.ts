import { enqueueTask, findActiveTask, type TaskInfo } from './tasks'
import { normalizeKey } from '../utils/keys'
import { countPendingPreviews, getPreviewStatus, runPreviewBackfill, type PreviewBackfillMode } from './previewBackfill'

/**
 * 把「预览补生成 / 重新生成」登记成后台任务。手动触发，不随服务器启动自动跑。
 * 传 root 时只处理该图库（null 为未归属图库）；不传 root 时处理全库。
 * 与扫描共用读盘车道，一次只跑一个，其余排队；同一个对象已有排队或运行中的不再新建。
 * 没有需要补的照片时不登记（started: false）。可随时取消，已生成的保留，再开始从没做的接着做。
 */
export function startPreviewTask(
  root?: string | null,
  mode: PreviewBackfillMode = 'fill',
): { started: boolean; pending: number; task?: TaskInfo; duplicate?: boolean } {
  const normRoot = root === undefined ? undefined : root === null ? null : normalizeKey(root)
  const target = normRoot ?? null
  const existing = findActiveTask('preview', target)
  if (existing) {
    return { started: false, pending: countPendingPreviews(normRoot, mode), task: existing, duplicate: true }
  }

  const pending = countPendingPreviews(normRoot, mode)
  if (pending === 0) return { started: false, pending: 0 }

  const { task, duplicate } = enqueueTask({
    kind: 'preview',
    target,
    run: async (ctx) => {
      // 排队期间扫描可能已经顺手生成了一些，开跑时再算总数
      ctx.report(0, countPendingPreviews(normRoot, mode))
      const run = await runPreviewBackfill({
        root: normRoot,
        mode,
        signal: ctx.signal,
        onProgress: (r) => ctx.report(r.processed, r.total),
      })
      const status = getPreviewStatus(normRoot)
      // 一张都没生成成功：当作失败，在齿轮里能看到原因
      if (!run.stopped && run.generated === 0 && run.failed > 0) {
        throw new Error(`预览生成失败：${run.lastError ?? '未知错误'}`)
      }
      return {
        mode,
        total: run.total,
        processed: run.processed,
        generated: run.generated,
        failed: run.failed,
        // 该范围的预览现在占用的空间（字节），以及有预览的 / 需要预览的张数
        bytes: status.bytes,
        done: status.done,
        eligible: status.eligible,
        cancelled: run.stopped,
      }
    },
  })
  return { started: !duplicate, pending, task, duplicate }
}
