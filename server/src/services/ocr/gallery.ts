import type Database from 'better-sqlite3'
import { setImmediate } from 'node:timers/promises'
import { readRevision } from '../readRevision'
import { takenMs } from '../days'
import { AiError } from '../ai/client'
import { eligible } from '../ai/store'
import { searchKey } from './lines'
import { getDB, getOpenDB, openReader } from '../../db'
import { ApiError } from '../../utils/apiError'
import type { OcrResult } from '../ai/contracts'
import { fingerprint } from '../ai/schema'
import { FAILED, loadFeature, selection, switching } from '../ai/store'
import { filterToSql, validateFilter } from '../photoFilter'
import { FROM_PHOTOS, orderLimitSql, validatePage } from '../photoQuery'
import { keyword, linesOf, matchesLine } from './lines'

type Reason = 'unavailable' | 'pending' | 'failed'
type Row = {
  photoId: string
  allowed: 0 | 1
  failed: number
  saved: number
  resultId: string
  content?: string | Buffer
  edits?: string
}
type Hit = { index: number; original: string; text: string; box: number[] }
type Item = { photoId: string; lines: Hit[] } | { photoId: string; reason: Reason }

function unsearched(row: Row): Reason | null {
  if (!row.allowed) return 'unavailable'
  if (row.failed) return 'failed'
  return row.saved ? null : 'pending'
}

function matchingLines(payload: Buffer, key: string, edits?: string) {
  const result: OcrResult = JSON.parse(payload.toString())
  const replacements = edits && edits !== '{}' ? new Map(Object.entries<string>(JSON.parse(edits))) : undefined
  return linesOf(result, key, replacements).flatMap(({ original, text, box, hit }, index) =>
    hit ? [{ index, original, text, box }] : [])
}

