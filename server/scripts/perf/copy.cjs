const fs = require('node:fs'),
  Database = require('better-sqlite3')
exports.copy = function (src, dst) {
  const { pickStamp } = require('../../src/services/pickWindows.ts')
  for (let k of ['app.sqlite3', 'real', 'A', 'B', 'C', 'thumbs', 'mini-thumbs'])
    fs.cpSync(src + '/' + k, dst + '/' + k, { recursive: true, preserveTimestamps: true })
  fs.mkdirSync(dst + '/picks')
  const db = new Database(dst + '/app.sqlite3', { fileMustExist: true })
  try {
    // 只认生成器的四个目录和固定文件名，复制后的路径检查通过才碰照片文件。
    const rows = db.prepare('SELECT scanRoot,storageKey,rawKey FROM photos').all()
    if (
      rows.length !== 52800 ||
      rows.some(
        ({ scanRoot, storageKey, rawKey }) =>
          !['real', 'A', 'B', 'C'].some((name) => scanRoot === src + '/' + name) ||
          !storageKey.startsWith(scanRoot + '/') ||
          !/^IMG_\d{6}\.jpg$/.test(storageKey.slice(scanRoot.length + 1)) ||
          (rawKey !== null && rawKey !== storageKey.replace('.jpg', '.ARW')),
      )
    )
      throw Error('不是合成图库')
    db.transaction(() => {
      for (let [t, cols] of Object.entries({
        photos: ['storageKey', 'rawKey', 'scanRoot'],
        compare_runs: ['data'],
        settings: ['value'],
        pick_links: ['source', 'target', 'folder'],
      }))
        db.prepare('update ' + t + ' set ' + cols.map((c) => c + '=replace(' + c + ',@src,@dst)').join(',')).run({
          src,
          dst,
        })
      db.prepare('update photos set originalUrl=replace(originalUrl,?,?)').run(
        encodeURIComponent(src),
        encodeURIComponent(dst),
      )
      for (let { id, storageKey } of db
        .prepare('select id,storageKey from photos where scanRoot=?')
        .all(dst + '/real')) {
        const stamp = pickStamp(fs.statSync(storageKey, { bigint: true }))
        db.prepare('update pick_sources set mainStamp=? where photoId=?').run(stamp, id)
        for (let { target } of db.prepare('select target from pick_links where source=?').all(storageKey)) {
          if (target !== dst + '/picks/' + require('node:path').basename(storageKey)) throw Error('选片路径无效')
          fs.linkSync(storageKey, target)
          db.prepare('update pick_links set identity=? where source=?').run(
            stamp.split(':').slice(0, 2).join(':'),
            storageKey,
          )
        }
      }
    })()
  } finally {
    db.close()
  }
}
