import { scanOnce } from './scan'
import { resolveScanRoot } from './libraryRoot'
import { enqueueTask, type TaskInfo } from './tasks'
import { startAutoGeocode } from './libraries'
import { getDisabledFeatures, getScanThreads } from './librarySettings'
import { resumeFaceTask } from './faceTask'

/** 图库键：先改写成硬盘真实大小写，若库里已有同一图库则沿用库里写法 */
export const libraryKeyOf = (folderPath: string) => resolveScanRoot(folderPath)

/**
 * 把扫描登记成后台任务。同一个图库已有排队或运行中的扫描时不再新建，返回已有的任务。
 * 扫描与预览补生成共用读盘车道，一次只跑一个，其余排队。
 */
export function startScanTask(folderPath: string, threadCount?: number): { task: TaskInfo; duplicate: boolean } {
  const root = libraryKeyOf(folderPath)
  const resolvedThreads =
    threadCount !== undefined && Number.isFinite(threadCount) && threadCount >= 1
      ? Math.round(threadCount)
      : getScanThreads()
  return enqueueTask({
    kind: 'scan',
    target: root,
    run: async (ctx) => {
      ctx.report(0, 0)
      const r = await scanOnce(
        folderPath,
        (p) => ctx.report(p.processed, p.total),
        resolvedThreads,
        ctx.cancelled,
      )
      // 扫完自动查新地点的地名（被取消或已停用地名的图库不查，免得替主人花额度；之后可手动补全）
      if (!r.cancelled && !getDisabledFeatures(root).geocode) {
        try {
          startAutoGeocode(root)
        } catch (e) {
          console.error('[Scan] 登记地名查询任务失败:', e)
        }
      }
      // 开着人物识别时，接着分析选定范围里新增和变过的照片
      if (!r.cancelled) resumeFaceTask().catch((e) => console.error('[Scan] 登记人物分析任务失败:', e))
      // 结果摘要只留数量；文件名清单可能很大，不放进任务
      return {
        added: r.added,
        updated: r.updated,
        moved: r.moved,
        cleaned: r.cleaned,
        removed: r.removed,
        errors: r.errors,
        existingPhotos: r.existingPhotos,
        skippedFiles: r.skippedFiles,
        unreadableDirs: r.unreadableDirs,
        cleanupSkipped: r.cleanupSkipped,
        cancelled: !!r.cancelled,
      }
    },
  })
}
