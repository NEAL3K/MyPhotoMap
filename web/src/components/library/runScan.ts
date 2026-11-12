import { createProgressAdapter, type ScanResult } from '../../utils/progressAdapter'

export type RunScanResult = Pick<ScanResult, 'added' | 'updated' | 'cleaned'>

/** 扫描一个文件夹并等待结束；失败时抛出错误。onProgress 收到 0-1 的进度 */
export async function runScan(
  folderPath: string,
  threadCount: number,
  onProgress: (p: number) => void,
): Promise<RunScanResult> {
  const res = await fetch('/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folderPath, threadCount }),
  })
  if (!res.ok) throw new Error('扫描请求失败')
  const { scanId } = (await res.json()) as { scanId?: string }
  if (!scanId) throw new Error('服务器未返回扫描 ID')

  const adapter = createProgressAdapter()
  try {
    return await new Promise<RunScanResult>((resolve, reject) => {
      adapter.onProgress((d) => {
        if (d.stage === 'complete') {
          const r = d.result
          resolve({ added: r?.added || 0, updated: r?.updated || 0, cleaned: r?.cleaned || 0 })
        } else if (d.stage === 'error') {
          reject(new Error(d.error || '扫描失败'))
        } else if (d.total > 0) {
          onProgress(d.processed / d.total)
        }
      })
      adapter.onError((e) => reject(e))
      adapter.connect(scanId).catch(reject)
    })
  } finally {
    adapter.disconnect()
  }
}
