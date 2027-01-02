import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import express, { type Router } from 'express'
import WebSocket from 'ws'
import { useTempHome } from './helpers'
import { twoTone } from './rawFixture'

/**
 * 改了数据就要通知已打开的界面。src/routes/ 里每个 POST / PUT / PATCH / DELETE 接口都必须在下面的 CASES 里登记：
 * - 要通知的：给一个成功请求和一个失败请求，实际发出去，比对收到的通知（成功收到且只收到 sends 里这几种，失败一条都没有）；
 * - 不用通知的：在 SILENT 里写明原因。
 * 新增接口没登记、登记的接口已经不存在、去掉了某处通知，这里都会失败。全部用临时数据
 */
const home = useTempHome()

const { PATHS } = await import('../src/config')
const { wallFromDate } = await import('../src/services/days')
const { closeDB, currentDatabaseId, getDB, getUsageDB, prepareDB, setSetting } = await import('../src/db')
const { initWebSocketServer } = await import('../src/services/websocket')
const { querySuggestions, dismissDraft, listDismissed } = await import('../src/services/suggestions')
const { createAlbum, removePhotos, listRemovedPhotos } = await import('../src/services/albums')
const { splitPhotos } = await import('../src/services/albumMoves')
const { confirmGeneration } = await import('../src/services/confirmSkip')
const { duplicatePreset } = await import('../src/services/presets')
const { setPreviewMode } = await import('../src/services/librarySettings')
const { fillPlaces } = await import('../src/services/placeFill')
const { hasActiveTask } = await import('../src/services/tasks')
const { ignorePair } = await import('../src/services/compare')
const { createFavorite } = await import('../src/services/favoritePlaces')
const { getToken } = await import('../src/services/runtime')
const { pickColumns, pickVersion } = await import('../src/services/picks')
const { pickStamp } = await import('../src/services/pickWindows')
const { peopleModule, faceTask, faceModelKey } = await import('../src/services/peopleAi')
const { registerAiModule } = await import('../src/services/ai')
const { relink } = await import('../src/services/ai/link')
const { photo, saveFeature, writeResult } = await import('../src/services/ai/store')
const { stageFaces } = await import('../src/services/faceResults')
const { model: faceModel } = await import('./people-fixture')
const { saveFaceService } = await import('../src/services/faceClient')
const { addPhotoPerson, assignFaces, mergePeople, renamePerson, undoOp } = await import('../src/services/people')

prepareDB()
registerAiModule(faceTask, peopleModule)

const MOUNTS: Record<string, string> = {
  albumBackdrop: '/api/album-backdrop-tuning',
  miniThumbs: '/api/mini-thumbs',
  findPhotos: '/api/ai/find',
}
const app = express()
app.use(express.json())
const routes: string[] = []
const routesDir = new URL('../src/routes/', import.meta.url)
for (const file of fs.readdirSync(routesDir).filter((f) => f.endsWith('.ts'))) {
  const name = file.slice(0, -3)
  for (const value of Object.values(await import(new URL(file, routesDir).href))) {
    const stack = (value as { stack?: { route?: { path: string; methods: Record<string, boolean> } }[] })?.stack
    if (!stack) continue
    app.use(MOUNTS[name] ?? `/api/${name}`, value as Router)
    for (const { route } of stack) {
      if (!route) continue
      for (const method of Object.keys(route.methods)) {
        if (method !== 'get') routes.push(`${method.toUpperCase()} ${MOUNTS[name] ?? `/api/${name}`}${route.path === '/' ? '' : route.path}`)
      }
    }
  }
}

