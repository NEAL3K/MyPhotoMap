import { getDB } from '../db'

// 同连接写入按依赖表失效，外部连接提交由 SQLite 的 data_version 兜底。
// 临时触发器随连接销毁，事务回滚同时撤回版本变化。
type Scope = 'people' | 'clip' | 'ocr'
const inputs = {
  people: ['trash', 'photos'],
  clip: ['photos', 'place_groups', 'trash', 'ai_results'],
  ocr: ['photos', 'trash', 'ai_results', 'ocr_corrections'],
}
export function readRevision(scope: Scope) {
  const db = getDB()
  const table = 'read_version_' + scope
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS ${table}(v INTEGER)`)
  if (!db.prepare(`SELECT 1 FROM ${table}`).get()) {
    db.transaction(() => {
      for (const input of inputs[scope]) {
        for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
          const columns = input === 'photos' && event === 'UPDATE' && scope !== 'clip'
            ? scope === 'people' ? ' OF id' : ' OF id,storageKey,rawNoPreview,fileSize,lastModified,mimeType,width,height,exif,thumbnailUrl'
            : ''
          const row = event === 'DELETE' ? 'OLD' : 'NEW'
          const when = input === 'ai_results' ? `WHEN ${row}.task='${scope}'` : ''
          db.exec(`CREATE TEMP TRIGGER ${table}_${input}_${event} AFTER ${event}${columns} ON ${input}
            ${when} BEGIN UPDATE ${table} SET v=v+1; END`)
        }
      }
      db.exec(`INSERT INTO ${table} VALUES(0)`)
    })()
  }
  return db.prepare(`SELECT v || '/' || data_version FROM ${table}, pragma_data_version`).pluck().get() as string
}