// POST /api/ocr/gallery，databaseId 由路由校验；filter、order、offset、limit 与 /api/photos/query 相同。
// matches 只给命中行（index 为原结果中的零起始行号）；unsearched 只给编号和原因，无须传词。
// coverage.total 是画廊筛选后的照片数，外层 total 是所选视图分页前的照片数。
// 综合搜索只取编号。全画廊文字检索和未识别清单使用独立只读快照。
export async function galleryText(body: Record<string, unknown>, matchesOnly = false, cancelled = () => false) {
  const { view = 'matches', query = '' } = body
  const fields = ['databaseId', 'query', 'filter', 'order', 'offset', 'limit', 'view']
  if (Object.keys(body).some(k => !fields.includes(k)) || (view !== 'matches' && view !== 'unsearched')) {
    throw new ApiError(400, '文字搜索参数无效')
  }
  const key = keyword(query)
  const search = view === 'matches' && !!key
  const filter = filterToSql(validateFilter(body.filter))
  const { order, limit, offset = 0 } = validatePage(body)
  if (!Number.isSafeInteger(offset)) throw new ApiError(400, 'offset 必须是不小于 0 的整数')
  const sort = !matchesOnly && (view === 'unsearched' || search) ? orderLimitSql({ order }).sql : ''

  const db = getDB()
  if (filter.where === '1=1' && (search || view === 'unsearched')) {
    return searchAll(search ? key : '', matchesOnly, { order, limit, offset }, cancelled)
  }
  return db.transaction(() => {
    const feature = loadFeature('ocr')
    const model = feature.active
    const current = selection('ocr', model)
    // 识别过的照片都能搜，和图库的开关无关。
    // 先按行匹配。只有人工订正需要在分页前取框，核对原文和位置。
    const text = search ? `, CAST(r.rowid AS TEXT) AS resultId, c.edits,
      CASE WHEN c.edits='{}' THEN json_extract(CAST(r.payload AS TEXT), '$.text') ELSE r.payload END AS content` : ''
    // 对临时结果做 LEFT JOIN 会让 SQLite 为每张照片重扫 available。
    // IN/NOT IN 只建一次编号集合。两支互斥，合并后再按画廊顺序分页。
    const rows = db.prepare(`WITH gallery AS MATERIALIZED (
        SELECT p.id FROM ${FROM_PHOTOS} WHERE ${filter.where}
      ), available AS MATERIALIZED (
        SELECT p.id, r.rowid AS resultId, ${search ? edits : 'NULL'} AS edits ${current.sql}
        AND p.id IN (SELECT id FROM gallery)
      ), classified AS (
        SELECT id, 1 AS allowed, resultId, edits FROM available
        ${matchesOnly ? 'WHERE resultId IS NOT NULL' : `UNION ALL
        SELECT id, 0, NULL, NULL FROM gallery WHERE id NOT IN (SELECT id FROM available)`}
      )
      SELECT p.id AS photoId, c.allowed,
        ${FAILED} AS failed, r.payload IS NOT NULL AS saved ${text}
      FROM classified c JOIN photos p ON p.id=c.id
      LEFT JOIN ai_results r ON r.rowid=c.resultId AND r.fingerprint=${fingerprint('p')}
      ${sort}`).iterate(...filter.params, ...current.params) as Iterable<Row>

    const coverage = { total: 0, searchable: 0, unsearched: 0, unavailable: 0, pending: 0, failed: 0 }
    const items: Item[] = []
    const page: string[] = []
    let total = 0
    function collect<T>(list: T[], item: T) {
      if (total >= offset && (limit === undefined || list.length < limit)) list.push(item)
      total++
    }
    for (const row of rows) {
      coverage.total++
      const reason = unsearched(row)
      if (reason) {
        coverage.unsearched++
        coverage[reason]++
        if (view === 'unsearched') collect(items, { photoId: row.photoId, reason })
        continue
      }
      coverage.searchable++
      if (!search) continue
      const hit = typeof row.content === 'string'
        ? (JSON.parse(row.content) as string[]).some(line => matchesLine(line, key))
        : matchingLines(row.content!, key, row.edits).length > 0
      if (hit) collect(page, row.resultId)
    }
    if (page.length) {
      // rowid 只来自上方版本匹配的命中，且在同一只读事务中使用，不接受外部传入。
      const details = db.prepare(`SELECT r.photoId, r.payload, ${edits} AS edits
        FROM json_each(?) ids JOIN ai_results r ON r.rowid=ids.value ORDER BY ids.key`)
      for (const row of details.iterate(JSON.stringify(page)) as Iterable<{ photoId: string; payload: Buffer; edits: string }>) {
        items.push({ photoId: row.photoId, lines: matchingLines(row.payload, key, row.edits) })
      }
    }
    return { total, items, coverage, switching: switching(feature), active: model?.modelName }
  })()
}

const edits = `(SELECT json_group_object(e.anchor, e.replacement) FROM ocr_corrections e
      WHERE e.photoId=r.photoId AND e.fingerprint=r.fingerprint)`

type Entry = { resultId: string; lines: string[] }
type Index = {
  version: string
  entries: Entry[]
  coverage: { total: number; searchable: number; unsearched: number; unavailable: number; pending: number; failed: number }
}
const indexes = new WeakMap<Database.Database, Index>()