/** 不用通知的接口和原因 */
const SILENT: Record<string, string> = {
  'POST /api/scenes/query': '只读取画廊范围内的场景分类与排除',
  'POST /api/ocr/photo': '只查本机识别结果和订正',
  'POST /api/ocr/gallery': '只查画廊条件下识别过的文字或未搜索的照片编号',
  'POST /api/photos/fields': '只读：按指定照片编号读取卡片、相册筛选、轨迹或选片字段',
  'POST /api/photos/search': '只按名字和识别出来的字查照片编号',
  'POST /api/ocr/extract': '临时提取，不保存',
  'POST /api/ocr/save': '单张识别由核心写入时通知，复用结果不通知；实际推理及通知见 ocr.test.ts',
  'POST /api/ai/refresh': '只重新检测识别服务，情况有变化才通知',
  'POST /api/ai/check': '只验证连接，不保存地址和凭据',
  'POST /api/albums/preview': '只读：新建前预览',
  'POST /api/albums/preview/page': '只读：预览分批读取',
  'POST /api/albums/cover/preview': '只读：封面预览',
  'POST /api/albums/facets': '只读：分面计数',
  'POST /api/albums/membership': '只读：查照片在哪些相册',
  'POST /api/albums/:id/preview': '只读：加入、移出前预览',
  'POST /api/presets/preview': '只读：按参数试算',
  'POST /api/suggestions/query': '只读：读取建议',
  'POST /api/photos/query': '只读：按条件查询',
  'POST /api/ai/find/preview': '只读：画廊筛选范围的搜图覆盖',
  'POST /api/ai/find/missing': '只读：分页查看缺少搜图分析的照片',
  'POST /api/ai/find/query': '本地排序；参考图没识别过时当场识别一次，不保存',
  'POST /api/ai/find/image': '只返回临时查询编号，不入库',
  'POST /api/photos/filename-match': '只读：搜索建议的文件名张数',
  'POST /api/photos/stats': '只读：分组统计',
  'DELETE /api/photos/:id/tiles': '只释放内存里的放大用整图',
  'POST /api/scan/validate': '只读：检查路径',
  'POST /api/libraries/cover/available': '只读：检查是否有其他封面可换',
  'POST /api/libraries/preview-mode/eviction-estimate': '只读：预估清理量',
  'POST /api/libraries/geocode/estimate': '只读：预估额度',
  'POST /api/libraries/scan-errors/reveal': '只在系统文件管理器里选中文件',
  'POST /api/picks/reveal': '只在系统文件管理器里选中已核实的选片文件',
  'POST /api/libraries/open': '只打开文件夹',
  'POST /api/libraries/storage/refresh': '只启动缓存统计，完成后由统计服务统一通知（storage-changed）',
  'DELETE /api/libraries/orphan-cache': '只删没有照片对应的缓存文件，照片和设置不变；占用统计重算后自己通知（storage-changed）',
  'POST /api/trash/delete': '后台任务：任务事件推进度，删完由任务通知照片、相册、建议和垃圾桶（trash.test.ts）',
  'POST /api/scan': '后台任务：任务事件推进度，结束后界面自己重读',
  'POST /api/libraries/geocode': '后台任务：同上',
  'POST /api/thumbs/backfill': '后台任务：同上',
  'POST /api/mini-thumbs/backfill': '后台任务：同上',
  'POST /api/thumbhash/backfill': '后台任务：同上',
  'POST /api/heic/backfill': '后台任务：同上',
  'POST /api/previews/backfill': '后台任务：任务事件推进度；生成的预览地址下次读照片时带上，没带上时打开照片现场生成',
  'POST /api/tasks/:id/cancel': '任务状态变化走任务事件',
  'POST /api/places/nearby': '只读：按未保存的图钉位置查询候选',
  'POST /api/places/search': '只读：按名字搜地点',
  'POST /api/places/groups/:id/far': '只给地点组添远处景点候选，照片地名不变；打开地点对话框时现读',
  'POST /api/config/photos-path': '只改本次运行的默认扫描目录，界面和命令行都不读来显示',
  'PUT /api/config/picture-memory': '仅影响下次画面相似计算，设置页打开时现读',
  'PUT /api/config/scan-threads': '扫描线程数在打开扫描面板时现读',
  'PUT /api/config/api-keys/:provider': '密钥只在设置页打开时现读；已打开的地图页换密钥后要刷新（已知，暂未处理）',
  'DELETE /api/config/api-keys/:provider/:account': '同上',
  'DELETE /api/config/api-keys/:provider': '同上',
  'POST /api/people/service/test': '只试连识别服务，不保存',
  'POST /api/people/similar': '只查最像的人物，不改数据',
  'POST /api/people/shared': '只查同时出现的照片，不改数据',
  'PUT /api/album-backdrop-tuning': '相册墙背景参数在页面打开时读；已打开的其他窗口不跟着变（已知，暂未处理）',
}

type Request = { url: string; body?: unknown }
// okStatus：成功请求预期的状态码不是 2xx 时写明
type Case = { okStatus?: number; sends: string[]; ok: () => Request | Promise<Request>; bad: () => Request | Promise<Request> }

const slash = (p: string) => p.replace(/\\/g, '/')
const root = slash(path.join(home.dir, 'lib'))
const newRoot = slash(path.join(home.dir, 'moved'))

/** 每个请求前把数据摆回原样：两趟旅行、一次展会，都在同一个图库里 */
function seed() {
  const db = getDB()
  db.exec('DELETE FROM ai_features; DELETE FROM ai_switches; DELETE FROM face_scans')
  db.exec('DELETE FROM album_photos; DELETE FROM album_moves; DELETE FROM albums; DELETE FROM photos; DELETE FROM place_groups; DELETE FROM favorite_places; DELETE FROM dismissed_suggestions; DELETE FROM face_marks; DELETE FROM faces; DELETE FROM people; DELETE FROM people_ops; DELETE FROM people_steps; DELETE FROM settings')
  const g = db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, autoName) VALUES (?, ?, ?, ?, ?, ?)')
  g.run(1, 31.23, 121.47, 31.23, 121.47, '外滩')
  g.run(2, 31.19, 121.3, 31.19, 121.3, '展馆')
  g.run(3, 30.27, 120.15, 30.27, 120.15, '西湖')
  const insert = db.prepare('INSERT INTO photos (id, storageKey, scanRoot, dateTaken, city, placeGroupId, isEdited) VALUES (?, ?, ?, ?, ?, ?, 0)')
  const add = (id: string, m: number, day: number, h: number, min: number, city: string, group: number) =>
    insert.run(id, `${root}/${id}.jpg`, root, wallFromDate(new Date(2026, m, day, h, min)), city, group)
  for (let d = 1; d <= 5; d++) for (let i = 0; i < 8; i++) add(`trip1-${d}-${i}`, 4, d, 9 + i, 0, '上海', 1)
  for (let i = 0; i < 40; i++) add(`expo-${i}`, 4, 3, 10, i, '上海', 2)
  for (let d = 10; d <= 12; d++) for (let i = 0; i < 10; i++) add(`trip2-${d}-${i}`, 5, d, 9 + i, 0, '成都', 3)
  setSetting('residenceCities', JSON.stringify(['北京']))
  setSetting('faceModel', 'test/m')
  // 后台识别的通知会混进来，这里只比对接口自己发的
  setSetting('aiPaused', '1')
  const face = db.prepare("INSERT INTO faces (id, photoId, model, x, y, w, h, score, embedding) VALUES (?, ?, 'test/m', 0.1, 0.1, 0.2, 0.2, 0.9, ?)")
  ;['trip1-1-0', 'trip1-1-1', 'trip1-1-2'].forEach((id, i) => face.run(i + 1, id, Buffer.from(new Float32Array([i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0]).buffer)))
}

