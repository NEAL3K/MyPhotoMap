import { existsSync } from 'fs'
import path from 'node:path'
import { exiftool } from 'exiftool-vendored'
import { PATHS } from '../config'
import { closeDB, getDB, prepareDB } from '../db'
import {
  buildSequenceSignals,
  parseFocusPoint,
  parseShootingInfo,
  readExifTags,
  type NeededExif,
  type SequenceSignals,
} from '../services/exif'
import { recomputeSequenceGroups } from '../services/sequenceGroups'

/**
 * 存量修正：为受旧版 ExifTool（Sony MakerNote 0x9416 / 0x940e 错位）影响的照片
 * （ILCE-7RM6 机身直出 + 缺失 Make/Model 但同样中招的 example-photo.jpg）
 * 从原图重新提取 EXIF 拍摄参数与连拍线索并写回数据库，然后重算连拍 / 包围分组。
 *
 * 用法：
 *   pnpm --filter myphotomap-server backfill-sony-makernote -- --dry-run
 *   pnpm --filter myphotomap-server backfill-sony-makernote -- --db /path/to/copy.sqlite3 --dry-run
 *   pnpm --filter myphotomap-server backfill-sony-makernote -- --db /path/to/copy.sqlite3
 */

const BATCH_SIZE = 8

const TARGET_SQL = `
  SELECT id, storageKey, exif,
         releaseMode, releaseMode2, seqNumber, shutterCount, bodySerial,
         burstUuid, bracketMode, bracketShot, focusPosition
  FROM photos
  WHERE (json_extract(exif, '$.Model') = 'ILCE-7RM6' AND (software IS NULL OR software LIKE 'ILCE-7RM6%'))
     OR storageKey LIKE '%example-photo.jpg'
  ORDER BY storageKey
`

const EXIF_KEYS: Array<keyof NeededExif> = [
  'Orientation',
  'ExposureTime',
  'FNumber',
  'ISO',
  'FocalLength',
  'FocusPoint',
  'ExposureCompensation',
  'ExposureProgram',
  'MeteringMode',
  'Flash',
  'WhiteBalance',
  'ColorTemperature',
  'FocusDistance',
  'Stabilization',
  'CreativeStyle',
]

const SEQ_KEYS: Array<keyof SequenceSignals> = [
  'releaseMode',
  'releaseMode2',
  'seqNumber',
  'shutterCount',
  'bodySerial',
  'burstUuid',
  'bracketMode',
  'bracketShot',
  'focusPosition',
]

type Row = {
  id: string
  storageKey: string
  exif: string | null
} & SequenceSignals

type UpdatedResult = {
  row: Row
  status: 'updated'
  nextExif: string
  nextSeq: SequenceSignals
  changedFields: string[]
  sampleDiff: Record<string, { before: unknown; after: unknown }>
}

type Result =
  | UpdatedResult
  | { row: Row; status: 'unchanged' }
  | { row: Row; status: 'missing' }
  | { row: Row; status: 'failed'; error: string }

function parseArgs(argv: string[]) {
  let dryRun = false
  let dbPath: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') dryRun = true
    else if (a === '--db' && argv[i + 1]) dbPath = argv[++i]
    else if (a.startsWith('--db=')) dbPath = a.slice(5)
  }
  return { dryRun, dbPath }
}

const sameVal = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

async function processRow(row: Row): Promise<Result> {
  try {
    if (!existsSync(row.storageKey)) return { row, status: 'missing' }
    const tags = await readExifTags(row.storageKey)

    const prevExif: Record<string, any> = row.exif ? JSON.parse(row.exif) : {}
    const nextExif: Record<string, any> = { ...prevExif }

    const orientationRaw = tags.Orientation ?? prevExif.Orientation
    const orientation =
      typeof orientationRaw === 'number' ? orientationRaw : Number(orientationRaw) || undefined
    const freshExif: Partial<NeededExif> = {
      Orientation: tags.Orientation,
      ExposureTime: tags.ExposureTime,
      FNumber: tags.FNumber,
      ISO: tags.ISO,
      FocalLength: tags.FocalLength,
      FocusPoint: parseFocusPoint(tags.FocusLocation, orientation),
      ...parseShootingInfo(tags),
    }

    const changedFields: string[] = []
    const sampleDiff: Record<string, { before: unknown; after: unknown }> = {}

    for (const k of EXIF_KEYS) {
      const v = freshExif[k]
      if (v === undefined) continue
      if (!sameVal(prevExif[k], v)) {
        changedFields.push(`exif.${k}`)
        sampleDiff[`exif.${k}`] = { before: prevExif[k] ?? null, after: v }
        nextExif[k] = v
      }
    }

    const nextSeq = buildSequenceSignals(tags)
    for (const k of SEQ_KEYS) {
      if (!sameVal(row[k], nextSeq[k])) {
        changedFields.push(k)
        sampleDiff[k] = { before: row[k] ?? null, after: nextSeq[k] ?? null }
      }
    }

    if (changedFields.length === 0) {
      return { row, status: 'unchanged' }
    }

    return {
      row,
      status: 'updated',
      nextExif: JSON.stringify(nextExif),
      nextSeq,
      changedFields,
      sampleDiff,
    }
  } catch (err: any) {
    return { row, status: 'failed', error: err?.message || String(err) }
  }
}