// 独立只读快照允许主连接在批次间写入。命中后才读框和原文，不缓存照片详情。
async function searchAll(key: string, matchesOnly: boolean, page: Parameters<typeof orderLimitSql>[0], cancelled: () => boolean) {
  const main = getDB()
  const feature = loadFeature('ocr')
  const model = feature.active
  const params = selection('ocr', model).params
  const revision = readRevision('ocr')
  const version = JSON.stringify([revision, params])
  const { reader: db, close } = openReader(main)
  const hits: string[] = []
  let i = 0
  async function pause() {
    await setImmediate()
    if (cancelled() || getOpenDB() !== main) throw new AiError('cancelled')
  }
  try {
    db.function('taken_ms', (date, zone) => takenMs(date as string, zone as string))
    db.exec('BEGIN')
    // 先固定读快照，避免批次间删掉的 rowid 被新结果复用。
    db.prepare('SELECT 1 FROM ai_results LIMIT 1').get()
    const missing = new Map<string, Reason>()
    const cache = key ? indexes.get(main) : undefined
    let coverage: Index['coverage']
    if (cache?.version === version) {
      coverage = cache.coverage
      for (const entry of cache.entries) {
        if (entry.lines.some(line => line.includes(key))) hits.push(entry.resultId)
        if (++i % 2048 === 0) await pause()
      }
    } else {
      if (key) indexes.delete(main)
      coverage = { total: 0, searchable: 0, unsearched: 0, unavailable: 0, pending: 0, failed: 0 }
      const rows = db.prepare(`SELECT p.id photoId, ${eligible} allowed, CAST(r.rowid AS TEXT) resultId,
        ${FAILED} failed, r.payload IS NOT NULL saved ${key ? `, r.payload, ${edits} edits` : ''} FROM photos p
        LEFT JOIN ai_results r ON r.task=? AND r.model=? AND r.photoId=p.id AND r.fingerprint=${fingerprint('p')}`)
      const entries: Entry[] = []
      let bytes = 0
      for (const row of rows.iterate(...params) as Iterable<Row & { payload: Buffer | null }>) {
        if (++i % 256 === 0) await pause()
        coverage.total++
        const reason = unsearched(row)
        if (reason) {
          coverage.unsearched++
          coverage[reason]++
          if (!key) missing.set(row.photoId, reason)
          continue
        }
        coverage.searchable++
        if (!key) continue
        const result: OcrResult = JSON.parse(row.payload!.toString())
        const texts = row.edits && row.edits !== '{}'
          ? linesOf(result, '', new Map(Object.entries<string>(JSON.parse(row.edits)))).map(line => line.text)
          : result.text
        const lines = texts.map(searchKey)
        const resultId = row.resultId
        if (lines.some(line => line.includes(key))) hits.push(resultId)
        bytes += 192 + lines.reduce((n, line) => n + 48 + line.length * 2, 0)
        if (bytes <= 24 * 1024 * 1024) entries.push({ lines, resultId })
      }
      if (key && entries.length === coverage.searchable && readRevision('ocr') === revision) {
        indexes.set(main, { version, entries, coverage })
      }
    }
    const items: Item[] = []
    if (missing.size) {
      const tail = orderLimitSql(page)
      const rows = db.prepare(`SELECT p.id FROM json_each(?) ids JOIN photos p ON p.id=ids.value ${tail.sql}`)
      for (const photoId of rows.pluck().iterate(JSON.stringify([...missing.keys()]), ...tail.params) as Iterable<string>) {
        items.push({ photoId, reason: missing.get(photoId)! })
        if (++i % 512 === 0) await pause()
      }
    }
    if (hits.length) {
      const tail = matchesOnly ? { sql: ' ORDER BY r.photoId', params: [] } : orderLimitSql(page)
      const rows = db.prepare(`SELECT r.photoId ${matchesOnly ? '' : `, r.payload, ${edits} edits`}
        FROM json_each(?) ids JOIN ai_results r ON r.rowid=ids.value
        JOIN photos p ON p.id=r.photoId ${tail.sql}`)
      for (const row of rows.iterate(JSON.stringify(hits), ...tail.params) as Iterable<{ photoId: string; payload: Buffer; edits: string }>) {
        items.push({ photoId: row.photoId, lines: matchesOnly ? [] : matchingLines(row.payload, key, row.edits) })
        if (++i % 256 === 0) await pause()
      }
    }
    return { total: key ? hits.length : missing.size, items, coverage, switching: switching(feature), active: model?.modelName }
  } finally {
    close()
  }
}
