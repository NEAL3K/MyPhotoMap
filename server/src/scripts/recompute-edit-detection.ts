import { getDB, prepareDB } from '../db'
import { recomputeEditDetection } from '../services/editDetection'
import { recomputeSequenceGroups } from '../services/sequenceGroups'

/**
 * 根据 DB 中的编辑线索列重新计算 isEdited / editReasons / originalPhotoId
 * 纯数据库计算，不读文件，可重复运行
 */

prepareDB()
const s = getDB().transaction(() => {
  const summary = recomputeEditDetection()
  recomputeSequenceGroups()
  return summary
})()
console.log(`总数 ${s.total}，判定为修过 ${s.edited}，已配对原片 ${s.paired}`)
console.log('按原因统计：')
for (const [k, v] of Object.entries(s.byReason).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`)
