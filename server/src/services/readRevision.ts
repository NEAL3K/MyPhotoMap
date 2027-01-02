import { getDB } from '../db'
import { KEY_PREVIEW_MODES } from './librarySettingKeys'

// 同连接写入按依赖表失效，外部连接提交由 SQLite 的 data_version 兜底。
// 临时触发器随连接销毁，事务回滚同时撤回版本变化。
// 未列 columns 时表内任意更新都计入。插入和删除只按行条件筛选。
type Input = { table: string; columns?: string; filter?: string }
const previewModes = { table: 'settings', filter: `key='${KEY_PREVIEW_MODES}'` }
const inputs = {
  albums: [{ table: 'photos' }, { table: 'albums' }, { table: 'album_photos' }],
  preview: [
    { table: 'albums' }, { table: 'album_photos' },
    previewModes,
  ],
  places: [{ table: 'photos' }, { table: 'place_groups' }, { table: 'favorite_places' }],
  years: [{ table: 'photos' }, { table: 'trash' }, previewModes],
  people: [{ table: 'trash' }, { table: 'photos', columns: 'id' }],
  clip: [
    { table: 'photos' }, { table: 'place_groups' }, { table: 'trash' },
    { table: 'ai_results', filter: "task='clip'" }, { table: 'ai_features', filter: "task='clip'" },
  ],
  ocr: [
    { table: 'photos', columns: 'id,storageKey,rawNoPreview,fileSize,lastModified,mimeType,width,height,exif,thumbnailUrl' },
    { table: 'trash' }, { table: 'ai_results', filter: "task='ocr'" }, { table: 'ocr_corrections' },
  ],
  compare: [
    { table: 'photos', columns: 'id,storageKey,fileSize,lastModified' },
    { table: 'trash', columns: 'photoId' },
    { table: 'compare_runs', columns: 'mode,data', filter: "mode='library-index-v1'" },
  ],
  unplaced: [
    { table: 'photos', columns: 'id,dateTaken,tzOffset,thumbnailUrl,bodySerial,exif,locationName,country,city,latitude,longitude,manualLat,manualLng,placeGroupId,timeFromFile' },
  ],
} satisfies Record<string, Input[]>
type Scope = keyof typeof inputs

export function readRevision(scope: Scope) {
  const db = getDB()
  const table = 'read_version_' + scope
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS ${table}(v INTEGER)`)
  if (!db.prepare(`SELECT 1 FROM ${table}`).get()) {
    db.transaction(() => {
      for (const { table: input, columns: fields, filter } of inputs[scope] as Input[]) {
        for (const event of ['INSERT', 'UPDATE', 'DELETE']) {
          const columns = event === 'UPDATE' && fields ? ' OF ' + fields : ''
          const rows = event === 'UPDATE' ? ['OLD', 'NEW'] : [event === 'DELETE' ? 'OLD' : 'NEW']
          const when = filter ? 'WHEN ' + rows.map(row => row + '.' + filter).join(' OR ') : ''
          db.exec(`CREATE TEMP TRIGGER ${table}_${input}_${event} AFTER ${event}${columns} ON ${input}
            ${when} BEGIN UPDATE ${table} SET v=v+1; END`)
        }
      }
      db.exec(`INSERT INTO ${table} VALUES(0)`)
    })()
  }
  return db.prepare(`SELECT v || '/' || data_version FROM ${table}, pragma_data_version`).pluck().get() as string
}
