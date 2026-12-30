import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, before, describe, it } from 'node:test'
import express from 'express'
import { useTempHome } from './helpers'
import type { AiModel } from '../src/services/ai/contracts'
import { decodeFilterQuery, encodeFilterQuery } from '../../web/src/utils/galleryFilterUrl'
import { filterConditions } from '../../web/src/utils/galleryConditions'
import { filterSignature, removeCondition } from '../../web/src/utils/filterSummary'
import { computeZeroAdvice, removeStaleValues } from '../../web/src/utils/galleryZeroAdvice'

const home = useTempHome()
// 没有连接识别服务：不设地址和令牌，也不读本机装好的那一份
process.env.PHOTOMAP_DATA_DIR = process.env.PHOTOMAP_HOME = process.env.PHOTOMAP_AI_HOME = home.dir
delete process.env.PHOTOMAP_AI_TOKEN
delete process.env.PHOTOMAP_AI_URL

const { prepareDB, getDB, currentDatabaseId } = await import('../src/db')
const { queryPhotoIds } = await import('../src/services/photoQuery')
const { validateFilter } = await import('../src/services/photoFilter')
const { computeAlbumFacets } = await import('../src/services/albumFacets')
const { createAlbum, addPhotos, getAlbum } = await import('../src/services/albums')
const { aiLibrary } = await import('../src/services/ai')
const { photo, saveJob, writeResult } = await import('../src/services/ai/store')
const { getToken } = await import('../src/services/runtime')
const { photosRouter } = await import('../src/routes/photos')

const ids = (f: unknown) => queryPhotoIds(validateFilter(f)).ids.sort()
const found = (text: string) => ids({ pathNames: [text] })

before(() => {
  prepareDB()
  const ins = getDB().prepare('INSERT INTO photos (id, scanRoot, storageKey, rawKey, dateTaken) VALUES (?, ?, ?, ?, ?)')
  const add = (id: string, root: string | null, key: string, raw: string | null = null) => ins.run(id, root, key, raw, '2025-01-01T03:00:00.000')
  add('pair', 'C:/Users/me/照片库', 'C:/Users/me/照片库/2025/海边 日落/DSC01.JPG', 'C:/Users/me/照片库/2025/海边 日落/DSC01.ARW')
  add('raw', 'C:/Users/me/照片库', 'c:/users/me/照片库/2025/DSC02.ARW')
  add('top', 'C:/Users/me/照片库', 'C:/Users/me/照片库/海边.jpg')
  add('old', null, 'C:/Users/me/旧照片/IMG_1.jpg')
  add('disk', 'E:/', 'E:/旅行/IMG_2.jpg')
  add('nas', '//nas/share/Photos', '//nas/share/Photos/Trip/IMG_3.jpg')
  add('unix', '/home/me/Pics', '/home/me/Pics/Trip/IMG_4.jpg')
})
after(() => home.cleanup())