const PHOTO = 'trip1-1-0'
const album = () => createAlbum({ name: 'a', filter: { dateFrom: '2026-05-01', dateTo: '2026-05-05' } }).id
const trips = () => querySuggestions({}).groups.find((g) => g.preset.id === 'trip')!.drafts.map((d) => d.draftId)
const post = (url: string, body?: unknown) => () => ({ url, body })
/** 清理缓存类接口：root 类型不对就拒绝 */
const cleanup = (url: string): Case => ({ sends: ['photos-changed'], ok: post(url, { root }), bad: post(url, { root: 123 }) })
const onAlbum = (suffix: string, body: () => unknown): Case => ({
  sends: ['albums-changed'],
  ok: () => ({ url: `/api/albums/${album()}${suffix}`, body: body() }),
  bad: () => ({ url: `/api/albums/999999${suffix}`, body: body() }),
})
const fill = { photoIds: [PHOTO], place: { name: '小店', lat: 31.23, lng: 121.47, city: null, country: null, groupId: null } }
const home1 = { name: '家', lat: 31.23, lng: 121.47, radius: 200 }
const PRESETS = ['presets-changed', 'suggestions-changed']
const CONFIRMED = ['albums-changed', 'suggestions-changed']
const LIBRARY = ['photos-changed', 'suggestions-changed']
const copy = () => duplicatePreset('trip', {}).id

const PEOPLE = (ok: Case['ok'], bad: Case['bad']): Case => ({ sends: ['people-changed'], ok, bad })
const person = async (name: string, ref: string) => (await assignFaces([ref], { name })).personId

