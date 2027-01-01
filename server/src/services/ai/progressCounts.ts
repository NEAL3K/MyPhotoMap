import { getDB } from '../../db'

/**
 * 每种统计只存每个模型、图库的一行。临时表和触发器随连接销毁，写入失败或回滚时
 * 计数也一起回滚。照片范围改变后按需重建，普通识别只重算本张的贡献。
 */
export function progressCounts<T extends { root: string }>(
  table: 'ai_results' | 'face_scans', task: string, model: string | null, retry: string | null,
  root: string, fields: Record<string, string>, selection: (kind: string, version: string, staging: string) => string,
) {
  const db = getDB()
  const cache = 'progress_' + table
  const from = selection('kind', 'version', 'staging')
  const names = Object.keys(fields).join(',')
  const values = Object.values(fields).join(',')
  if (!db.prepare('SELECT 1 FROM sqlite_temp_master WHERE name=?').get(cache)) {
    db.exec(`CREATE TEMP TABLE ${cache}(kind,version,staging,root,${names}, UNIQUE(kind,version,root))`)
    for (const source of ['photos', 'trash', table]) {
      for (const event of ['INSERT', 'DELETE', 'UPDATE']) {
        const update = event === 'UPDATE' && source === 'photos'
          ? ' OF id,scanRoot,storageKey,rawNoPreview,fileSize,lastModified,mimeType,width,height,exif,thumbnailUrl' : ''
        const trigger = `${cache}_${source}_${event}`
        if (source !== table) {
          db.exec(`CREATE TEMP TRIGGER ${trigger} AFTER ${event}${update} ON ${source}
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
            WHERE (${match}) AND root=(SELECT ${root} FROM photos p WHERE p.id=${row}.photoId);
          END`)
        }
      }
    }
    db.exec(`CREATE TEMP TRIGGER ${cache}_move AFTER UPDATE OF photoId ON ${table} BEGIN DELETE FROM ${cache}; END`)
  }
  const read = db.prepare(`SELECT root,${names} FROM ${cache} WHERE kind=? AND version IS ?`)
  let rows = read.all(task, model) as T[]
  if (!rows.length) {
    db.prepare(`INSERT INTO ${cache} SELECT @task,@model,@retry,${root},${values}
      ${selection('@task', '@model', '@retry')} GROUP BY 4`).run({ task, model, retry })
    rows = read.all(task, model) as T[]
    // 全部在垃圾桶里或没有可用画面时也要记住空结果。真实图库键不会是 NULL。
    if (!rows.length) db.prepare(`INSERT INTO ${cache}(kind,version,staging) VALUES (?,?,?)`).run(task, model, retry)
  }
  return new Map(rows.filter(r => r.root !== null).map(r => [r.root, r]))
}
