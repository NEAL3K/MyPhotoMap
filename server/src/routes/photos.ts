import { editedPhotos, photoIndex, unpackIndex } from '../services/photoIndex'
import { randomUUID } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import { requireToken } from '../middleware/auth'
import { checkPlaceDatabase } from '../middleware/placeDatabase'
import { currentDatabaseId, getDB } from '../db'
import { pickColumns, pickVersion } from '../services/picks'
import { setPlaceName, getPlaceGroup, PlaceError } from '../services/places'
import { locationData } from '../services/locationData'
import { DAY_SQL, TAKEN_SQL, validateFilter } from '../services/photoFilter'
import { generateScreenPreview, planScreenPreview, withPreviewUrl, ensureScreenPreview, recordPreviewViewedByPhotoId } from '../services/screenPreview'
import { isLiveVideoPath } from '../services/livePhotos'
import { imageSource, isRawPath, loadRawImage, photoFiles, rawLabels, RAW_MIME } from '../services/raw'
import { parseExifObject, photoLabels } from '../services/filterDefs'
import { timeMayBeFromName } from '../services/captureTime'
import { acquireTileSource, releaseTileSource, renderTile, TileError, tileKey } from '../services/tiles'
import { searchPhotos } from '../services/gallerySearch'
import { matchFileName, photoStats, queryPhotoIds, queryPhotos, validatePage, STATS_BY, type StatsBy } from '../services/photoQuery'
import { yearBook, yearBookCovers } from '../services/yearBook'
import { parseTags, restoreTags, setTag } from '../services/tags'
import { ApiError, route } from '../utils/apiError'
import { broadcastEvent, type PhotoMark } from '../services/websocket'

export const photosRouter = Router()

// 反向关系：哪些成片的 originalPhotoId 指向这张原片。一次查询得到 原片 id -> 成片 id 列表
function editedIdsByOriginal(ids?: string[]): Map<string, string[]> {
  const indexed = ids && editedPhotos(ids)
  if (indexed) return indexed
  const rows = getDB()
    .prepare(`SELECT id, originalPhotoId FROM photos WHERE originalPhotoId IS NOT NULL ${ids ? 'AND originalPhotoId IN (SELECT value FROM json_each(?))' : ''} ORDER BY ${TAKEN_SQL('photos')} ASC, id ASC`)
    .all(...(ids ? [JSON.stringify(ids)] : [])) as { id: string; originalPhotoId: string }[]
  const map = new Map<string, string[]>()
  for (const r of rows) {
    const list = map.get(r.originalPhotoId)
    if (list) list.push(r.id)
    else map.set(r.originalPhotoId, [r.id])
  }
  return map
}

function withEditedIds<T extends { id: string }>(rows: T[], ids?: string[]): (T & { editedPhotoIds: string[] })[] {
  const map = editedIdsByOriginal(ids)
  return rows.map((r) => {
    // 界面只看 isLivePhoto。视频的路径和核对记录不随整库照片发出去
    const { mainStamp, rawStamp, livePhotoVideoUrl, livePhotoVideoKey, liveCheck, ...photo } = r as any
    return {
      ...withPreviewUrl(photo), userTags: parseTags(photo.userTags), ...photoLabels(photo), ...rawLabels(photo),
      timeMayBeFromName: timeMayBeFromName(photo), pickVersion: pickVersion(r as any), editedPhotoIds: map.get(r.id) ?? [],
    }
  }) as any
}

photosRouter.get('/', route(async (req, res) => {
  res.set('Vary', 'X-PhotoMap-Layout')
  if (req.query.ids !== undefined || req.header('X-PhotoMap-Layout') !== '1') return fullPhotos(req, res)
  const index = await photoIndex()
  res.set('X-PhotoMap-Database', index.databaseId).vary('Accept-Encoding').type('json')
  if (req.headers['accept-encoding'] && req.acceptsEncodings('gzip')) {
    res.set('Content-Encoding', 'gzip').send(index.compressed)
  } else res.send(await unpackIndex(index.compressed))
}))

