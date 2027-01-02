import { checkPlaceDatabase } from '../middleware/placeDatabase'
import { geocodePlace } from '../services/geo'
import { GeoError } from '../services/geoErrors'
import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { getPlaceGroup, listPlaceGroups, nameOnlyGroups, farAt, geocodeGroup, fetchFarCandidates, restorePlaceName } from '../services/places'
import { assertCoords, createFavorite, deleteFavorite, favoritePhotos, listFavorites, updateFavorite, type FavoriteChange } from '../services/favoritePlaces'
import { fillPlaces, restoreFills, validateExpect, validateFill } from '../services/placeFill'
import { searchOptions, searchPlaces } from '../services/placeSearch'
import { handNames, readHandNameScope } from '../services/handNames'
import { unplacedSummary, unplacedPage, unplacedLayout, suggestPlaces } from '../services/placeSuggest'
import { broadcastEvent, type PhotoPlacePatch } from '../services/websocket'
import { ApiError, route } from '../utils/apiError'

export const placesRouter = Router()

// 全部地点组（轻量字段，不含候选和照片）
placesRouter.get('/groups', (req, res) => {
  const groups = listPlaceGroups()
  res.json(req.query.names === '1' ? [...groups, ...nameOnlyGroups()] : groups)
})

placesRouter.get('/groups/:id', (req, res) => {
  const g = getPlaceGroup(Number(req.params.id))
  if (!g) return res.status(404).json({ error: 'Not found' })
  res.json(g)
})

// 重新获取候选：立即请求并返回新的组信息
placesRouter.post('/groups/:id/regeocode', route(async (req, res) => {
  const id = Number(req.params.id)
  if (!getPlaceGroup(id)) return res.status(404).json({ error: 'Not found' })
  const r = await geocodeGroup(id)
  // 失败时也可能已写入一部分（区域名先生效）
  broadcastEvent({ type: 'photos-changed' })
  const group = getPlaceGroup(id)
  if (!r.ok) return res.status(502).json({ error: group?.geocodeError || '获取失败', group })
  res.json(group)
}))

// 按需获取远处知名景点（3 km）；已获取过直接返回组详情
placesRouter.post('/groups/:id/far', route(async (req, res) => {
  const id = Number(req.params.id)
  if (!getPlaceGroup(id)) return res.status(404).json({ error: 'Not found' })
  const r = await fetchFarCandidates(id)
  if (!r.ok) return res.status(r.quota ? 429 : 502).json({ error: r.error || '获取失败', group: getPlaceGroup(id) })
  res.json(getPlaceGroup(id))
}))

// 图钉是未保存的草稿，按 WGS-84 查询，不覆盖原地点组的候选。
placesRouter.post('/nearby', route(async (req, res) => {
  const { lat, lng } = req.body ?? {}
  assertCoords(lat, lng)
  try {
    if (req.body.far === true) {
      const { candidates } = await farAt(lat, lng)
      res.json({ candidates, city: null, country: null })
      return
    }
    const { candidates, city, country, warning } = await geocodePlace(lat, lng)
    res.json({ candidates, city, country, warning })
  } catch (e) {
    if (e instanceof GeoError) throw new ApiError(e.kind === 'quota' ? 429 : 502, e.message)
    throw e
  }
}))

// 改动的照片不多时把结果带在通知里，界面直接更新；很多时让界面整体重新读取
const MAX_PATCH = 500

/** 通知已打开的界面，返回发起的窗口用来认出自己这次改动的编号 */
function announce(updated: PhotoPlacePatch[], moved: boolean, albumsChanged = false, othersChanged = false): string {
  const rev = randomUUID()
  if (updated.length > MAX_PATCH) broadcastEvent({ type: 'photos-changed', rev })
  else broadcastEvent({ type: 'photos-changed', rev, photos: updated, ...(moved ? { moved } : {}) })
  // 发起窗口会忽略带本次 rev 的通知。其他照片也有改动时，所有窗口都要重读。
  if (othersChanged) broadcastEvent({ type: 'photos-changed' })
  broadcastEvent({ type: 'suggestions-changed' }) // 旅行识别用到城市和地点
  if (albumsChanged) broadcastEvent({ type: 'albums-changed' })
  return rev
}

