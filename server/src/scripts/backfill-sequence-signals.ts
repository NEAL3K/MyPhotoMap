import { existsSync } from 'fs'
import { exiftool } from 'exiftool-vendored'
import { getDB, prepareDB } from '../db'
import { buildSequenceSignals, readExifTags, type SequenceSignals } from '../services/exif'
import { recomputeSequenceGroups } from '../services/sequenceGroups'

/**
 * 为已扫描的照片补全“连拍 / 包围曝光”原始线索列（连拍模式、序号、快门计数、机身序列号、BurstUUID 等），
 * 然后重新计算连拍分组。每次都覆盖这些列，可重复运行；不改动其他字段
 */

const BATCH_SIZE = 8

type Row = { id: string; storageKey: string }
type Result =
  | { row: Row; status: 'updated'; signals: SequenceSignals }
  | { row: Row; status: 'missing' }
  | { row: Row; status: 'failed'; error: string }

async function processRow(row: Row): Promise<Result> {
  try {
    if (!existsSync(row.storageKey)) return { row, status: 'missing' }
    const tags = await readExifTags(row.storageKey)
    return { row, status: 'updated', signals: buildSequenceSignals(tags) }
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
    releaseMode=@releaseMode, releaseMode2=@releaseMode2, seqNumber=@seqNumber,
    shutterCount=@shutterCount, bodySerial=@bodySerial, burstUuid=@burstUuid,
    bracketMode=@bracketMode, bracketShot=@bracketShot, focusPosition=@focusPosition
    WHERE id=@id`)
  let updated = 0
  let skipped = 0
  let failed = 0

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const results = await Promise.all(rows.slice(i, i + BATCH_SIZE).map(processRow))
    // 串行写库，避免 SQLite 锁冲突
    for (const r of results) {
      if (r.status === 'updated') {
        update.run({ id: r.row.id, ...r.signals })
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

  console.log(`\n线索补全完成：扫描 ${rows.length}，更新 ${updated}，跳过 ${skipped}，失败 ${failed}`)

  const s = recomputeSequenceGroups()
  console.log(`\n连拍分组：共 ${s.groups} 组，涉及 ${s.photos} 张照片（总数 ${s.total}）`)
  for (const [k, v] of Object.entries(s.byKind)) console.log(`  ${k}: ${v} 组`)
  console.log(`同一次快门的重复文件（未参与分组）：${s.skippedDuplicates} 张`)
}

main()
  .catch((err) => {
    console.error('脚本执行失败:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await exiftool.end()
  })