const aiKey = randomUUID()
const aiModel = { task: 'clip', modelName: 'sample', revision: '1', dimension: 2, preprocessing: 'rgb', normalization: 'l2', device: 'cpu', ready: true }
const aiChange = (action: string, body: unknown): Case => ({
  sends: ['ai-changed'], ok: post('/api/ai/' + action, body), bad: post('/api/ai/' + action, {}),
})
async function savedText() {
  const { writeResult } = await import('../src/services/ai/store')
  const { aiLibrary } = await import('../src/services/ai')
  const { readText, requirePhoto } = await import('../src/services/ocr/lines')
  const model = { ...aiModel, task: 'ocr' as const, dimension: null, normalization: 'none' }
  saveFeature({ task: 'ocr', model, active: model, chosen: null, error: null })
  const p = requirePhoto(PHOTO)
  writeResult(model, p, Buffer.from(JSON.stringify({ text: ['车站'], box: [0,0,1,0,1,1,0,1], boxScore: [1], textScore: [1] })), null)
  return { photoId: PHOTO, version: readText(aiLibrary, p).version }
}
const CASES: Record<string, Case> = {
  'POST /api/picks': {
    sends: ['picks-changed'],
    ok: async () => {
      // Windows 核实真实的临时文件，其他系统也要收到这一轮的核对结果（路径不支持）。
      const id = 'a'.repeat(40)
      const file = `${root}/sample.jpg`
      fs.mkdirSync(root, { recursive: true })
      fs.writeFileSync(file, await twoTone(24, 16), { flag: 'wx' })
      const db = getDB()
      db.prepare('INSERT INTO photos (id, storageKey, scanRoot) VALUES (?, ?, ?)').run(id, file, root)
      db.prepare('INSERT INTO pick_sources (photoId, mainStamp) VALUES (?, ?)').run(id, pickStamp(fs.statSync(file, { bigint: true })))
      const row = db.prepare(`SELECT ${pickColumns} WHERE p.id=?`).get(id) as Parameters<typeof pickVersion>[0]
      return { url: '/api/picks', body: { mode: 'raw', photos: [{ id, version: pickVersion(row) }] } }
    },
    bad: post('/api/picks', { mode: 'raw', photos: [] }),
  },
  'PUT /api/picks/folder': { sends: ['picks-changed'], ok: post('/api/picks/folder', { folder: null }), bad: post('/api/picks/folder', { folder: root }) },
  'POST /api/scenes/update': {
    sends: ['ai-changed'],
    ok: async () => {
      const { previewModel: model, textKey, rules } = await import('../src/services/scenes/rules')
      saveFeature({ task: 'clip', model, active: model, chosen: null, error: null })
      const bytes = Buffer.from(new Float32Array(model.dimension!).fill(1).buffer)
      writeResult(model, photo(PHOTO)!, bytes, null, 'cuda')
      const save = getDB().prepare('INSERT OR REPLACE INTO scene_prompts VALUES (?,?,?)')
      for (const r of rules) for (const text of r.prompts) save.run(textKey('cuda'), text, bytes)
      return { url: '/api/scenes/update', body: { ids: [PHOTO], confirm: true } }
    },
    bad: post('/api/scenes/update', { ids: [PHOTO] }),
  },
  'PUT /api/scenes/exclusion': {
    sends: ['ai-changed'],
    ok: () => {
      getDB().prepare('INSERT INTO scene_exclusions VALUES (?,?)').run(PHOTO, 'food')
      return { url: '/api/scenes/exclusion', body: { ids: [PHOTO], category: 'food', excluded: false } }
    },
    bad: post('/api/scenes/exclusion', { ids: [PHOTO], category: 'food', excluded: true }),
  },
  'PUT /api/ocr/line': {
    sends: ['ai-changed'],
    ok: async () => ({ url: '/api/ocr/line', body: { ...await savedText(), index: 0, value: '车票' } }),
    bad: post('/api/ocr/line', {}),
  },
  'POST /api/ocr/clear': {
    sends: ['ai-changed'],
    ok: async () => ({ url: '/api/ocr/clear', body: { ...await savedText(), confirm: true } }),
    bad: post('/api/ocr/clear', {}),
  },
  'PUT /api/ai/connection': {
    sends: ['ai-changed'],
    ok: () => ({ url: '/api/ai/connection', body: { address: faceUrl, key: aiKey } }),
    bad: () => ({ url: '/api/ai/connection', body: { address: faceUrl, key: randomUUID() } }),
  },
  'POST /api/ai/models/download': aiChange('models/download', aiModel),
  'POST /api/ai/models/cancel': aiChange('models/cancel', aiModel),
  'PUT /api/ai/switch': aiChange('switch', { task: 'clip', roots: [root], enabled: false }),
  'PUT /api/ai/paused': aiChange('paused', { paused: true }),
  'PUT /api/ai/batch': aiChange('batch', { mode: 'saver' }),
  'PUT /api/ai/preparation': aiChange('preparation', { photos: 4 }),
  'PUT /api/ai/model': { ...aiChange('model', aiModel), ok: async () => { await relink(); return { url: '/api/ai/model', body: aiModel } } },
  'POST /api/ai/retry': aiChange('retry', { task: 'clip' }),
  'POST /api/ai/clear': aiChange('clear', { task: 'clip', roots: [root], confirm: true }),
  'POST /api/albums': { sends: ['albums-changed'], ok: post('/api/albums', { name: 'a' }), bad: post('/api/albums', {}) },
  'PATCH /api/albums/:id': onAlbum('', () => ({ name: 'b' })),
  'DELETE /api/albums/:id': onAlbum('', () => undefined),
  'POST /api/albums/:id/photos': onAlbum('/photos', () => ({ ids: ['expo-1'] })),
  'POST /api/albums/:id/photos/remove': onAlbum('/photos/remove', () => ({ ids: [PHOTO] })),
  'POST /api/albums/:id/photos/reset': onAlbum('/photos/reset', () => ({ ids: [PHOTO] })),
  'POST /api/albums/:id/removed/restore': {
    sends: ['albums-changed'],
    ok: () => {
      const id = album()
      getDB().prepare("INSERT INTO album_photos(albumId,photoId,mode,addedAt) VALUES (?,?,-1,'old')").run(id, PHOTO)
      return { url: `/api/albums/${id}/removed/restore`, body: listRemovedPhotos(id).photos[0] }
    },
    bad: () => ({ url: `/api/albums/${album()}/removed/restore`, body: { id: PHOTO, removedAt: 'stale' } }),
  },
  'POST /api/albums/:id/split': onAlbum('/split', () => ({ ids: [PHOTO], action: 'copy', to: { name: 'c' } })),
  'POST /api/albums/:id/split/undo': {
    sends: ['albums-changed'],
    ok: () => {
      const id = album()
      const { undo } = splitPhotos(id, { ids: [PHOTO], action: 'move', to: { name: 'c' } })
      return { url: `/api/albums/${id}/split/undo`, body: undo }
    },
    bad: () => ({ url: `/api/albums/${album()}/split/undo`, body: { ids: [PHOTO] } }),
  },

  'POST /api/presets': {
    sends: PRESETS,
    ok: () => {
      const { name, kind, params } = duplicatePreset('trip', {})
      return { url: '/api/presets', body: { name: `${name} 2`, kind, params } }
    },
    bad: post('/api/presets', {}),
  },
  'POST /api/presets/:id/duplicate': { sends: PRESETS, ok: post('/api/presets/trip/duplicate', {}), bad: post('/api/presets/none/duplicate', {}) },
  'PATCH /api/presets/:id': { sends: PRESETS, ok: () => ({ url: `/api/presets/${copy()}`, body: { name: '改名' } }), bad: post('/api/presets/none', { name: 'x' }) },
  'POST /api/presets/:id/reset': { sends: PRESETS, ok: post('/api/presets/trip/reset', {}), bad: post('/api/presets/none/reset', {}) },
  'DELETE /api/presets/:id': { sends: PRESETS, ok: () => ({ url: `/api/presets/${copy()}` }), bad: post('/api/presets/none') },

  'POST /api/suggestions/confirm': {
    sends: CONFIRMED,
    ok: () => ({ url: '/api/suggestions/confirm', body: { draftId: trips()[0], presetId: 'trip' } }),
    bad: post('/api/suggestions/confirm', { draftId: 'none' }),
  },
  'POST /api/suggestions/batch-confirm': {
    sends: CONFIRMED,
    ok: () => ({ url: '/api/suggestions/batch-confirm', body: { items: [{ draftId: trips()[0], presetId: 'trip' }] } }),
    bad: post('/api/suggestions/batch-confirm', { items: [] }),
  },
  'POST /api/suggestions/merge': {
    sends: CONFIRMED,
    ok: () => ({ url: '/api/suggestions/merge', body: { draftIds: trips(), name: '合并', presetId: 'trip' } }),
    bad: post('/api/suggestions/merge', { draftIds: [], name: 'x' }),
  },
  'POST /api/suggestions/dismiss': {
    sends: ['suggestions-changed'],
    ok: () => ({ url: '/api/suggestions/dismiss', body: { draftId: trips()[0], presetId: 'trip' } }),
    bad: post('/api/suggestions/dismiss', { draftId: 'none' }),
  },
  'DELETE /api/suggestions/dismissed/:id': {
    sends: ['suggestions-changed'],
    ok: () => {
      dismissDraft({ draftId: trips()[0], presetId: 'trip' })
      return { url: `/api/suggestions/dismissed/${(listDismissed() as unknown as { id: number }[])[0].id}` }
    },
    bad: post('/api/suggestions/dismissed/abc'),
  },

  'PUT /api/photos/:id/portfolio': { sends: ['albums-changed'], ok: post(`/api/photos/${PHOTO}/portfolio`, { pick: 'add' }), bad: post(`/api/photos/${PHOTO}/portfolio`, { pick: 'x' }) },
  'PUT /api/photos/tags': { sends: ['albums-changed'], ok: post('/api/photos/tags', { ids: [PHOTO], tag: '海边', on: true }), bad: post('/api/photos/tags', { ids: [PHOTO], tag: '', on: true }) },
  'PUT /api/photos/ratings': { sends: ['albums-changed'], ok: post('/api/photos/ratings', { groups: [{ rating: 4, ids: [PHOTO] }] }), bad: post('/api/photos/ratings', { groups: [{ rating: 6, ids: [PHOTO] }] }) },
  'PUT /api/photos/:id/place': { sends: ['photos-changed'], ok: post(`/api/photos/${PHOTO}/place`, { scope: 'group', name: '花园' }), bad: post(`/api/photos/${PHOTO}/place`, { scope: 'x' }) },
  // 没有密钥，查询本身会失败，但区域名可能已经写入，照样通知
  'POST /api/places/groups/:id/regeocode': { okStatus: 502, sends: ['photos-changed'], ok: post('/api/places/groups/1/regeocode'), bad: post('/api/places/groups/999/regeocode') },

  'POST /api/places/fill': { sends: ['photos-changed', 'suggestions-changed'], ok: post('/api/places/fill', { items: [fill] }), bad: post('/api/places/fill', { items: [] }) },
  'POST /api/places/rename/restore': {
    sends: ['photos-changed'],
    ok: post('/api/places/rename/restore', { previous: { groupId: 1, overrideName: null, photos: [] } }),
    bad: post('/api/places/rename/restore', { previous: {} }),
  },
  'POST /api/places/fill/restore': {
    sends: ['photos-changed', 'suggestions-changed'],
    ok: () => ({ url: '/api/places/fill/restore', body: { previous: fillPlaces([fill]).previous } }),
    bad: post('/api/places/fill/restore', { previous: [] }),
  },
  'POST /api/places/favorites': { sends: ['photos-changed', 'suggestions-changed'], ok: post('/api/places/favorites', home1), bad: post('/api/places/favorites', { ...home1, name: '' }) },
  // 改名时相册的地点条件跟着换
  'PATCH /api/places/favorites/:id': {
    sends: ['photos-changed', 'suggestions-changed', 'albums-changed'],
    ok: () => {
      const id = createFavorite(home1).favorite!.id
      createAlbum({ name: 'a', filter: { placeNames: ['家'] } })
      return { url: `/api/places/favorites/${id}`, body: { name: '老家' } }
    },
    bad: post('/api/places/favorites/999', { name: '老家' }),
  },
  'DELETE /api/places/favorites/:id': { sends: ['photos-changed', 'suggestions-changed'], ok: () => ({ url: `/api/places/favorites/${createFavorite(home1).favorite!.id}` }), bad: post('/api/places/favorites/999') },

  'PUT /api/config/edited-folders': { sends: ['photos-changed'], ok: post('/api/config/edited-folders', { folders: ['out'] }), bad: post('/api/config/edited-folders', { folders: 'out' }) },
  'PUT /api/config/residence': { sends: ['suggestions-changed'], ok: post('/api/config/residence', { cities: ['上海'] }), bad: post('/api/config/residence', { cities: 5 }) },
  'PUT /api/config/skipped-confirms': {
    sends: ['confirms-changed'],
    ok: post('/api/config/skipped-confirms', { id: 'trash.put', generation: confirmGeneration() }),
    bad: post('/api/config/skipped-confirms', { id: 1 }),
  },
  'PUT /api/config/preview-cache-limit': {
    sends: ['libraries-changed', 'photos-changed'],
    ok: () => {
      // 上限调小，清掉一张按需预览
      setPreviewMode(root, 'on-demand')
      getDB().prepare("UPDATE photos SET previewKey = 'x.jpg', previewUrl = '/screen/x.jpg', previewSize = 100000000 WHERE id = ?").run(PHOTO)
      return { url: '/api/config/preview-cache-limit', body: { limitMb: 16 } }
    },
    bad: post('/api/config/preview-cache-limit', { limitMb: 1 }),
  },

  'PUT /api/libraries/preview-mode': { sends: ['libraries-changed', 'photos-changed'], ok: post('/api/libraries/preview-mode', { root, mode: 'off' }), bad: post('/api/libraries/preview-mode', { root, mode: 'x' }) },
  'PUT /api/libraries/cover': { sends: ['libraries-changed'], ok: post('/api/libraries/cover', { root, slot: 0, photoId: PHOTO }), bad: post('/api/libraries/cover', { root, slot: 0, photoId: 'none' }) },
  'POST /api/libraries/cover/change': {
    sends: ['libraries-changed'],
    ok: post('/api/libraries/cover/change', { root, action: 'reset' }),
    bad: post('/api/libraries/cover/change', { root, action: 'invalid' }),
  },
  'DELETE /api/libraries/cover': { sends: ['libraries-changed'], ok: post('/api/libraries/cover', { root }), bad: post('/api/libraries/cover', {}) },
  'PUT /api/libraries/cover-layout': { sends: ['libraries-changed'], ok: post('/api/libraries/cover-layout', { layout: 'four' }), bad: post('/api/libraries/cover-layout', { layout: 'x' }) },
  'PUT /api/libraries/feature-state': {
    sends: ['libraries-changed'],
    ok: post('/api/libraries/feature-state', { root, feature: 'heic', disabled: true }),
    bad: post('/api/libraries/feature-state', { root, feature: 'x', disabled: true }),
  },
  'POST /api/libraries/geocode/clear-auto': { sends: ['photos-changed'], ok: post('/api/libraries/geocode/clear-auto', { root }), bad: post('/api/libraries/geocode/clear-auto', { root: '' }) },
  'DELETE /api/libraries': { sends: LIBRARY, ok: post('/api/libraries', { root }), bad: post('/api/libraries', { root: `${root}-none` }) },
  'POST /api/libraries/relocate/check': { sends: [], ok: () => relocate('/check'), bad: post('/api/libraries/relocate/check', {}) },
  'POST /api/libraries/relocate': { sends: LIBRARY, ok: () => relocate(''), bad: post('/api/libraries/relocate', { root, newRoot: `${newRoot}-none` }) },

  'DELETE /api/mini-thumbs': cleanup('/api/mini-thumbs'),
  'DELETE /api/thumbhash': cleanup('/api/thumbhash'),
  'DELETE /api/heic': cleanup('/api/heic'),
  'DELETE /api/previews': cleanup('/api/previews'),

  'POST /api/trash': { sends: ['trash-changed'], ok: post('/api/trash', { ids: [PHOTO] }), bad: post('/api/trash', { ids: ['none'] }) },
  'POST /api/trash/restore': { sends: ['trash-changed'], ok: post('/api/trash/restore', { ids: [PHOTO] }), bad: post('/api/trash/restore', {}) },
  'PUT /api/trash/files': {
    sends: ['trash-changed'],
    ok: () => {
      getDB().prepare("INSERT OR IGNORE INTO trash (photoId, addedAt) VALUES (?, 'now')").run(PHOTO)
      return { url: '/api/trash/files', body: { ids: [PHOTO], files: 'both' } }
    },
    bad: post('/api/trash/files', { ids: [PHOTO], files: 'x' }),
  },
  'PUT /api/trash/default-files': { sends: ['trash-changed'], ok: post('/api/trash/default-files', { files: 'raw' }), bad: post('/api/trash/default-files', { files: 'x' }) },

  'POST /api/compare/libraries': {
    sends: ['compare-changed'],
    ok: () => ({ url: '/api/compare/libraries', body: { database: currentDatabaseId(), roots: [root] } }),
    bad: () => ({ url: '/api/compare/libraries', body: { database: currentDatabaseId(), roots: [root], auto: 'no' } }),
  },
  'POST /api/compare/ignored': { sends: ['compare-changed'], ok: comparePair, bad: post('/api/compare/ignored', { a: PHOTO, b: 'none' }) },
  'DELETE /api/compare/ignored': {
    sends: ['compare-changed'],
    ok: async () => {
      const { url, body } = comparePair()
      await ignorePair(body)
      return { url, body }
    },
    bad: post('/api/compare/ignored', { a: PHOTO, b: 'none' }),
  },
  // 识别服务用一个只会回答 pass 的本机假服务
  'PUT /api/people/service': {
    sends: ['ai-changed'], ok: () => ({ url: '/api/people/service', body: { address: faceUrl, key: 'k' } }),
    bad: post('/api/people/service', { address: 'http://example.com', key: 'k' }),
  },
  'PUT /api/ai/provider': {
    sends: ['ai-changed', 'people-changed'],
    ok: () => {
      saveFaceService({ address: faceUrl, key: 'k' })
      const active = faceModelKey(faceModel)
      setSetting('faceModel', active)
      return { url: '/api/ai/provider', body: { provider: 'mt', confirm: true } }
    },
    bad: post('/api/ai/provider', { provider: 'mt' }),
  },
  'POST /api/people/refresh': PEOPLE(
    () => {
      const model = faceModelKey(faceModel)
      setSetting('faceModel', model)
      saveFeature({ task: faceTask, model: faceModel, active: faceModel, chosen: null, error: null })
      const pic = photo(PHOTO)!
      writeResult(faceModel, pic, null, null)
      const vec = new Float32Array(512)
      vec[0] = 1
      stageFaces(PHOTO, model, pic.fingerprint, { source: 'original', width: 400, height: 220 },
        [{ box: { x: 0, y: 0, w: 1, h: 1 }, score: 1, vec, crop: null }])
      return { url: '/api/people/refresh' }
    },
    () => {
      const model = { ...faceModel, revision: 'unsupported' }
      setSetting('faceModel', faceModelKey(model))
      saveFeature({ task: faceTask, model, active: model, chosen: null, error: null })
      return { url: '/api/people/refresh' }
    },
  ),
  'POST /api/people/again': {
    sends: ['ai-changed', 'people-changed'],
    ok: () => {
      saveFaceService({ address: faceUrl, key: 'k' })
      setSetting('aiPaused', '0')
      return { url: '/api/people/again' }
    },
    bad: () => {
      getUsageDB().exec('DELETE FROM api_keys')
      return { url: '/api/people/again' }
    },
  },
  'POST /api/people/clear': { sends: ['people-changed'], ok: post('/api/people/clear', { what: 'names' }), bad: post('/api/people/clear', { what: 'x' }) },
  'POST /api/people/assign': { sends: ['people-changed'], ok: post('/api/people/assign', { refs: ['f1'], to: { name: '甲' } }), bad: post('/api/people/assign', { refs: ['f99'], to: { name: '甲' } }) },
  'POST /api/people/reject': { sends: ['people-changed'], ok: post('/api/people/reject', { refs: ['f1'] }), bad: post('/api/people/reject', { refs: [] }) },
  'POST /api/people/allow': {
    sends: ['people-changed'],
    ok: async () => ({ url: '/api/people/allow', body: { ref: 'f2', personId: await person('甲', 'f1') } }),
    bad: post('/api/people/allow', { ref: 'f2', personId: 999 }),
  },
  'POST /api/people/photos/:id': { sends: ['people-changed'], ok: post(`/api/people/photos/${PHOTO}`, { to: { name: '甲' } }), bad: post('/api/people/photos/none', { to: { name: '甲' } }) },
  'POST /api/people/settle': {
    sends: ['people-changed'],
    ok: async () => {
      await addPhotoPerson(PHOTO, { name: '甲' })
      return { url: '/api/people/settle', body: { ref: `m${getDB().prepare('SELECT id FROM face_marks').pluck().get()}` } }
    },
    bad: post('/api/people/settle', { ref: 'm999' }),
  },
  'POST /api/people/undo': {
    sends: ['people-changed'],
    ok: async () => {
      const { opId } = await assignFaces(['f1'], { name: '甲' })
      return { url: '/api/people/undo', body: { opId, head: opId } }
    },
    bad: post('/api/people/undo', { opId: 999, head: 999 }),
  },
  'POST /api/people/redo': {
    sends: ['people-changed'],
    ok: async () => {
      const { opId } = await undoOp((await assignFaces(['f1'], { name: '甲' })).opId)
      return { url: '/api/people/redo', body: { opId, head: opId } }
    },
    bad: post('/api/people/redo', { opId: 999, head: 999 }),
  },
  'POST /api/people/history/:id/return': {
    sends: ['people-changed'],
    ok: async () => {
      const { opId, personId } = await assignFaces(['f1'], { name: '甲' })
      return { url: `/api/people/history/${opId}/return`, body: { head: (await renamePerson(personId, '乙')).opId } }
    },
    bad: post('/api/people/history/999/return', { head: 999 }),
  },
  'PATCH /api/people/:id': { sends: ['people-changed'], ok: async () => ({ url: `/api/people/${await person('甲', 'f1')}`, body: { name: '乙' } }), bad: post('/api/people/999', { name: '乙' }) },
  'POST /api/people/merge': {
    sends: ['people-changed'],
    ok: async () => {
      const [from, into] = [await person('甲', 'f1'), await person('乙', 'f2')]
      return { url: '/api/people/merge', body: { ids: [from, into], into } }
    },
    bad: post('/api/people/merge', { ids: [], into: 1 }),
  },
  'POST /api/people/hide': {
    sends: ['people-changed'],
    ok: async () => ({ url: '/api/people/hide', body: { ids: [await person('甲', 'f1')], hidden: true } }),
    bad: post('/api/people/hide', { ids: [], hidden: true }),
  },
  'POST /api/people/:id/unmerge': {
    sends: ['people-changed'],
    ok: async () => {
      const from = await person('甲', 'f1')
      const into = await person('乙', 'f2')
      await mergePeople([from, into], into)
      return { url: `/api/people/${from}/unmerge` }
    },
    bad: post('/api/people/999/unmerge'),
  },

  'POST /api/reset': {
    sends: [...LIBRARY, 'confirms-changed', 'people-changed'],
    ok: post('/api/reset'),
    bad: () => {
      const db = getDB()
      const close = db.close.bind(db)
      db.close = () => {
        db.close = close
        throw new Error('关闭失败')
      }
      return { url: '/api/reset' }
    },
  },
}

