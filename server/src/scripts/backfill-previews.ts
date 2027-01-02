import { prepareDB } from '../db'
import { getPreviewStatus, runPreviewBackfill } from '../services/previewBackfill'

/**
 * 命令行补生成屏幕尺寸预览（不用先启动服务器）：
 *   pnpm backfill-previews            全部补完
 *   pnpm backfill-previews 200        只做 200 张（试跑）
 * Ctrl+C 中断，已生成的保留，再运行一次从没做的接着做。进度输出在控制台。
 * 直接读写数据库，不经过服务器，也不会出现在界面的后台任务列表里；服务器在运行时更建议在界面里触发
 */
async function main() {
  prepareDB()
  const maxItems = process.argv[2] ? Number(process.argv[2]) : undefined
  if (maxItems !== undefined && !(maxItems > 0)) throw new Error('张数必须是正整数')
  const ac = new AbortController()
  process.on('SIGINT', () => {
    console.log('\n[预览] 收到中断，等正在生成的几张做完…')
    ac.abort()
  })
  await runPreviewBackfill({ maxItems, signal: ac.signal })
  const s = await getPreviewStatus()
  console.log(`[预览] 现在共 ${s.done}/${s.eligible} 张有预览，还差 ${s.pending} 张，占用 ${(s.bytes / 1024 / 1024).toFixed(1)}MB`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
