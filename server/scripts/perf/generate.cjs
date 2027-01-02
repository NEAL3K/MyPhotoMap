// 生成 52,800 张照片的记录。只有第一库的 320 张有合成 JPEG，识别与比较使用模拟结果。
const fs = require('node:fs'),
  crypto = require('node:crypto'),
  sharp = require('sharp')
exports.generate = async function (dir, published) {
  const J = JSON.stringify
  const { prepareDB, getDB, setSetting } = require('../../src/db.ts'),
    { modelKey } = require('../../src/services/ai/client.ts'),
    { fingerprint } = require('../../src/services/ai/schema.ts'),
    { previewModel, rules, ruleKey, previewKey } = require('../../src/services/scenes/rules.ts'),
    { pictureSource } = require('../../src/services/comparePictures.ts'),
    { pickStamp } = require('../../src/services/pickWindows.ts')
  fs.mkdirSync(dir, { recursive: true })
  prepareDB()
  const db = getDB()
  if (db.prepare('select 1 from photos limit 1').get()) throw Error('nonempty')
  // 先在临时目录落盘，数据库只记录发布后的路径。
  const names = ['real', 'A', 'B', 'C']
  const roots = names.map((x) => published + '/' + x)
  const folder = published + '/picks'
  for (const name of [...names, 'picks', 'thumbs', 'mini-thumbs']) fs.mkdirSync(dir + '/' + name)
  const imgs = []
  for (let i = 0; i < 32; i++) {
    let img = sharp({
      create: {
        width: i % 2 ? 480 : 720,
        height: i % 2 ? 720 : 480,
        channels: 3,
        background: { r: i * 7, g: 120, b: 240 - i * 6 },
      },
    }).composite([
      {
        input: Buffer.from(
          '<svg width="320" height="240"><circle cx="140" cy="120" r="' + (50 + i) + '" fill="gold"/></svg>',
        ),
      },
    ])
    let buf = await img.jpeg().toBuffer()
    imgs.push(buf)
    for (const [base, w] of [
      ['thumbs', 240],
      ['mini-thumbs', 64],
    ])
      await sharp(buf)
        .resize(w)
        .jpeg()
        .toFile(dir + '/' + base + '/' + i + '.jpg')
  }
  const crop = await sharp(imgs[0]).resize(48).jpeg().toBuffer(),
    now = '2026-09-01T00:00:00.000Z',
    stm = new Map()
  function put(table, row) {
    let k = table + Object.keys(row)
    if (!stm.has(k))
      stm.set(
        k,
        db.prepare(
          'insert or replace into ' +
            table +
            '(' +
            Object.keys(row) +
            ') values (' +
            Object.keys(row).map((x) => '@' + x) +
            ')',
        ),
      )
    stm.get(k).run(row)
  }
  db.transaction(() => {
    db.pragma('defer_foreign_keys=ON')
    setSetting('cacheNaming', 'id-v1')
    setSetting('aiPaused', '1')
    setSetting('pickFolder', folder)
    let models = {}
    for (let task of ['clip', 'ocr', 'facial-recognition']) {
      let m =
        task === 'clip'
          ? previewModel
          : { ...previewModel, task, modelName: 'fixture-' + task, dimension: task === 'ocr' ? null : 512 }
      models[task] = modelKey(m)
      put('ai_features', { task, model: J(m), active: J(m) })
    }
    const face = models['facial-recognition']
    setSetting('faceModel', face)
    for (let i = 1; i <= 400; i++) put('people', { id: i, name: '人物' + i, rootId: i, createdAt: now })
    for (let i = 1; i <= 200; i++)
      put('place_groups', {
        id: i,
        lat: 20 + i / 100,
        lng: 110 + i / 100,
        anchorLat: 20 + i / 100,
        anchorLng: 110 + i / 100,
        country: '中国',
        city: '测试城' + (i % 12),
        autoName: '公园' + i,
        geocodedAt: now,
      })
    const sizes = [12, 90, 500, 2500, 13000, 33000]
    sizes.forEach((n, i) => put('albums', { id: i + 1, name: '相册' + n, createdAt: now, updatedAt: now }))
    const model = pictureSource().key,
      checked = [],
      files = {},
      exact = [],
      similar = [],
      vectors = {},
      ids = []
    for (let i = 0; i < 52800; i++) {
      let scanRoot = roots[i < 320 ? 0 : 1 + (i % 3)],
        title = 'IMG_' + String(i).padStart(6, '0') + '.jpg',
        storageKey = scanRoot + '/' + title,
        id = crypto.createHash('sha1').update(storageKey).digest('hex'),
        fileSize = 4000000 + i,
        lastModified = now
      if (i < 320) {
        const file = dir + '/real/' + title
        fs.writeFileSync(file, imgs[i % 32])
        let st = fs.statSync(file)
        fileSize = st.size
        lastModified = st.mtime.toISOString()
        let mainStamp = pickStamp(fs.statSync(file, { bigint: true }))
        put('pick_sources', { photoId: id, mainStamp })
        if (i < 24) {
          let target = folder + '/' + title
          fs.linkSync(file, dir + '/picks/' + title)
          put('pick_links', {
            source: storageKey,
            target,
            identity: mainStamp.split(':').slice(0, 2).join(':'),
            managed: 1,
            folder,
          })
        }
      }
      let g = i % 4 < 2 ? 1 + (Math.floor(i / 4) % 200) : null,
        w = i % 2 ? 480 : 720,
        h = 1200 - w,
        t = (i % 32) + '.jpg',
        b = i % 100 < 5,
        dt = new Date(Date.UTC(2026, 6, 1) - Math.floor(i / 20) * 86400000 + (i % 20) * 1000).toISOString()
      put('photos', {
        id,
        title,
        storageKey,
        scanRoot,
        fileSize,
        lastModified,
        width: w,
        height: h,
        aspectRatio: w / h,
        dateTaken: dt.slice(0, -1),
        mimeType: 'image/jpeg',
        originalUrl: '/local-image/' + encodeURIComponent(storageKey),
        thumbnailKey: t,
        thumbnailUrl: '/thumb/' + t,
        miniThumbnailKey: t,
        miniThumbnailUrl: '/mini-thumb/' + t,
        exif:
          i % 11
            ? J({
                Model: ['Alpha', 'Beta', 'Gamma', 'Delta'][i % 4],
                LensModel: 'Lens ' + (i % 7),
                FocalLength: [24, 35, 50, 85, 135][i % 5],
                Orientation: i % 2 ? 6 : 1,
                ISO: 100 + (i % 8) * 100,
              })
            : null,
        latitude: g ? 20 + g / 100 : null,
        longitude: g ? 110 + g / 100 : null,
        placeGroupId: g,
        city: g ? '测试城' + (g % 12) : null,
        country: g ? '中国' : null,
        locationName: g ? '公园' + g : null,
        portfolioPick: i % 9 ? null : 1,
        rating: i % 6,
        userTags: J(['主题' + (i % 18)]),
        seqKind: b ? 'burst' : null,
        seqIndex: b ? i % 100 : null,
        seqGroupId: b ? 'burst' + Math.floor(i / 100) : null,
        rawKey: i >= 320 && i % 10 === 0 ? storageKey.replace('.jpg', '.ARW') : null,
        timePending: 0,
      })
      if (i < 42000) {
        let v = new Float32Array(512)
        v[i % 400] = 1
        put('faces', {
          photoId: id,
          model: face,
          x: 0.1,
          y: 0.2,
          w: 0.25,
          h: 0.25,
          score: 0.98,
          personId: 1 + (i % 400),
          embedding: Buffer.from(v.buffer),
          crop,
        })
      }
      sizes.forEach((n, k) => {
        if (i < n) put('album_photos', { albumId: k + 1, photoId: id, mode: 1, addedAt: now })
      })
      if (i >= 52400) {
        put('trash', { photoId: id, addedAt: now })
        continue
      }
      let version = J([storageKey, fileSize, lastModified]),
        digest = 'd' + Math.floor(i / (i < 2000 ? 2 : 1))
      files[id] = { version, digest, aliases: [] }
      checked.push({ root: scanRoot, id, path: storageKey, version, digest })
      vectors[id] = 'v'
      ids.push(id)
      if (i % 2 && i < 6000) (i < 2000 ? exact : similar).push([ids[i - 1], id])
    }
    db.prepare(
      'insert into face_scans(photoId,model,fingerprint,width,height,scannedAt) select id,?,' +
        fingerprint('p') +
        ',width,height,? from photos p',
    ).run(face, now)
    const v = new Float32Array(768)
    for (let { id, fp, n } of db.prepare('select id,' + fingerprint('p') + ' fp,rowid n from photos p').all()) {
      v.fill(0)
      v[n % 768] = 1
      for (let task of ['clip', 'ocr'])
        put('ai_results', {
          task,
          model: models[task],
          photoId: id,
          fingerprint: fp,
          payload:
            task === 'clip'
              ? Buffer.from(v.buffer)
              : Buffer.from(
                  J({
                    text: ['测试公园 ' + n, '旅行 ' + (n % 20)],
                    box: [0, 0, 1, 0, 1, 1, 0, 1],
                    boxScore: [0.99],
                    textScore: [0.96],
                  }),
                ),
          device: 'cuda',
        })
    }
    rules.forEach((r, i) => {
      let version = ruleKey(r, 'cuda')
      put('scene_rules', { version, model: previewKey, device: 'cuda', prompts: J(r.prompts), threshold: r.threshold })
      db.prepare(
        "insert into scene_scores select id,?,?,case when rowid%?=? then .95 else .1 end,'[]' from photos",
      ).run(r.id, version, rules.length, i)
    })
    put('compare_runs', { mode: 'library-index-v1', data: J({ checked, exact, vectors, graph: { model, nodes: {} } }) })
    put('compare_runs', {
      mode: 'library-v1',
      data: J({ at: now, files, exact, similar, unchecked: [], model, total: 52400, checked: 52400, analysed: 52400 }),
    })
  })()
  db.close()
  console.log('已生成 52,800 张照片的合成图库')
}