/** 两张内容相同的照片，文件真的在硬盘上 */
function comparePair() {
  const [a, b] = [PHOTO, 'expo-1']
  // 前面垃圾桶的用例把它放进去过
  getDB().prepare('DELETE FROM trash WHERE photoId IN (?, ?)').run(a, b)
  fs.mkdirSync(root, { recursive: true })
  for (const id of [a, b]) fs.writeFileSync(`${root}/${id}.jpg`, 'x')
  const digest = crypto.createHash('sha256').update('x').digest('hex')
  return { url: '/api/compare/ignored', body: { database: currentDatabaseId(), a, b, digestA: digest, digestB: digest } }
}

/** 更改图库位置：在新位置放好同样相对路径的文件 */
function relocate(suffix: string): Request {
  fs.mkdirSync(newRoot, { recursive: true })
  const ids = getDB().prepare('SELECT id FROM photos').all() as { id: string }[]
  for (const { id } of ids) fs.writeFileSync(`${newRoot}/${id}.jpg`, 'x')
  return { url: `/api/libraries/relocate${suffix}`, body: { root, newRoot } }
}

const server = createServer(app)
initWebSocketServer(server)
let base = ''
let faceUrl = ''
const faceServer = createServer((req, res) => {
  if (req.url === '/ping') return res.end('pong')
  if (req.url?.startsWith('/v1/')) {
    if (req.headers.authorization !== 'Bearer ' + aiKey) return res.writeHead(401).end()
    if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ protocolVersion: 1, serviceVersion: '1', features: ['clip'], models: [aiModel] }))
    return res.writeHead(202).end(JSON.stringify(aiModel))
  }
  res.end(JSON.stringify({ result: 'pass', detector_backend: 'test', recognition_model: 'm' }))
})
let ws: WebSocket
let events: { type: string }[] = []

