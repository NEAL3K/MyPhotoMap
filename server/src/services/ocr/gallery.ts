import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { switching, type OcrResult } from '../ai'
import { fingerprint } from '../ai/schema'
import { loadJob, scopeSql, selection } from '../ai/store'
import { filterToSql, validateFilter } from '../photoFilter'
import { FROM_PHOTOS, orderLimitSql, validatePage } from '../photoQuery'
import { keyword, linesOf, matchesLine } from './lines'

type Reason = 'outside' | 'unavailable' | 'pending' | 'failed'
type Row = {
  photoId: string
  allowed: null | 0 | 1
  failed: number
  saved: number
  resultId: string
  content?: string | Buffer
  edits?: string
}
type Hit = { index: number; original: string; text: string; box: number[] }
type Item = { photoId: string; lines: Hit[] } | { photoId: string; reason: Reason }

function unsearched(row: Row): Reason | null {
  if (row.allowed === null) return 'outside'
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
// matchesOnly 给综合搜索用：只看能搜的照片，不排序，不统计其余照片的 coverage，图库大时省下近一半时间。
export function galleryText(body: Record<string, unknown>, matchesOnly = false) {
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
  return db.transaction(() => {
    const job = loadJob('ocr')
    const model = job.activeModel
    const albums = job.scopes.filter(s => s.kind === 'album')
    const scope = albums.length ? scopeSql(albums) : { where: '0', params: [] }
    const current = selection('ocr', model)
    // 从画廊每张照片出发，多个相册按 OR 判断一次。范围外保留编号用于统计，不连接识别结果。
    // 先按行匹配。只有人工订正需要在分页前取框，核对原文和位置。
    const edits = `(SELECT json_group_object(e.anchor, e.replacement) FROM ocr_corrections e
      WHERE e.photoId=r.photoId AND e.fingerprint=r.fingerprint)`
    const text = search ? `, CAST(r.rowid AS TEXT) AS resultId, c.edits,
      CASE WHEN c.edits='{}' THEN json_extract(CAST(r.payload AS TEXT), '$.text') ELSE r.payload END AS content` : ''
    // 对临时结果做 LEFT JOIN 会让 SQLite 为每张照片重扫 available。
    // IN/NOT IN 只建一次编号集合。两支互斥，合并后再按画廊顺序分页。
    const rows = db.prepare(`WITH gallery AS MATERIALIZED (
        SELECT p.id, CASE WHEN ${scope.where} THEN 1 ELSE 0 END AS selected
        FROM ${FROM_PHOTOS} WHERE ${filter.where}
      ), available AS MATERIALIZED (
        SELECT p.id, r.rowid AS resultId, ${search ? edits : 'NULL'} AS edits ${current.sql}
        AND p.id IN (SELECT id FROM gallery WHERE selected=1)
      ), classified AS (
        SELECT id, 1 AS allowed, resultId, edits FROM available
        ${matchesOnly ? 'WHERE resultId IS NOT NULL' : `UNION ALL
        SELECT id, CASE WHEN selected THEN 0 END, NULL, NULL FROM gallery WHERE id NOT IN (SELECT id FROM available)`}
      )
      SELECT p.id AS photoId, c.allowed,
        r.error IS NOT NULL AS failed, r.payload IS NOT NULL AS saved ${text}
      FROM classified c JOIN photos p ON p.id=c.id
      LEFT JOIN ai_results r ON r.rowid=c.resultId AND r.fingerprint=${fingerprint('p')}
      ${sort}`).iterate(...scope.params, ...filter.params, ...current.params) as Iterable<Row>

    const coverage = { total: 0, searchable: 0, unsearched: 0, outside: 0, unavailable: 0, pending: 0, failed: 0 }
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
      // rowid 只来自上方已授权、版本匹配的命中，且在同一只读事务中使用，不接受外部传入。
      const details = db.prepare(`SELECT r.photoId, r.payload, ${edits} AS edits
        FROM json_each(?) ids JOIN ai_results r ON r.rowid=ids.value ORDER BY ids.key`)
      for (const row of details.iterate(JSON.stringify(page)) as Iterable<{ photoId: string; payload: Buffer; edits: string }>) {
        items.push({ photoId: row.photoId, lines: matchingLines(row.payload, key, row.edits) })
      }
    }
    return { total, items, coverage, switching: switching(job), active: model?.modelName }
  })()
}
