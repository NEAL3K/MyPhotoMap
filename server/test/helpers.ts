import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * 测试用的隔离环境：数据库路径按启动时的工作目录解析（config.ts），所以先切到一个临时目录，再动态加载后端模块。
 * 每个测试文件各自在独立进程里跑，互不影响，也不会碰到 server/data/ 里的真实数据库
 */
export function useTempHome(): { dir: string; cleanup: () => Promise<void> } {
  // Windows 的临时目录可能是 8.3 短名（RUNNER~1），和硬盘上的真实名字对不上，统一换成长名
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'photomap-test-')))
  process.chdir(dir)
  return {
    dir,
    cleanup: async () => {
      const { closeDB, closeUsageDB } = await import('../src/db')
      // 后台统计还在跑就关库，它会重新打开一个空库
      const { flushLibraryStorage } = await import('../src/services/libraryStorage')
      await flushLibraryStorage()
      const { pauseAlbumReads, resumeAlbumReads } = await import('../src/services/albumWorkers')
      await pauseAlbumReads()
      closeDB()
      closeUsageDB()
      resumeAlbumReads()
      process.chdir(os.tmpdir())
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
}
