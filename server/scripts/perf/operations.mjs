import fs from 'node:fs'
import Database from 'better-sqlite3'
export async function prepare(data, bulk) {
  const db = new Database(data + '/app.sqlite3')
  const pluck = (sql, ...a) =>
    db
      .prepare(sql)
      .pluck()
      .all(...a)
  const libs = db.prepare('SELECT scanRoot root, COUNT(*) n FROM photos GROUP BY scanRoot ORDER BY n DESC').all()
  const big = libs[0].root,
    N = bulk ? 5000 : 2000
  const name = (id, ext) => id.replace(/[^\w-]/g, '_') + ext,
    inBig = pluck('SELECT id FROM photos WHERE scanRoot IS ?', big)
  for (const d of ['thumbs', 'mini-thumbs', 'previews']) fs.mkdirSync(`${data}/${d}`, { recursive: true })
  if (bulk)
    db.transaction(() => {
      const u = db.prepare('UPDATE photos SET thumbnailKey=?, miniThumbnailKey=?, miniThumbnailUrl=? WHERE id=?')
      for (const id of inBig) u.run(name(id, '-t.webp'), name(id, '-m.webp'), '/mini-thumbs/' + name(id, '-m.webp'), id)
    })()
  const b1 = Buffer.alloc(8192, 1),
    b2 = Buffer.alloc(2048, 1)
  if (bulk)
    for (let i = 0; i < inBig.length; i += 400)
      await Promise.all(
        inBig
          .slice(i, i + 400)
          .flatMap((id) => [
            fs.promises.writeFile(`${data}/thumbs/${name(id, '-t.webp')}`, b1),
            fs.promises.writeFile(`${data}/mini-thumbs/${name(id, '-m.webp')}`, b2),
          ]),
      )
  const ids = pluck('SELECT id FROM photos WHERE id NOT IN (SELECT photoId FROM trash) ORDER BY rowid LIMIT ?', N)
  const noGps = pluck(
    'SELECT id FROM photos WHERE geoLat IS NULL AND id NOT IN (SELECT photoId FROM trash) ORDER BY rowid DESC LIMIT ?',
    bulk ? N : 200,
  )
  const withGps = pluck('SELECT id FROM photos WHERE geoLat IS NOT NULL ORDER BY rowid LIMIT 5')
  const [lat, lng] = db.prepare('SELECT geoLat, geoLng FROM photos WHERE geoLat IS NOT NULL LIMIT 1').raw().get()
  const bigGroup = db
    .prepare(
      'SELECT placeGroupId g, COUNT(*) n, MIN(id) id FROM photos WHERE placeGroupId IS NOT NULL GROUP BY placeGroupId ORDER BY n DESC LIMIT 1',
    )
    .get()
  const years = pluck(
    'SELECT DISTINCT substr(dateTaken,1,4) y FROM photos WHERE dateTaken IS NOT NULL ORDER BY y DESC LIMIT 4',
  )
  db.close()
  return async function run(op) {
    if (!bulk) {
      await op(
        '找相似照片（全图库）',
        'POST',
        '/api/ai/find/query',
        { query: { kind: 'photo', photoId: withGps[1] } },
        3,
      )
      await op('年度画册列表', 'GET', `/api/photos/year-covers?years=${years.join(',')}`)
      await op('打开一本年度画册', 'GET', `/api/photos/year/${years[0]}`)
      await op('垃圾桶页', 'GET', '/api/trash')
      await op('选片夹页', 'GET', '/api/picks')
      await op('图库列表', 'GET', '/api/libraries')
      await op('地点组列表', 'GET', '/api/places/groups?names=1')
      await op('搜索文件名', 'POST', '/api/photos/filename-match', { text: 'IMG_0123' })
      await op('画廊按城市统计', 'POST', '/api/photos/stats', { by: 'city' })
      await op('画廊按相机统计', 'POST', '/api/photos/stats', { by: 'camera' })
      await op('新建相册：可选条件', 'POST', '/api/albums/facets', { filter: {} })
      await op('新建相册：预览一年', 'POST', '/api/albums/preview', {
        filter: { dateFrom: `${years[0]}-01-01`, dateTo: `${years[0]}-12-31` },
      })
      await op('人物操作历史', 'GET', '/api/people/history')
      await op('常驻地设置', 'GET', '/api/config/residence')
      const album = await op(
        '新建一本相册',
        'POST',
        '/api/albums',
        { name: '测试相册', filter: { dateFrom: `${years[0]}-01-01`, dateTo: `${years[0]}-12-31` } },
        1,
      )
      await op('给 1 张打星', 'PUT', '/api/photos/ratings', { groups: [{ rating: 5, ids: ids.slice(0, 1) }] }, 1)
      await op('给 2000 张打星', 'PUT', '/api/photos/ratings', { groups: [{ rating: 4, ids }] }, 1)
      await op('给 2000 张加标签', 'PUT', '/api/photos/tags', { ids, tag: '测试', on: true }, 1)
      await op('放进垃圾桶 1 张', 'POST', '/api/trash', { ids: ids.slice(0, 1) }, 1)
      await op('放进垃圾桶 500 张', 'POST', '/api/trash', { ids: ids.slice(100, 600) }, 1)
      await op('从垃圾桶恢复 500 张', 'POST', '/api/trash/restore', { ids: ids.slice(100, 600) }, 1)
      await op('改 1 张的地名', 'PUT', `/api/photos/${withGps[0]}/place`, { scope: 'photo', name: '测试地名' }, 1)
      await op(
        '给 200 张填地点',
        'POST',
        '/api/places/fill',
        { items: [{ photoIds: noGps, place: { lat, lng, name: '测试地点' } }] },
        1,
      )
      await op('添加常用地点', 'POST', '/api/places/favorites', { name: '测试常用地点', lat, lng }, 1)
      await op('修改成片文件夹', 'PUT', '/api/config/edited-folders', { folders: ['Edited', '成片'] }, 1)
      if (album?.id) await op('删除相册', 'DELETE', `/api/albums/${album.id}`, undefined, 1)
      return
    }
    const batch = op
    op = (label, method, url, body, delay = 300) => batch(label, method, url, body, 1, delay)
    // 一次处理几千张
    await op(`给 ${N} 张打星`, 'PUT', '/api/photos/ratings', { groups: [{ rating: 3, ids }] })
    await op(`给 ${N} 张加标签`, 'PUT', '/api/photos/tags', { ids, tag: '测试', on: true })
    const album = await op('新建空相册', 'POST', '/api/albums', { name: '测试相册' })
    if (album?.id) {
      await op(`加入相册 ${N} 张`, 'POST', `/api/albums/${album.id}/photos`, { ids })
      await op(`加入相册前预览 ${N} 张`, 'POST', `/api/albums/${album.id}/preview`, { ids })
      await op(`查 ${N} 张在哪些相册`, 'POST', '/api/albums/membership', { ids })
      const split = await op(`移动到另一本相册 ${N} 张`, 'POST', `/api/albums/${album.id}/split`, {
        ids,
        action: 'move',
        to: { name: '测试相册二' },
      })
      if (split?.undo) await op(`撤销移动 ${N} 张`, 'POST', `/api/albums/${album.id}/split/undo`, split.undo)
      await op(`移出相册 ${N} 张`, 'POST', `/api/albums/${album.id}/photos/remove`, { ids })
      await op(`恢复自动 ${N} 张`, 'POST', `/api/albums/${album.id}/photos/reset`, { ids })
    }
    await op(`给 ${noGps.length} 张填地点`, 'POST', '/api/places/fill', {
      items: [{ photoIds: noGps, place: { lat, lng, name: '测试地点' } }],
    })
    await op(`清除 ${noGps.length} 张的地点`, 'POST', '/api/places/fill', { items: [{ photoIds: noGps, place: null }] })
    await op(`整组改地名 ${bigGroup.n} 张`, 'PUT', `/api/photos/${bigGroup.id}/place`, {
      scope: 'group',
      name: '测试地名',
    })
    const fav = await op('添加常用地点', 'POST', '/api/places/favorites', { name: '测试常用地点', lat, lng })
    const favId = fav?.favorite?.id ?? fav?.id
    if (favId) {
      await op('修改常用地点', 'PATCH', `/api/places/favorites/${favId}`, { name: '测试常用地点二', lat, lng })
      await op('删除常用地点', 'DELETE', `/api/places/favorites/${favId}`)
    }
    await op(`放进垃圾桶 ${N} 张`, 'POST', '/api/trash', { ids })
    await op(`改垃圾桶里 ${N} 张要删的文件`, 'PUT', '/api/trash/files', { ids, files: 'jpg' })
    await op(`从垃圾桶恢复 ${N} 张`, 'POST', '/api/trash/restore', { ids })
    await op('全部照片的编号', 'POST', '/api/photos/query', { filter: {}, idsOnly: true })
    await op('常驻地', 'PUT', '/api/config/residence', { cities: ['测试城市'] })
    await op('常驻地恢复自动', 'PUT', '/api/config/residence', { cities: null })
    // 识别
    const all = libs.map((l) => l.root)
    for (const task of ['clip', 'facial-recognition', 'ocr']) {
      await op(`关闭识别 ${task}`, 'PUT', '/api/ai/switch', { task, roots: all, enabled: false })
      await op(`开启识别 ${task}`, 'PUT', '/api/ai/switch', { task, roots: all, enabled: true })
    }
    await op('暂停识别', 'PUT', '/api/ai/paused', { paused: true })
    // 人物
    const people = await op('人物列表', 'GET', '/api/people')
    const top = (people ?? []).filter?.((p) => p.name !== undefined)?.sort((a, b) => b.photoCount - a.photoCount)[0]
    if (top) {
      const d = await op('人物详情', 'GET', `/api/people/${top.id}`)
      const refs = (d?.faces ?? d?.items ?? []).map?.((f) => f.ref).filter(Boolean) ?? []
      if (refs.length)
        await op(`移动 ${Math.min(refs.length, 2000)} 张脸到新人物`, 'POST', '/api/people/assign', {
          refs: refs.slice(0, 2000),
          to: { name: '测试人物' },
        })
      await op('查看人物操作历史', 'GET', '/api/people/history')
    }
    // 图库设置与缓存
    await op('文件夹树', 'GET', '/api/libraries/folders')
    await op('重新统计占用空间', 'POST', '/api/libraries/storage/refresh', {}, 1500)
    await op(
      `补齐缩略图（大图库 ${libs[0].n} 张，都已有）`,
      'POST',
      '/api/thumbs/backfill',
      { root: big, mode: 'fill' },
      2500,
    )
    await op('补齐迷你缩略图（都已有）', 'POST', '/api/mini-thumbs/backfill', { root: big, mode: 'fill' }, 2500)
    await op('高像素预览改成查看时生成', 'PUT', '/api/libraries/preview-mode', { root: big, mode: 'on-demand' }, 1500)
    await op('高像素预览改成不生成', 'PUT', '/api/libraries/preview-mode', { root: big, mode: 'off' }, 1500)
    await op(
      '停用迷你缩略图',
      'PUT',
      '/api/libraries/feature-state',
      { root: big, feature: 'mini-thumb', disabled: true },
      1500,
    )
    await op('清除高像素预览', 'DELETE', '/api/previews', { root: big }, 1500)
    await op('清除 HEIC 转换图', 'DELETE', '/api/heic', { root: big }, 1500)
    await op('清除占位图', 'DELETE', '/api/thumbhash', { root: big }, 1500)
    await op('清除迷你缩略图', 'DELETE', '/api/mini-thumbs', { root: big }, 1500)
    await op('清空自动地名', 'POST', '/api/libraries/geocode/clear-auto', { root: big }, 800)
    await op('估算地名额度', 'POST', '/api/libraries/geocode/estimate', { root: big, mode: 'refresh' })
    // 清除识别结果和整理
    await op('清除搜图结果（大图库）', 'POST', '/api/ai/clear', { task: 'clip', roots: [big], confirm: true }, 1000)
    await op('清除文字结果（大图库）', 'POST', '/api/ai/clear', { task: 'ocr', roots: [big], confirm: true }, 1000)
    await op(
      '清除人脸结果（大图库）',
      'POST',
      '/api/ai/clear',
      { task: 'facial-recognition', roots: [big], confirm: true },
      1000,
    )
    await op('移除大图库', 'DELETE', '/api/libraries', { root: big })
  }
}
