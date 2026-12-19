import { prepareDB } from '../db'
import { getPreviewStatus, runPreviewBackfill, stopPreviewBackfill } from '../services/previewBackfill'

/**
 * 命令行补生成屏幕尺寸预览（不用先启动服务器）：
 *   pnpm backfill-previews            全部补完
 *   pnpm backfill-previews 200        只做 200 张（试跑）
 * Ctrl+C 中断，已生成的保留，再运行一次从没做的接着做。进度输出在控制台
 */
async function main() {
  prepareDB()
  const maxItems = process.argv[2] ? Number(process.argv[2]) : undefined
  if (maxItems !== undefined && !(maxItems > 0)) throw new Error('张数必须是正整数')
  process.on('SIGINT', () => {
    console.log('\n[预览] 收到中断，等正在生成的几张做完…')
    void stopPreviewBackfill()
  })
  await runPreviewBackfill({ maxItems })
  const s = getPreviewStatus()
  console.log(`[预览] 现在共 ${s.done}/${s.eligible} 张有预览，还差 ${s.pending} 张，占用 ${(s.bytes / 1024 / 1024).toFixed(1)}MB`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
