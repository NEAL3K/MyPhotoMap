// --pretty 的人类可读输出：对齐的表格、键值行。中日韩字符按两格宽度对齐
function charWidth(cp) {
  return cp >= 0x1100 &&
    (cp <= 0x115f || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6))
    ? 2
    : 1
}

export function displayWidth(s) {
  let w = 0
  for (const ch of String(s)) w += charWidth(ch.codePointAt(0))
  return w
}

export const pad = (s, w) => String(s) + ' '.repeat(Math.max(0, w - displayWidth(s)))
const cell = (v) => (v === null || v === undefined || v === '' ? '-' : String(v).replace(/\s+/g, ' '))

/** columns: [{ title, get(row), align? }] */
export function table(rows, columns) {
  if (!rows.length) return '（空）'
  const data = rows.map((r) => columns.map((c) => cell(c.get(r))))
  const widths = columns.map((c, i) => Math.max(displayWidth(c.title), ...data.map((d) => displayWidth(d[i]))))
  const line = (cells) =>
    cells
      .map((v, i) => (columns[i].align === 'right' ? ' '.repeat(Math.max(0, widths[i] - displayWidth(v))) + v : pad(v, widths[i])))
      .join('  ')
      .trimEnd()
  return [line(columns.map((c) => c.title)), widths.map((w) => '-'.repeat(w)).join('  '), ...data.map(line)].join('\n')
}

/** 键值行，键对齐；值为 undefined 的行省略 */
export function keyValues(pairs) {
  const list = pairs.filter(([, v]) => v !== undefined)
  const w = Math.max(0, ...list.map(([k]) => displayWidth(k)))
  return list.map(([k, v]) => `${pad(k, w)}  ${cell(v)}`).join('\n')
}

export function shortId(id) {
  return id && id.length > 12 ? id.slice(0, 10) + '…' : id
}

/** 操作时间（移出、忽略、启动）按本机时区显示：YYYY-MM-DD HH:mm */
export function localDateTime(iso) {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return iso ? String(iso) : '-'
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function dateRange(from, to) {
  if (!from && !to) return null
  return from === to ? from : `${from ?? '…'} ~ ${to ?? '…'}`
}

// 区间的中文名称；分档本身和名称的来源是 server/src/services/filterDefs.ts（命令行不引用 TS 源码，测试比对）
export const FOCAL_LABEL = { ultra: '超广', wide: '广角', standard: '标准', 'mid-tele': '中长焦', tele: '长焦' }
export const SLOT_LABEL = { dawn: '清晨', morning: '上午', afternoon: '午后', dusk: '黄昏', night: '夜晚' }
const ORIENT_LABEL = { landscape: '横构图', portrait: '竖构图', square: '方构图' }

/** 筛选条件的一句话描述 */
export function describeFilter(f) {
  if (!f || !Object.keys(f).length) return '无筛选条件（只含手动加入的照片）'
  const parts = []
  if (f.dateFrom || f.dateTo) parts.push(`日期 ${dateRange(f.dateFrom, f.dateTo)}`)
  if (f.dateRanges?.length) parts.push(`日期 ${f.dateRanges.map((r) => (r.from === r.to ? r.from : `${r.from}~${r.to}`)).join('、')}`)
  const placeParts = []
  if (f.countries?.length) placeParts.push(...f.countries)
  if (f.cities?.length) placeParts.push(...f.cities)
  if (f.placeNames?.length) placeParts.push(...f.placeNames)
  if (f.placeGroupIds?.length) placeParts.push(...f.placeGroupIds.map((id) => `地点组#${id}`))
  if (placeParts.length) parts.push(`地点 ${placeParts.join('/')}`)
  if (f.edited === true) parts.push('只要成片')
  if (f.edited === false) parts.push('只要非成片')
  if (f.rating != null) parts.push(f.rating === 0 ? '没打星' : f.rating === 5 ? '5 星' : `${f.rating} 星及以上`)
  if (f.tags?.length) parts.push(`标签 ${f.tags.join('/')}`)
  if (f.cameraBrands?.length) parts.push(`品牌 ${f.cameraBrands.join('/')}`)
  if (f.cameras?.length) parts.push(`相机 ${f.cameras.join('/')}`)
  if (f.cameraLenses?.length) {
    parts.push(`相机配镜头 ${f.cameraLenses.map((c) => `${c.camera}（${[...(c.lenses ?? []), ...(c.noLens ? ['未记录镜头'] : [])].join('/')}）`).join('、')}`)
  }
  if (f.lenses?.length) parts.push(`镜头 ${f.lenses.join('/')}`)
  if (f.focalBands?.length) parts.push(`焦段 ${f.focalBands.map((k) => FOCAL_LABEL[k] ?? k).join('/')}`)
  else if (f.focalRanges?.length) parts.push('焦段 ' + f.focalRanges.map(({ min, max }) =>
    min == null ? `≤${max}` : max == null ? `≥${min}` : min === max ? min : `${min}–${max}`
  ).join(' 或 ') + 'mm')
  else if (f.focalMin != null || f.focalMax != null) parts.push(`焦段 ${f.focalMin ?? 0}–${f.focalMax ?? '∞'}mm`)
  if (f.timeSlots?.length) parts.push(`时段 ${f.timeSlots.map((k) => SLOT_LABEL[k] ?? k).join('/')}`)
  if (f.orientations?.length) parts.push(`构图 ${f.orientations.map((k) => ORIENT_LABEL[k] ?? k).join('/')}`)
  if (f.folders?.length) parts.push(`文件夹 ${f.folders.join('、')}`)
  if (f.hasRaw) parts.push('有 RAW')
  if (f.fileNames?.length) parts.push(...f.fileNames.map((n) => `文件名含 ${n}`))
  if (f.pathNames?.length) parts.push(...f.pathNames.map((n) => `文件名或文件夹含 ${n}`))
  return parts.join('，')
}

const SOURCE_LABEL = { photo: '单张手动', favorite: '常用地点', group: '整组手动', filled: '手动填', auto: '自动挑选', city: '城市名' }
export const placeSourceLabel = (s) => (s ? SOURCE_LABEL[s] ?? s : '无地名')

export function photosTable(photos, extra = []) {
  return table(photos, [
    { title: '照片 id', get: (p) => shortId(p.id) },
    { title: '日期', get: (p) => p.localDay },
    { title: '地名', get: (p) => p.locationName },
    { title: '来源', get: (p) => placeSourceLabel(p.placeSource) },
    { title: '城市', get: (p) => p.city },
    { title: '成片', get: (p) => (p.isFinal === 1 ? '是' : '') },
    { title: '星级', get: (p) => p.rating ?? '' },
    { title: '标签', get: (p) => p.userTags?.join('、') },
    { title: '相机', get: (p) => p.camera },
    ...extra,
  ])
}
