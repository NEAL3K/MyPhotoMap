import path from 'node:path'
import fs, { promises as fsp } from 'node:fs'
import { getDB } from '../db'
import { PATHS } from '../config'
import { generateThumbnail } from '../services/thumbnail'

/**
 * 就地重新生成所有缩略图（不重新扫描，不触发 Mapbox 反向地理编码）
 *
 * 1. 读取 photos 表所有记录
 * 2. 缩略图来源：HEIC 用已有的预览 JPEG，其余用原图
 * 3. 覆盖写入缩略图文件，并更新 thumbnailUrl（带 ?v= 内容版本）与 thumbnailHash
 */

// 与 scan.ts 保持一致的命名规则
const escapeKey = (absPath: string) => absPath.replace(/[\/\\:*?"<>|]/g, '_').replace(/\.[^.]+$/, '')
const normalizeKey = (key: string) => key.replace(/\\/g, '/')
const IMG_HEIC = 'image/heic'

const CONCURRENCY = 4
const MB = 1024 * 1024

type Row = { id: string; storageKey: string; thumbnailKey: string | null; mimeType: string | null }

async function fileSize(p: string) {
  try { return (await fsp.stat(p)).size } catch { return 0 }
}

async function main() {
  const db = getDB()
  const rows = db.prepare('SELECT id, storageKey, thumbnailKey, mimeType FROM photos').all() as Row[]
  console.log(`找到 ${rows.length} 张照片记录，并发 ${CONCURRENCY}\n`)

  const update = db.prepare('UPDATE photos SET thumbnailUrl = ?, thumbnailHash = ?, thumbhash = ?, miniThumbnailKey = ?, miniThumbnailUrl = ? WHERE id = ?')
  await fsp.mkdir(PATHS.THUMBS_BASE_PATH, { recursive: true })
  await fsp.mkdir(PATHS.MINI_THUMBS_BASE_PATH, { recursive: true })

  let done = 0, skipped = 0, failed = 0, processed = 0
  let sizeBefore = 0, sizeAfter = 0
  let next = 0
  const start = Date.now()

  async function handle(row: Row) {
    const storageKey = normalizeKey(row.storageKey)
    const thumbName = row.thumbnailKey || escapeKey(storageKey) + '.webp'
    const thumbAbs = path.join(PATHS.THUMBS_BASE_PATH, thumbName)
    const source = row.mimeType === IMG_HEIC
      ? path.join(PATHS.PREVIEWS_BASE_PATH, escapeKey(storageKey) + '.jpg')
      : row.storageKey

    if (!fs.existsSync(source)) { skipped++; return }
    try {
      const before = await fileSize(thumbAbs)
      const { thumbnailBuffer, thumbnailHash, thumbnailVersion, thumbhash, miniThumbnailBuffer, miniThumbnailVersion } = await generateThumbnail(source)
      await fsp.writeFile(thumbAbs, thumbnailBuffer)
      await fsp.writeFile(path.join(PATHS.MINI_THUMBS_BASE_PATH, thumbName), miniThumbnailBuffer)
      // better-sqlite3 同步写入，不会有并发锁冲突
      update.run(`/thumb/${thumbName}?v=${thumbnailVersion}`, thumbnailHash, thumbhash, thumbName, `/mini-thumb/${thumbName}?v=${miniThumbnailVersion}`, row.id)
      sizeBefore += before
      sizeAfter += thumbnailBuffer.length
      done++
    } catch (e: any) {
      failed++
      console.error(`✗ 失败 ${row.storageKey}: ${e.message || e}`)
    }
  }

  async function worker() {
    while (next < rows.length) {
      await handle(rows[next++])
      processed++
      if (processed % 50 === 0) console.log(`进度 ${processed}/${rows.length}`)
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  console.log('\n' + '='.repeat(60))
  console.log(`完成: ${done}  跳过(源文件缺失): ${skipped}  失败: ${failed}`)
  console.log(`缩略图总大小: ${(sizeBefore / MB).toFixed(1)} MB -> ${(sizeAfter / MB).toFixed(1)} MB`)
  console.log(`耗时: ${((Date.now() - start) / 1000).toFixed(1)} 秒`)
  console.log('='.repeat(60))
}

main()
  .then(() => { console.log('\n脚本执行完成，刷新前端页面即可（缩略图 URL 已带新版本号）。'); process.exit(0) })
  .catch((err) => { console.error('\n脚本执行失败:', err); process.exit(1) })
