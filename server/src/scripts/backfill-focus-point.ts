import { existsSync } from 'fs'
import { exiftool } from 'exiftool-vendored'
import { getDB } from '../db'
import { parseFocusPoint, readExifTags } from '../services/exif'

/**
 * 为已扫描的照片补全 exif.FocusPoint（目前仅 Sony 写入 FocusLocation）
 * 只合并该字段到现有 exif JSON，不覆盖其他字段；无对焦点的记录保持不变
 */

const BATCH_SIZE = 8

type Row = { id: string; storageKey: string; exif: string | null }
type Result =
  | { row: Row; status: 'updated'; exif: string }
  | { row: Row; status: 'skipped' | 'missing' }
  | { row: Row; status: 'failed'; error: string }

async function processRow(row: Row): Promise<Result> {
  try {
    if (!existsSync(row.storageKey)) return { row, status: 'missing' }
    const tags = await readExifTags(row.storageKey)
    const orientation = typeof tags.Orientation === 'number' ? tags.Orientation : Number(tags.Orientation) || undefined
    const focus = parseFocusPoint(tags.FocusLocation, orientation)
    if (!focus) return { row, status: 'skipped' }
    const exif = row.exif ? JSON.parse(row.exif) : {}
    exif.FocusPoint = focus
    return { row, status: 'updated', exif: JSON.stringify(exif) }
  } catch (err: any) {
    return { row, status: 'failed', error: err?.message || String(err) }
  }
}

async function main() {
  const db = getDB()
  const rows = db.prepare('SELECT id, storageKey, exif FROM photos').all() as Row[]
  console.log(`找到 ${rows.length} 张照片记录`)

  const update = db.prepare('UPDATE photos SET exif = ? WHERE id = ?')
  let updated = 0
  let skipped = 0
  let failed = 0

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const results = await Promise.all(rows.slice(i, i + BATCH_SIZE).map(processRow))
    // 串行写库，避免 SQLite 锁冲突
    for (const r of results) {
      if (r.status === 'updated') {
        update.run(r.exif, r.row.id)
        updated++
      } else if (r.status === 'failed') {
        console.error(`✗ 处理失败 ${r.row.storageKey}: ${r.error}`)
        failed++
      } else {
        if (r.status === 'missing') console.warn(`⚠️  文件不存在: ${r.row.storageKey}`)
        skipped++
      }
    }
    console.log(`进度 ${Math.min(i + BATCH_SIZE, rows.length)}/${rows.length}`)
  }

  console.log(`\n完成：扫描 ${rows.length}，更新 ${updated}，跳过 ${skipped}，失败 ${failed}`)
}

main()
  .catch((err) => {
    console.error('脚本执行失败:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await exiftool.end()
  })