describe('按文件名和文件夹找照片', () => {
  it('JPG 和同名 RAW 的文件名都查，不分大小写', () => {
    assert.deepEqual(found('dsc'), ['pair', 'raw'])
    assert.deepEqual(found('.arw'), ['pair', 'raw'])
    assert.deepEqual(found('dsc01.jpg'), ['pair'])
  })

  it('文件夹从图库自己的那一层算起，往下每一层都算；图库外面的上级路径不算', () => {
    assert.deepEqual(found('照片库'), ['pair', 'raw', 'top'])
    assert.deepEqual(found('2025'), ['pair', 'raw'])
    assert.deepEqual(found('海边'), ['pair', 'top'])
    assert.deepEqual(found('trip'), ['nas', 'unix'])
    assert.deepEqual(found('旅行'), ['disk'])
    for (const outside of ['Users', 'me', 'nas', 'share', 'home', 'C:', 'E:']) assert.deepEqual(found(outside), [], outside)
  })

  it('没有记录图库的旧照片只看直接所在的文件夹', () => {
    assert.deepEqual(found('旧照片'), ['old'])
  })

  it('几个字要在同一个名字里，% _ 和斜杠不是通配', () => {
    assert.deepEqual(found('海边 日'), ['pair'])
    for (const text of ['2025/海边', '日落\\', '%']) assert.deepEqual(found(text), [], text)
    assert.deepEqual(found('G_'), ['disk', 'nas', 'old', 'unix'])
  })

  it('已经存下来的 fileNames 条件仍只看文件名', () => {
    assert.deepEqual(ids({ fileNames: ['海边'] }), ['top'])
    const saved = createAlbum({ name: '文件名', filter: { fileNames: ['海边'] } })
    assert.equal(saved.photoCount, 1)
    const wider = createAlbum({ name: '文件名和文件夹', filter: { pathNames: ['海边'] } })
    assert.equal(wider.photoCount, 2)
    assert.deepEqual(getAlbum(wider.id).filter, { pathNames: ['海边'] })
  })

  it('网址往返、条件标签、分面和放宽建议都认得', () => {
    const f = { fileNames: ['DSC'], pathNames: ['海边', 'a/b?&'] }
    assert.equal(filterSignature(decodeFilterQuery(encodeFilterQuery(f))), filterSignature(f))
    assert.deepEqual(decodeFilterQuery({ file: 'x' }), { fileNames: ['x'] })
    assert.deepEqual(filterConditions(f, null).map((c) => c.label), ['文件名含 DSC', '文件名或文件夹含 海边', '文件名或文件夹含 a/b?&'])
    assert.deepEqual(removeCondition(f, 'path', '海边'), { fileNames: ['DSC'], pathNames: ['a/b?&'] })

    assert.equal(computeAlbumFacets({ pathNames: ['海边'] }).total, 2)
    // 同一个字既是文件名条件又是这一项时，去掉哪一项分得清
    const clash = { fileNames: ['dsc'], pathNames: ['旅行'] }
    const facets = computeAlbumFacets(clash)
    assert.deepEqual(facets.zeroHints.map((h) => [h.dim, h.value, h.count]), [['path', '旅行', 2], ['name', 'dsc', 1]])
    const advice = computeZeroAdvice(clash, facets as any)
    assert.ok(advice.kind === 'one')
    for (const i of advice.items) assert.equal(ids(removeCondition(clash, i.dim, i.value)).length, i.count)

    const gone = { fileNames: ['dsc'], pathNames: ['没有这个'] }
    const stale = computeAlbumFacets(gone).staleValues
    assert.deepEqual(stale.map((s) => [s.field, s.value]), [['pathNames', '没有这个']])
    assert.deepEqual(removeStaleValues(gone, stale as any), { fileNames: ['dsc'] })
  })
})

describe('综合搜索', () => {
  const app = express().use(express.json()).use('/api/photos', photosRouter)
  const server = app.listen(0, '127.0.0.1')
  after(() => { server.closeAllConnections(); server.close() })
  async function search(query: unknown, code = 200, token = getToken(), databaseId: string | undefined = currentDatabaseId()) {
    if (!server.listening) await once(server, 'listening')
    const { port } = server.address() as { port: number }
    const res = await fetch(`http://127.0.0.1:${port}/api/photos/search`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-PhotoMap-Token': token }, body: JSON.stringify({ query, databaseId }),
    })
    assert.equal(res.status, code)
    return res.json()
  }

  it('没有连接识别服务、从来没有开启过时照常找文件名和文件夹', async () => {
    assert.equal(aiLibrary.status().configured, false)
    const { names, texts } = await search('海边')
    assert.deepEqual([names.sort(), texts], [['pair', 'top'], []])
    assert.deepEqual(await search('没有这个'), { names: [], texts: [] })
    await search(' ', 400)
    await search('海边', 401, 'wrong')
    await search('海边', 409, getToken(), 'another')
  })

  it('以前识别过的字，关闭识别、断开服务后仍然能找到，两段各算各的', async () => {
    const model: AiModel = { task: 'ocr', modelName: 'test', normalization: 'none', revision: '1', preprocessing: 'v1', dimension: null, device: 'cpu', ready: true }
    const album = createAlbum({ name: '识别范围' }).id
    addPhotos(album, { ids: ['pair', 'old'] })
    saveJob({ task: 'ocr', mode: 'off', model, activeModel: model, scopes: [{ kind: 'album', albumId: album }], paused: false, error: null })
    for (const id of ['pair', 'old']) {
      writeResult(model, photo(id)!, Buffer.from(JSON.stringify({ text: ['海边茶館'], box: [0, 0, 1, 0, 1, 1, 0, 1], textScore: [1], boxScore: [1] })), null)
    }
    const { names, texts } = await search('海边')
    assert.deepEqual([names.sort(), texts.sort()], [['pair', 'top'], ['old', 'pair']])
    assert.deepEqual((await search('茶馆')).texts.sort(), ['old', 'pair'])
  })
})