before(async () => {
  delete process.env.PHOTOMAP_AI_TOKEN
  process.env.PHOTOMAP_AI_HOME = home.dir
  // 重置会删整个数据目录，先确认指向临时目录
  for (const dir of [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH]) assert.match(dir, /photomap-test-/)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  base = `http://127.0.0.1:${port}`
  await new Promise<void>((resolve) => faceServer.listen(0, '127.0.0.1', resolve))
  faceUrl = `http://127.0.0.1:${(faceServer.address() as { port: number }).port}`
  const { saveConnection } = await import('../src/services/ai/connection')
  saveConnection({ address: faceUrl, key: aiKey }, false)
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws/events`)
  ws.on('message', (data) => events.push(JSON.parse(String(data))))
  await new Promise((resolve) => ws.once('message', resolve))
})

after(async () => {
  ws.close()
  server.closeAllConnections()
  faceServer.closeAllConnections()
  faceServer.close()
  server.close()
  await home.cleanup()
})

async function send(method: string, request: () => Request | Promise<Request>) {
  seed()
  const { url, body } = await request()
  events = []
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken() },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  if (url === '/api/compare/libraries' && res.ok) {
    const deadline = Date.now() + 15_000
    while (hasActiveTask('compare')) {
      assert.ok(Date.now() < deadline, '分组未在规定时间内结束')
      await new Promise(r => setTimeout(r, 20))
    }
  }
  if (url === '/api/people/again' && res.ok) {
    // 接口只负责登记。等任务收尾和最后一轮进度推送，避免下一次 seed 在识别途中改库。
    const deadline = Date.now() + 15_000
    while (hasActiveTask('faces')) {
      assert.ok(Date.now() < deadline, '人物重新识别未在规定时间内结束')
      await new Promise(r => setTimeout(r, 20))
    }
    await new Promise(r => setTimeout(r, 1100))
  }
  await new Promise((r) => setTimeout(r, 40))
  return { status: res.status, text, types: [...new Set(events.map((e) => e.type))].sort() }
}

describe('改数据的接口都登记了通知', () => {
  it('重新打开数据库后，即使照片和移动记录完全一致，旧凭据也不能使用', async () => {
    seed()
    const id = album()
    const { undo } = splitPhotos(id, { ids: [PHOTO], action: 'move', to: { name: 'c' } })
    closeDB()
    const response = await fetch(`${base}/api/albums/${id}/split/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': getToken() },
      body: JSON.stringify(undo),
    })
    assert.equal(response.status, 409)
    assert.equal(getDB().prepare('SELECT COUNT(*) FROM album_moves').pluck().get(), 1)
    const history = async () => (await (await fetch(`${base}/api/albums/${id}/moves`)).json()).moves
    const [move] = await history()
    assert.deepEqual(move.photoIds, [PHOTO])
    assert.notDeepEqual(move.undo, undo)
    const request = (body: unknown, token = getToken()) => fetch(`${base}/api/albums/${id}/split/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': token },
      body: JSON.stringify(body),
    })
    events = []
    assert.equal((await request(move.undo, '')).status, 401)
    assert.equal((await request({ ...move.undo, ids: [] })).status, 400)
    const results = await Promise.all([request(move.undo), request(move.undo)])
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
    assert.deepEqual(await history(), [])
    await new Promise((r) => setTimeout(r, 40))
    assert.deepEqual(events, [{ type: 'albums-changed' }])
  })

  it('并发撤销只恢复未改动的那一张，旧版加回入口也不能绕过，成功一次只通知一次', async () => {
    seed()
    const id = album()
    const other = 'trip1-1-1'
    const moved = splitPhotos(id, { ids: [PHOTO, other], action: 'move', to: { name: 'b' } })
    removePhotos(moved.album.id, { ids: [other] })
    const send = (path: string, body: unknown, token = getToken()) => fetch(`${base}/api/albums/${id}/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': token },
      body: JSON.stringify(body),
    })
    events = []
    const changed = listRemovedPhotos(id).photos.find(p => p.id === other)
    assert.equal((await send('removed/restore', changed, '')).status, 401)
    assert.equal((await send('removed/restore', changed)).status, 409)
    const results = await Promise.all([send('split/undo', moved.undo), send('split/undo', moved.undo)])
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
    assert.deepEqual(await results.find(r => r.ok)!.json(), {
      restored: 1, skipped: 1, returnedIds: [PHOTO], skips: [{ id: other, code: 'member', reason: '相册收录已更改' }],
    })
    assert.deepEqual(listRemovedPhotos(id).photos.map(p => p.id), [other])
    await new Promise(r => setTimeout(r, 40))
    assert.deepEqual(events, [{ type: 'albums-changed' }])
  })

  it('撤销移动必须授权，未授权不消耗凭据，重复请求不会再改相册', async () => {
    seed()
    const id = album()
    const { undo } = splitPhotos(id, { ids: [PHOTO], action: 'move', to: { name: 'c' } })
    const request = (token: string) => fetch(`${base}/api/albums/${id}/split/undo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': token },
      body: JSON.stringify(undo),
    })
    events = []
    assert.equal((await request('')).status, 401)
    assert.equal((await request('invalid')).status, 401)
    const responses = await Promise.all([request(getToken()), request(getToken())])
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
    assert.deepEqual(await responses.find((r) => r.ok)!.json(), { restored: 1, returnedIds: [PHOTO] })
    await new Promise((r) => setTimeout(r, 40))
    assert.deepEqual(events, [{ type: 'albums-changed' }])
  })

  it('每个接口要么在 CASES 里实测，要么在 SILENT 里写明原因', () => {
    assert.ok(routes.length > 40, `只找到 ${routes.length} 个接口`)
    const listed = [...Object.keys(CASES), ...Object.keys(SILENT)]
    assert.deepEqual(routes.filter((r) => !listed.includes(r)), [], '新接口没有登记：成功后要发通知，或在 SILENT 里写明为什么不用')
    assert.deepEqual(listed.filter((r) => !routes.includes(r)), [], '登记的接口已经不存在')
    assert.deepEqual(Object.keys(CASES).filter((r) => r in SILENT), [])
    assert.deepEqual(Object.entries(SILENT).filter(([, reason]) => !reason.trim()), [])
  })

  for (const undo of [false, true]) {
    it(`地点组收录条件迁移时${undo ? '撤销' : '保存'}也通知相册`, async () => {
      const r = await send('POST', () => {
        getDB().prepare('UPDATE photos SET latitude = 10, longitude = 10 WHERE id = ?').run(PHOTO)
        fillPlaces([{ photoIds: [PHOTO], place: null }])
        const gid = getDB().prepare('SELECT placeGroupId FROM photos WHERE id = ?').pluck().get(PHOTO)
        createAlbum({ name: '展览', filter: { placeGroupIds: [gid] } })
        return undo ? { url: '/api/places/fill/restore', body: { previous: fillPlaces([fill]).previous } }
          : { url: '/api/places/fill', body: { items: [fill] } }
      })
      assert.equal(r.status, 200)
      assert.deepEqual(r.types, ['albums-changed', 'photos-changed', 'suggestions-changed'])
    })
  }

  for (const [route, c] of Object.entries(CASES)) {
    it(route, async () => {
      const method = route.split(' ')[0]
      const ok = await send(method, c.ok)
      assert.ok(ok.status < 400 || ok.status === c.okStatus, `成功请求返回 ${ok.status} ${ok.text}`)
      assert.deepEqual(ok.types, [...c.sends].sort(), '成功后收到的通知不对')
      if (route === 'POST /api/picks' && process.platform === 'win32') {
        assert.deepEqual(JSON.parse(ok.text), { added: 1, existing: 0, problems: [] })
      }
      if (route.includes('/:id/split')) assert.deepEqual(events, [{ type: 'albums-changed' }])
      const bad = await send(method, c.bad)
      assert.ok(bad.status >= 400, `失败请求返回 ${bad.status} ${bad.text}`)
      assert.deepEqual(bad.types, [], '失败了不该通知')
    })
  }
})