// 卡片不取 EXIF。相册的临时筛选与轨迹匹配只读取指定范围的派生信息。
photosRouter.post('/fields', route((req, res) => {
  const { ids, scope } = req.body ?? {}
  if (!Array.isArray(ids) || !ids.length || ids.length > 256 || ids.some(id => typeof id !== 'string')) {
    throw new ApiError(400, '照片范围无效')
  }
  const filter = scope === 'filter' || scope === 'track'
  const fields = filter
    ? `dateTaken,width,height,aspectRatio,
       CASE WHEN json_valid(exif) THEN json_object(
         'Make',json_extract(exif,'$.Make'),'Model',json_extract(exif,'$.Model'),
         'LensMake',json_extract(exif,'$.LensMake'),'LensModel',json_extract(exif,'$.LensModel'),
         'FocalLength',json_extract(exif,'$.FocalLength'),'ExposureTime',json_extract(exif,'$.ExposureTime')
       ) END AS exif${scope === 'track' ? ',bodySerial,timePending,timeFromFile,tzInferred,tzOffset,storageKey' : ''}`
    : scope === 'compare' ? `storageKey,rawKey,fileSize,CASE WHEN json_valid(exif) THEN json_object(
        'ImageWidth',json_extract(exif,'$.ImageWidth'),'ImageHeight',json_extract(exif,'$.ImageHeight'),
        'Orientation',json_extract(exif,'$.Orientation')) END AS exif`
    : scope === 'link' ? 'software,creatorTool'
    : scope === 'pick' ? 'storageKey' : 'thumbnailHash,thumbhash'
  const rows = getDB().prepare(`SELECT id,title,miniThumbnailUrl,${fields} FROM photos WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as any[]
  if (scope === 'compare') {
    return res.set('X-PhotoMap-Database', currentDatabaseId()!).json(rows.map(row => ({
      id: row.id, title: row.title, storageKey: row.storageKey, fileSize: row.fileSize, ...rawLabels(row),
    })))
  }
  res.set('X-PhotoMap-Database', currentDatabaseId()!).json(!filter ? rows : rows.map(row => {
    const { id, title, miniThumbnailUrl, bodySerial, timePending, timeFromFile, tzInferred, storageKey, exif } = row
    if (scope === 'filter') return { id, title, miniThumbnailUrl, ...photoLabels(row) }
    return { id, title, miniThumbnailUrl, bodySerial, timePending, timeFromFile, tzInferred, storageKey,
      ...photoLabels(row), timeMayBeFromName: timeMayBeFromName(row),
      hasExposure: !!parseExifObject(exif)?.ExposureTime }
  }))
}))

function fullPhotos(req: Request, res: Response) {
  const db = getDB()
  if (req.query.ids !== undefined && typeof req.query.ids !== 'string') throw new ApiError(400, '照片范围无效')
  const ids = req.query.ids?.split(',').map((s) => s.trim()).filter(Boolean)
  if (req.query.ids !== undefined && !ids?.length) return res.json([])
  if (ids && ids.length) {
    const placeholders = ids.map(() => '?').join(',')
    const rows = db.prepare(`SELECT ${pickColumns} WHERE p.id IN (${placeholders})`).all(...ids)
    return res.set('X-PhotoMap-Database', currentDatabaseId()!).json(withEditedIds(rows as { id: string }[], ids))
  }
  const rows = db.prepare(`SELECT ${pickColumns} ORDER BY ${TAKEN_SQL('p')} DESC, p.rowid DESC`).all()
  res.set('X-PhotoMap-Database', currentDatabaseId()!).json(withEditedIds(rows as { id: string }[]))
}

photosRouter.get('/locations', (req, res) => {
  if (typeof req.query.since === 'string') return res.json(locationData(req.query.since))
  const db = getDB()
  const rows = db
    .prepare(`SELECT id, isFinal, geoLat AS latitude, geoLng AS longitude, thumbnailUrl, originalUrl, dateTaken, tzOffset, country, city, locationName, ${DAY_SQL('photos')} AS localDay FROM photos WHERE geoLat IS NOT NULL AND geoLng IS NOT NULL`)
    .all()
  res.json(rows)
})

// 年度画册：某一年的统计和每页放哪几张
photosRouter.get('/year-covers', route((req, res) => res.json(yearBookCovers(req.query.years))))
photosRouter.get('/year/:year', route((req, res) => res.json(yearBook(req.params.year))))

// 按筛选条件查询照片：{ filter?, limit?, offset?, order?, idsOnly? }，返回 { total, photos }（idsOnly=true 时仅返回 { total, ids }）。必须注册在 /:id 之前
photosRouter.post(
  '/query',
  route((req, res) => {
    const body = req.body ?? {}
    const filter = validateFilter(body.filter)
    const page = validatePage(body)
    if (body.idsOnly === true) return res.json(queryPhotoIds(filter, page))
    res.json(queryPhotos(filter, page))
  }),
)

// 画廊搜索建议的「文件名」一行：{ filter?, text }，返回 { count, examples }
photosRouter.post(
  '/filename-match',
  route((req, res) => {
    const body = req.body ?? {}
    if (typeof body.text !== 'string') throw new ApiError(400, 'text 必须是字符串')
    res.json(matchFileName(validateFilter(body.filter), body.text))
  }),
)

// 综合搜索：{ query, databaseId }，返回 { names, texts }。会查照片里的字，所以同 /api/ocr 一样要带令牌、不缓存，并确认还是同一个图库
photosRouter.post(
  '/search',
  requireToken,
  route(async (req, res) => {
    const { query, databaseId } = req.body ?? {}
    if (typeof query !== 'string' || !query.trim()) throw new ApiError(400, '请输入要找的文字')
    if (!databaseId || databaseId !== currentDatabaseId()) throw new ApiError(409, '无法确认照片仍在当前图库')
    try {
      const result = await searchPhotos(query, () => res.destroyed)
      if (!res.destroyed) res.set('Cache-Control', 'no-store').json(result)
    } catch (error) {
      if (!res.destroyed) throw error
    }
  }),
)

// 分组统计：{ by, filter? }，by = place / day / city / country / camera / lens / edited，返回 { by, total, groups: [{ key, count }] }
photosRouter.post(
  '/stats',
  route((req, res) => {
    const body = req.body ?? {}
    if (typeof body.by !== 'string' || !STATS_BY.includes(body.by as StatsBy)) throw new ApiError(400, `by 必须是 ${STATS_BY.join(' / ')} 之一`)
    const groups = photoStats(body.by as StatsBy, validateFilter(body.filter))
    res.json({ by: body.by, total: groups.reduce((n, g) => n + g.count, 0), groups })
  }),
)

// 手动成片标记：add = 要它是成片，exclude = 要它不是，auto = 清除标记。
// 想要的结果和自动识别一致时不记手动标记（存 NULL），之后跟着自动识别走
export function setPortfolioPick(id: string, pick: unknown, expected?: unknown): { status: number; body: object } {
  const value = pick === 'add' ? 1 : pick === 'exclude' ? -1 : pick === 'auto' ? null : undefined
  if (value === undefined) return { status: 400, body: { error: 'pick 必须是 add / exclude / auto' } }
  if (expected !== undefined && expected !== 0 && expected !== 1) return { status: 400, body: { error: 'expected 必须是 0 或 1' } }
  const db = getDB()
  const r = db
    .prepare('UPDATE photos SET portfolioPick = CASE WHEN COALESCE(isEdited = 1, 0) = ? THEN NULL ELSE ? END WHERE id = ? AND (? IS NULL OR isFinal = ?)')
    .run(value === null ? null : Number(value === 1), value, id, expected ?? null, expected ?? null)
  if (!r.changes && expected !== undefined) return { status: 409, body: { error: '照片已更改或移出图库' } }
  if (!r.changes) return { status: 404, body: { error: 'Not found' } }
  const row = db.prepare('SELECT portfolioPick, isFinal FROM photos WHERE id = ?').get(id) as { portfolioPick: number | null; isFinal: number }
  return { status: 200, body: { id, ...row } }
}

photosRouter.put('/:id/portfolio', (req, res) => {
  const r = setPortfolioPick(req.params.id, req.body?.pick, req.body?.expected)
  res.status(r.status).json(r.body)
  // 相册的成片数、叠放照片、散页随之变化；带上改后的结果，别的窗口里已读进来的照片一起更新
  if (r.status === 200) broadcastEvent({ type: 'albums-changed', photos: [r.body as PhotoMark] })
})

// 打星：1～5，0 清除（存 NULL）。同名 JPG 和 RAW 是一条记录，共用一个星级；原图和旁车文件都不写
const isRating = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 5

export type RatingGroup = { rating: number; ids: string[]; expected?: number }

/**
 * 一次给很多张打星，全部成功或全部不改。原来就是这个星级的、已经不在库里的不算。
 * previous 同时带原星级和这次写入的星级。撤销时只改仍是这次写入值的照片。
 */
export function setRatings(groups: unknown): { changed: PhotoMark[]; previous: RatingGroup[] } {
  if (!Array.isArray(groups) || !groups.length) throw new ApiError(400, 'groups 必须是非空数组')
  const seen = new Set<string>()
  for (const g of groups) {
    if (!isRating(g?.rating)) throw new ApiError(400, 'rating 必须是 0 到 5 的整数，0 表示清除')
    if (g.expected !== undefined && !isRating(g.expected)) throw new ApiError(400, 'expected 必须是 0 到 5 的整数')
    if (!Array.isArray(g.ids) || g.ids.some((id: unknown) => typeof id !== 'string')) throw new ApiError(400, 'ids 必须是字符串数组')
    for (const id of new Set<string>(g.ids)) {
      if (seen.has(id)) throw new ApiError(400, '同一张照片不能有两个星级')
      seen.add(id)
    }
  }
  const db = getDB()
  const read = db.prepare('SELECT rating FROM photos WHERE id = ?')
  const write = db.prepare('UPDATE photos SET rating = ? WHERE id = ?')
  const changed: PhotoMark[] = []
  const previous = new Map<string, RatingGroup>()
  let found = false
  db.transaction(() => {
    for (const { rating, ids, expected } of groups as RatingGroup[]) {
      for (const id of new Set(ids)) {
        const row = read.get(id) as { rating: number | null } | undefined
        if (!row) continue
        found = true
        const old = row.rating ?? 0
        if (old === rating || (expected !== undefined && old !== expected)) continue
        write.run(rating || null, id)
        changed.push({ id, rating: rating || null })
        const key = `${old}:${rating}`
        const same = previous.get(key)
        if (same) same.ids.push(id)
        else previous.set(key, { rating: old, expected: rating, ids: [id] })
      }
    }
  })()
  if (!found && groups.some(g => g.expected === undefined)) throw new ApiError(404, '照片不存在')
  return { changed, previous: [...previous.values()] }
}

photosRouter.put(
  '/ratings',
  route((req, res) => {
    const r = setRatings(req.body?.groups)
    res.json(r)
    if (r.changed.length) broadcastEvent({ type: 'albums-changed', photos: r.changed })
  }),
)

// 标签：{ ids, tag, on } 给这些照片加上或去掉一个；{ groups } 只撤销这一个标签的改动（原样传回 previous）
photosRouter.put(
  '/tags',
  route((req, res) => {
    const { ids, tag, on, groups } = req.body ?? {}
    const r = groups === undefined ? setTag(ids, tag, on) : restoreTags(groups)
    res.json(r)
    if (r.changed.length) broadcastEvent({ type: 'albums-changed', photos: r.changed })
  }),
)

// 手动改地名：scope = selection 按勾选范围替换，photo 仅这张，group 整组，photos 指定的若干张（photoIds）；name 为 null / 空串 = 恢复自动
photosRouter.put('/:id/place', checkPlaceDatabase, (req, res) => {
  const { scope, name, photoIds } = req.body ?? {}
  if (scope !== 'photo' && scope !== 'group' && scope !== 'photos' && scope !== 'selection') return res.status(400).json({ error: 'scope 必须是 photo / group / photos / selection' })
  if ((scope === 'photos' || scope === 'selection') && (!Array.isArray(photoIds) || !photoIds.length || photoIds.some((x) => typeof x !== 'string'))) return res.status(400).json({ error: 'photoIds 必须是非空字符串数组' })
  if (name != null && typeof name !== 'string') return res.status(400).json({ error: 'name 必须是字符串或 null' })
  try {
    const r = setPlaceName(req.params.id, scope, name ?? null, photoIds)
    const rev = randomUUID()
    res.json({ updated: r.updated, group: getPlaceGroup(r.groupId), previous: r.previous, rev })
    broadcastEvent({ type: 'photos-changed', rev, photos: r.updated })
  } catch (e) {
    if (e instanceof PlaceError) return res.status(e.status).json({ error: e.message })
    throw e
  }
})

// 屏幕尺寸预览：已有就跳转到带版本号的文件地址；还没生成就现场生成并存下再跳转；这张照片不需要预览返回 404。
// 跳转本身不缓存（文件被删后再请求要能重新生成），跳转到的文件地址是 immutable 长缓存
photosRouter.get(
  '/:id/screen',
  route(async (req, res) => {
    // 请求断开（界面已经翻到别的照片）就放弃：还没开始生成的任务不再做
    const ctrl = new AbortController()
    res.on('close', () => { if (!res.writableEnded) ctrl.abort() })
    const r = await ensureScreenPreview(req.params.id, { priority: 'high', signal: ctrl.signal })
    if (r.status === 'cancelled') return
    if (r.status === 'exists' || r.status === 'generated') {
      recordPreviewViewedByPhotoId(req.params.id)
      res.setHeader('Cache-Control', 'no-store')
      return res.redirect(302, r.url)
    }
    if (r.status === 'error') throw new ApiError(500, `预览生成失败：${r.error}`)
    throw new ApiError(404, r.status === 'missing' ? '照片不存在' : '这张照片不需要预览，直接用原图')
  }),
)

// 照片的 JPG、RAW 和实况视频各自的名称、大小，和 RAW 自带预览图的尺寸
photosRouter.get(
  '/:id/files',
  route(async (req, res) => {
    const row = getDB().prepare('SELECT storageKey, rawKey, livePhotoVideoKey, fileSize FROM photos WHERE id = ?').get(req.params.id) as { storageKey: string; rawKey: string | null; livePhotoVideoKey: string | null; fileSize: number } | undefined
    if (!row) throw new ApiError(404, '照片不存在')
    res.setHeader('Cache-Control', 'no-store')
    res.json(await photoFiles(row))
  }),
)

// RAW 的自带预览图，每次现取，不存硬盘；screen=1 缩到屏幕大小（像素不多的原样给出）
photosRouter.get(
  '/:id/raw',
  route(async (req, res) => {
    const row = getDB().prepare('SELECT storageKey, rawKey FROM photos WHERE id = ?').get(req.params.id) as { storageKey: string; rawKey: string | null } | undefined
    const file = row?.rawKey ?? (isRawPath(row?.storageKey) ? row!.storageKey : null)
    if (!file) throw new ApiError(404, '这张照片没有 RAW 文件')
    let jpeg: Buffer
    try {
      jpeg = (await imageSource(file)) as Buffer
      const { preview } = await loadRawImage(file)
      const plan = req.query.screen === '1' && preview ? planScreenPreview({ ...preview, mimeType: RAW_MIME }) : null
      if (plan) jpeg = (await generateScreenPreview(jpeg, plan.edge)).buffer
    } catch (e) {
      throw new ApiError((e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500, `RAW 读取失败：${(e as Error).message}`)
    }
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Cache-Control', 'no-store')
    res.send(jpeg)
  }),
)

// 实况照片的视频。文件只取扫描配对的那个，网页只能给照片编号；支持分段读取，不让浏览器缓存
photosRouter.get(
  '/:id/live',
  route((req, res) => {
    const row = getDB().prepare('SELECT livePhotoVideoKey FROM photos WHERE id = ?').get(req.params.id) as { livePhotoVideoKey: string | null } | undefined
    if (!row) throw new ApiError(404, '照片不存在')
    const file = row.livePhotoVideoKey
    if (!file || !isLiveVideoPath(file)) throw new ApiError(404, '这张照片没有实况视频')
    const headers = { 'Content-Type': 'video/quicktime', 'Cache-Control': 'no-store' }
    res.sendFile(file, { dotfiles: 'allow', cacheControl: false, headers }, (err) => {
      if (!err || res.headersSent) return
      const { status, code } = err as Error & { status?: number; code?: string }
      if (code === 'ECONNABORTED') return
      if (status === 416) return void res.status(416).end()
      if (status === 404) return void res.status(404).json({ error: '找不到实况视频' })
      console.error('读取实况视频失败', err)
      res.status(500).json({ error: '无法读取视频' })
    })
  }),
)

// 放大瓦片（services/tiles.ts）。带 raw=1 时用同名 RAW 的自带预览图。
// GET    /:id/tiles  把原图完整解码一次放进内存（已在内存里就直接返回），返回尺寸；查看器放大前或停留一会儿时调用，让第一次放大不用等
// GET    /:id/tile   从内存整图裁一块 512×512（l 为缩小倍数的 2 的幂次，x、y 为该级别下的块序号）
// DELETE /:id/tiles  释放内存里的整图（换张、关闭查看器时调用；没有也返回成功）
const tileRoute = (fn: (req: Request, res: Response) => unknown | Promise<unknown>) =>
  route(async (req, res) => {
    try {
      await fn(req, res)
    } catch (e) {
      if (e instanceof TileError) throw new ApiError(e.status, e.message)
      throw e
    }
  })

photosRouter.get(
  '/:id/tiles',
  tileRoute(async (req, res) => {
    const src = await acquireTileSource(tileKey(req.params.id, req.query.raw === '1'))
    res.setHeader('Cache-Control', 'no-store')
    res.json({ width: src.width, height: src.height, tileSize: src.tileSize, maxLevel: src.maxLevel })
  }),
)

photosRouter.get(
  '/:id/tile',
  tileRoute(async (req, res) => {
    const level = Number(req.query.l)
    const x = Number(req.query.x)
    const y = Number(req.query.y)
    // 请求断开（界面已经滚走）就放弃：还没开始裁的不再做
    let closed = false
    res.on('close', () => { if (!res.writableEnded) closed = true })
    const buf = await renderTile(tileKey(req.params.id, req.query.raw === '1'), level, x, y, { isCancelled: () => closed })
    if (closed) return
    if (!buf) throw new ApiError(404, '瓦片不存在')
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Cache-Control', 'no-store')
    res.send(buf)
  }),
)

photosRouter.delete(
  '/:id/tiles',
  route((req, res) => {
    res.json({ released: releaseTileSource(tileKey(req.params.id, req.query.raw === '1')) })
  }),
)

photosRouter.get('/:id', (req, res) => {
  const db = getDB()
  const row = db.prepare(`SELECT ${pickColumns} WHERE p.id = ?`).get(req.params.id)
  if (!row) return res.status(404).json({ error: 'Not found' })
  res.json(withEditedIds([row as { id: string }], [req.params.id])[0])
})
