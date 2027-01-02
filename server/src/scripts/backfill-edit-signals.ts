import { existsSync } from 'fs'
import { exiftool } from 'exiftool-vendored'
import { markMatchingPending } from '../services/scanMatching'
import { getDB, prepareDB } from '../db'
import { buildEditSignals, readExifTags, type EditSignals } from '../services/exif'

/**
 * 为已扫描的照片补全“编辑痕迹”原始线索列（software / creatorTool / xmpHistory 等）
 * 每次都覆盖这些列，可重复运行；不改动其他字段，也不做任何判断
 */

const BATCH_SIZE = 8

type Row = { id: string; storageKey: string }
type Result =
  | { row: Row; status: 'updated'; signals: EditSignals }
  | { row: Row; status: 'missing' }
  | { row: Row; status: 'failed'; error: string }

async function processRow(row: Row): Promise<Result> {
  try {
    if (!existsSync(row.storageKey)) return { row, status: 'missing' }
    const tags = await readExifTags(row.storageKey)
    return { row, status: 'updated', signals: buildEditSignals(tags) }
  } catch (err: any) {
    return { row, status: 'failed', error: err?.message || String(err) }
  }
}

async function main() {
  // 先迁移，确保旧库也有这些列
  prepareDB()
  const db = getDB()
  const rows = db.prepare('SELECT id, storageKey FROM photos').all() as Row[]
  console.log(`找到 ${rows.length} 张照片记录`)

  const update = db.prepare(`UPDATE photos SET
    software=@software, creatorTool=@creatorTool, modifyDate=@modifyDate,
    subSecTimeOriginal=@subSecTimeOriginal, crsProcessVersion=@crsProcessVersion,
    crsHasSettings=@crsHasSettings, xmpHistory=@xmpHistory, derivedFrom=@derivedFrom,
    documentId=@documentId, originalDocumentId=@originalDocumentId,
    preservedFileName=@preservedFileName, rawFileName=@rawFileName, hasDxoXmp=@hasDxoXmp
    WHERE id=@id`)
  let updated = 0
  let skipped = 0
  let failed = 0

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const results = await Promise.all(rows.slice(i, i + BATCH_SIZE).map(processRow))
    // 串行写库，避免 SQLite 锁冲突
    for (const r of results) {
      if (r.status === 'updated') {
        db.transaction(() => {
          markMatchingPending()
          update.run({ id: r.row.id, ...r.signals })
        })()
        updated++
      } else if (r.status === 'failed') {
        console.error(`✗ 处理失败 ${r.row.storageKey}: ${r.error}`)
        failed++
      } else {
        console.warn(`⚠️  文件不存在: ${r.row.storageKey}`)
        skipped++
      }
    }
    console.log(`进度 ${Math.min(i + BATCH_SIZE, rows.length)}/${rows.length}`)
  }

  const { n } = db
    .prepare(
      `SELECT COUNT(*) AS n FROM photos WHERE software IS NOT NULL OR creatorTool IS NOT NULL
       OR crsProcessVersion IS NOT NULL OR xmpHistory IS NOT NULL OR documentId IS NOT NULL`,
    )
    .get() as { n: number }

  console.log(`\n完成：扫描 ${rows.length}，更新 ${updated}，跳过 ${skipped}，失败 ${failed}`)
  console.log(`其中带有编辑线索（software/creatorTool/crsProcessVersion/xmpHistory/documentId 任一非空）的记录：${n}`)
}

main()
  .catch((err) => {
    console.error('脚本执行失败:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await exiftool.end()
  })
