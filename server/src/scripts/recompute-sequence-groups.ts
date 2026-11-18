import { prepareDB } from '../db'
import { recomputeSequenceGroups } from '../services/sequenceGroups'

/**
 * 根据 DB 中的连拍 / 包围线索列重新计算分组（seqGroupId / seqKind / seqIndex）
 * 纯数据库计算，不读文件，可重复运行
 */

prepareDB()
const s = recomputeSequenceGroups()
console.log(`连拍分组：共 ${s.groups} 组，涉及 ${s.photos} 张照片（总数 ${s.total}）`)
for (const [k, v] of Object.entries(s.byKind)) console.log(`  ${k}: ${v} 组`)
console.log(`同一次快门的重复文件（未参与分组）：${s.skippedDuplicates} 张`)
