import fs from 'node:fs'
import path from 'node:path'
import { getDB, prepareDB, closeDB } from '../db'
import { PATHS } from '../config'
import { extractPhotoColors } from '../services/color'

/**
 * 为已扫描的照片补全颜色列（palette / accentColor）
 * 只读取已有的缩略图文件，不解码原图；每次都覆盖这些列，可重复运行
 */

const BATCH_SIZE = 8

type Row = { id: string; thumbnailKey: string | null }
type Result =
  | { row: Row; status: 'updated'; palette: string; accentColor: string }
  | { row: Row; status: 'missing' }
  | { row: Row; status: 'failed'; error: string }

async function processRow(row: Row): Promise<Result> {
  try {
    const thumbPath = row.thumbnailKey ? path.join(PATHS.THUMBS_BASE_PATH, row.thumbnailKey) : ''
    if (!thumbPath || !fs.existsSync(thumbPath)) return { row, status: 'missing' }
    const colors = await extractPhotoColors(thumbPath)
    if (!colors) return { row, status: 'failed', error: '无像素数据' }
    return { row, status: 'updated', palette: JSON.stringify(colors.palette), accentColor: colors.accentColor }
  } catch (err: any) {
    return { row, status: 'failed', error: err?.message || String(err) }
  }
}

async function main() {
  // 先迁移，确保旧库也有这些列
  prepareDB()
  const db = getDB()
  const rows = db.prepare('SELECT id, thumbnailKey FROM photos').all() as Row[]
  console.log(`找到 ${rows.length} 张照片记录`)

  const update = db.prepare('UPDATE photos SET palette=@palette, accentColor=@accentColor WHERE id=@id')
  let updated = 0
  let missing = 0
  let failed = 0
  const t0 = performance.now()

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const results = await Promise.all(rows.slice(i, i + BATCH_SIZE).map(processRow))
    // 串行写库，避免 SQLite 锁冲突
    for (const r of results) {
      if (r.status === 'updated') {
        update.run({ id: r.row.id, palette: r.palette, accentColor: r.accentColor })
        updated++
      } else if (r.status === 'failed') {
        console.error(`✗ 处理失败 ${r.row.thumbnailKey}: ${r.error}`)
        failed++
      } else {
        console.warn(`⚠️  缩略图不存在: ${r.row.thumbnailKey}`)
        missing++
      }
    }
    console.log(`进度 ${Math.min(i + BATCH_SIZE, rows.length)}/${rows.length}`)
  }

  const ms = performance.now() - t0
  console.log(`\n完成：总数 ${rows.length}，更新 ${updated}，缩略图缺失 ${missing}，失败 ${failed}`)
  console.log(`耗时 ${(ms / 1000).toFixed(1)}s（${(ms / Math.max(1, updated)).toFixed(1)}ms/张）`)
}

main()
  .catch((err) => {
    console.error('脚本执行失败:', err)
    process.exitCode = 1
  })
  .finally(() => closeDB())
