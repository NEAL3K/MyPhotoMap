import { setImmediate } from 'node:timers/promises'
import { getDB } from '../../db'

const preparing = new WeakMap<ReturnType<typeof getDB>, Map<string, Promise<void>>>()

/** 按 ai_root_list 跳到下一个图库，冷启动也不逐行读完整索引。 */
export function rootListSql(root: string) {
  return `WITH RECURSIVE roots(library) AS (
    SELECT min(${root}) FROM photos p
    UNION ALL
    SELECT (SELECT min(${root}) FROM photos p WHERE ${root}>roots.library) FROM roots WHERE library IS NOT NULL
  )
  SELECT library FROM roots WHERE library IS NOT NULL`
}

/**
 * 每种统计只存每个模型、图库的一行。临时表和触发器随连接销毁，写入失败或回滚时
 * 计数也一起回滚。增删照片、进出垃圾桶和普通识别只修正本张的贡献。
 */
export function progressCounts<T extends { root: string }>(
  table: 'ai_results' | 'face_scans', task: string, model: string | null, retry: string | null,
  root: string, metrics: (photo: string) => Record<string, string>,
  selection: (kind: string, version: string, staging: string) => string,
) {
  const db = getDB()
  const cache = 'progress_' + table
  const from = selection('kind', 'version', 'staging')
  const fields = metrics('p')
  const names = Object.keys(fields).join(',')
  const add = Object.entries(fields).map(([name, sql]) => `${cache}.${name} + (${sql})`)
  if (!db.prepare('SELECT 1 FROM sqlite_temp_master WHERE name=?').get(cache)) {
    db.exec(`CREATE TEMP TABLE ${cache}(kind,version,staging,root,cursor,${names}, UNIQUE(kind,version,root))`)
    for (const source of ['photos', 'trash', table]) {
      for (const event of ['INSERT', 'DELETE', 'UPDATE']) {
        const update = event === 'UPDATE' && source === 'photos'
          ? ' OF id,scanRoot,storageKey,rawNoPreview' : ''
        const trigger = `${cache}_${source}_${event}`
        if (source === 'photos' && event === 'INSERT') {
          // 扫描已有图库时只补入游标前的新照片，游标后的由后续分段统计。新图库仍按需重建。
          db.exec(`CREATE TEMP TRIGGER ${trigger} AFTER INSERT ON photos BEGIN
            DELETE FROM ${cache} WHERE NOT EXISTS (SELECT 1 FROM ${cache} WHERE root=COALESCE(NEW.scanRoot,''));
            UPDATE ${cache} SET (${names})=(SELECT ${add} ${from} AND p.id=NEW.id)
              WHERE root=COALESCE(NEW.scanRoot,'') AND (cursor IS NULL OR NEW.id < cursor);
          END`)
          continue
        }
        if ((source === 'photos' && event === 'DELETE') || source === 'trash') {
          if (event === 'UPDATE') {
            db.exec(`CREATE TEMP TRIGGER ${trigger} AFTER UPDATE OF photoId ON trash
              WHEN OLD.photoId IS NOT NEW.photoId BEGIN DELETE FROM ${cache}; END`)
            continue
          }
          // 删除照片或放进垃圾桶前仍能按原条件扣除；恢复后才重新符合条件。
          const restore = source === 'trash' && event === 'DELETE'
          const id = source === 'photos' ? 'OLD.id' : restore ? 'OLD.photoId' : 'NEW.photoId'
          const delta = Object.entries(fields).map(([name, sql]) => `${cache}.${name} ${restore ? '+' : '-'} (${sql})`)
          db.exec(`CREATE TEMP TRIGGER ${trigger} ${restore ? 'AFTER' : 'BEFORE'} ${event} ON ${source} BEGIN
            UPDATE ${cache} SET (${names})=(SELECT ${delta} ${from} AND p.id=${id})
            WHERE (cursor IS NULL OR ${id}<cursor) AND root=(SELECT ${root} FROM photos p WHERE p.id=${id});
          END`)
          continue
        }
        if (source !== table) {
          const changed = update ? `WHEN OLD.id IS NOT NEW.id OR OLD.scanRoot IS NOT NEW.scanRoot
            OR (OLD.storageKey IS NULL) != (NEW.storageKey IS NULL) OR (OLD.rawNoPreview IS 1) != (NEW.rawNoPreview IS 1)` : ''
          db.exec(`CREATE TEMP TRIGGER ${trigger} AFTER ${event}${update} ON ${source} ${changed}
            BEGIN DELETE FROM ${cache}; END`)
          continue
        }
        // INSERT OR REPLACE 不一定触发 DELETE。写前扣掉旧值，写后加上新值；
        // 普通删除后也要加回待识别数。两次都沿用全量统计的条件。
        const row = event === 'DELETE' ? 'OLD' : 'NEW'
        const matches = (row: string) => table === 'ai_results' ? `kind=${row}.task AND version=${row}.model`
          : `(version=${row}.model OR staging=${row}.model)`
        // 发布暂存结果时模型会改变，后续分组单独更新 needsGrouping 不影响进度。
        const match = event === 'UPDATE' ? `${matches('OLD')} OR ${matches('NEW')}` : matches(row)
        const columns = event !== 'UPDATE' ? '' : table === 'face_scans' ? ' OF model,error,fingerprint' : ' OF task,model,error'
        for (const when of ['BEFORE', 'AFTER']) {
          const sign = when === 'BEFORE' ? '-' : '+'
          const delta = Object.entries(fields).map(([name, sql]) => `${cache}.${name} ${sign} (${sql})`)
          db.exec(`CREATE TEMP TRIGGER ${trigger}_${when} ${when} ${event}${columns} ON ${source} BEGIN
            UPDATE ${cache} SET (${names})=(SELECT ${delta} ${from} AND p.id=${row}.photoId)
            WHERE (${match}) AND (cursor IS NULL OR ${row}.photoId < cursor) AND root=(SELECT ${root} FROM photos p WHERE p.id=${row}.photoId);
          END`)
        }
      }
    }
    db.exec(`CREATE TEMP TRIGGER ${cache}_move AFTER UPDATE OF photoId ON ${table} BEGIN DELETE FROM ${cache}; END`)
    // ai_version 会删除过期的识别记录。人物还要核对指纹，在 face_version
    // 删除旧记录前先按新画面修正本张的贡献，随后 DELETE 也按同一画面扣减。
    if (table === 'face_scans') {
      const next = metrics('NEW')
      const adjusted = Object.entries(fields).map(([name, sql]) => `${cache}.${name} - (${sql}) + (${next[name]})`)
      db.exec(`CREATE TEMP TRIGGER progress_face_version BEFORE UPDATE OF
        fileSize,lastModified,mimeType,width,height,exif,thumbnailUrl ON photos
        WHEN EXISTS (SELECT 1 FROM face_scans WHERE photoId=OLD.id) BEGIN
          UPDATE ${cache} SET (${names})=(SELECT ${adjusted} ${from} AND p.id=OLD.id)
          WHERE (cursor IS NULL OR OLD.id < cursor) AND root=COALESCE(OLD.scanRoot,'');
        END`)
    }
  }

  // cursor 是本图库第一张尚未计入的照片。多个请求共用游标，每段都在同一轮
  // 事件循环内读完并推进，段间的结果变更只修正已经计入的部分。
  function* pages() {
    const key = 'kind=? AND version IS ?'
    const pending = db.prepare(`SELECT root,cursor FROM ${cache} WHERE ${key} AND cursor IS NOT NULL LIMIT 1`)
    const exists = db.prepare(`SELECT 1 FROM ${cache} WHERE ${key} LIMIT 1`)
    if (exists.get(task, model) && !pending.get(task, model)) return
    const init = db.prepare(`INSERT INTO ${cache} SELECT ?,?,?,library,'',${Object.keys(fields).map(() => 0)}
      FROM (${rootListSql(root)})`)
    const boundary = db.prepare(`SELECT p.id FROM photos p WHERE ${root}=? AND p.id>=? ORDER BY p.id LIMIT 1 OFFSET ?`).pluck()
    const page = (end: string) => db.prepare(`UPDATE ${cache} SET cursor=@end,
      (${names})=(SELECT ${add} ${from} AND ${root}=@root AND p.id>=@start ${end})
      WHERE kind=@task AND version IS @model AND root=@root`)
    const part = page('AND p.id<@end'), last = page('')
    // 首批保守取数。慢盘缩短下一批，预留前台请求时间。
    let starts = 0
    let size = 16
    while (db.open) {
      if (!exists.get(task, model)) {
        // 连续迁移图库等操作会反复清空游标。限制同一项重启次数。
        if (++starts > 3) { finish(); return }
        if (!init.run(task, model, retry).changes) return
      }
      const row = pending.get(task, model) as { root: string; cursor: string } | undefined
      if (!row) return
      const start = performance.now()
      const end = boundary.get(row.root, row.cursor, size) as string | undefined
      const query = end === undefined ? last : part
      query.run({ task, model, root: row.root, start: row.cursor, end: end ?? null })
      const elapsed = performance.now() - start
      if (elapsed > 15) size = Math.max(1, Math.floor(size / 2))
      else if (elapsed < 5) size = Math.min(32, size * 2)
      yield
    }
  }
  const key = JSON.stringify([table, task, model, retry])
  function ready() {
    const rows = db.prepare(`SELECT cursor FROM ${cache} WHERE kind=? AND version IS ?`).all(task, model) as { cursor: string | null }[]
    return rows.length ? rows.every(row => row.cursor === null) : !db.prepare('SELECT 1 FROM photos LIMIT 1').get()
  }
  function finish() {
    // 同步兜底必须整项重算，不能把部分完成的图库当作完整结果。
    db.prepare(`DELETE FROM ${cache} WHERE kind=? AND version IS ?`).run(task, model)
    api.read()
  }
  const api = {
    ready, finish,
    prepare() {
      const jobs = preparing.get(db) ?? new Map<string, Promise<void>>()
      preparing.set(db, jobs)
      const active = jobs.get(key)
      if (active) return active
      const job = (async () => {
        for (const _ of pages()) await setImmediate()
      })().finally(() => jobs.delete(key))
      jobs.set(key, job)
      return job
    },
    read() {
      // 同步调用只允许首次直接查询。网页请求先 await prepare，不在这里抢跑剩余批次。
      const cached = db.prepare(`SELECT cursor FROM ${cache} WHERE kind=? AND version IS ?`).all(task, model) as { cursor: string | null }[]
      if (!cached.length) {
        db.prepare(`INSERT INTO ${cache} SELECT @task,@model,@retry,${root},NULL,${Object.values(fields)}
          ${selection('@task', '@model', '@retry')} GROUP BY 4`).run({ task, model, retry })
      } else if (cached.some(row => row.cursor !== null)) {
        throw new Error('识别统计尚未完成')
      }
      const rows = db.prepare(`SELECT root,${names} FROM ${cache} WHERE kind=? AND version IS ? AND total>0`).all(task, model) as T[]
      return new Map(rows.map(r => [r.root, r]))
    },
  }
  return api
}
