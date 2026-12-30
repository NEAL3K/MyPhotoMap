import { createHash } from 'node:crypto'
import { Converter } from 'opencc-js'
import { getDB } from '../../db'
import { ApiError } from '../../utils/apiError'
import type { AiLibrary, OcrResult } from '../ai/contracts'
import { modelKey } from '../ai/client'
import { fingerprint } from '../ai/schema'
import { photo } from '../ai/store'

let simplify: ReturnType<typeof Converter> | undefined
/** 仅用于逐行查询。原文、框和复制内容不做任何繁简或空白改写。 */
export function searchKey(value: string) {
  simplify ??= Converter({ from: 'tw', to: 'cn' })
  return simplify(value.normalize('NFKC').replace(/\s+/gu, '').toLowerCase())
}

export function keyword(value: unknown) {
  if (typeof value !== 'string' || value.length > 256) throw new ApiError(400, '搜索文字过长或格式不正确')
  return value.trim() ? searchKey(value) : ''
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type Edit = { fingerprint: string; anchor: string; replacement: string }
type Version = { id: string; fingerprint: string }
const anchorOf = (original: string, box: number[]) => digest([original, box])

export function matchesLine(text: string, query: string) {
  return !!query && searchKey(text).includes(query)
}

export function linesOf(result: OcrResult, query: string, edits = new Map<string, string>()) {
  return result.text.map((original, i) => {
    const box = result.box.slice(i * 8, i * 8 + 8)
    const text = edits.size ? edits.get(anchorOf(original, box)) ?? original : original
    return { original, text, box, hit: matchesLine(text, query) }
  })
}

/** 自动结果和订正分开。切模型后行号可能已变化，只重用同一画面、同一位置和原文的订正。 */
export function readText(library: AiLibrary, p: Version, query = '') {
  const result = library.ocr(p.id)
  const model = library.activeModel('ocr')
  const records = getDB().prepare('SELECT fingerprint,anchor,replacement FROM ocr_corrections WHERE photoId=? ORDER BY fingerprint,anchor')
    .all(p.id) as Edit[]
  const edits = new Map(records.filter(e => e.fingerprint === p.fingerprint).map(e => [e.anchor, e.replacement]))
  const lines = result ? linesOf(result, query, edits) : null
  const aligned = new Set(lines && records.length ? lines.map(l => anchorOf(l.original, l.box)) : [])
  const retained = records.filter(e => e.fingerprint !== p.fingerprint || !aligned.has(e.anchor)).map(e => e.replacement)
  const version = digest([p.id, p.fingerprint, model && modelKey(model), result, records])
  return { lines, version, retained }
}

export function requirePhoto(id: unknown) {
  const p = typeof id === 'string' && photo(id)
  if (!p) throw new ApiError(404, '照片不存在或已移入垃圾桶')
  return p
}

/** null 恢复原文。拒绝覆盖另一窗口改过的文字和已切换的识别结果。 */
export function correctText(library: AiLibrary, body: Record<string, unknown>) {
  const { photoId, version, index, value } = body
  const p = requirePhoto(photoId)
  const current = readText(library, p)
  if (!current.lines || current.version !== version) throw new ApiError(409, '识别结果已变化，请重新打开照片后订正')
  const line = typeof index === 'number' && Number.isInteger(index) && current.lines[index]
  if (!line || (value !== null && (typeof value !== 'string' || !value.trim() || value.length > 4096 || /[\r\n\0]/.test(value)))) {
    throw new ApiError(400, '订正文字无效')
  }
  const anchor = anchorOf(line.original, line.box)
  const args = [p.id, p.fingerprint, anchor]
  if (value === null || value === line.original) {
    getDB().prepare('DELETE FROM ocr_corrections WHERE photoId=? AND fingerprint=? AND anchor=?').run(...args)
  } else {
    getDB().prepare('INSERT OR REPLACE INTO ocr_corrections(photoId,fingerprint,anchor,replacement) VALUES (?,?,?,?)').run(...args, value)
  }
}

export function findText(library: AiLibrary, albumId: number, query: string) {
  const matches: string[] = []
  if (!query) return matches
  // 只对有人工订正的照片核对位置，避免每张查一次数据库。
  const edits = new Map<string, Map<string, string>>()
  const rows = getDB().prepare(`SELECT e.photoId,e.anchor,e.replacement FROM ocr_corrections e
    JOIN photos p ON p.id=e.photoId AND e.fingerprint=${fingerprint('p')}`)
  for (const e of rows.iterate() as Iterable<Edit & { photoId: string }>) {
    const group = edits.get(e.photoId) ?? new Map<string, string>()
    group.set(e.anchor, e.replacement)
    edits.set(e.photoId, group)
  }
  for (const { photoId, result } of library.ocrRows([albumId])) {
    if (linesOf(result, query, edits.get(photoId)).some(line => line.hit)) matches.push(photoId)
  }
  return matches
}
