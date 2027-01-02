import { galleryText } from './ocr/gallery'
import { validateFilter } from './photoFilter'
import Database from 'better-sqlite3'
import { getDB } from '../db'
import { matchesNameOrFolder } from '../utils/fileName'
import { takenMs } from './days'
import { orderLimitSql } from './photoQuery'
import { setImmediate } from 'node:timers/promises'
import { AiError } from './ai/client'

/**
 * 画廊的综合搜索：文件名和文件夹、照片里识别出来的字各找一遍，只返回编号。
 * 都只读数据库里已有的内容，不连接识别服务，也不看图库有没有开启识别。
 * 两段分别就是单独选「文件名和文件夹」「文本识别内容」的结果，规则不另写；画廊的筛选条件由界面套用
 */
export async function searchPhotos(query: string, cancelled = () => false) {
  const filter = validateFilter({ pathNames: [query] })
  const needle = filter.pathNames![0].toLowerCase()
  const main = getDB()
  const db = new Database(main.name, { readonly: true })
  const names: string[] = []
  try {
    db.function('taken_ms', (date, zone) => takenMs(date as string, zone as string))
    db.function('matches', (file, raw, root) =>
      Number(matchesNameOrFolder(file as string, raw as string, root as string, needle)))
    // 按扫描行数让出事件循环，不能等到有命中才暂停。
    const scan = db.prepare('SELECT id, matches(storageKey,rawKey,scanRoot) hit FROM photos')
    let i = 0
    for (const row of scan.iterate() as Iterable<{ id: string; hit: number }>) {
      if (row.hit) names.push(row.id)
      if (++i % 512 === 0) {
        await setImmediate()
        if (cancelled() || getDB() !== main) throw new AiError('cancelled')
      }
    }
    const sorted = db.prepare(`SELECT p.id FROM json_each(?) j JOIN photos p ON p.id=j.value${orderLimitSql({}).sql}`)
    const ordered = sorted.pluck().all(JSON.stringify(names)) as string[]
    const result = await galleryText({ query }, true, cancelled)
    return { names: ordered, texts: result.items.map(item => item.photoId) }
  } finally {
    db.close()
  }
}