// 没有地点的照片：分段，每段带推荐（推荐只在这里算出来给界面看，不写进照片）
placesRouter.get('/unplaced', route((req, res) => {
  const { version, groups } = unplacedSummary([req.query.keep, req.query.target].filter((id): id is string => typeof id === 'string'))
  // 列表只显示首条建议的名字。相机时间按原样往返，非标准格式不做换算。
  const strings = new Map<string | null, number>()
  function index(s: string | null) {
    if (!strings.has(s)) strings.set(s, strings.size)
    return strings.get(s)!
  }
  function time(s: string | null) {
    if (!s || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000$/.test(s)) return s
    const ms = Date.parse(s + 'Z')
    return Number.isFinite(ms) && new Date(ms).toISOString() === s + 'Z' ? ms / 1000 : s
  }
  const rows = groups.map(g => {
    const start = time(g.startTime)
    const end = time(g.endTime)
    const duration = typeof start === 'number' && typeof end === 'number' ? end - start : end
    return [g.id, index(g.day), start, duration, g.photoCount, index(g.photos[0].thumbnailUrl),
      g.suggestions.length ? index(g.suggestions[0].name) : -1, ...g.photos.slice(1).map(p => p.id)]
  })
  res.json({ version, strings: [...strings.keys()], rows })
}))
placesRouter.get('/unplaced/layout', route((req, res) => {
  const data = unplacedLayout(String(req.query.version), String(req.query.id))
  if (!data) throw new ApiError(409, '未标地点列表已更新')
  res.json(data)
}))
placesRouter.get('/unplaced/page', route((req, res) => {
  const { version, id, offset } = req.query
  const photos = unplacedPage(String(version), String(id), Number(offset))
  if (!photos) throw new ApiError(409, '未标地点列表已更新')
  res.json(photos)
}))

// 一张照片的推荐：?photoId=
placesRouter.get('/suggest', route((req, res) => void res.json(suggestPlaces(String(req.query.photoId ?? '')))))

// 填地点：{ items: [{ photoIds, place }] }，place 为 null = 清除。返回 { updated, previous, rev }，previous 交给 /fill/restore 即撤销。
// 另带 expected: [{ id, dateTaken, tzOffset, tzInferred }] 时，只要有一张已有地点或拍摄时间变了就返回 409，一张都不写
placesRouter.post(
  '/fill', checkPlaceDatabase,
  route((req, res) => {
    const items = validateFill(req.body?.items)
    const { othersChanged, ...r } = fillPlaces(items, validateExpect(req.body?.expected, items))
    res.json({ ...r, rev: announce(r.updated, true, r.albumsChanged, othersChanged) })
  }),
)

placesRouter.post(
  '/fill/restore', checkPlaceDatabase,
  route((req, res) => {
    const { othersChanged, ...r } = restoreFills(req.body?.previous)
    res.json({ ...r, rev: announce(r.updated, true, r.albumsChanged, othersChanged) })
  }),
)

// 撤销改名：{ previous }，来自改地名接口的返回
placesRouter.post(
  '/rename/restore', checkPlaceDatabase,
  route((req, res) => {
    const r = restorePlaceName(req.body?.previous)
    const rev = randomUUID()
    broadcastEvent({ type: 'photos-changed', rev, photos: r.updated })
    res.json({ ...r, rev })
  }),
)

// 主人在这一带手动写过的地名，只查数据库：?group=地点组 id，或 ?at=纬度,经度;纬度,经度
placesRouter.get('/hand-names', route((req, res) => void res.json(handNames(readHandNameScope(req.query)))))

placesRouter.get('/search-options', route((req, res) => void res.json(searchOptions(Number(req.query.lat), Number(req.query.lng)))))

// 按名字搜地点：{ query, provider }，每次调用都会消耗地图服务的额度
placesRouter.post('/search', route(async (req, res) => void res.json(await searchPlaces(req.body?.query, req.body?.provider))))

// ---------- 常用地点 ----------

function announceFavorite(r: FavoriteChange): FavoriteChange & { rev: string } {
  const rev = announce(r.updated, false, !!r.albumsRenamed)
  return { ...r, rev }
}

placesRouter.get('/favorite-photos', route((req, res) => void res.json(favoritePhotos(Number(req.query.skip) || null))))
placesRouter.get('/favorites', route((_req, res) => void res.json(listFavorites())))
placesRouter.post('/favorites', checkPlaceDatabase, route((req, res) => void res.json(announceFavorite(createFavorite(req.body ?? {})))))
placesRouter.patch('/favorites/:id', checkPlaceDatabase, route((req, res) => void res.json(announceFavorite(updateFavorite(Number(req.params.id), req.body ?? {})))))
placesRouter.delete('/favorites/:id', checkPlaceDatabase, route((req, res) => void res.json(announceFavorite(deleteFavorite(Number(req.params.id))))))
