import path from 'node:path'
import { scanOnce, normalizeKey } from './scan'
import { enqueueTask, type TaskInfo } from './tasks'

/** 图库键：与 photos.scanRoot 同写法（绝对路径、/ 分隔） */
export const libraryKeyOf = (folderPath: string) => normalizeKey(path.resolve(folderPath))

/**
 * 把扫描登记成后台任务。同一个图库已有排队或运行中的扫描时不再新建，返回已有的任务。
 * 扫描与预览补生成共用读盘车道，一次只跑一个，其余排队。
 */
export function startScanTask(folderPath: string, threadCount?: number): { task: TaskInfo; duplicate: boolean } {
  const root = libraryKeyOf(folderPath)
  return enqueueTask({
    kind: 'scan',
    target: root,
    run: async (ctx) => {
      ctx.report(0, 0)
      const r = await scanOnce(
        folderPath,
        (p) => ctx.report(p.processed, p.total),
        threadCount,
        ctx.cancelled,
      )
      // 结果摘要只留数量；文件名清单可能很大，不放进任务
      return {
        added: r.added,
        updated: r.updated,
        cleaned: r.cleaned,
        errors: r.errors,
        existingPhotos: r.existingPhotos,
        skippedFiles: r.skippedFiles,
        cancelled: !!r.cancelled,
      }
    },
  })
}