async function main() {
  const { dryRun, dbPath } = parseArgs(process.argv.slice(2))
  if (dbPath) {
    PATHS.DB_PATH = path.resolve(dbPath)
  }

  console.log(`数据库：${PATHS.DB_PATH}`)
  console.log(`模式：${dryRun ? 'DRY-RUN（只预览，不写库）' : '写入模式'}`)

  prepareDB()
  const db = getDB()
  const rows = db.prepare(TARGET_SQL).all() as Row[]
  console.log(`命中待修正照片：${rows.length} 张`)

  const update = db.prepare(`UPDATE photos SET
    exif=@exif,
    releaseMode=@releaseMode, releaseMode2=@releaseMode2, seqNumber=@seqNumber,
    shutterCount=@shutterCount, bodySerial=@bodySerial, burstUuid=@burstUuid,
    bracketMode=@bracketMode, bracketShot=@bracketShot, focusPosition=@focusPosition
    WHERE id=@id`)

  let updated = 0
  let unchanged = 0
  let missing = 0
  let failed = 0
  const fieldCounts: Record<string, number> = {}
  const samples: Array<{ file: string; diff: Record<string, { before: unknown; after: unknown }> }> = []

  const tx = db.transaction((items: UpdatedResult[]) => {
    for (const r of items) {
      update.run({ id: r.row.id, exif: r.nextExif, ...r.nextSeq })
    }
  })

  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const results = await Promise.all(rows.slice(i, i + BATCH_SIZE).map(processRow))
    const toWrite: UpdatedResult[] = []
    for (const r of results) {
      if (r.status === 'updated') {
        updated++
        toWrite.push(r)
        for (const f of r.changedFields) fieldCounts[f] = (fieldCounts[f] ?? 0) + 1
        if (samples.length < 5 && r.sampleDiff) {
          samples.push({ file: r.row.storageKey, diff: r.sampleDiff })
        } else if (
          r.row.storageKey.includes('DSC00249') ||
          r.row.storageKey.includes('DSC05755') ||
          r.row.storageKey.includes('example-photo')
        ) {
          samples.push({ file: r.row.storageKey, diff: r.sampleDiff ?? {} })
        }
      } else if (r.status === 'unchanged') {
        unchanged++
      } else if (r.status === 'missing') {
        console.warn(`⚠️  文件不存在: ${r.row.storageKey}`)
        missing++
      } else {
        console.error(`✗ 处理失败 ${r.row.storageKey}: ${r.error}`)
        failed++
      }
    }
    if (!dryRun && toWrite.length > 0) tx(toWrite)
    if ((i + BATCH_SIZE) % 200 < BATCH_SIZE || i + BATCH_SIZE >= rows.length) {
      console.log(`进度 ${Math.min(i + BATCH_SIZE, rows.length)}/${rows.length}`)
    }
  }

  console.log(`\n完成：命中 ${rows.length}，有改动 ${updated}，无变化 ${unchanged}，缺失 ${missing}，失败 ${failed}`)
  console.log('各字段改动张数：')
  for (const [k, v] of Object.entries(fieldCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${k}: ${v}`)
  }
  console.log('样本对比：')
  for (const s of samples) {
    console.log(`  ${s.file}`)
    for (const [k, d] of Object.entries(s.diff)) {
      console.log(`    ${k}: ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`)
    }
  }

  if (!dryRun) {
    const s = recomputeSequenceGroups()
    console.log(`\n连拍分组重算完成：共 ${s.groups} 组，涉及 ${s.photos} 张照片（总数 ${s.total}）`)
    for (const [k, v] of Object.entries(s.byKind)) console.log(`  ${k}: ${v} 组`)
    console.log(`同一次快门的重复文件（未参与分组）：${s.skippedDuplicates} 张`)
  } else {
    console.log('\nDRY-RUN 跳过数据库写入和连拍分组重算。')
  }
}

main()
  .catch((err) => {
    console.error('脚本执行失败:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    closeDB()
    await exiftool.end()
  })
