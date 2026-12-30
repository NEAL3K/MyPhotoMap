import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import { switching, type OcrResult } from '../ai'
import { fingerprint } from '../ai/schema'
import { loadJob, scopeSql, selection } from '../ai/store'
import { filterToSql, validateFilter } from '../photoFilter'
import { FROM_PHOTOS, orderLimitSql, validatePage } from '../photoQuery'
import { keyword, linesOf } from './lines'

type Reason = 'outside' | 'unavailable' | 'pending' | 'failed'
type Row = {
  photoId: string
  allowed: null | 0 | 1
  failed: number
  saved: number
  payload?: Buffer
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

// POST /api/ocr/gallery，databaseId 由路由校验；filter、order、offset、limit 与 /api/photos/query 相同。
// matches 只给命中行（index 为原结果中的零起始行号）；unsearched 只给编号和原因，无须传词。
// coverage.total 是画廊筛选后的照片数，外层 total 是所选视图分页前的照片数。
export function galleryText(body: Record<string, unknown>) {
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
  const sort = orderLimitSql({ order })

  const db = getDB()
  return db.transaction(() => {
    const job = loadJob('ocr')
    const model = job.activeModel
    const albums = job.scopes.filter(s => s.kind === 'album')
    const scope = albums.length ? scopeSql(albums) : { where: '0', params: [] }
    const current = selection('ocr', model)
    // 从画廊每张照片出发，多个相册按 OR 判断一次。范围外保留编号用于统计，不连接识别结果。
    // 仅在实际搜索时取正文和同一画面版本的订正。按锚点核对原文和位置的规则沿用单册。
    const text = search ? `, r.payload, (
      SELECT json_group_object(e.anchor, e.replacement) FROM ocr_corrections e
      WHERE e.photoId=r.photoId AND e.fingerprint=r.fingerprint
    ) AS edits` : ''
    const rows = db.prepare(`WITH gallery AS MATERIALIZED (
        SELECT p.id, CASE WHEN ${scope.where} THEN 1 ELSE 0 END AS selected
        FROM ${FROM_PHOTOS} WHERE ${filter.where}
      ), available AS (
        SELECT p.id, r.rowid AS resultId ${current.sql}
        AND p.id IN (SELECT id FROM gallery WHERE selected=1)
      )
      SELECT p.id AS photoId, CASE WHEN gallery.selected THEN available.id IS NOT NULL END AS allowed,
        r.error IS NOT NULL AS failed, r.payload IS NOT NULL AS saved ${text}
      FROM gallery JOIN photos p ON p.id=gallery.id
      LEFT JOIN available ON available.id=p.id
      LEFT JOIN ai_results r ON r.rowid=available.resultId AND r.fingerprint=${fingerprint('p')}
      ${sort.sql}`).iterate(...scope.params, ...filter.params, ...current.params) as Iterable<Row>

    const coverage = { total: 0, searchable: 0, unsearched: 0, outside: 0, unavailable: 0, pending: 0, failed: 0 }
    const items: Item[] = []
    let total = 0
    function collect(item: Item) {
      if (total >= offset && (limit === undefined || items.length < limit)) items.push(item)
      total++
    }
    for (const row of rows) {
      coverage.total++
      const reason = unsearched(row)
      if (reason) {
        coverage.unsearched++
        coverage[reason]++
        if (view === 'unsearched') collect({ photoId: row.photoId, reason })
        continue
      }
      coverage.searchable++
      if (!search) continue
      const result: OcrResult = JSON.parse(row.payload!.toString())
      const edits = row.edits && row.edits !== '{}' ? new Map(Object.entries<string>(JSON.parse(row.edits))) : undefined
      const lines = linesOf(result, key, edits).flatMap(({ original, text, box, hit }, index) =>
        hit ? [{ index, original, text, box }] : [])
      if (lines.length) collect({ photoId: row.photoId, lines })
    }
    return { total, items, coverage, switching: switching(job), active: model?.modelName }
  })()
}
